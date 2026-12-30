/* DA 광고 실적 대시보드 v2 — 캠페인 조정 (화면과 테스트가 함께 쓴다)
 * 브라우저: window.DaAdjust / Node: require('./adjust.js')
 * 자동으로 채우는 것: 매체별 하루 금액 · 이번 주 예산 = 목표 파일의 월 목표에서, 당일 실적 = 태블로에서 복사한 표(열 이름으로 읽는다)
 * 나누는 원칙: 계산(시트 읽기 · 로우 연결 · 남은 예산 · 검산)은 여기서, 판단(증감 · 지면 켜기 · 타겟 · 소재)은 Claude 가 한다.
 *  - '참고안'은 규칙으로 낸 비교용 숫자일 뿐이고 Claude 의 제안을 제한하지 않는다. 막는 것은 예산 한도와 최소 일예산뿐이다.
 *  - 방식: 예산 우선 = 월 목표 광고비에서 쓴 돈을 뺀 나머지를 남은 날에 고르게 / 효율 우선 = 월말 예상 효율이 목표에 닿게 (예산은 상한)
 *  - 예산은 둘로 나눠 센다: 카카오 · 네이버 = 포탈 월 목표, 인스타그램 = SNS 월 목표. 서로 옮기지 않는다
 *  - 카카오 · 네이버 · 인스타그램의 거래액확대 · 신규고객확대 = 매체별 주예산 안에서, e영업 · 브랜드비용 = 기획전별로 받은 총액(시트 A열 합) 안에서
 */
(function (root) {
  'use strict';
  const C = root.DaCalc || (typeof require !== 'undefined' ? require('./calc.js') : null);
  const PRODUCTS = [['카카오', '디스플레이'], ['카카오', '비즈보드'], ['네이버', '스마트채널'], ['네이버', '홈피드'], ['인스타그램', '카탈로그'], ['인스타그램', '이미지'], ['인스타그램', '동영상']];
  const IG = '인스타그램', MEDIA = ['카카오', '네이버', IG];
  const GROUPS = [{ key: '포탈', media: ['카카오', '네이버'] }, { key: 'SNS', media: [IG] }];      // 월 목표와 효율 목표를 따로 보는 묶음
  const PLACES = [...PRODUCTS.slice(0, 4), [IG, '']];      // 지면 운영표의 칸 — 인스타그램은 소재 형태를 가르지 않는다
  const POOL = ['거래액확대', '신규고객확대'];          // 매체별 주예산을 나눠 쓰는 비용출처
  const DEF = { min: 30000, unit: 10000, minDays: 3, minCost: 100000, prior: 100000, up: 1.3, down: 0.7, off: 0.5, offRoas: 250, step: 30, burn: 90, jcpa: 50000, fcpa: 200000, goal: 900, low: 200, momentX: 3 };
  const PARAM_NAME = { min: '최소 일예산(원)', minDays: '판단 보류: 집행일 미만', minCost: '판단 보류: 누적 광고비 미만(원)', up: '증액: 평균 ROAS의 몇 배 이상', down: '감액: 평균 ROAS의 몇 배 미만', off: 'OFF 후보: 평균의 몇 배 미만', offRoas: 'OFF 후보: 순결제 ROAS(%) 미만', step: '증감 폭(%)', burn: '증액: 소진율(%) 이상', jcpa: '신규: 가입CPA 이하(원)', fcpa: '신규: 첫구매CPA 이하(원)', momentX: '신규: 디스플레이 가입CPA가 비즈보드의 몇 배면 OFF 후보' };
  // 하루 중 그 시각까지 쓰는 비중(%). 적힌 시각 사이와 바깥(0시 0% · 24시 100%)은 곧게 이어 본다
  const HOURS = [[0, 0], [12, 33.79], [13, 39.97], [14, 45.89], [15, 51.90], [16, 57.95], [17, 63.87], [18, 69.17], [24, 100]];
  function shareAt(h) { const x = Math.min(24, Math.max(0, h)), i = HOURS.findIndex(p => p[0] >= x); if (!i) return 0; const [a, p] = HOURS[i - 1], [b, q] = HOURS[i]; return (p + (q - p) * (x - a) / (b - a)) / 100; }
  const RULES = `- 실적은 금주 누적(이번 주 월요일~전일)으로 본다. 최근 7일과 직전 7일은 추세 참고용이다.
- 판정ROAS = (금주 총결제거래액 + 당일 총결제거래액) ÷ (금주 광고비 + 현재 설정 × 시간대 소진 비중).
- 목표는 전체 합산 총결제 ROAS ${DEF.goal}%다. 행별 증액 기준선이 아니다.
- 증액 폭에 상한은 없다. 모든 행을 같은 배수로 늘리지 말고, 판정ROAS와 구매 고객 수에 따라 다르게 정한다.
- 판정ROAS ${DEF.goal}% 이상인 행은 유지하지 말고 증액하는 것이 기본이다. 구매 고객이 1~2명이어도 증액하고, 대신 증액 폭을 줄인다. 큰 주문은 취소 여부 확인을 reason에 적는다.
- 효율이 좋은 행은 예산이 부족해도 OFF하지 않는다.
- 새로 시작한 그룹은 누적 광고비가 10만원 미만이면 매출이나 가입이 0이거나 판정ROAS가 ${DEF.low}% 미만이어도 집행 이틀째까지는 OFF하지 않고 유지한다.
- 사흘째(월요일 시작이면 수요일)에 다시 보고, 거래액확대는 매출이 0이거나 판정ROAS ${DEF.low}% 미만이면, 신규고객확대는 가입이 0이면 OFF한다.
- 누적 광고비가 10만원 이상이면 이틀째라도 위 기준으로 OFF한다.
- 판정ROAS ${DEF.low}% 이상이면서 효율이 낮은 행은 감액한다.
- 표의 집행일수와 누적광고비는 어제까지의 값이다. 집행일수가 1이면 오늘이 이틀째, 2면 사흘째다. 새로 시작한 그룹은 이 기준이 다른 OFF 기준보다 먼저다.
- 타겟 · 소재 변경의 적용일이 오늘인 행은 OFF하지 않는다. 다음 날부터는 다른 행과 같은 기준으로 판단한다.
- 변경의 적용일이 미확인인 행은 OFF하기 전에 적용 여부를 확인하라고 reason에 적는다.
- 변경 후 실적이 있으면 변경 전과 비교해 reason에 쓴다. 집행이 하루뿐이면 효과가 있다고 단정하지 않는다.
- 이미 바꾼 타겟이나 소재를 같은 내용으로 다시 제안하지 않는다.
- '결정할 변경'은 오늘 실적을 보고 진행할지 ideas에 적는다.
- 신규고객확대는 ROAS가 아니라 가입CPA로 판단한다. 가입이 0이거나, 가입CPA가 기준을 넘고 매출도 0이면 OFF한다.
- 위 OFF 기준보다 월요일 규칙(OFF 대신 최소 금액)과 L+DAY 규칙(최소 100,000원)이 먼저다.
- 어제까지 집행 전이라 실적이 없는 행은 OFF 기준을 적용하지 않는다.
- 월요일에는 OFF하지 않고 최소 금액으로 줄인다.
- L+DAY 행은 당일 매출이 0이어도 OFF하지 않고 최소 100,000원을 유지한다.
- 신규고객확대 기준은 가입CPA 5만원 이하, 첫구매CPA 20만원 이하다.
- e영업과 브랜드비용도 기획전별 남은 돈 안에서 금액을 조정하고 새 지면 · 타겟 · 소재를 제안할 수 있다. 판정ROAS ${DEF.low}% OFF 기준은 적용하지 않는다. 새 지면 금액도 그 기획전의 남은 돈에 포함하고, ideas의 src에는 원래 비용출처를 적는다.
- "광고반응" 타겟은 제안하지 않는다.
- 하루 실적이 안 좋다고 바로 끄지 말고, 타겟이나 소재를 어떻게 바꿀지 ideas에 제안한다. 대행사 회신도 같은 기준으로 쓴다.
- 네이버(스마트채널 · 홈피드)는 스크립트 문제로 전환 최적화를 적용할 수 없다. 방문 최적화를 유지하고, 전환으로 바꾸는 제안은 하지 않는다.
- 이미지 소재는 모먼트 · 홈피드 · 인스타그램 이미지가 같이 쓰고, 배너 소재는 비즈보드 · 스마트채널이 같이 쓴다. 이미 같이 쓰는 소재를 다른 지면에 활용하라고 제안하지 않는다. 소재 실적은 같이 쓰는 지면을 합쳐서 본다.
- 소재별 노출 비중은 조절할 수 없다. '비중 확대', '비중 축소', '중심 운영'으로 제안하지 말고, 남길 소재와 OFF할 소재를 번호로 적는다. 예: 3번 유지, 5번 OFF. 대행사 회신(reply)과 todo도 같다.
- 신규 소재 제작 요청은 효율이 가장 안 좋은 것 위주로 2~3개만 한다.
- 새 지면은 소재가 준비돼야 켤 수 있다. 소재가 있는지 알 수 없으면 오늘 금액을 옮기지 말고, 소재 요청과 시작 예정일을 적는다.`;
  const PRINCIPLES = `- 소진율이 70% 미만인 그룹은 증액하지 않는다. 이유가 분명하면 예외.

지난 테스트에서 ROAS가 더 좋았던 쪽
- 카테고리 타겟, 전용 소재, 스마트채널 200 사이즈, 전환 목표 + 자동 입찰(네이버 제외), ADID 타겟(커스텀 타겟보다)
- 타겟 기간을 늘리면 CPUV가 조금 올랐다.`;

  const sq = s => String(s == null ? '' : s).replace(/[\s ]+/g, '');
  const won = n => (n == null || !isFinite(n) ? '-' : Math.round(n).toLocaleString('en-US'));
  const sum = (a, f) => a.reduce((x, y) => x + (f(y) || 0), 0);
  const md = n => { const d = C.iso(n); return `${+d.slice(5, 7)}/${+d.slice(8, 10)}(${C.WD[C.dow(n)]})`; };

  // ── 이름 맞추기 ─────────────────────────────────────────────────────
  function mediaOf(v) { const s = sq(v); return s.includes('카카오') ? '카카오' : s.includes('네이버') ? '네이버' : /인스타|페이스북|페북|메타|instagram|facebook|meta|(^|[^a-z])(sns|ig|fb)([^a-z]|$)/i.test(s) ? IG : null; }
  // 시트의 '디스플레이' = 로우의 '모먼트' 또는 '디스플레이'
  function productOf(media, text) {
    const s = sq(text);
    if (media === '카카오') return s.includes('비즈보드') ? '비즈보드' : /모먼트|디스플레이/.test(s) ? '디스플레이' : null;
    if (media === '네이버') return s.includes('스마트채널') ? '스마트채널' : s.includes('홈피드') ? '홈피드' : null;
    if (media === IG) return /카탈로그|catalog|dpa/i.test(s) ? '카탈로그' : /영상|릴스|reels|video/i.test(s) ? '동영상' : /이미지|image/i.test(s) ? '이미지' : null;
    return null;
  }
  function srcOf(v) {
    const s = C.normCost(v);
    if (s.startsWith('거래액확대')) return '거래액확대';
    if (s.startsWith('신규고객확대')) return '신규고객확대';
    if (s.startsWith('e영업') || s === '서비스비용-e영업') return 'e영업';
    if (s.startsWith('브랜드비용') || s === '브랜드/정산제외') return '브랜드비용';
    return null;
  }
  const pnoOf = v => { const m = String(v == null ? '' : v).replace(/\.0+$/, '').match(/\d{4,}/); return m ? m[0] : ''; };
  const TG = ['ADID', '관심사', '커스텀', '카테고리', '리타겟', '유사'];
  const tgOf = v => { const s = sq(v).toUpperCase(); return TG.find(t => s.includes(t)) || ''; };
  const core = v => sq(v).replace(/\([^)]*\)|_\d+$|^BZ_|_전환|_방문|_ADID|_관심사/gi, '').replace(/\([^)]*\)/g, '').toLowerCase();

  // ── 예산시트 읽기 (엑셀에서 복사한 탭 구분 표) ──────────────────────
  function tsv(text) {
    const rows = [[]]; let cell = '', q = false;
    const t = String(text || '').replace(/\r\n?/g, '\n');
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"' && cell === '') q = true;
      else if (c === '\t') { rows[rows.length - 1].push(cell); cell = ''; }
      else if (c === '\n') { rows[rows.length - 1].push(cell); cell = ''; rows.push([]); }
      else cell += c;
    }
    rows[rows.length - 1].push(cell);
    while (rows.length && rows[rows.length - 1].every(x => !x.trim())) rows.pop();
    return rows.map(r => r.map(x => x.replace(/\n/g, ' ').trim()));
  }
  function money(v) { const s = String(v == null ? '' : v).replace(/[,\s원₩]/g, ''); return /^\d+(\.\d+)?$/.test(s) ? Math.round(+s) : null; }
  const isOff = v => /^(off|중지|종료|일시중지)$/i.test(String(v || '').trim());
  // 행은 예산시트의 줄 번호('64행')로 부른다. 제목 줄부터 복사한 글은 위에 몇 줄이 있었는지 알 수 없어, 빈 줄을 채워 제목을 예산시트와 같은 5행에 둔다
  const HEAD_ROW = 5;
  function padSheet(text) { const t = String(text || ''), one = tsv(t.split(/\r?\n/, 1)[0])[0] || []; return one.some(c => sq(c) === '비용출처') ? '\n'.repeat(HEAD_ROW - 1) + t : t; }
  // 예전 번호(K01 · N01 · I01)로 저장한 고친 금액과 코멘트 연결을 행 번호로 옮긴다. 옮긴 것이 있으면 true
  const OLD_ID = /^[KNIX]\d{2,}$/;
  function renumber(sheet, d) {
    const to = new Map(sheet.rows.map(r => [r.no, r.id])), re = v => to.get(v) || v, st = Object.keys(d.st || {}), ag = Object.values(d.agMap || {});
    if (!st.some(k => OLD_ID.test(k)) && !ag.some(v => String(v).split(',').some(x => OLD_ID.test(x)))) return false;
    d.st = Object.fromEntries(Object.entries(d.st || {}).map(([k, v]) => [re(k), v])); d.agMap = Object.fromEntries(Object.entries(d.agMap || {}).map(([k, v]) => [k, String(v).split(',').map(re).join(',')]));
    return true;
  }
  // Claude 가 적은 번호: '64행' · 64 · '64행 이름' · 예전 번호 'I11'
  function idOf(rows, v) {
    const s = String(v == null ? '' : v).trim(), n = /^\W*0*(\d{1,4})\s*(?:행|\D|$)/.exec(s), o = /^\W*([KNI])\s*-?0*(\d+)(?!\d)/i.exec(s), no = o && o[1].toUpperCase() + o[2].padStart(2, '0');
    const r = rows.find(q => q.id === s) || (n && rows.find(q => q.id === n[1] + '행')) || (no && rows.find(q => q.no === no)); return r ? r.id : n ? n[1] + '행' : s;
  }
  function parseSheet(text, ref) {
    const cells = tsv(text), h = cells.findIndex(r => r.some(c => sq(c) === '비용출처') && r.some(c => sq(c) === '광고그룹명'));
    if (h < 0) throw new Error("제목 줄(비용출처 · 매체 · 상품명 … )을 찾지 못했습니다. 예산시트의 제목 줄부터 마지막 행까지 A열 '주예산'을 포함해 복사해 주세요");
    const head = cells[h].map(sq), col = n => head.indexOf(n);
    const c = { a: col('주예산'), src: col('비용출처'), md: col('매체'), pr: col('상품명'), sub: col('하위캠페인명'), grp: col('광고그룹명'), gid: col('광고그룹ID'), pno: col('기획전번호'), st: col('상태') };
    const miss = [['md', '매체'], ['pr', '상품명'], ['pno', '기획전 번호']].filter(([k]) => c[k] < 0).map(x => x[1]);
    if (miss.length) throw new Error(`제목 줄에 ${miss.join(' · ')} 열이 없습니다`);
    const refN = C.dnum(ref), y0 = +ref.slice(0, 4), days = [];
    head.forEach((t, i) => {
      const m = t.match(/^(?:\d{2,4}[-/.])?(\d{1,2})[-/.](\d{1,2})(?:[/.(]?[월화수목금토일]\)?)?$/);
      if (!m) return;
      const at = y => C.dnum(`${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`);
      days.push({ i, n: [y0 - 1, y0, y0 + 1].map(at).sort((a, b) => Math.abs(a - refN) - Math.abs(b - refN))[0] });
    });
    const set = [], used = [];
    for (const d of days) { if (!set.some(x => x.n === d.n)) { if (!used.length) set.push(d); } else if (!used.some(x => x.n === d.n)) used.push(d); }
    if (!set.length) throw new Error('제목 줄에서 날짜(예: 12/21/월) 열을 찾지 못했습니다');
    const last = {}, rows = [], cnt = {};
    const body = cells.slice(h + 1);
    body.forEach((r, line) => {
      const g = i => (i < 0 ? '' : r[i] || '');
      if (!g(c.grp) && !g(c.pno) && !g(c.md)) return;
      for (const k of ['src', 'md', 'pr']) if (g(c[k])) last[k] = g(c[k]);          // 병합 칸은 첫 행에만 값이 있다
      const media = mediaOf(last.md), src = srcOf(last.src);
      const row = { line, media: media || last.md || '', product: media ? productOf(media, last.pr) || last.pr : last.pr, src: src || last.src || '', sub: g(c.sub), grp: g(c.grp), gid: g(c.gid).replace(/\D/g, ''), pno: pnoOf(g(c.pno)), status: g(c.st),
        total: c.a < 0 ? null : money(g(c.a)), set: set.map(d => g(d.i)) };
      row.scope = !!(media && src && (media === IG || (productOf(media, last.pr) && row.pno)));      // 인스타그램 카탈로그는 기획전번호가 없다
      const p = media === '카카오' ? 'K' : media === '네이버' ? 'N' : media === IG ? 'I' : 'X';
      cnt[p] = (cnt[p] || 0) + 1; row.no = p + String(cnt[p]).padStart(2, '0'); row.id = `${h + line + 2}행`;
      row.key = [row.media, row.product, row.src, row.pno, sq(row.grp), sq(row.sub)].join('|');
      rows.push(row);
    });
    if (!rows.length) throw new Error('제목 줄 아래에 읽을 행이 없습니다');
    const pr = rows.filter(r => r.scope && r.total == null && POOL.includes(r.src) && r.set.some(v => money(v) != null)), full = set.map((_, i) => pr.length >= 4 && pr.filter(r => r.set[i]).length >= pr.length * 0.7);
    const lastCol = Math.max(...days.map(d => d.i), ...Object.values(c));
    const text2 = '\n'.repeat(h) + cells.slice(h).map(r => Array.from({ length: Math.min(r.length, lastCol + 1) }, (_, i) => String(r[i] || '').replace(/["\t]/g, ' ')).join('\t')).join('\n');
    return { rows, full, days: set.map(d => d.n), lines: body.length, body, head: cells[h], lastCol, setCols: set.map(d => d.i), text: text2, hasTotal: c.a >= 0 };
  }

  // 그날 세팅 금액 — 총액이 적힌 행은 적힌 날만, 나머지는 비어 있으면 앞날 금액이 이어진다
  // 다만 그날 칸을 거의 모든 행(70% 이상)이 채워 둔 시트면 빈 칸은 그날 집행하지 않는 것이다 (full)
  function planOn(sheet, row, n) {
    const i = sheet.days.indexOf(n);
    if (i < 0) return 0;
    if (row.fixed || row.exact) return money(row.set[i]) || 0;
    for (let j = i; j >= 0; j--) { if (isOff(row.set[j])) return 0; const v = money(row.set[j]); if (v != null) return v; if (sheet.full && sheet.full[j]) return 0; }
    return 0;
  }

  // ── 로우 집계 ───────────────────────────────────────────────────────
  const MET = ['imp', 'clk', 'cost', 'uv', 'join', 'npay', 'tpay', 'nrev', 'trev', 'fp'];
  const zero = () => { const o = { days: 0 }; for (const m of MET) o[m] = 0; return o; };
  function indexRaw(ds) {
    const D = k => ds.dims[k] || [''], at = (k, i) => (ds.dims[k] ? ds.f[k][i] : 0);
    const sns = new Map(), isSns = D('ch').map(v => sq(v).toLowerCase() === 'sns'), igMemo = new Map();
    const mdv = D('md').map(mediaOf), srcv = D('src').map(srcOf), pnov = D('pno').map(pnoOf);
    const free = k => D(k).map(v => sq(v).includes('무상캐시'));
    const fr = ['camp', 'sub', 'afn'].map(k => [k, free(k)]);
    // 기획전번호 칸이 비어 있으면 이름에 적힌 번호(예: …_112445_…)를 쓴다. 26xxxx 같은 날짜와 섞이지 않게 1로 시작하는 6자리만
    const noMemo = new Map(), noOf = i => {
      const p = pnov[at('pno', i)]; if (p) return p;
      const q = ['afn', 'sub', 'camp', 'bp'].map(k => at(k, i)), k = q.join('|'); let v = noMemo.get(k);
      if (v === undefined) { const m = [lab.afn[q[0]], lab.sub[q[1]], lab.camp[q[2]], D('bp')[q[3]]].join('|').match(/(?:^|\D)(1\d{5})(?!\d)/); noMemo.set(k, v = m ? m[1] : ''); }
      return v;
    };
    // e영업 · 브랜드비용은 나중에 광고비를 음수로 되돌리는 정산 행이 따로 들어온다 → 쓴 돈에서 빼지 않는다. 노출 · 거래액이 있는 행이면 광고비만 0으로 본다
    const back = { n: 0, cost: 0, by: {} }, cost0 = ds.f.cost; let cost = null; const cut = ['camp', 'sub', 'afn'].map(k => [k, D(k).map(v => /미소진|차감/.test(sq(v)))]);
    // 톡채널검색 첫구매: 조정 대상은 아니지만 이번 달 쓴 돈과 하루 한도에는 넣는다
    const nameHas = re => ['pr', 'md', 'camp', 'sub', 'afn'].map(k => [k, D(k).map(v => re.test(sq(v)))]), chF = nameHas(/채널검색/), fpF = [...nameHas(/첫구매/), ['src', D('src').map(v => /첫구매/.test(sq(v)))]], hasF = (l, i) => l.some(([k, f]) => f[at(k, i)]), chs = [];
    const prMemo = new Map(), by = new Map(), other = new Map();
    const lab = { afn: D('afn'), sub: D('sub'), camp: D('camp'), af: D('af') };
    for (let i = 0; i < ds.n; i++) {
      const m = mdv[at('md', i)];
      if (fr.some(([k, f]) => f[at(k, i)])) continue;            // 카카오 무상캐시 정산 행은 성과 판단에서 뺀다
      if (cost0[i] < 0 && cut.some(([k, f]) => f[at(k, i)])) continue;
      const s0 = srcv[at('src', i)];
      if (m && s0 && !POOL.includes(s0) && cost0[i] < 0) {
        back.n++; back.cost -= cost0[i]; back.by[m] = (back.by[m] || 0) - cost0[i];
        if (!(ds.f.imp[i] > 0 || ds.f.clk[i] > 0 || ds.f.nrev[i] > 0)) continue;
        if (!cost) cost = cost0.slice(); cost[i] = 0;
      }
      if (m !== '네이버' && hasF(chF, i) && (POOL.includes(s0) || (!s0 && hasF(fpF, i))) && !(m && productOf(m, D('pr')[at('pr', i)]))) { chs.push(i); continue; }      // 톡채널검색은 매체 · 채널이 어떻게 적혀 있어도 여기 한 번만 넣는다 (SNS 에 또 더하지 않게)
      if (s0 && (m === IG || (!m && isSns[at('ch', i)]))) { let l = sns.get(s0); if (!l) sns.set(s0, l = []); l.push(i); }      // SNS 월 목표에서 쓴 돈 = 인스타그램 외 SNS 매체도 포함
      if (!m) { if (s0 && isSns[at('ch', i)]) { const k = `SNS ${D('md')[at('md', i)]}`; let l = other.get(k); if (!l) other.set(k, l = []); l.push(i); } continue; }
      const a = at('md', i), b = at('pr', i), pk = a * 100003 + b;
      let p = prMemo.get(pk);
      if (p === undefined) prMemo.set(pk, p = productOf(m, D('pr')[b]) || productOf(m, D('md')[a]));
      const s = s0;
      if (m === IG && !p) {                                       // 상품 칸으로 모르면 캠페인 · 소재 이름에서 읽고, 그래도 모르면 '기타'
        const q = [at('afn', i), at('sub', i), at('camp', i)], qk = q.join('|');
        p = igMemo.get(qk); if (!p) igMemo.set(qk, p = productOf(m, [lab.afn[q[0]], lab.sub[q[1]], lab.camp[q[2]]].join(' ')) || '기타');
      }
      if (!p || !s) { if (s) { const k = `${m} ${D('pr')[b]}`; let l = other.get(k); if (!l) other.set(k, l = []); l.push(i); } continue; }
      const k = `${m}|${p}|${s}|${noOf(i)}`;
      let l = by.get(k); if (!l) by.set(k, l = []);
      l.push(i);
    }
    return { ds: cost ? { ...ds, f: { ...ds.f, cost } } : ds, by, lab, at, other, sns, back, chs };
  }
  function total(X, idx, a, b) {
    const { ds } = X, o = zero(), days = new Set();
    for (const i of idx) { const n = ds.dn[ds.f.d[i]]; if (n < a || n > b) continue; for (const m of MET) o[m] += ds.f[m][i]; if (ds.f.cost[i] > 0) days.add(n); }
    o.days = days.size; return o;
  }
  const r100 = (a, b) => (b > 0 ? a / b * 100 : null), per = (a, b) => (b > 0 ? a / b : null);
  const kpi = t => ({ cost: t.cost, roas: r100(t.trev, t.cost), nroas: r100(t.nrev, t.cost), ctr: r100(t.clk, t.imp), cpc: per(t.cost, t.clk), cpuv: per(t.cost, t.uv), cr: r100(t.tpay, t.uv), jcpa: per(t.cost, t.join), fcpa: per(t.cost, t.fp) });
  const collect = (X, f) => { const out = []; for (const [k, l] of X.by) if (f(k.split('|'))) for (const i of l) out.push(i); return out; };

  const igSame = v => v.replace(/잡화|액세서리|악세서리/g, 'acc');           // 시트의 (ACC) = 로우의 _잡화
  const igTag = r => { for (const v of [r.sub, r.grp]) { const m = /\(([^)]+)\)/.exec(v || ''); if (m && !/adid|관심사/i.test(m[1])) return igSame(sq(m[1]).toLowerCase()); } return ''; };
  // 그래도 여러 행에 똑같이 맞으면 행끼리 다른 낱말로 가른다: 하위캠페인명의 (여성) · (ACC), 없으면 그룹 이름에서 겹치는 앞부분을 뺀 나머지
  function narrow(rs, texts) {
    if (rs.length < 2) return rs;
    const gs = rs.map(r => core(r.grp)); let n = 0; while (gs.every(g => g[n] && g[n] === gs[0][n])) n++;
    const tags = rs.map((r, j) => [igTag(r), igSame(gs[j].slice(n))].filter(t => t.length > 1));
    for (const t of texts) { const v = igSame(sq(t).toLowerCase()), hit = rs.filter((r, j) => tags[j].some(x => v.includes(x))); if (hit.length && hit.length < rs.length) return hit; }
    return rs;
  }
  // 시트 행이 (여성) · (ACC)로 나뉜 기획전에서, 로우의 구분이 그 어느 것도 아닌 그룹(예: 행사(골프/ADID))은 시트에 없는 그룹이다.
  // 이름의 앞부분이 같고 끝 구분만 다른 로우가 시트 행과 맞을 때만 그렇게 본다. 아니면 소재 이름일 수 있어 예전처럼 둔다
  function labelOf(v) {
    const t = igSame(sq(v).toLowerCase()).replace(/_\d+$/, ''), m = /^(.*)\(([^()\/]+)\/[^()]*\)$/.exec(t); if (m) return [m[1], m[2]];
    const u = t.replace(/\([^()]*\)$/, ''), k = u.lastIndexOf('_'); return k > 0 ? [u.slice(0, k), u.slice(k + 1)] : null;
  }
  function strays(X, rs) {
    const tags = rs.map(igTag); if (!rs.length || tags.some(t => t.length < 2) || !rs[0].pno) return () => false;
    const { media, pno } = rs[0], F = ['afn', 'sub'], ok = v => tags.some(t => v.includes(t) || (v.length > 1 && t.includes(v))), pre = new Set(), seen = new Set();
    // 시트의 하위캠페인명과 똑같은 이름의 로우가 행마다 있으면 그 이름만 시트의 그룹이다 (구분이 안 적힌 '행사'는 '행사(여성)'이 아니다)
    const nmOf = v => sq(v).toLowerCase(), want = new Set(rs.map(r => nmOf(r.sub)).filter(Boolean)), got = { sub: new Set(), camp: new Set() }, prod = rs[0].product;
    for (const [k, l] of X.by) { const q = k.split('|'); if (q[0] !== media || q[3] !== pno) continue; if (q[1] === prod) for (const i of l) for (const f in got) { const v = nmOf(X.lab[f][X.at(f, i)]); if (want.has(v)) got[f].add(v); } for (const i of l) for (const f of F) { const id = X.at(f, i), sk = f + id; if (seen.has(sk)) continue; seen.add(sk); const b = labelOf(X.lab[f][id] || ''); if (b && ok(b[1])) pre.add(f + b[0]); } }
    const exact = rs.every(r => r.sub) && ['sub', 'camp'].find(f => got[f].size === want.size);
    // 소재 이름(afn)의 구분을 먼저 보고, 거기서 알 수 없을 때만 하위캠페인명을 본다
    return i => { if (exact && !want.has(nmOf(X.lab[exact][X.at(exact, i)]))) return true; for (const f of F) { const v = X.lab[f][X.at(f, i)] || ''; if (tags.some(t => igSame(sq(v).toLowerCase()).includes(t))) return false; const b = labelOf(v); if (b && pre.has(f + b[0])) return true; } return false; };
  }
  // 시트 행 ↔ 로우: 매체 · 상품 · 비용출처 · 기획전번호. 같은 키의 행이 여럿이면 타겟 표기 · 하위캠페인명 · 그룹 이름으로 가른다
  function link(X, rows) {
    const groups = new Map();
    for (const r of rows) { r.idx = []; r.left0 = null; r.shared = false; r.via = ''; if (!r.scope || r.media === IG) continue; const k = [r.media, r.product, r.src, r.pno].join('|'); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    for (const [k, rs] of groups) {
      const l = X.by.get(k) || [];
      const stray = strays(X, rs), left = i => { for (const r of rs) (r.left0 = r.left0 || []).push(i); };
      if (rs.length === 1) { for (const i of l) if (stray(i)) left(i); else rs[0].idx.push(i); continue; }
      const memo = new Map();
      for (const i of l) {
        if (stray(i)) { left(i); continue; }
        const mk = [X.at('afn', i), X.at('sub', i), X.at('camp', i)].join('|');
        let to = memo.get(mk);
        if (!to) {
          const afn = X.lab.afn[X.at('afn', i)] || '', sub = X.lab.sub[X.at('sub', i)] || '', camp = X.lab.camp[X.at('camp', i)] || '';
          const all = sq([afn, sub, camp].join('|')).toLowerCase(), tg = tgOf(afn) || tgOf(sub) || tgOf(camp);
          const sc = rs.map(r => {
            let s = 0; const t = tgOf(r.grp), sb = sq(r.sub).toLowerCase(), g = core(r.grp);
            if (t && tg) s += t === tg ? 2 : -2;
            if (sb && all.includes(sb)) s += 3;
            if (g.length > 1 && all.includes(g)) s += 2;
            return s;
          });
          const best = Math.max(...sc); to = narrow(rs.filter((r, j) => sc[j] === best), [afn, sub, camp]); memo.set(mk, to);
        }
        for (const r of to) { r.idx.push(i); if (to.length > 1) r.shared = true; }   // 가를 수 없으면 묶음 실적을 같이 보여 주고 표시
      }
    }
    linkLoose(X, rows.filter(r => r.scope && r.media !== IG && !r.idx.length), groups);
  }
  // 위에서 못 이은 행: 시트의 다른 행이 쓰지 않는 로우 가운데 ① 기획전번호가 같고 비용출처만 다른 것 ② 기획전번호는 다르지만 그룹 이름 · 타겟 · 비용출처가 같은 것(기획전을 바꿔 가며 계속 도는 그룹)
  function linkLoose(X, rs, taken) {
    if (!rs.length) return;
    const strayOf = new Map(); for (const r of rs) { const k = [r.media, r.product, r.pno].join('|'); if (!strayOf.has(k)) { const g = rs.filter(q => [q.media, q.product, q.pno].join('|') === k); strayOf.set(k, { g, f: strays(X, g) }); } }
    const memo = new Map(), one = rs.map(() => []), two = rs.map(() => []), names = rs.map(r => [core(r.grp), core(r.sub)].filter(x => x.length > 1)), tgs = rs.map(r => tgOf(r.grp));
    for (const [k, l] of X.by) {
      if (taken.has(k)) continue;
      const [m, p, s, pno] = k.split('|'), cand = rs.map((r, j) => j).filter(j => rs[j].media === m && rs[j].product === p && (rs[j].pno === pno || rs[j].src === s)), own = strayOf.get([m, p, pno].join('|')); if (!cand.length) continue;
      for (const i of l) {
        if (own && own.f(i)) { for (const r of own.g) (r.left0 = r.left0 || []).push(i); continue; }
        const ids = [X.at('afn', i), X.at('sub', i), X.at('camp', i)], mk = k + ids.join('|'); let to = memo.get(mk);
        if (!to) {
          const nm = [X.lab.afn[ids[0]], X.lab.sub[ids[1]], X.lab.camp[ids[2]]].map(v => v || ''), all = `_${nm.map(v => sq(v).replace(/\([^)]*\)/g, '')).join('_').toLowerCase()}_`, tg = nm.map(tgOf).find(Boolean) || '';
          to = []; memo.set(mk, to); const same = [];
          for (const j of cand) {
            if (tg && tgs[j] && tg !== tgs[j]) continue;
            const hit = names[j].some(n => all.includes(`_${n}_`));           // 낱말이 통째로 같아야 한다 ('컨템여성'과 '영컨템여성'은 다름)
            if (rs[j].pno === pno) { if (hit || (tg && tg === tgs[j])) same.push([hit, j]); } else if (hit && tg === tgs[j]) to.push([two, j]);
          }
          const js = same.some(x => x[0]) ? same.filter(x => x[0]) : same, keep = narrow(js.map(x => rs[x[1]]), nm);      // 이름이 맞는 행이 있으면 타겟만 맞는 행에는 붙이지 않는다
          for (const [, j] of js) if (keep.includes(rs[j])) to.push([one, j]);
        }
        for (const [box, j] of to) box[j].push(i);
      }
    }
    const n = new Map();
    rs.forEach((r, j) => { r.idx = one[j].length ? one[j] : two[j]; if (r.idx.length) r.via = one[j].length ? 'pno' : 'name'; for (const i of r.idx) n.set(i, (n.get(i) || 0) + 1); });
    for (const r of rs) if (r.idx.some(i => n.get(i) > 1)) r.shared = true;
  }

  // 인스타그램: 기획전번호가 같으면 그 행, 번호가 없는 행(카탈로그 등)은 이름이 들어 있는 로우. 소재 형태를 양쪽 다 알면 같아야 한다
  const igCore = v => core(v).replace(/^[a-z]?(인스타그램|페이스북|메타)(?=[_\-·].)/, '').replace(/카탈로그|catalog|dpa|[_\-·]/gi, '');
  function linkIg(X, rows) {
    const rs = rows.filter(r => r.scope && r.media === IG), used = new Set(), memo = new Map();
    for (const [k, l] of X.by) {
      const [m, p, s, pno] = k.split('|'); if (m !== IG) continue;
      const cand = rs.filter(r => (r.src === s || (r.pno && r.pno === pno)) && (p === '기타' || !productOf(IG, r.product) || r.product === p || (r.pno && r.pno === pno))); if (!cand.length) continue;
      const mine = cand.filter(r => r.pno && r.pno === pno), stray = strays(X, mine);
      for (const i of l) {
        if (stray(i)) { for (const r of mine) (r.left0 = r.left0 || []).push(i); continue; }
        const ids = [X.at('afn', i), X.at('sub', i), X.at('camp', i)], mk = k + ids.join('|'); let to = memo.get(mk);
        if (!to) {
          const all = sq(['afn', 'sub', 'camp'].map((n, j) => X.lab[n][ids[j]] || '').join('|')).toLowerCase().replace(/[_\-·]/g, '');
          const sc = cand.map(r => {
            const hit = [...new Set([igCore(r.grp), igCore(r.sub)])].filter(x => x.length > 1 && all.includes(x)), full = sq(r.grp).toLowerCase().replace(/[_\-·]/g, ''), n = Math.max(0, ...hit.map(x => x.length)) + ((full.length > 1 && all.includes(full)) || (igTag(r) && igSame(all).includes(igTag(r))) ? 0.5 : 0);      // (여성) · (ACC)까지 같은 쪽을 먼저
            if (r.pno && pno) return r.pno === pno ? (r.src === s ? 200 : 100) + n : n >= 4 ? n : 0;            // 번호가 달라도 행사 이름이 같으면 잇는다
            return n;                                              // 긴 이름이 맞은 쪽을 먼저
          });
          const best = Math.max(...sc); to = best > 0 ? cand.filter((r, j) => sc[j] === best) : []; memo.set(mk, to);
        }
        for (const r of to) { r.idx.push(i); if (r.src !== s) r.via = 'pno'; if (to.length > 1) r.shared = true; }
        if (to.length) used.add(i);
      }
    }
    return used;
  }
  // 시트에는 e영업 · 브랜드비용인데 로우에 거래액확대 · 신규고객확대로 적힌 실적은 시트를 따른다 → 월 목표에서 쓴 돈에 들어가지 않는다.
  // 원본은 그대로 두고 조정 화면의 색인만 바꾼다. 로우가 고쳐지면 바꿀 것이 없어진다
  function asSheet(X, rows) {
    const to = new Map(), put = (m, k, i) => { let l = m.get(k); if (!l) m.set(k, l = []); l.push(i); };
    for (const r of rows) if (!POOL.includes(r.src)) for (const i of [...(r.via === 'pno' ? r.idx : []), ...(r.left0 || [])]) to.set(i, r.src);      // 시트에 없는 그룹도 같은 기획전이면 시트의 비용출처로
    if (!to.size) return X;
    const by = new Map(), sns = new Map();
    for (const [k, l] of X.by) { const q = k.split('|'), pool = POOL.includes(q[2]); for (const i of l) put(by, pool && to.has(i) ? [q[0], q[1], to.get(i), q[3]].join('|') : k, i); }
    for (const [k, l] of X.sns) for (const i of l) put(sns, POOL.includes(k) && to.has(i) ? to.get(i) : k, i);
    return { ...X, by, sns };
  }
  // 같은 로우를 나눠 가진 행들 (이어지면 모두)
  function matesOf(scope, r) {
    if (!r.shared) return [r];
    const got = new Set([r]), seen = new Set(r.idx);
    for (let more = true; more;) { more = false; for (const q of scope) if (q.shared && !got.has(q) && q.idx.some(i => seen.has(i))) { got.add(q); for (const i of q.idx) seen.add(i); more = true; } }
    return scope.filter(q => got.has(q));
  }
  function signals(X, r, y) {
    const s = [], a = r.t7, b = r.p7, d = r.t1, k = r.k7, q = r.kp;
    if (a.imp >= 5000 && b.imp >= 5000 && k.ctr < q.ctr * 0.8) s.push('CTR 저하');
    if (a.uv >= 200 && b.uv >= 200 && q.cr > 0 && k.cr < q.cr * 0.7) s.push('CR 저하');
    if (a.clk >= 100 && b.clk >= 100 && k.cpc > q.cpc * 1.3) s.push('CPC 상승');
    if (a.uv >= 100 && b.uv >= 100 && k.cpuv > q.cpuv * 1.3) s.push('CPUV 상승');
    if (r.burn != null && r.burn < 70) s.push('소진 부족');
    if (r.burn > 130) s.push('과소진');
    if (a.join >= 5 && a.fp === 0) s.push('가입 후 미구매');
    if (d.cost >= 10000 && d.clk >= 30 && d.uv < d.clk * 0.1) s.push('UV 끊김');
    const cr = r.ads;
    if (cr.length > 1 && a.cost >= 100000 && cr[0].cost / a.cost >= 0.8) s.push('소재 쏠림');
    if (cr.length && cr[0].days >= 14 && cr[0].ctr0 > 0 && cr[0].ctr < cr[0].ctr0 * 0.75) s.push('소재 피로');
    return s;
  }
  function creatives(X, idx, y) {
    const m = new Map();
    for (const i of idx) { const k = X.lab.afn[X.at('afn', i)] || X.lab.af[X.at('af', i)] || ''; if (!k) continue; let l = m.get(k); if (!l) m.set(k, l = []); l.push(i); }
    return [...m].map(([name, l]) => { const t = total(X, l, y - 6, y), all = total(X, l, -1e9, y), pre = total(X, l, -1e9, y - 7); return { name, cost: t.cost, roas: r100(t.trev, t.cost), ctr: r100(t.clk, t.imp), ctr0: r100(pre.clk, pre.imp), days: all.days, join: t.join, fp: t.fp, jcpa: per(t.cost, t.join) }; })
      .filter(x => x.cost > 0).sort((a, b) => b.cost - a.cost);
  }

  // 행의 모든 지표 합계 (화면의 '전체 지표' 표). span: 어제 · 최근 7일 · 직전 7일 · 이번 주 · 누적
  const SPANS = [['d1', '어제'], ['d7', '최근 7일'], ['p7', '직전 7일'], ['wk', '이번 주'], ['all', '누적']];
  const spanOf = (T, k) => ({ d1: [T.y, T.y], p7: [T.y - 13, T.y - 7], wk: [T.mon, T.y], all: [-1e9, T.y] })[k] || [T.y - 6, T.y];
  function sums(T, idx, k) {
    const { ds } = T.X, [a, b] = spanOf(T, k), o = {}; for (const m of C.BASE) o[m] = 0;
    for (const i of idx) { const n = ds.dn[ds.f.d[i]]; if (n >= a && n <= b) for (const m of C.BASE) if (ds.f[m]) o[m] += ds.f[m][i]; }
    return o;
  }

  // 고른 기간의 일자별 실적 (로우에 있는 날만, 이른 날부터). set = 시트에 적힌 그날 세팅
  function daily(T, idx, k) {
    const { ds } = T.X, [a, b] = spanOf(T, k), by = new Map();
    for (const i of idx) { const n = ds.dn[ds.f.d[i]]; if (n < a || n > b) continue; let o = by.get(n); if (!o) { by.set(n, o = {}); for (const m of C.BASE) o[m] = 0; } for (const m of C.BASE) if (ds.f[m]) o[m] += ds.f[m][i]; }
    return [...by].sort((x, y) => x[0] - y[0]).map(([n, o]) => ({ n, o }));
  }

  // 미디어믹스의 타겟팅 → 시트 행. mix = {rows: [{src, media, product, pno, camp, grp, text, opt, from, to}], names: [{grp, text}]} (media_mix.py)
  // 가까운 순서: 같은 기획전 · 지면의 같은 그룹 → 같은 기획전 · 지면(적힌 타겟이 하나일 때) → 같은 이름 그룹(다른 기획전) → 타겟네임리스트 → 같은 기획전 · 지면에 여러 개면 모두
  const gkey = v => sq(v).toLowerCase(), gbase = v => gkey(v).replace(/_\d+$/, '');
  function targeting(rows, mix, apply) {
    const L = ((mix && mix.rows) || []).map(x => { const m = mediaOf(x.media); return { ...x, m, p: m ? productOf(m, x.product) : null, s: srcOf(x.src), no: pnoOf(x.pno), t: tgOf(x.grp), a: C.dnum(x.from), b: C.dnum(x.to) }; }).filter(x => x.m);
    const near = x => (x.a <= apply && apply <= x.b ? 0 : x.a > apply ? 1000 + x.a - apply : apply - x.b), pick = l => l.filter(x => x.text).sort((x, y) => near(x) - near(y))[0];
    for (const r of rows) {
      r.tgt = null; if (!r.scope) continue;
      const g = gkey(r.grp), gb = gbase(r.grp), t = tgOf(r.grp), same = L.filter(x => r.pno && x.no === r.pno && x.m === r.media && x.s === r.src && (x.p === r.product || r.media === IG));
      const byName = l => (g ? pick(l.filter(x => gkey(x.grp) === g)) || pick(l.filter(x => gbase(x.grp) === gb)) : null);
      const fit = same.filter(q => q.text && (!q.t || !t || q.t === t)), top = pick(fit), many = top ? [...new Set(fit.filter(q => near(q) === near(top)).map(q => q.text))] : [];
      let x = byName(same) || (many.length === 1 ? top : null), how = '미디어믹스';
      if (!x) { x = byName(L.filter(q => q.m === r.media)) || byName(L.filter(q => (q.m === IG) === (r.media === IG))); how = '미디어믹스 · 같은 이름 그룹'; }
      if (x) r.tgt = { text: x.text, opt: x.opt || '', how, week: `${md(x.a)}~${md(x.b)}` };
      else if (g && r.media !== IG) {
        const n = (mix && mix.names) || [], l = n.filter(q => gkey(q.grp) === g), k = [...new Set((l.length ? l : n.filter(q => gbase(q.grp) === gb)).map(q => q.text))];
        if (k.length) r.tgt = { text: k.join(' 또는 '), opt: '', how: '타겟네임리스트', week: '' };
      }
      if (!r.tgt && top) r.tgt = { text: many.join(' 또는 '), opt: top.opt || '', how: '미디어믹스 · 이 기획전의 타겟 여러 개', week: `${md(top.a)}~${md(top.b)}` };
    }
    return rows.filter(r => r.tgt).length;
  }

  // 드릴다운의 최적화 · 타겟팅 단계: 로우 행마다 미디어믹스 행을 찾아 값을 붙인다 → {opt: {vals, f}, tgt: {vals, f}, hit}
  // 매체 · 상품 · 기획전번호가 같은 행 가운데 비용출처 → 타겟 표기(ADID/관심사) → 그룹 · 캠페인 이름 → 집행 기간 순으로 좁힌다. 그래도 값이 여럿이면 '또는'으로 함께 적는다
  // 로우 날짜가 믹스 기간 밖이면 MIX_GAP 일 안의 가장 가까운 기간을 쓴다. 번호가 없는 행은 이름이 맞을 때만 잇는다
  const MIX_NONE = '(미디어믹스에 없음)', MIX_BLANK = '(미디어믹스에 안 적힘)', MIX_GAP = 60;
  function mixDims(ds, mix) {
    const D = k => ds.dims[k] || [''], at = (k, i) => (ds.dims[k] ? ds.f[k][i] : 0), put = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
    const by = new Map(), loose = new Map();
    for (const x of (mix && mix.rows) || []) {
      const m = mediaOf(x.media); if (!m || !x.from || !x.to) continue;
      const o = { opt: x.opt || '', tgt: x.text || '', m, p: productOf(m, x.product), s: srcOf(x.src), no: pnoOf(x.pno), t: tgOf(x.grp), g: igCore(x.grp), c: igCore(x.camp), tag: igTag({ sub: x.camp, grp: x.grp }), a: C.dnum(x.from), b: C.dnum(x.to) };
      put(by, `${m}|${o.no}`, o); put(loose, m, o);
    }
    const mdv = D('md').map(mediaOf), prv = D('pr'), srcv = D('src').map(srcOf), pnov = D('pno').map(pnoOf);
    // 한 묶음(이름이 모두 같은 로우)의 후보 — 날짜는 아직 보지 않는다
    function cands(i) {
      const m = mdv[at('md', i)], nm = ['afn', 'sub', 'camp'].map(k => D(k)[at(k, i)] || ''), s = srcv[at('src', i)]; if (!s) return [];
      const p = productOf(m, prv[at('pr', i)]) || productOf(m, D('md')[at('md', i)]) || (m === IG ? productOf(m, nm.join(' ')) : null); if (!p && m !== IG) return [];
      const no = pnov[at('pno', i)] || ((/(?:^|\D)(1\d{5})(?!\d)/.exec([...nm, D('bp')[at('bp', i)]].join('|')) || [])[1] || ''), tg = nm.map(tgOf).find(Boolean) || '';
      const all = sq(nm.join('|')).toLowerCase().replace(/[_\-·]/g, ''), tagAll = igSame(all), len = g => (g.length > 1 && all.includes(g) ? g.length : 0);
      const fit = l => l.filter(x => (m === IG || x.p === p) && (!x.t || !tg || x.t === tg));
      let l = no ? fit(by.get(`${m}|${no}`) || []) : [];
      const same = l.filter(x => x.s === s); l = same.length ? same : l.filter(x => x.s === 'e영업' || x.s === '브랜드비용');      // 시트는 e영업인데 로우가 거래액확대로 적힌 경우만 비용출처가 달라도 잇는다
      if (!l.length) l = fit(loose.get(m) || []).filter(x => x.s === s && (!no || !x.no) && Math.max(len(x.g), len(x.c)) >= 4);
      return l.map(x => ({ x, n: len(x.g) * 2 + len(x.c) + (x.tag.length > 1 && tagAll.includes(x.tag) ? 3 : 0) + (m === IG && p && x.p === p ? 0.5 : 0) }));
    }
    const near = (x, n) => (n < x.a ? x.a - n + 0.5 : n > x.b ? n - x.b : 0);      // 거리가 같으면 앞선 기간
    function pick(l, n, k) {
      l = l.filter(o => near(o.x, n) <= MIX_GAP); if (!l.length) return MIX_NONE;
      const top = Math.max(...l.map(o => o.n)); l = l.filter(o => o.n === top && o.x[k]);      // 그룹을 먼저 정한다. 빈칸이라고 옆 그룹의 값을 쓰지 않는다
      if (!l.length) return MIX_BLANK;
      const d = Math.min(...l.map(o => near(o.x, n)));
      return [...new Set(l.filter(o => near(o.x, n) === d).map(o => o.x[k]))].sort().join(' 또는 ');
    }
    const mk = () => { const vals = [MIX_NONE], ix = new Map([[MIX_NONE, 0]]); return { vals, f: new Int32Array(ds.n), id: v => { let j = ix.get(v); if (j === undefined) { ix.set(v, j = vals.length); vals.push(v); } return j; } }; };
    const opt = mk(), tgt = mk(), hit = new Uint8Array(ds.n), memo = new Map(), keys = ['md', 'pr', 'src', 'pno', 'sub', 'camp', 'afn', 'bp'].filter(k => ds.dims[k]);
    if (by.size) for (let i = 0; i < ds.n; i++) {
      if (!mdv[at('md', i)]) continue;
      let k = ''; for (const q of keys) k += ds.f[q][i] + '|';
      let g = memo.get(k); if (!g) memo.set(k, g = { l: cands(i), d: new Map() });
      if (!g.l.length) continue;
      const n = ds.dn[ds.f.d[i]]; let r = g.d.get(n); if (!r) g.d.set(n, r = [opt.id(pick(g.l, n, 'opt')), tgt.id(pick(g.l, n, 'tgt'))]);
      opt.f[i] = r[0]; tgt.f[i] = r[1]; hit[i] = r[0] || r[1] ? 1 : 0;
    }
    return { opt: { vals: opt.vals, f: opt.f }, tgt: { vals: tgt.vals, f: tgt.f }, hit };
  }

  // 톡채널검색 첫구매에 하루 드는 돈: 시트에 행이 있으면 세팅 금액, 없으면 최근 7일 평균
  function channelSearch(X, sheet, y, apply) {
    const l = X.chs || [], rs = sheet.rows.filter(r => !r.scope && r.media === '카카오' && !['e영업', '브랜드비용'].includes(r.src) && /채널검색/.test(sq([r.product, r.sub, r.grp].join(' '))));
    const avg = total(X, l, y - 6, y).cost / 7, on = n => (rs.length ? sum(rs, r => (isOff(r.status) ? 0 : planOn(sheet, r, n))) : avg);
    return { l, on, day: on(apply), cost: (a, b) => total(X, l, a, b).cost };
  }
  // ── 요일별 배분 ─────────────────────────────────────────────────────
  // Claude 나 담당자가 정한 '하루 평균 금액'을 매체별 요일 가중치로 나눈다. 가중치 배열은 [월 … 일], 합 100
  const WEEKS = 8, WSRC = ['거래액확대', '신규고객확대', '신규고객확대-실적구분'], wdOf = n => (C.dow(n) + 6) % 7;
  // 로우로 계산하지 못한 매체에만 쓰는 값
  const WEIGHTS = { 카카오: [12.00, 13.94, 15.22, 14.48, 14.20, 13.41, 16.76], 네이버: [11.23, 14.45, 14.05, 13.03, 13.46, 15.52, 18.25], 인스타그램: [14.08, 10.92, 12.49, 15.09, 15.71, 13.70, 18.01] };
  // rows = [{n, media, cost, rev}] → 가중치 = √(광고비 비중 × ROAS 비중). start 가 있는 주의 월요일 앞 WEEKS 주(월~일이 다 찬 주만, last = 로우 마지막 날)
  function weightsOf(rows, start, last = Infinity, first = -Infinity) {
    let to = start - wdOf(start) - 1; while (to > last) to -= 7;
    let from = to - 7 * WEEKS + 1; while (from < first && from < to) from += 7;      // 앞뒤로 덜 찬 주는 뺀다
    const acc = {}, out = { ...WEIGHTS }, real = [];
    for (const r of rows) if (r.n >= from && r.n <= to) { const a = acc[r.media] || (acc[r.media] = Array.from({ length: 7 }, () => [0, 0])), c = a[wdOf(r.n)]; c[0] += r.cost; c[1] += r.rev; }
    for (const [m, a] of Object.entries(acc)) {
      if (a.some(([c, v]) => c <= 0 || v <= 0)) continue;                 // 빈 요일이 있으면 기본값
      const tc = sum(a, x => x[0]), ro = a.map(([c, v]) => v / c), rs = sum(ro, x => x), w = a.map(([c], i) => Math.sqrt(c / tc * (ro[i] / rs))), s = sum(w, x => x);
      out[m] = w.map(x => x / s * 100); real.push(m);
    }
    return { w: out, from, to, real };
  }
  function dayWeights(X, start) {
    const { ds } = X, at = (k, i) => (ds.dims[k] ? ds.dims[k][ds.f[k][i]] : ''), md0 = (ds.dims.md || ['']).map(mediaOf), ok = (ds.dims.src || ['']).map(v => WSRC.includes(C.normCost(v))), rows = [];
    for (let i = 0; i < ds.n; i++) { const m = ds.dims.md ? md0[ds.f.md[i]] : null; if (!m || !ds.dims.src || !ok[ds.f.src[i]] || (ds.f.cost[i] < 0 && !(ds.f.imp[i] > 0) && !(ds.f.clk[i] > 0))) continue; rows.push({ n: ds.dn[ds.f.d[i]], media: m, cost: ds.f.cost[i], rev: ds.f.trev[i] }); }
    return weightsOf(rows, start, ds.dn.length ? Math.max(...Array.from(ds.dn)) : Infinity, ds.dn.length ? Math.min(...Array.from(ds.dn)) : -Infinity);
  }
  const TOL = 1000;      // 한도와 견줄 때 봐주는 끝수(원). 조정 단위(만원)와 별개다
  // 정해진 돈을 나눈다: 만원 단위로 내림하고 많이 깎인 날부터 만원씩. 합계는 total 을 넘지 않는다. w = 날마다의 비중
  // 하루에 만원도 안 돌아가는 돈이면 꺼지는 날이 없게 1천원 단위로 나눈다
  function splitTotal(total, w, u = DEF.unit) {
    if (total < u * w.length) u = Math.min(u, 1000);
    if (total < u) return w.map(() => 0);
    const s = sum(w, x => x), ex = w.map(x => total * x / s), out = ex.map(x => Math.floor(x / u) * u);
    w.map((_, i) => i).sort((a, b) => (out[a] - ex[a]) - (out[b] - ex[b])).slice(0, Math.floor((total - sum(out, x => x)) / u)).forEach(i => { out[i] += u; });
    return out;
  }
  // 기획전의 남은 돈에서 새 지면 몫을 뺀 나머지를 기존 행에 Claude 금액 비율로 나눈다. 모자라면 null
  function splitEvent(left, budgets, add) { const rest = left - add, s = sum(Object.values(budgets), x => x); return rest < 0 ? null : Object.fromEntries(Object.entries(budgets).map(([k, b]) => [k, s ? rest * b / s : 0])); }
  // 하루 평균을 나눈다: 합계는 평균 × 일수를 만원 단위로 내린 값(넘지 않는다)
  function splitAvg(avg, w, min = DEF.min, u = DEF.unit) {
    const n = w.length; if (avg <= 0 || n < 2) return w.map(() => Math.max(0, avg)); if (avg <= min) return w.map(() => avg);
    const mean = sum(w, x => x) / n, ex = w.map(x => avg * x / mean), out = ex.map(x => Math.max(min, Math.floor(x / u + 1e-9) * u)), at = w.map((_, i) => i);
    // 많이 깎인 날부터 한 단위씩 더하고, 최소 금액 때문에 넘친 만큼은 제 몫보다 많이 받은 날부터 뺀다
    for (let d = Math.floor(avg * n / u + 1e-9) * u - sum(out, x => x); Math.abs(d) >= u;) { const t = d > 0 ? u : -u, on = at.filter(i => out[i] + t >= min); if (!on.length) break; const k = on.reduce((a, i) => ((ex[i] - out[i]) * t > (ex[a] - out[a]) * t ? i : a)); out[k] += t; d -= t; }
    return out;
  }
  // 시트에 적힌 날짜별 금액이 요일 배분으로 생긴 것인지 (이 화면에서 나눠 붙여넣은 금액을 '날짜별로 정한 금액'으로 오해하지 않게)
  const near = (v, x) => Math.abs(v - x) <= Math.max(3000, x * 0.04);
  // 만원 단위로 나눈 금액은 끝수 차이가 커서 비율로는 못 알아본다: 비중이 큰 날이 더 작지 않고, 모든 날이 한 비율에서 만원 안쪽으로만 벗어나는지 본다
  function stepShaped(l, w, min, least = 2) {
    const u = 10000; if (l.length < least || l.some(v => !v || v % u) || l.some((a, i) => l.some((b, j) => w[i] > w[j] && a < b))) return false;
    const on = l.map((_, i) => i).filter(i => l[i] !== min), lo = Math.max(...on.map(i => (l[i] - u) / w[i])), hi = Math.min(...on.map(i => (l[i] + u) / w[i])); return on.length > 0 && lo < hi && l.every((v, i) => v !== min || lo * w[i] < min + u);
  }
  function weekShaped(l, w, min) { if (l.length < 2 || l.some(v => !v) || l.every(v => v === l[0])) return false; if (stepShaped(l, w, min)) return true; const k = sum(l, x => x) / sum(w, x => x); return l.every((v, i) => near(v, k * w[i]) || (v === min && k * w[i] < min)); }
  function likeWeek(sheet, r, i, a, b) { if (a === b) return true; const w = sheet.w && sheet.w[r.media]; return !!w && r.src !== '신규고객확대' && a > 0 && b > 0 && (near(b, a * w[wdOf(sheet.days[i])] / w[wdOf(sheet.days[i - 1])]) || (() => { const on = sheet.days.map((_, j) => j).filter(j => j >= i - 1 && r.plan[j] > 0); return stepShaped(on.map(j => r.plan[j]), on.map(j => w[wdOf(sheet.days[j])]), r.fixed ? 0 : DEF.min, 3); })()); }
  // L+DAY 행사: 첫날 35.1 / 중간 하루 43.6 / 마지막날 21.3. 시트에서 행사 날짜(2~5일)를 알 수 있을 때만
  const isLday = r => /L\+DAY|엘데이/i.test(sq([r.sub, r.grp, r.name].join(' ')));
  function eventW(T, r) { const on = T.sheet.days.filter((_, i) => r.plan[i] > 0), a = on[0], b = on[on.length - 1]; return on.length >= 2 && on.length <= 5 && b - a + 1 === on.length ? n => (n < a || n > b ? 0 : n === a ? 35.1 : n === b ? 21.3 : 43.6) : null; }
  // ── 월이 바뀌는 기간: 구간(달)마다 하루 평균과 한도를 따로 본다 ──
  const segT = (T, s) => ({ ...T, apply: s.from, to: s.to }), segName = s => (s.span > 1 ? `${md(s.from)}~${md(s.to)}` : md(s.from));
  const segMean = (T, s, l) => sum(l.filter((_, i) => T.sheet.days[i] >= s.from && T.sheet.days[i] <= s.to), x => x) / s.span;
  // 그 구간의 합계에 드는 행(그 달 한도에서 이미 뗀 예정 행과 총액 고정 행 제외)
  const segRows = (T, s, media) => T.scope.filter(r => media.includes(r.media) && !r.fixed && s.row(r).state !== 'wait');
  // 구간 하루 평균 → {날짜: 금액}. 마지막 구간은 그 주 끝까지 채운다
  function segDays(T, s, r, v) { const l = spread(segT(T, s), r, v), z = s === T.segs[T.segs.length - 1] ? T.end : s.to; return Object.fromEntries(T.sheet.days.map((n, i) => [n, l[i]]).filter(([n]) => n >= s.from && n <= z).map(([n, x]) => [C.iso(n), x])); }
  // 참고안의 날짜별 금액
  function refDays(T, r) {
    const one = q => (q.ref === q.cur ? daysOf(T, r, r.cur) : spread(T, r, q.ref)); if (T.segs.length < 2 || r.fixed) return one(r);
    const d = Object.assign({}, ...T.segs.map(s => { const q = s.row(r); return segDays(T, s, r, q.ref === q.cur ? r.cur : q.ref); })); return daysOf(T, r, r.cur, d);
  }
  // 하루 평균 v → 날짜별 금액 (시트의 날짜 칸 순서)
  function spread(T, r, v) {
    const l = daysOf(T, r, v), days = T.sheet.days, put = (on, a) => { const m = new Map(on.map((n, i) => [n, a[i]])); return days.map((n, i) => (m.has(n) ? m.get(n) : l[i])); };
    if (!(v > 0) || r.state === 'wait' || r.state === 'done') return l;
    if (v === r.cur && r.state === 'run' && (r.dated || r.shaped)) return l;
    const ev = r.lday ? eventW(T, r) : null, per = days.filter(n => n >= T.apply && n <= T.to);
    if (ev && r.state === 'run') { const on = per.filter(n => ev(n) > 0), z = days.map((n, i) => (n < T.apply ? l[i] : r.plan[i] > 0 ? v : 0)); if (!on.length) return z; const m = new Map(splitAvg(v, on.map(ev), T.P.min, T.P.unit).map((x, i) => [on[i], x])); return days.map((n, i) => (m.has(n) ? m.get(n) : z[i])); }
    if (r.dated) return days.map((n, i) => (n < T.apply ? l[i] : r.plan[i] > 0 ? v : 0));
    if (r.lday) return l;
    const w = n => T.W.w[r.media][wdOf(n)];
    if (r.fixed) { const on = days.filter(n => n >= T.apply && n <= lastDay(T, r)); return on.length < 2 ? l : put(on, splitTotal(v * on.length, on.map(w), T.P.unit)); }
    return r.src !== '거래액확대' || !r.hasData ? l.map((x, i) => (days[i] >= T.apply && days[i] <= T.to ? v : x)) : put(per, splitAvg(v, per.map(w), T.P.min, T.P.unit));
  }
  // 총액 고정 기획전: 새 지면 몫 · 날짜별로 정한 행을 먼저 빼고 남은 돈을 Claude 금액 비율로 → 행마다 요일별로. {행id: 날짜별 금액}
  function capSplit(T, ans, st) {
    const out = new Map(); if (!ans) return out;
    for (const c of T.caps) if (c.total && !POOL.includes(c.src)) {
      const a = r => ans.rows.get(r.id), free = c.rows.filter(r => a(r) && a(r).budget > 0 && !a(r).days && !r.dated && !r.lday && (r.state === 'run' || r.state === 'off')); if (!free.length) continue;
      const add = sum(ans.ideas.filter(x => !x.id && x.budget > 0 && `${x.src}|${x.pno}` === c.key && (st['i' + x.i] || {}).s !== 'hold'), x => { const v = (st['i' + x.i] || {}).v; return (v != null ? v : x.budget) * c.left; });
      const set = sum(c.rows.filter(r => !free.includes(r) && r.state !== 'done'), r => { const q = a(r); return sum((q ? (q.days ? daysOf(T, r, q.budget, q.days) : spread(T, r, q.budget)) : daysOf(T, r, r.cur)).filter((_, i) => T.sheet.days[i] >= T.apply), x => x); });
      const on = r => T.sheet.days.filter(n => n >= T.apply && n <= lastDay(T, r)), z = splitEvent(c.rest - set, Object.fromEntries(free.map(r => [r.id, a(r).budget * on(r).length])), add); if (!z || c.rest - set - add < T.P.unit) continue;      // 돈이 모자라면 나누지 않고 Claude 금액 그대로 두고 경고한다
      for (const r of free) { const d = on(r), v = splitTotal(z[r.id], d.map(n => T.W.w[r.media][wdOf(n)]), T.P.unit); out.set(r.id, T.sheet.days.map((n, i) => (n < T.apply ? r.plan[i] : d.includes(n) ? v[d.indexOf(n)] : 0))); }
    }
    return out;
  }
  // 시작일 예상 지출 = 기존 설정 × 그 시각까지의 소진 비중 + 새 설정 × 나머지
  const expectToday = (a, b, share) => a * share + b * (1 - share);
  // 날짜별 합계(거래액확대 + 신규고객확대, 총액 고정 · 예정 행 제외)와 시작일 예상 지출
  function periodSum(T, ck, p, hour, s = T.segs[0]) {
    const rs = segRows(T, s, p.media), add = sum(ck.adds.filter(x => p.media.includes(x.media) && POOL.includes(x.src)), x => x.v), i0 = T.sheet.days.indexOf(T.apply);
    const days = T.sheet.days.map((n, i) => ({ n, v: sum(rs, r => ck.days.get(r.id)[i]) + add })).filter(x => x.n >= s.from && x.n <= s.to), old = sum(rs, r => (r.offAny ? 0 : ck.plan.get(r.id)[i0]));
    return { days, used: sum(days, x => x.v), limit: p.avail == null ? null : p.avail * s.span, first: hour == null || s.i ? null : expectToday(old, days[0].v, shareAt(hour)) };
  }
  // 날짜 칸 하나를 고치면 나머지 날도 지금 보이는 금액으로 굳힌다
  const freeze = (T, ck, id) => Object.fromEntries(T.sheet.days.map((n, i) => [n, ck.days.get(id)[i]]).filter(([n]) => n >= T.apply && n <= T.to).map(([n, v]) => [C.iso(n), v]));

  // 세팅 금액이 그날 바뀌었는지: 시트에서 전날과 금액이 다르거나, 이 화면에서 저장한 조정 이력이 있는 날
  function changedOn(sheet, r, n, logs) {
    const i = sheet.days.indexOf(n); if (i < 0) return false;
    if (i > 0 && !likeWeek(sheet, r, i, planOn(sheet, r, sheet.days[i - 1]), planOn(sheet, r, n))) return true;
    return (logs || []).some(d => d.date === C.iso(n) && (d.items || []).some(x => x.key === r.key && x.status === 'ok'));
  }

  // ── 하루치 계산 묶음 ────────────────────────────────────────────────
  // opt = {apply: 'YYYY-MM-DD', to: 여러 날을 한 번에 정할 때 마지막 날, today: {date, hour, text} 태블로 당일 실적, budget: {매체: 이번 주 예산} (화면은 쓰지 않음 — 월 목표로 자동 계산), params, logs: 지난 확정 이력,
  //        mode: 'budget'|'eff', target: {spend, rev} 포탈 월 목표, targetSns: SNS 월 목표, share: 카카오 몫(%), withE: 목표에 e영업 · 브랜드비용 포함, goal: {roas(%), jcpa(원), SNS: {roas, jcpa}}}
  function build(sheet, X, opt = {}) {
    const P = { ...DEF, ...(opt.params || {}) }, dl = X.ds.dates.length ? X.ds.dn[X.ds.dates.length - 1] : -1;
    const lastN = Math.max(dl, ...Array.from(X.ds.dn));
    const mon = sheet.days[0], end = sheet.days[sheet.days.length - 1];
    const apply = Math.min(end, Math.max(mon, opt.apply ? C.dnum(opt.apply) : lastN + 1));
    const remain = end - apply + 1, y = Math.min(lastN, apply - 1);
    const mEnd = monthEnd(apply), to = Math.min(end, opt.next ? end : mEnd, Math.max(apply, opt.to ? C.dnum(opt.to) : apply)), D = lastN + 1;      // D = 로우가 아직 없는 첫날 = '오늘'
    const gap = []; for (let n = Math.max(mon, lastN + 1); n < apply; n++) gap.push(n);   // 로우가 아직 없는 날 = 세팅대로 쓴 것으로 본다
    const rows = sheet.rows, scope = rows.filter(r => r.scope);
    for (const r of rows) r.fixed = r.total != null || r.src === 'e영업' || r.src === '브랜드비용';
    link(X, rows); const igUsed = linkIg(X, rows); X = asSheet(X, rows); const W = dayWeights(X, apply); sheet.w = W.w; const chs = channelSearch(X, sheet, y, apply); const tgtN = targeting(rows, opt.mix, apply);
    for (const r of scope) {
      const i0 = sheet.days.indexOf(apply); r.exact = !r.set.slice(0, sheet.days.indexOf(opt.from ? C.dnum(opt.from) : apply) + 1).some(v => money(v) > 0);      // 아직 시작하지 않은 행은 시트에 적힌 날짜만 집행한다
      const plan = sheet.days.map(n => planOn(sheet, r, n));
      r.plan = plan; r.cur = plan[i0] || 0;
      const later = plan.slice(i0).filter(v => v > 0).length, off = isOff(r.status) || isOff(r.set[i0]);
      r.state = off ? 'off' : r.cur > 0 ? 'run' : later ? 'wait' : r.fixed && plan.some(v => v > 0) ? 'done' : 'off';
      // 언제부터 꺼져 있었는지: y 까지 이어진 OFF 의 첫날. 상태만 OFF 이고 날짜 칸에는 금액이 그대로면 알 수 없다(offAny)
      const iy = sheet.days.indexOf(y); let j0 = iy; while (j0 > 0 && !plan[j0] && !plan[j0 - 1]) j0--;
      r.offN = r.state === 'off' && iy >= 0 && !plan[iy] ? sheet.days[j0] : null; r.offAny = r.state === 'off' && r.cur > 0;
      if (off) r.cur = 0;
      // shaped = 요일별로 나눠 적힌 행(현재 금액은 하루 평균으로 본다), dated = 날짜별 금액이나 종료일이 정해진 행
      const ahead = sheet.days.map((n, i) => [n, plan[i]]).filter(([n]) => n >= apply), av = ahead.map(x => x[1]); r.lday = isLday(r);
      r.shaped = r.state === 'run' && r.src !== '신규고객확대' && weekShaped(av, ahead.map(([n]) => W.w[r.media][wdOf(n)]), r.fixed ? 0 : P.min);
      r.dated = r.state === 'run' && !r.shaped && av.some(v => v !== av[0]);
      if (r.shaped) { const p = ahead.filter(([n]) => n <= to); r.cur = Math.round(sum(p, x => x[1]) / p.length / 1000) * 1000; }
      r.chg = null; for (let j = 1; j <= i0; j++) if (apply - sheet.days[j] < 3 && !r.fixed && !likeWeek(sheet, r, j, plan[j - 1], plan[j]) && plan[j - 1] > 0 && plan[j] > 0) r.chg = { n: sheet.days[j], from: plan[j - 1], to: plan[j] };
      r.left = later; r.endN = later ? sheet.days[plan.reduce((a, v, i) => (v > 0 ? i : a), 0)] : null;
      r.setY = y >= mon ? planOn(sheet, r, y) : 0;
      r.t1 = total(X, r.idx, y, y); r.t7 = total(X, r.idx, y - 6, y); r.p7 = total(X, r.idx, y - 13, y - 7); r.all = total(X, r.idx, -1e9, y); r.hasData = r.all.cost > 0;
      r.k1 = kpi(r.t1); r.wk = total(X, r.idx, mon, y); r.kw = kpi(r.wk); r.k7 = kpi(r.t7); r.kp = kpi(r.p7); r.ka = kpi(r.all);
      // 실적을 가를 수 없는 행끼리는 합친 소진을 합친 세팅과 견준다 (한 행의 세팅과 견주면 늘 과소진으로 보인다)
      const mates = matesOf(scope, r); r.mates = mates.length > 1 ? mates : null;
      r.mixY = r.mates ? { cost: total(X, [...new Set(mates.flatMap(q => q.idx))], y, y).cost, set: y >= mon ? sum(mates, q => planOn(sheet, q, y)) : 0 } : null;
      if (r.mates) { const etc = new Set(mates.filter(q => q !== r).flatMap(q => q.idx)); r.mixY.names = creatives(X, r.idx.filter(i => etc.has(i)), y).map(x => x.name); }
      r.burn = r.mixY ? (r.mixY.set > 0 ? r.mixY.cost / r.mixY.set * 100 : null) : r.setY > 0 ? r.t1.cost / r.setY * 100 : null;
      // 설정을 바꾼 날은 하루치 세팅과 견줄 수 없어 소진율을 계산하지 않는다
      r.burnX = (r.mates || [r]).some(q => changedOn(sheet, q, y, opt.logs)); if (r.burnX) r.burn = null;
      r.ads = creatives(X, r.idx, y);
      r.sig = signals(X, r, y);
      const nm = new Map(); for (const i of r.idx) { const s = X.lab.sub[X.at('sub', i)]; if (s) nm.set(s, (nm.get(s) || 0) + X.ds.f.cost[i]); }
      r.name = r.sub || ([...nm].sort((a, b) => b[1] - a[1])[0] || [''])[0] || core(r.grp);
      r.started = sheet.days.some((n, i) => n <= lastN && plan[i] > 0);
    }
    // 상품 × 비용출처 평균 (그 상품의 로우 전체, 최근 7일 · 28일)
    const avg = {};
    for (const [m, p] of PRODUCTS) for (const s of [...POOL, 'e영업']) { const l = collect(X, k => k[0] === m && k[1] === p && k[2] === s); avg[`${m}|${p}|${s}`] = { k7: kpi(total(X, l, y - 6, y)), k28: kpi(total(X, l, y - 27, y)) }; }
    for (const s of [...POOL, 'e영업']) { const l = collect(X, k => k[0] === IG && k[2] === s); avg[`${IG}||${s}`] = { k7: kpi(total(X, l, y - 6, y)), k28: kpi(total(X, l, y - 27, y)) }; }
    // 평소 소진율(이번 주 실제 소진 ÷ 세팅) — 세팅 금액을 예상 소진으로 바꿀 때 쓴다
    const burnF = {}; for (const m of MEDIA) { let a = 0, b = 0; for (const r of scope) if (r.media === m && r.idx.length && !r.shared) for (const n of sheet.days) if (n <= y && !changedOn(sheet, r, n, opt.logs)) { const v = planOn(sheet, r, n); if (v) { b += v; a += total(X, r.idx, n, n).cost; } } burnF[m] = b > 0 ? Math.min(1.2, Math.max(0.3, a / b)) : 1; }
    for (const r of scope) { const a = avgOf(avg, r.media, r.product, r.src), v = a && a.k28.roas != null ? a.k28.roas / 100 : null, w = v == null ? 0 : P.prior; r.rev = r.t7.cost + w > 0 ? (r.t7.trev + w * (v || 0)) / (r.t7.cost + w) : 0; r.now = null; }
    // 총결제 ÷ 순결제 (최근 28일). 순결제로 받은 월 목표 · 당일 거래액을 총결제로 바꿀 때 쓴다
    const rate28 = f => { const t = total(X, collect(X, k => f(k[0]) && POOL.includes(k[2])), y - 27, y); return t.nrev > 0 && t.trev > 0 ? t.trev / t.nrev : 1; }, conv = {}; for (const m of MEDIA) conv[m] = rate28(q => q === m); for (const g of GROUPS) conv[g.key] = rate28(q => g.media.includes(q)); conv.DA = rate28(q => MEDIA.includes(q));
    const toTotal = k => conv[k] || 1;
    let now = null, nowErr = '';
    if (opt.today && opt.today.text && C.dnum(opt.today.date) === D) { try { now = readToday(opt.today, X, scope, toTotal); } catch (e) { nowErr = e.message; } }
    // 당일 실적을 못 받은 행: 그 매체의 실적이 하나도 없거나, 로우와도 이어진 적이 없는 행. 0으로 보지 않는다
    for (const r of scope) r.noNow = !!now && !r.now && (!r.hasData || !scope.some(q => q.media === r.media && q.now));
    const F = { X, sheet, D, now, burnF };
    const used = (r, n) => (now && n === D ? dayEnd(F, r, planOn(sheet, r, n)).cost : planOn(sheet, r, n));      // 당일 실적이 있으면 세팅 대신 마감 예상
    // 총액이 정해진 묶음 = 비용출처 × 기획전번호. A열 값의 합이 그 기획전에 받은 총액
    const caps = new Map();
    for (const r of scope) if (r.fixed) {
      const k = `${r.src}|${r.pno || r.id}`; r.cap = k;
      let c = caps.get(k); if (!c) caps.set(k, c = { key: k, src: r.src, pno: r.pno, name: '', rows: [], total: 0, blank: 0 });
      c.rows.push(r); if (r.total == null) c.blank++; else c.total += r.total;
    }
    for (const c of caps.values()) {
      // 총예산은 A열(그 주)
      c.base = c.total;
      c.name = c.rows[0].name.replace(/\([^)]*\)$/, '');
      const l = POOL.includes(c.src) || !c.pno ? [...new Set(c.rows.flatMap(r => r.idx))] : [...new Set([...collect(X, k => k[2] === c.src && k[3] === c.pno), ...c.rows.flatMap(r => (r.via === 'pno' ? r.idx : []))])];
      c.spent = total(X, l, mon, Math.min(lastN, apply - 1)).cost + sum(gap, n => sum(c.rows, r => used(r, n)));
      c.rest = c.total - c.spent;
      c.left = Math.max(1, ...c.rows.map(r => r.left));
      for (const r of c.rows) if (!r.left) r.left = c.left;                 // 꺼 둔 행을 다시 켜면 묶음의 남은 날만큼 쓴다
    }
    // 매체별 쓸 수 있는 일예산
    const pools = {};
    for (const m of MEDIA) {
      const rs = scope.filter(r => r.media === m && POOL.includes(r.src));
      const b = opt.budget && opt.budget[m] > 0 ? opt.budget[m] : null;
      const spent0 = total(X, collect(X, k => k[0] === m && POOL.includes(k[2])), mon, Math.min(lastN, apply - 1)).cost + sum(gap, n => sum(rs, r => used(r, n)));
      const cs = m === '카카오' ? { spent: chs.cost(mon, Math.min(lastN, apply - 1)) + sum(gap, chs.on), day: chs.day } : { spent: 0, day: 0 };
      const spent = spent0 + cs.spent, seen = [...caps.values()].filter(c => POOL.includes(c.src));
      const held = sum(seen, c => { const mine = c.rows.filter(r => r.media === m), T = sum(mine, r => r.total); return T ? Math.max(0, c.rest) * T / (c.base || 1) : 0; });
      const wq = rs.filter(r => !r.fixed && r.state === 'wait'), waitTo = z => sum(wq, r => sum(r.plan.filter((_, i) => sheet.days[i] >= apply && sheet.days[i] <= z), v => v)), wait = waitTo(end);
      const inM = c => { const on = z => sum(c.rows, r => sum(r.plan.filter((_, i) => sheet.days[i] >= apply && sheet.days[i] <= z), v => v)), a = on(end); return (c.inM = a > 0 ? on(mEnd) / a : Math.min(1, (mEnd - apply + 1) / c.left)); }, heldM = mEnd >= end ? held : sum(seen, c => { const t = sum(c.rows.filter(r => r.media === m), r => r.total); return t ? Math.max(0, c.rest) * inM(c) * t / (c.base || 1) : 0; });      // 다음 달에 쓸 몫은 이 달 목표에서 빼지 않는다
      pools[m] = { media: m, budget: b, from: b == null ? '' : 'week', spent, held, wait, holdM: heldM + waitTo(mEnd), waitM: waitTo(mEnd), avail: b == null ? null : Math.max(0, Math.floor((b - spent - held - wait) / remain - cs.day)), cur: sum(rs.filter(r => !r.fixed && r.state === 'run'), r => r.cur) };
    }
    const months = {}; for (const g of GROUPS) months[g.key] = monthPlan(g, { X, apply, lastN, gap, scope, used, pools, y, caps: [...caps.values()], toTotal, chs }, opt);
    // 한도 = 합계를 맞출 단위. 월 목표는 포탈과 SNS 를 합친 금액 하나로 보고 매체 사이는 자유롭게 옮긴다. 주 예산을 직접 받은 매체만 따로
    const limits = [], onM = GROUPS.map(g => months[g.key]).filter(M => M.target), monthOf = m => GROUPS.some(g => g.media.includes(m) && months[g.key].target), curOf = l => sum(l, m => pools[m].cur);
    for (const m of MEDIA) if (pools[m].budget != null) limits.push({ key: m, media: [m], avail: pools[m].avail, cur: pools[m].cur });
    const pot = MEDIA.filter(m => pools[m].budget == null && monthOf(m)), day = onM.length ? Math.max(0, sum(onM, M => M.rest) / onM[0].remain - sum(onM, M => M.chsDay || 0)) : 0;
    if (pot.length) limits.push({ key: '전체', media: pot, avail: Math.floor(Math.max(0, day - sum(limits.filter(x => monthOf(x.key)), x => x.avail))), cur: curOf(pot), groups: onM.map(M => M.key) });
    // 예산 우선이면 담당자가 정한 하루 목표예산(opt.own)이 월 목표로 계산한 금액(calc)을 대신한다
    for (const p of limits) if (p.groups) { p.calc = p.avail; p.own = opt.mode !== 'eff' && opt.own > 0; if (p.own) p.avail = Math.round(opt.own); }
    for (const m of MEDIA) if (!limits.some(x => x.media.includes(m))) limits.push({ key: m, media: [m], avail: null, cur: pools[m].cur });
    const T = { W, limits, limitOf: m => limits.find(x => x.media.includes(m)), mode: opt.mode === 'eff' ? 'eff' : 'budget', months, month: months.포탈, igUsed, tgtN, goal: goalOf(opt, toTotal), toTotal, sheet, X, P, rows, scope, avg, caps: [...caps.values()], pools, mon, end, apply, to, nextM: mEnd < end && to <= mEnd ? mEnd + 1 : null, span: to - apply + 1, D, F, now, nowErr, remain, y, lastN, gap, chs, logs: opt.logs || [] };
    // 구간 = 한도가 같은 날들. 월이 바뀌는 기간이면 다음 달 날짜는 opt.next(다음 달 1일부터로 따로 계산한 T)의 한도를 쓴다
    const seg = (from, z, N) => ({ i: N === T ? 0 : 1, N, from, to: z, span: z - from + 1, m: +C.iso(from).slice(5, 7), limits: N.limits, key: p => (N === T ? p.key : `${p.key}@2`), row: N === T ? r => r : (b => r => b.get(r.id) || r)(new Map(N.scope.map(r => [r.id, r]))) });
    T.segs = to > mEnd ? [seg(apply, mEnd, T), seg(mEnd + 1, to, opt.next)] : [seg(apply, to, T)];
    for (const r of scope) r.judge = judge(T, r);
    reference(T);
    linkHist(T, opt.hist); T.linked = linkReport(T); T.alerts = alerts(T);
    return T;
  }

  // 효율 목표는 DA 전체(포탈 + SNS의 거래액확대 + 신규고객확대) 하나. 목표 ROAS 는 순결제(nroas)로 받고 비우면 목표 파일의 월 목표(순결제 거래액 ÷ 광고비)를 쓴다
  // roas = 최근 28일 비율로 총결제로 바꾼 값. set = 직접 넣은 목표
  function goalOf(opt, toTotal) {
    const g = opt.goal || {}, l = [opt.target, opt.targetSns].filter(t => t && t.spend > 0 && t.rev > 0), set = g.nroas > 0, nroas = set ? g.nroas : l.length ? sum(l, t => t.rev) / sum(l, t => t.spend) * 100 : null;
    return { jcpa: g.jcpa, nroas, roas: nroas ? nroas * toTotal('DA') : null, set };
  }
  const monthEnd = n => { const d = C.iso(n), y = +d.slice(0, 4), m = +d.slice(5, 7); return C.dnum(d.slice(0, 8) + '01') + C.monthDays(y, m) - 1; };
  // 목표 파일의 그 주 포탈 · SNS 목표 → 하루 평균. 주는 일요일과 월말에서 끊긴다. 없으면 null
  function weekTarget(tg, day) {
    const n = C.dnum(day), out = { by: {}, spend: 0 };
    for (const g of GROUPS) {
      const l = ((((tg || {}).weekly_media || {})[g.key] || {})[day.slice(0, 7)] || []).filter(r => r[1] > 0).map(r => [C.dnum(r[0]), r[1]]), w = l.find(([a]) => a <= n && n <= a + (7 - C.dow(a)) % 7);
      if (w) { out.from = w[0]; out.by[g.key] = w[1]; out.spend += w[1]; }
    }
    if (!out.spend) return null;
    out.to = Math.min(monthEnd(out.from), out.from + (7 - C.dow(out.from)) % 7); out.days = out.to - out.from + 1; out.day = out.spend / out.days;
    return out;
  }
  // 평일 공휴일(대체공휴일 · 근로자의 날 포함). 임시공휴일과 회사 휴무는 없으니 화면에서 마지막 날을 고친다
  const OFF = new Set(`2026-09-24 2026-09-25 2026-12-25 2027-01-01 2027-02-08 2027-02-09 2027-03-01 2027-05-03 2027-05-05 2027-05-13 2027-07-19 2027-08-16
    2027-09-14 2027-09-15 2027-09-16 2027-10-04 2027-10-11 2027-12-27 2028-01-26 2028-01-27 2028-01-28 2028-03-01
    2028-04-12 2028-05-01 2028-05-02 2028-05-05 2028-06-06 2028-07-17 2028-08-15 2028-10-02 2028-10-03 2028-10-04
    2028-10-05 2028-10-09 2028-12-25 2029-01-01 2029-02-12 2029-02-13 2029-02-14 2029-03-01 2029-05-01 2029-05-07
    2029-05-21 2029-06-06 2029-07-17 2029-08-15 2029-09-21 2029-09-24 2029-10-03 2029-10-09 2029-12-25 2030-01-01
    2030-02-04 2030-02-05 2030-03-01 2030-03-27 2030-05-01 2030-05-06 2030-05-09 2030-06-06 2030-06-12 2030-07-17
    2030-08-15 2030-09-11 2030-09-12 2030-09-13 2030-10-03 2030-10-09 2030-12-25`.split(/\s+/));
  const isWork = n => C.dow(n) > 0 && C.dow(n) < 6 && !OFF.has(C.iso(n));
  // 적용 마지막 날의 기본값: 그날 하루. 그 주의 마지막 출근일부터는 일요일까지. 월이 바뀌면 월말까지
  function defaultTo(n) { const sun = n + (7 - C.dow(n)) % 7; let left = false; for (let k = n + 1; k <= sun; k++) if (isWork(k)) left = true; return left ? n : sun; }
  // 월 목표 광고비 → 남은 날에 고르게. 이번 주 예산을 직접 넣은 매체는 그 금액을 쓰고, 나머지 매체가 월 목표의 남은 몫을 가진다
  function monthPlan(g, { X, apply, lastN, gap, scope, used, pools, y: yd, caps, toTotal, chs }, opt) {
    const d = C.iso(apply), y = +d.slice(0, 4), m = +d.slice(5, 7), start = C.dnum(d.slice(0, 8) + '01'), dim = C.monthDays(y, m), end = start + dim - 1, remain = end - apply + 1;
    const to = Math.min(lastN, apply - 1), port = g.key === '포탈', sel = s => total(X, port ? collect(X, k => g.media.includes(k[0]) && k[2] === s) : X.sns.get(s) || [], start, to), bySrc = {};
    const tgt = port ? opt.target : opt.targetSns, withE = port && opt.withE, mine = (s, n) => sum(scope.filter(r => r.src === s && g.media.includes(r.media)), r => used(r, n));
    for (const s of POOL) { bySrc[s] = sel(s); bySrc[s].cost += sum(gap.filter(n => n >= start), n => mine(s, n)); }
    const out = { key: g.key, ym: d.slice(0, 7), m, dim, remain, passed: dim - remain, bySrc, target: tgt && tgt.spend > 0 ? tgt.spend : null, targetRev: tgt && tgt.rev > 0 ? tgt.rev * toTotal(g.key) : null, full: X.ds.dn.length > 0 && X.ds.dn[0] <= start };
    out.spent = sum(POOL, s => bySrc[s].cost);
    if (port) { out.chs = chs.cost(start, to) + sum(gap.filter(n => n >= start), chs.on); out.chsDay = chs.day; out.spent += out.chs; }
    if (withE) for (const s of ['e영업', '브랜드비용']) out.spent += sel(s).cost + sum(gap.filter(n => n >= start), n => mine(s, n));
    if (!out.target) return out;
    const hold = sum(g.media, k => pools[k].holdM) + (withE ? sum(caps.filter(c => !POOL.includes(c.src) && c.rows.some(r => g.media.includes(r.media))), c => Math.max(0, c.rest) * (c.inM == null ? 1 : c.inM)) : 0);
    out.hold = hold; out.wait = sum(g.media, k => pools[k].waitM); out.burn = out.spent / out.target * 100; out.pace = out.passed / dim * 100;
    out.gap = out.target * out.passed / dim - out.spent;                 // + 부족(덜 씀) · − 초과(더 씀)
    out.rest = out.target - out.spent - hold; out.day = Math.max(0, out.rest / remain); out.even = out.target / dim;
    return out;
  }

  // ── 효율 우선: 월말 예상 ────────────────────────────────────────────
  // ROAS 는 DA 전체, 가입CPA 는 신규고객확대. 그룹의 예상 효율 = 최근 7일 실적에 상품 평균 10만원분을 섞은 값이 월말까지 이어진다고 본다
  const GOALS = [{ k: 'roas', name: 'DA 전체 ROAS', src: POOL, f: 'trev', rate: r => r.rev, goal: g => (g.roas > 0 ? g.roas / 100 : null), kpi: v => v * 100 },
    { k: 'jcpa', name: 'DA 전체 가입CPA', src: ['신규고객확대'], f: 'join', rate: r => r.rate, goal: g => (g.jcpa > 0 ? 1 / g.jcpa : null), kpi: v => (v > 0 ? 1 / v : null) }];
  // 상품 평균 — 인스타그램은 그 소재 형태의 로우가 없으면 인스타그램 전체 평균
  function avgOf(avg, media, product, src) { const a = avg[`${media}|${product}|${src}`]; return media === IG && !(a && a.k28.cost > 0) ? avg[`${IG}||${src}`] : a; }
  function avgRate(T, media, product, src) {
    const a = avgOf(T.avg, media, product, src); if (!a) return null;
    return src === '신규고객확대' ? (a.k28.jcpa ? 1 / a.k28.jcpa : a.k28.cost > 0 ? 0 : null) : a.k28.roas != null ? a.k28.roas / 100 : null;
  }
  const toKpi = (src, rate) => (rate == null ? null : src === '신규고객확대' ? (rate > 0 ? 1 / rate : null) : rate * 100);
  function expect(T) {
    for (const r of T.scope) {
      if (!POOL.includes(r.src)) { r.rate = null; continue; }
      const f = r.src === '신규고객확대' ? 'join' : 'trev', a = avgRate(T, r.media, r.product, r.src), w = a == null ? 0 : T.P.prior;
      r.rate = r.t7.cost + w > 0 ? (r.t7[f] + w * (a || 0)) / (r.t7.cost + w) : null;
    }
  }
  const groupsOn = T => GROUPS.filter(g => g.key === '포탈' || T.scope.some(r => g.media.includes(r.media)));
  // val(r) = 그룹의 하루 금액, add = 새로 켜는 것 [{media, product, src, v}] → DA 전체의 지금까지 · 월말 예상 · 목표
  function project(T, val, add = []) {
    const Ms = groupsOn(T).map(g => T.months[g.key]), n = T.month.remain;
    return GOALS.map(G => {
      const c0 = sum(Ms, M => sum(G.src, s => M.bySrc[s].cost)), g0 = sum(Ms, M => sum(G.src, s => M.bySrc[s][G.f])); let c = 0, g = 0;
      const put = (v, rate) => { if (v > 0 && rate != null) { c += v * n; g += v * n * rate; } };
      for (const r of T.scope) if (G.src.includes(r.src) && (r.state === 'run' || r.state === 'off') && !r.fixed) put(val(r), G.rate(r));
      for (const x of add) if (G.src.includes(x.src)) { const a = avgOf(T.avg, x.media, x.product, x.src); put(x.v, G.k === 'jcpa' ? avgRate(T, x.media, x.product, x.src) : a && a.k28.roas != null ? a.k28.roas / 100 : null); }
      const goal = G.goal(T.goal), rate = c0 + c > 0 ? (g0 + g) / (c0 + c) : null, kpi = v => (v == null ? null : G.kpi(v));
      return { k: G.k, name: G.name, goal: kpi(goal), now: kpi(c0 > 0 ? g0 / c0 : null), proj: kpi(rate), rate, goalRate: goal, ok: goal == null || rate == null ? null : rate >= goal * 0.999,
        need: goal == null || !c ? null : kpi(Math.max(0, (goal * (c0 + c) - g0) / c)), cost: c0 + c };
    });
  }
  // 목표에 못 미치면 효율이 낮은 그룹부터 줄이고(한 단계 → OFF) 높은 그룹을 한 단계 키운다. 여유가 있으면 목표를 지키는 만큼만 키운다
  function referenceEff(T) {
    const { P, scope } = T, adj = scope.filter(r => r.state === 'run' && !r.fixed), v = new Map(adj.map(r => [r.id, r.cur])), why = new Map();
    const val = r => (v.has(r.id) ? v.get(r.id) : 0), room = m => { const p = T.limitOf(m); return (p.avail == null ? p.cur : p.avail) - sum(adj.filter(r => p.media.includes(r.media)), val); };
    const u = P.unit, hi = r => Math.floor(r.cur * (1 + P.step / 100) / u) * u, lo = r => Math.max(P.min, Math.ceil(r.cur * (1 - P.step / 100) / u) * u);
    // ROAS 는 DA 전체로 재되, 줄이고 키우는 것은 거래액확대 행만 한다(신규고객확대는 가입CPA로)
    for (const G of GOALS) {
      const src = G.k === 'roas' ? '거래액확대' : '신규고객확대', goal = G.goal(T.goal), at = () => project(T, val).find(x => x.k === G.k); if (goal == null) continue;
      const rs = adj.filter(r => r.src === src && r.rate != null && r.all.days >= P.minDays && r.all.cost >= P.minCost).sort((a, b) => a.rate - b.rate);
      const ups = [...rs].reverse().filter(r => r.rate > goal && (r.burn == null || r.burn >= P.burn));
      const grow = keep => { for (const r of ups) { const t = Math.min(hi(r), val(r) + Math.floor(Math.max(0, room(r.media)) / u) * u); if (t <= val(r)) continue; const old = val(r); v.set(r.id, t); if (keep && !at().ok) { v.set(r.id, old); continue; } why.set(r.id, '예상 효율이 목표보다 높음'); } };
      if (at().ok) { grow(true); continue; }
      for (const cut of [lo, () => 0]) for (const r of rs) {
        if (at().ok) break; if (r.rate >= goal) continue;
        const t = cut(r); if (t < val(r)) { v.set(r.id, t); why.set(r.id, '예상 효율이 목표보다 낮음'); grow(false); }
      }
    }
    for (const p of T.limits) {                                          // 예산은 상한 — 넘으면 비율대로 줄인다
      const on = adj.filter(r => p.media.includes(r.media) && val(r) > 0); if (room(p.media[0]) < 0) { const f = fit(on.map(val), p.avail, P); on.forEach((r, i) => v.set(r.id, f.v[i])); }
    }
    for (const r of adj) { r.ref = val(r); r.why = why.get(r.id) || (r.all.days < P.minDays || r.all.cost < P.minCost ? '판단 보류(기간 · 금액 부족)' : ''); }
  }

  // 규칙으로 낸 참고안 — 판단은 Claude, 이 숫자는 비교 기준
  function reference(T) {
    const { P, scope, avg } = T;
    expect(T);
    for (const r of scope) {
      r.ref = r.cur; r.why = '';
      if (r.state !== 'run') continue;
      if (r.fixed) { r.why = '총액 안에서 속도만'; continue; }
      if (r.all.days < P.minDays || r.all.cost < P.minCost) { r.why = '판단 보류(기간 · 금액 부족)'; continue; }
      const a = avgOf(avg, r.media, r.product, r.src);
      const up = why => { if (r.burn != null && r.burn < P.burn) { r.why = `${why} · 소진율 낮아 유지`; return; } r.ref = r.cur * (1 + P.step / 100); r.why = why; };
      const dn = why => { r.ref = r.cur * (1 - P.step / 100); r.why = why; };
      if (r.src === '신규고객확대') {
        const j = r.k7.jcpa, f = r.k7.fcpa, bz = avg[`카카오|비즈보드|${r.src}`].k7.jcpa;
        if (r.product === '디스플레이' && j && bz && j >= bz * P.momentX) { r.ref = 0; r.why = '가입CPA가 비즈보드보다 크게 높음'; }
        else if (j != null && j <= P.jcpa && f != null && f <= P.fcpa) up('가입 · 첫구매CPA 기준 안');
        else if ((j == null || j > P.jcpa) && (f == null || f > P.fcpa)) dn('가입 · 첫구매CPA 기준 초과');
      } else {
        const m = a.k7.roas;
        if (!m) continue;
        const adj = (r.t7.trev + P.prior * m / 100) / (r.t7.cost + P.prior) * 100, x = adj / m;
        r.adj = adj;
        if (x < P.off && adj / T.toTotal(r.media) < P.offRoas) { r.ref = 0; r.why = `평균의 ${x.toFixed(1)}배`; }
        else if (x >= P.up) up(`평균의 ${x.toFixed(1)}배`);
        else if (x < P.down) dn(`평균의 ${x.toFixed(1)}배`);
      }
    }
    if (T.mode === 'eff') referenceEff(T);
    else for (const p of T.limits) {
      const rs = scope.filter(r => p.media.includes(r.media) && !r.fixed && r.state === 'run'), on = rs.filter(r => r.ref > 0);
      const f = fit(on.map(r => r.ref), p.avail == null ? p.cur : p.avail, P); on.forEach((r, i) => { r.ref = f.v[i]; });
    }
    for (const c of T.caps) { const on = c.rows.filter(r => r.state === 'run'); if (!on.length || !c.total) continue; const f = fitCap(c, new Map(on.map(r => [r.id, r.cur]))); for (const r of on) r.ref = f.get(r.id); }
  }
  // 합계를 목표에 맞춘다 — 최소 일예산 유지, 만원 단위, 남는 끝수는 가장 큰 그룹이 흡수
  function fit(vals, target, P) {
    const n = vals.length, u = P.unit, goal = Math.floor(target / u) * u;
    if (!n) return { v: [], ok: true };
    if (goal < n * P.min) return { v: vals.map(() => P.min), ok: false };
    const lock = vals.map(() => false), v = vals.map(() => P.min);
    for (;;) {
      const free = vals.map((_, i) => i).filter(i => !lock[i]); if (!free.length) break;
      const left = goal - lock.filter(Boolean).length * P.min, s = sum(free, i => vals[i]) || 1;
      const low = free.filter(i => vals[i] * left / s < P.min);
      if (!low.length) { for (const i of free) v[i] = Math.max(P.min, Math.round(vals[i] * left / s / u) * u); break; }
      for (const i of low) lock[i] = true;
    }
    for (let d = goal - sum(v, x => x), g = 0; d && g < 1000; g++) { const i = v.indexOf(Math.max(...v)), t = Math.max(P.min, v[i] + d); d -= t - v[i]; v[i] = t; }
    return { v, ok: true };
  }
  // 총액 묶음: 남은 총액 ÷ 남은 날 — 넘지 않게 만원 단위로 내림. 지금 금액이 그 안에 들면 그대로 둔다
  function fitCap(c, amt) {
    const waiting = sum(c.rows.filter(r => r.state === 'wait'), r => sum(r.plan, v => v));
    const rest = Math.max(0, c.rest - waiting), s = sum([...amt], ([id, v]) => v * c.rows.find(r => r.id === id).left);
    return new Map([...amt].map(([id, v]) => [id, s ? (x => (x >= v - 0.5 && x < v + DEF.unit ? v : x < DEF.unit ? Math.floor(x / 1000) * 1000 : Math.floor(x / DEF.unit) * DEF.unit))(v * rest / s) : 0]));
  }
  // 이 금액으로 바꾸면 적용일부터 묶음에서 쓰게 될 돈
  function restOf(T, r, v) {
    if (v === r.cur && r.state !== 'off') return sum(r.plan.slice(T.sheet.days.indexOf(T.apply)), x => x);
    return v * r.left;
  }

  // 날짜별 금액. v = 하루 금액, d = {'YYYY-MM-DD': 그날만 다른 금액}. 시트의 날짜 칸 순서 그대로이고 적용일 앞은 시트 값
  // v 가 지금 금액과 같으면 시트에 적힌 날짜별 금액을 그대로 둔다
  const lastDay = (T, r) => (r.fixed ? (r.endN != null ? r.endN : T.apply + r.left - 1) : T.end);
  function daysOf(T, r, v, d) {
    return T.sheet.days.map((n, i) => {
      if (n < T.apply || r.state === 'wait' || r.state === 'done') return r.plan[i] || 0;
      const one = d ? d[C.iso(n)] : null; if (one != null) return one;
      return v === r.cur ? (r.state === 'off' ? 0 : r.plan[i] || 0) : n > lastDay(T, r) ? 0 : v;
    });
  }
  // 날짜마다 다르면 하루 평균 (총액 고정 행은 남은 날, 나머지는 적용 기간)
  function dayMean(T, r, l) { const on = l.filter((_, i) => T.sheet.days[i] >= T.apply && T.sheet.days[i] <= (r.fixed ? lastDay(T, r) : T.to)); return on.length ? sum(on, x => x) / on.length : 0; }

  function linkReport(T) {
    const { X, scope, y } = T, need = scope.filter(r => r.started && r.state !== 'off'), bad = [];
    const igFree = new Map();                                              // 어느 행에도 못 붙인 인스타그램 로우
    for (const [k, l] of X.by) { const [m, p, s, n] = k.split('|'); if (m === IG) for (const i of l) if (!T.igUsed.has(i)) { const nm = X.lab.sub[X.at('sub', i)] || X.lab.afn[X.at('afn', i)] || X.lab.camp[X.at('camp', i)] || '(이름 없음)', kk = [p, s, n, nm].join('|'); let o = igFree.get(kk); if (!o) igFree.set(kk, o = { p, s, n, nm, l: [] }); o.l.push(i); } }
    for (const o of igFree.values()) { o.cw = total(X, o.l, T.mon, y).cost; o.c1 = total(X, o.l, y, y).cost; }
    for (const r of need) if (!r.idx.length && r.media === IG) {
      const near = [...igFree.values()].filter(o => o.cw > 0).sort((a, b) => b.cw - a.cw).slice(0, 4);
      bad.push({ r, hint: near.length ? `로우에서 이름이나 기획전번호가 맞는 것을 못 찾았습니다. 이번 주에 돈이 나갔는데 시트에서 행을 못 찾은 광고: ${near.map(o => `${o.nm}(${o.p}/${o.s}${o.n ? '/' + o.n : ''})`).join(', ')}` : '시트에는 금액이 있는데 로우에 이번 주 실적이 없습니다. 새로 켠 광고면 실적이 들어온 뒤 이어지고, 아직 시작 전이면 시트의 금액을 시작하는 날 칸으로 옮겨 주세요' });
    }
    for (const r of need) if (!r.idx.length && r.media !== IG) {
      const near = [...X.by.keys()].map(k => k.split('|')).filter(k => r.pno && k[3] === r.pno);
      const hint = near.length ? `로우에 이 기획전은 있지만 ${[...new Set(near.map(k => `${k[0]} ${k[1]}/${k[2]}`))].join(', ')}로 잡혀 있습니다` : `로우에 기획전번호 ${r.pno}이 없고, '${core(r.grp)}'${tgOf(r.grp) ? `(${tgOf(r.grp)})` : ''} 이름의 ${r.product}/${r.src} 실적도 없습니다`;
      bad.push({ r, hint });
    }
    for (const x of bad) x.r.hint = x.hint;
    // 이번 주 시트에 없는 집행이 지난주부터 돌던 것인지. avg = 지난주 하루 평균(돈을 쓴 날 기준)
    const w0 = T.mon, before = l => { const t = total(X, l, w0 - 7, w0 - 1); return { old: t.cost > 0, avg: t.days ? t.cost / t.days : 0 }; };
    // 로우에서 바로 찾을 수 있게 어제 쓴 돈을 매체 · 캠페인 · 하위캠페인 · AF코드까지 나눈다 (로우에 적힌 이름 그대로)
    const detail = (l, all) => {      // all = 어제만이 아니라 로우 전체 기간
      const m = new Map(), v = (k, i) => String((X.ds.dims[k] || [])[X.at(k, i)] || '');
      for (const i of l) if ((all || X.ds.dn[X.ds.f.d[i]] === y) && X.ds.f.cost[i]) { const a = ['md', 'pr', 'camp', 'sub', 'af', 'afn'].map(k => v(k, i)), k = a.join('\t'); let o = m.get(k); if (!o) m.set(k, o = { md: a[0], pr: a[1], camp: a[2], sub: a[3], af: a[4], afn: a[5], cost: 0, last: 0 }); o.cost += X.ds.f.cost[i]; o.last = Math.max(o.last, X.ds.dn[X.ds.f.d[i]]); }
      return [...m.values()].sort((a, b) => b.cost - a.cost);
    };
    const stray = [], dayCost = l => { const out = []; for (let n = T.mon; n <= y; n++) { const c = total(X, l, n, n).cost; if (c > 0) out.push({ n, cost: c }); } return out; }, put = (l, x) => { const days = dayCost(l); if (days.length) stray.push({ ...x, old: before(l).old, days }); };      // stray = 이번 주 로우에 지출이 있는데 시트에 행이 없는 집행, 날짜별
    const extra = [], linked = new Set(scope.flatMap(r => r.idx)), sib = new Map();      // sib: 같은 기획전의 다른 그룹은 시트에 있는 로우 → 그 행들
    for (const r of scope) for (const i of r.left0 || []) sib.set(i, [...(sib.get(i) || []), r.id]);
    // 시트의 하위캠페인명이 적히는 칸(하위캠페인 또는 캠페인)에서 시트와 다른 이름이면 그 이름으로, 아니면 소재 이름으로 부른다
    const subs = new Set(scope.filter(r => r.left0).map(r => sq(r.sub)).filter(Boolean)), nf = ['sub', 'camp'].filter(f => X.lab[f].some(v => subs.has(sq(v))));
    const nameLeft = i => { const v = nf.map(f => X.lab[f][X.at(f, i)]).find(x => x && !subs.has(sq(x))); return (v || X.lab.afn[X.at('afn', i)] || X.lab.sub[X.at('sub', i)] || '(이름 없음)').replace(/_\d+$/, ''); };
    for (const [k, l] of X.by) if (!k.startsWith(IG)) {
      const [m, p, s, n] = k.split('|'), box = new Map();
      for (const i of l) if (!linked.has(i)) { const a = sib.has(i) ? nameLeft(i) : ''; let o = box.get(a); if (!o) box.set(a, o = []); o.push(i); }
      for (const [a, free] of box) { put(free, { media: m, product: p, src: s, pno: n, sib: a ? sib.get(free[0]) : null, name: a || X.lab.sub[X.at('sub', free[free.length - 1])] || X.lab.afn[X.at('afn', free[free.length - 1])] || '' }); const t = total(X, free, y, y); if (t.cost >= 5000) extra.push({ media: m, product: p, src: s, pno: n, cost: t.cost, list: detail(free), ...before(free), sib: a ? sib.get(free[0]) : null, name: a || X.lab.sub[X.at('sub', free[free.length - 1])] || '' }); }
    }
    for (const o of igFree.values()) put(o.l, { media: IG, product: o.p, src: o.s, pno: o.n, sib: sib.get(o.l[0]) || null, name: o.nm });
    stray.sort((a, b) => sum(b.days, d => d.cost) - sum(a.days, d => d.cost));
    for (const o of igFree.values()) if (o.c1 >= 5000) extra.push({ media: IG, product: o.p, src: o.s, pno: o.n, cost: o.c1, list: detail(o.l), ...before(o.l), sib: sib.get(o.l[0]) || null, name: o.nm });
    extra.sort((a, b) => b.cost - a.cost);
    const ok = need.filter(r => r.idx.length).length;
    return { need: need.length, ok, rate: need.length ? ok / need.length * 100 : null, bad, extra, stray, shared: scope.filter(r => r.shared && r.state === 'run'), from: X.ds.dn[0], other: [...X.other].map(([name, l]) => ({ name, cost: sum(l, i => X.ds.f.cost[i]), list: detail(l, true) })).filter(x => x.cost > 0).sort((a, b) => b.cost - a.cost) };
  }
  // ── 당일 실적 (태블로에서 복사한 표 · 내려받은 CSV) ─────────────────
  // 열은 이름으로 찾는다. 매체 · 비용출처가 없어도 AF코드가 있으면 로우의 같은 AF코드에서 채운다
  const T_DIM = [['date', /^(기간_?)?일자$|^날짜$|^일$|^date$/i], ['af', /^AF_?(코드|CODE)?$/i], ['afn', /^AF_?코드_?(이름|명)$|^소재(명)?$|^키워드$/i], ['ch', /^채널(명)?$/], ['md', /^매체(명)?$/], ['pr', /^상품(명)?$/], ['src', /^비용_?(출처|구분)$/], ['camp', /^캠페인(명)?$/], ['sub', /^하위_?캠페인(명)?$/], ['pno', /^기획전_?(번호)?$/], ['grp', /^광고그룹(명)?$/]];
  const T_MET = [['cost', /^(총)?(광고비|소진액|소진금액)$/], ['nrev', /^순결제(거래액|금액)$/], ['trev', /^(총결제)?(거래액|금액)$|^결제(거래액|금액)$|^매출(액)?$|^GMV$/i], ['join', /^(신규)?가입(회원|자)?수?$/], ['fp', /^순결제고객수\(첫구매\)$|^첫구매(고객|자)?수?$/], ['uv', /^UV(\(전체\))?$/i], ['clk', /^클릭수?$/], ['imp', /^노출수?$/], ['npay', /^순결제고객수$/], ['tpay', /^총결제고객수$|^결제고객수$/]];
  const hname = v => sq(v).replace(/^(합계|SUM)\((.+)\)$/i, '$2').replace(/^(합계|구분|지표)_?/, '').replace(/[(（](원|명|VAT.*)[)）]$/i, '');
  function csv(text) { return tsv(String(text).split('').reduce((a, c) => { if (c === '"') a.q = !a.q; a.s.push(c === ',' && !a.q ? '\t' : c); return a; }, { q: false, s: [] }).s.join('')); }
  const amt = v => { const n = parseFloat(String(v == null ? '' : v).replace(/[,\s원₩%]/g, '')); return isFinite(n) ? n : 0; };
  function dateOf(v) { const m = String(v || '').match(/(\d{4})\D{0,3}(\d{1,2})\D{0,3}(\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : ''; }
  // 로우에 아직 없는 AF코드(오늘 새로 켠 소재): 이름으로 매체 · 비용출처 · 기획전을 찾는다. 답이 하나로 정해질 때만 채운다
  // ① 시트에서 매체 · 상품 · 타겟이 맞고 그룹(하위캠페인) 이름이 통째로 들어 있는 행 ② 로우에서 끝 번호만 다른 같은 이름의 소재(최근 4주)
  function byName(X, scope, D) {
    const base = v => sq(v).replace(/(_\d+)+$/, '').toLowerCase(), one = (l, key) => (new Set(l.map(key)).size === 1 ? l[0] : null); let sib = null;
    const word = (all, v) => { const c = core(v); return c.length > 1 && all.includes(`_${c}_`); };
    return afn => {
      if (!sq(afn)) return null;
      const media = mediaOf(afn), pr = productOf(media, afn), tg = tgOf(afn), all = `_${sq(afn).replace(/\([^)]*\)/g, '').toLowerCase()}_`, k = r => `${r.src}|${r.pno}`;
      if (media && media !== IG && pr) {
        const l = scope.filter(r => r.media === media && r.product === pr && !(tg && tgOf(r.grp) && tg !== tgOf(r.grp)) && (word(all, r.grp) || word(all, r.sub))), r = one(l, k) || one(l.filter(q => q.state === 'run'), k);
        if (r) return { md: media, pr, src: r.src, pno: r.pno };
      }
      if (!sib) { sib = new Map(); for (let i = 0; i < X.ds.n; i++) if (X.ds.dn[X.ds.f.d[i]] >= D - 28) { const b = base(X.lab.afn[X.at('afn', i)]); if (b) { if (!sib.has(b)) sib.set(b, []); sib.get(b).push(i); } } }
      const at = (q, i) => (X.ds.dims[q] ? String(X.ds.dims[q][X.at(q, i)] || '') : ''), l = sib.get(base(afn)) || [], hit = l.length ? one(l, i => ['md', 'pr', 'src', 'pno'].map(q => at(q, i)).join('|')) : null;
      return hit == null ? null : Object.fromEntries(['ch', 'md', 'pr', 'src', 'camp', 'sub', 'pno'].map(q => [q, at(q, hit)]));
    };
  }
  // 태블로 화면 주소 → 그 시트의 CSV 주소. 화면 주소가 아니면 ''
  function tableauCsv(link) {
    const m = String(link || '').trim().match(/^(https?:\/\/[^/\s?#]+)\/(?:#\/)?(?:(?:site|t)\/([^/\s?#]+)\/)?views\/([^/\s?#]+)\/([^/\s?#]+)/i);
    return m ? `${m[1]}${m[2] ? `/t/${m[2]}` : ''}/views/${m[3]}/${m[4].replace(/\.csv$/i, '')}.csv?:refresh=yes` : '';
  }
  // 태블로 주소(.csv)로 받은 파일은 지표가 '측정값 이름' · '측정값' 두 열로 길게 온다 → 지표를 열로 편다
  function widen(cells) {
    const name = /^(측정값이름|MeasureNames)$/i, val = /^(측정값|MeasureValues)$/i;
    const h = cells.slice(0, 20).findIndex(r => r.some(x => name.test(sq(x))) && r.some(x => val.test(sq(x)))); if (h < 0) return cells;
    const n = cells[h].findIndex(x => name.test(sq(x))), v = cells[h].findIndex(x => val.test(sq(x))), dim = cells[h].map((_, i) => i).filter(i => i !== n && i !== v), mets = [], by = new Map(); let last = [];
    for (const r of cells.slice(h + 1)) {
      const m = String(r[n] || '').trim(); if (!m) continue;
      let up = true; const d = dim.map((i, j) => { if (r[i]) up = false; return r[i] || (up ? last[j] || '' : ''); }), k = d.join('\u0001'); last = d;
      if (!mets.includes(m)) mets.push(m);
      if (!by.has(k)) by.set(k, { d, m: {} }); by.get(k).m[m] = r[v] || '';
    }
    return [[...dim.map(i => cells[h][i]), ...mets], ...[...by.values()].map(o => [...o.d, ...mets.map(m => o.m[m] || '')])];
  }
  function readToday(td, X, scope, toTotal) {
    const text = String(td.text).replace(/^\ufeff/, ''), cells = widen(text.includes('\t') ? tsv(text) : csv(text));
    const cols = row => { const d = {}, m = {}; row.forEach((c, i) => { const h = hname(c); if (!h) return; const a = T_DIM.find(([k, re]) => d[k] == null && re.test(h)); if (a) { d[a[0]] = i; return; } const b = T_MET.find(([k, re]) => m[k] == null && re.test(h)); if (b) m[b[0]] = i; });
      if (m.tpay == null) { const i = row.findIndex(c => /^주문고객수?$/.test(hname(c))); if (i >= 0) m.tpay = i; }      // 당일 파일은 총결제고객수를 주문고객수로 적는다
      return { d, m }; };
    const has = row => ` 파일에 있는 열: ${(row || []).map(x => String(x || '').trim()).filter(Boolean).slice(0, 40).join(', ') || '없음'}`;
    let h = -1, c = null; for (let i = 0; i < Math.min(cells.length, 20); i++) { const x = cols(cells[i]); if (Object.keys(x.d).length && Object.keys(x.m).length) { h = i; c = x; break; } }
    if (h < 0) throw new Error('당일 실적 표의 제목 줄을 찾지 못했습니다. AF코드(또는 매체 · 비용출처 · 기획전번호)와 광고비 · 거래액 열 이름이 함께 있게 복사해 주세요.' + has(cells.slice(0, 20).sort((a, b) => b.filter(Boolean).length - a.filter(Boolean).length)[0]));
    if (c.m.nrev == null && c.m.trev == null) throw new Error('당일 실적 표에 거래액 열이 없습니다.' + has(cells[h]));
    if (c.d.af == null && (c.d.md == null || c.d.src == null)) throw new Error('당일 실적 표에 AF코드 열이나, 매체 · 비용출처 열이 있어야 캠페인과 이을 수 있습니다.' + has(cells[h]));
    const order = Object.entries(c.d).sort((a, b) => a[1] - b[1]), last = {}, afm = new Map();
    if (c.d.af != null && X.ds.dims.af) for (let i = X.ds.n - 1; i >= 0; i--) { const a = X.lab.af[X.at('af', i)], o = afm.get(a); if (a && (o == null || X.ds.f.d[i] > X.ds.f.d[o])) afm.set(a, i); }
    const KEYS = ['ch', 'md', 'pr', 'src', 'camp', 'sub', 'afn', 'af', 'pno'], rows = [], dated = c.d.date != null, guess = byName(X, scope, C.dnum(td.date)), named = [], book = td.codes || {}, need = new Set(), booked = new Set(); let other = 0;
    for (const row of cells.slice(h + 1)) {
      if (row.every(x => !x) || order.some(([, i]) => /^(총합계|합계|총계|소계|전체|total|grandtotal)$/i.test(sq(row[i])))) continue;
      const v = {}; let up = true;                                           // 묶음 표는 앞쪽 구분이 첫 줄에만 적혀 있다 → 앞에서부터 빈 칸만 윗줄 값
      for (const [k, i] of order) { const x = row[i] || ''; if (x) up = false; v[k] = x || (up ? last[k] || '' : ''); last[k] = v[k]; }
      if (dated && dateOf(v.date) !== td.date) { other++; continue; }
      const i = afm.get(v.af); if (i != null) for (const k of KEYS) if (!v[k] && X.ds.dims[k]) v[k] = String(X.ds.dims[k][X.at(k, i)] || '');
      if (c.d.af != null && v.af && i == null && !(v.md && v.src)) {        // 로우에 없는 코드는 AF코드 시트의 값으로
        need.add(v.af); const q = Object.hasOwn(book, v.af) ? book[v.af] : null; if (q) { for (const k of KEYS) if (!v[k] && q[k]) v[k] = q[k]; if (v.md && v.src) booked.add(v.af); }
      }
      if (!v.afn && v.grp) v.afn = v.grp;
      const isNew = c.d.af != null && i == null && !(v.md && v.src); if (isNew) { const q = guess(v.afn); if (q) { for (const k in q) if (!v[k]) v[k] = q[k]; named.push(`${v.af} ${v.afn}`); } }
      rows.push({ v, isNew, m: Object.fromEntries(Object.entries(c.m).map(([k, j]) => [k, amt(row[j])])) });
    }
    if (!rows.length) throw new Error(other ? `당일 실적 표에 ${md(C.dnum(td.date))} 행이 없습니다. 태블로 날짜를 확인해 주세요` : '당일 실적 표에 읽을 행이 없습니다');
    const dims = {}, f = { d: rows.map(() => 0) };
    for (const k of KEYS) { const at = new Map(); f[k] = rows.map(({ v }) => { const x = v[k] || ''; if (!at.has(x)) at.set(x, at.size); return at.get(x); }); dims[k] = [...at.keys()]; }
    for (const m of MET) f[m] = rows.map(x => x.m[m] || 0);
    if (c.m.trev == null) f.trev = rows.map(x => (x.m.nrev || 0) * toTotal(mediaOf(x.v.md)));      // 순결제 열만 있으면 총결제로 환산
    if (c.m.nrev == null) f.nrev = f.trev.slice();
    let X2 = indexRaw(C.prepare({ dates: [td.date], dims, f, n: rows.length })); const D = C.dnum(td.date), cl = scope.map(r => ({ ...r }));
    link(X2, cl); linkIg(X2, cl); X2 = asSheet(X2, cl);
    const cnt = new Map(); for (const r of cl) for (const i of r.idx) cnt.set(i, (cnt.get(i) || 0) + 1);      // 두 그룹 중 어느 쪽인지 가를 수 없는 실적은 똑같이 나눈다
    cl.forEach((r, j) => { if (!r.idx.length) return; const o = zero(); for (const i of r.idx) for (const m of MET) o[m] += X2.ds.f[m][i] / cnt.get(i); scope[j].now = { ...o, shared: r.shared }; });
    const all = {}; for (const m of MEDIA) all[m] = total(X2, collect(X2, k => k[0] === m), D, D);
    const sofar = {}; for (const m of MEDIA) sofar[m] = total(X2, collect(X2, k => k[0] === m && POOL.includes(k[2])), D, D);
    const lack = [['tpay', '총결제고객수(주문고객수)'], ['fp', '첫구매고객수']].filter(([k]) => c.m[k] == null).map(x => x[1]);      // 가입은 당일 파일에 원래 없어 알리지 않는다
    const none = rows.filter(({ v }) => !mediaOf(v.md) || !srcOf(v.src)), fresh = none.filter(x => x.isNew), trevOf = x => (x.m.trev != null ? x.m.trev : (x.m.nrev || 0) * toTotal(mediaOf(x.v.md))), hour = td.hour > 0 && td.hour <= 24 ? +td.hour : 24;
    return { date: td.date, hour, n: rows.length, hasCost: c.m.cost != null, est: c.m.trev == null, miss: lack.length ? `당일 실적 표에서 ${lack.join(', ')} 열을 찾지 못했습니다.${has(cells[h])}` : '', cols: [...Object.keys(c.d), ...Object.keys(c.m)], heads: [...Object.values(c.d), ...Object.values(c.m)].map(i => cells[h][i]), sofar, all, linked: cl.filter(r => r.idx.length).length, named, need: [...need], booked: booked.size, none: { n: none.length, trev: sum(none, trevOf), fresh: fresh.length, freshTrev: sum(fresh, trevOf), list: fresh.sort((a, b) => trevOf(b) - trevOf(a)).slice(0, 30).map(x => `${x.v.af || '코드 없음'} · ${x.v.afn || '이름 없음'} · 거래액 ${won(trevOf(x))}원`) } };
  }
  // 그날 마감 예상: 앞으로 쓸 돈(세팅 × 평소 소진율 − 지금까지 쓴 돈)은 최근 7일 ROAS 로 번다고 본다. 광고비 열이 없으면 시각 비율만큼 쓴 것으로 본다
  function dayEnd(F, r, set) {
    const base = set * (F.burnF[r.media] || 1), w = F.now ? r.now : null;
    if (!F.now || r.noNow) return { cost: base, trev: base * r.rev, so: 0 };
    const so = F.now.hasCost ? (w ? w.cost : 0) : base * shareAt(F.now.hour), cost = Math.max(so, base);
    return { cost, trev: (w ? w.trev : 0) + (cost - so) * r.rev, so };
  }
  // 행마다 오늘 예상 ROAS = 지금까지의 총결제거래액 ÷ 지금까지 쓴 돈. 쓴 돈은 오늘 돌고 있는 세팅 금액 × 조회 시각까지의 소진 비중(HOURS) (조정안의 새 금액은 섞지 않는다)
  // 당일 표에 광고비 열이 있으면 그 값. 당일 실적이 없으면 null
  function todayOf(T, r) {
    if (!T.now || r.noNow) return null;
    const set = r.offAny ? 0 : planOn(T.sheet, r, T.D);
    const cost = T.now.hasCost ? (r.now ? r.now.cost : 0) : set * shareAt(T.now.hour), trev = r.now ? r.now.trev : 0;
    return cost > 0 ? { cost, trev, roas: trev / cost * 100, live: !!r.now, how: T.now.hasCost ? 'real' : 'hour', set } : null;
  }
  // 이번 주 예상 ROAS = (이번 주 로우 + 당일 실적) 거래액 ÷ 광고비. 순결제는 총결제에 DA 평균 순결제 비중을 곱한다
  const NET = 0.65;
  function weekRoas(T, rs) {
    const o = total(T.X, [...new Set(rs.flatMap(r => r.idx))], T.mon, Math.min(T.lastN, T.end)), l = T.D >= T.mon && T.D <= T.end ? rs.map(r => todayOf(T, r)).filter(Boolean) : [];
    const cost = o.cost + sum(l, x => x.cost), trev = o.trev + sum(l, x => x.trev); return cost > 0 ? { cost, trev, roas: trev / cost * 100, net: trev * NET / cost * 100 } : null;
  }
  // 판정ROAS = (금주 + 당일 총결제거래액) ÷ (금주 광고비 + 현재 설정 × 시간대 소진 비중). 실적을 가를 수 없는 행끼리는 합쳐서 본다
  // 총액이 정해진 비용출처(e영업 · 브랜드비용)는 판정ROAS 가 OFF 기준 아래여도 끄지 않는다 → 그 이유. 해당 없으면 ''
  const offHold = (T, r) => (['e영업', '브랜드비용'].includes(r.src) && r.state === 'run' && r.hasData && r.judge != null && r.judge < T.P.low ? `${r.src} 총액 고정` : '');
  function judge(T, r) {
    const rs = r.mates || [r], w = total(T.X, [...new Set(rs.flatMap(q => q.idx))], T.mon, T.y); let { cost, trev } = w;
    if (T.now && T.D >= T.mon && T.D <= T.end) for (const q of rs) if (!q.noNow) { cost += (q.offAny ? 0 : planOn(T.sheet, q, T.D)) * shareAt(T.now.hour); trev += q.now ? q.now.trev : 0; }
    return cost > 0 ? trev / cost * 100 : null;
  }
  // 오늘 · 이번 주 · 이달 예상 실적 (거래액확대 + 신규고객확대). val(r) = 적용일부터의 하루 금액
  function forecast(T, val, add = []) {
    const { X, F, sheet, lastN, D, apply, end, mon } = T, ym = C.iso(D).slice(0, 8), ms = C.dnum(ym + '01'), me = ms + C.monthDays(+ym.slice(0, 4), +ym.slice(5, 7)) - 1;
    const Z = () => ({ cost: 0, trev: 0 }), plus = (a, b) => { a.cost += b.cost; a.trev += b.trev; return a; };
    const setOn = (r, n) => {
      const k = Math.min(n, end), v = val(r); if (n > end && r.fixed) return 0;
      if (n < apply || v === r.cur || r.state === 'wait' || r.state === 'done') return planOn(sheet, r, k);
      return r.fixed && r.endN != null && n > r.endN ? 0 : v;
    };
    const rowsOf = (m, name) => {
      const idx = collect(X, k => k[0] === m && POOL.includes(k[2])), rs = T.scope.filter(r => r.media === m && POOL.includes(r.src) && !(isOff(r.status) && val(r) === r.cur)), today = Z(), week = plus(Z(), total(X, idx, mon, lastN)), month = plus(Z(), total(X, idx, ms, lastN));
      let sofar = null; const ideas = add.filter(x => x.media === m && POOL.includes(x.src));
      for (let n = D; n <= Math.max(end, me); n++) {
        const d = Z();
        for (const r of rs) plus(d, n === D ? dayEnd(F, r, setOn(r, n)) : { cost: setOn(r, n) * F.burnF[m], trev: setOn(r, n) * F.burnF[m] * r.rev });
        if (n >= apply) for (const x of ideas) { const a = avgOf(T.avg, x.media, x.product, x.src), c = x.v * F.burnF[m]; plus(d, { cost: c, trev: c * (a && a.k28.roas || 0) / 100 }); }
        if (n === D && T.now) { const q = T.now.sofar[m], one = sum(rs, r => (r.now ? r.now.cost : 0)), rev = sum(rs, r => (r.now ? r.now.trev : 0)); plus(d, { cost: T.now.hasCost ? q.cost - one : 0, trev: q.trev - rev }); sofar = { cost: T.now.hasCost ? q.cost : null, trev: q.trev, none: !q.trev && !q.cost && rs.length > 0 && rs.every(r => r.noNow) }; }      // 시트 행과 잇지 못한 실적도 합계에는 넣는다
        if (n === D) plus(today, d); if (n <= end) plus(week, d); if (n <= me) plus(month, d);
      }
      return { name: name || m, media: m, sofar, today, week, month };
    };
    const out = [];
    for (const g of groupsOn(T)) {
      const l = g.media.filter(m => T.scope.some(r => r.media === m) || g.key === '포탈').map(m => rowsOf(m)), M = T.months[g.key], add2 = k => l.reduce((a, x) => plus(a, x[k]), Z());
      const tot = { name: g.key + ' 합계', total: true, sofar: T.now ? { cost: l.every(x => x.sofar && x.sofar.cost != null) ? sum(l, x => x.sofar.cost) : null, trev: sum(l, x => x.sofar.trev) } : null, today: add2('today'), week: add2('week'), month: add2('month'), target: M.ym === C.iso(D).slice(0, 7) && M.target ? { cost: M.target, trev: M.targetRev } : null };
      if (g.key === 'SNS') { const o = z => { const all = total(X, POOL.flatMap(s => X.sns.get(s) || []), z, lastN), ig = total(X, collect(X, k => k[0] === IG && POOL.includes(k[2])), z, lastN); return { cost: all.cost - ig.cost, trev: all.trev - ig.trev }; }; const w = o(mon), mo = o(ms); if (mo.cost > 0) { out.push(...l, { name: '그 밖의 SNS(지금까지만)', week: w, month: mo }); plus(tot.week, w); plus(tot.month, mo); out.push(tot); continue; } }
      if (T.chs.l.length || T.chs.day) {                                     // 톡채널검색 첫구매: 앞으로는 하루 금액만큼 쓰고 최근 7일 ROAS 로 번다고 본다
        const t = total(X, T.chs.l, lastN - 6, lastN), rev = t.cost > 0 ? t.trev / t.cost : 0, z = (a, b) => { const p = total(X, T.chs.l, a, lastN), n = Math.max(0, b - D + 1) * T.chs.day; return { cost: p.cost + n, trev: p.trev + n * rev }; };
        const x = { name: '톡채널검색 첫구매', today: { cost: T.chs.day, trev: T.chs.day * rev }, week: z(mon, end), month: z(ms, me) };
        if (x.month.cost > 0) { l.push(x); for (const k of ['today', 'week', 'month']) plus(tot[k], x[k]); }
      }
      out.push(...l, tot);
    }
    return out;
  }
  const label = r => `${r.product} · ${r.name && !sq(r.grp).includes(sq(r.name)) ? r.name + ' · ' : ''}${r.grp}`;
  // OFF 인데 지출이 있는 날. 끈 날에는 끄기 전 소진이 남을 수 있어 빼고 다음 날부터 본다. 상태만 OFF 이면 끈 날을 몰라 마지막 날만 본다
  function offDays(T, r) {
    if (r.state !== 'off' || (r.mates && r.mates.some(q => q.state === 'run'))) return [];
    const out = [];
    for (let n = T.mon; n <= T.y; n++) { const i = T.sheet.days.indexOf(n); if (r.offAny ? n !== T.y : !(i > 0 && !r.plan[i] && !r.plan[i - 1])) continue; const c = total(T.X, r.idx, n, n).cost; if (c > 0) out.push({ n, cost: c }); }
    return out;
  }
  const spentOn = l => l.map(d => `${md(d.n)} ${won(d.cost)}원`).join(', ');
  function alerts(T) {
    const out = [], add = (lv, title, text, list) => out.push({ lv, title, text, list: list || [] });
    const blind = T.now ? T.gap.filter(n => n !== T.D) : T.gap;
    if (blind.length) add(1, '로우가 최신이 아닙니다', `${blind.map(md).join(', ')} 실적이 없어 세팅 금액만큼 쓴 것으로 계산했습니다. 최신 백업을 넣으면 실제 소진으로 바뀝니다.`);
    const M = T.month;
    const pot = T.limits.find(x => x.groups), Ms = pot ? pot.groups.map(k => T.months[k]) : [];
    if (pot && sum(Ms, x => x.rest) <= 0) add(2, '월 목표 초과', `${M.m}월 ${pot.groups.join(' + ')} 목표 ${won(sum(Ms, x => x.target))}원을 이미 다 썼거나 예정분까지 넘습니다. 목표대로면 하루에 쓸 수 있는 금액이 0원입니다. 예산을 더 받았다면 목표 파일을 고쳐 다시 넣어 주세요.`);
    if (T.now && T.now.none.fresh) add(1, '당일 실적 중 읽지 못한 행', `${T.now.none.fresh}행(거래액 ${won(T.now.none.freshTrev)}원)은 로우와 AF코드 시트에 없는 코드이고, 이름으로도 예산시트의 어느 행인지 하나로 정하지 못해 뺐습니다. AF코드 시트를 연결하지 않았다면 당일 실적 칸에 링크를 넣어 주세요.`, T.now.none.list);
    if (!M.full) add(1, '이달 실적이 다 들어 있지 않음', '이달 1일부터의 로우가 없어 월 누적이 실제보다 작을 수 있습니다.');
    for (const r of T.scope) {
      if (r.sig.includes('UV 끊김')) add(2, 'UV 끊김', `${r.id} ${label(r)}: ${md(T.y)} 클릭 ${won(r.t1.clk)} · UV ${won(r.t1.uv)}. 랜딩 주소와 AF코드를 확인해 주세요.`);
      if (r.sig.includes('과소진') && (!r.mates || r.mates[0] === r)) add(2, '과소진', r.mates ? `${r.mates.map(q => q.id).join(' + ')} ${label(r)} 외: 합친 세팅 ${won(r.mixY.set)}원, 합친 소진 ${won(r.mixY.cost)}원 (${Math.round(r.burn)}%).` : `${r.id} ${label(r)}: 세팅 ${won(r.setY)}원, 소진 ${won(r.t1.cost)}원 (${Math.round(r.burn)}%).`);
      const od = offDays(T, r); if (od.length) add(1, '꺼진 그룹에서 소진', `${r.id} ${label(r)}: ${r.offAny ? '상태가 OFF인데(날짜 칸에 OFF가 없어 끈 날은 모름)' : `${md(T.sheet.days[r.plan.findIndex((v, i) => !v && !r.plan[i + 1] && T.sheet.days[i] < od[0].n)])}부터 OFF인데`} ${spentOn(od)} 소진.`);
    }
    for (const c of T.caps) {
      if (!c.total && c.rows.some(r => r.state === 'run' || r.state === 'wait')) { add(2, '총예산 없음', `${c.src} 기획전 ${c.pno} ${c.name}: A열에 총예산이 없어 한도를 확인할 수 없습니다.`); continue; }
      const plan = sum(c.rows, r => (r.state === 'off' || r.state === 'done' ? 0 : restOf(T, r, r.cur)));
      if (c.total && plan > c.rest + TOL) add(2, '총예산 초과 예상', `${c.src} 기획전 ${c.pno} ${c.name}: 지금 세팅대로면 총예산 ${won(c.total)}원을 ${won(plan - c.rest)}원 넘습니다.`);
      else if (c.total && c.src === 'e영업' && c.rest - plan > c.total * 0.1) add(0, '총예산이 남을 예정', `${c.src} 기획전 ${c.pno} ${c.name}: 지금 세팅대로면 총예산 ${won(c.total)}원 중 ${won(c.rest - plan)}원이 남습니다.`);
    }
    const blank = T.scope.filter(r => POOL.includes(r.src) && !r.fixed && r.state !== 'off').map(r => [r, T.sheet.days.filter((n, i) => { const j = r.set.findIndex(v => money(v) != null); return n >= T.apply && T.sheet.full[i] && !r.set[i] && j >= 0 && j < i && !r.plan[i]; })]).filter(x => x[1].length);
    if (blank.length) add(1, '시트에 금액이 빈 날', '다른 행은 거의 다 적혀 있어 이 날은 집행하지 않는 것으로 봤습니다. 계속 집행하는 행이면 시트에 금액을 적어 주세요.', blank.map(([r, l]) => `${r.id} ${label(r)}: ${l.map(md).join(', ')}`));
    const gid = new Map(); for (const r of T.scope) if (r.gid) gid.set(r.gid, [...(gid.get(r.gid) || []), r]);
    for (const [g, l] of gid) if (new Set(l.map(r => r.product)).size > 1) add(0, '그룹ID 중복', `${g}가 ${l.map(r => `${r.id} ${r.product}`).join(', ')}에 똑같이 적혀 있습니다.`);
    const line = x => `${x.name || '(이름 없음)'} (${[`${x.media} ${x.product}`, x.src, x.pno].filter(Boolean).join(' · ')}): ${spentOn(x.days)}`, st = T.linked.stray, warn = (title, l, tip) => { if (l.length) add(1, title, `${l.length}건, 합계 ${won(sum(l, x => sum(x.days, d => d.cost)))}원. ${tip}`, l.map(line)); };
    warn('시트에 없는 그룹이 소진 중', st.filter(x => x.sib), '시트에 있는 기획전인데 그룹 행이 없습니다. 켜 둘 그룹이면 시트에 행을 넣고, 아니면 매체에서 꺼졌는지 확인해 주세요.');
    warn('지난주 기획전이 이번 주에 소진', st.filter(x => x.old && !x.sib), '이번 주 시트에 행이 없습니다. 끝난 기획전이면 매체에서 꺼졌는지 확인해 주세요.');
    warn('시트에 행이 없는 집행이 소진 중', st.filter(x => !x.old && !x.sib), '이번 주에 새로 잡혔습니다. 시트에 행이 빠졌거나 로우의 기획전번호가 다른 경우입니다.');
    for (const b of T.linked.bad) add(1, '로우와 연결 안 됨', `${b.r.id} ${label(b.r)} (${b.r.src}${b.r.pno ? ' · ' + b.r.pno : ''}): ${b.hint}.`);
    return out.sort((a, b) => b.lv - a.lv);
  }

  // ── 지면 운영표 · 비슷한 기획전 ─────────────────────────────────────
  function placements(T, similar) {
    const seen = new Map();
    for (const r of T.scope) if (r.state === 'run' && r.pno) { const k = `${r.src}|${r.pno}`; if (!seen.has(k)) seen.set(k, { src: r.src, pno: r.pno, name: r.name }); }
    return [...seen.values()].map(g => ({ ...g, cells: PLACES.map(([m, p]) => {
      const rs = T.scope.filter(r => r.src === g.src && r.pno === g.pno && r.media === m && (!p || r.product === p)), idx = collect(T.X, k => k[0] === m && (!p || k[1] === p) && k[2] === g.src && k[3] === g.pno), t = total(T.X, idx, -1e9, T.y), t7 = total(T.X, idx, T.y - 6, T.y);
      const st = rs.some(r => r.state === 'run') ? 'run' : rs.some(r => r.state === 'wait') ? 'wait' : rs.length ? 'off' : 'none';
      return { media: m, product: p, st, cost: t.cost, roas: r100(t.trev, t.cost), roas7: r100(t7.trev, t7.cost), jcpa: per(t.cost, t.join), like: st === 'none' && !t.cost && similar ? similar(g.name, m, p, g.pno) : [] };
    }) }));
  }
  const words = s => core(s).replace(/\d+월?|기획전|특가|위크/g, '');
  const bi = s => { const o = new Set(); for (let i = 0; i < s.length - 1; i++) o.add(s.slice(i, i + 2)); return o; };
  function dice(a, b) { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return 2 * n / (a.size + b.size); }
  // 전체 기간 로우에서 이름이 비슷한 지난 기획전 찾기
  function similarFinder(R) {
    const X = indexRaw(R), g = new Map();
    for (const [k, l] of X.by) {
      const [m, p, s, pno] = k.split('|'); if (s === '브랜드비용') continue;
      for (const i of l) { const sub = X.lab.sub[X.at('sub', i)]; if (!sub) continue; const kk = `${m}|${p}|${pno}|${sub}`; let o = g.get(kk); if (!o) g.set(kk, o = { m, p, pno, sub, cost: 0, trev: 0, last: 0, b: bi(words(sub)) }); o.cost += R.f.cost[i]; o.trev += R.f.trev[i]; o.last = Math.max(o.last, R.dn[R.f.d[i]]); }
    }
    const list = [...g.values()].filter(o => o.cost >= 100000);
    return (name, m, p, not) => { const b = bi(words(name)); return list.filter(o => o.m === m && (!p || o.p === p) && o.pno !== not).map(o => ({ o, s: dice(b, o.b) })).filter(x => x.s >= 0.5).sort((a, c) => c.s - a.s || c.o.last - a.o.last).slice(0, 2).map(({ o }) => ({ name: o.sub, roas: r100(o.trev, o.cost), cost: o.cost, last: C.iso(o.last) })); };
  }

  // ── 지난 조정과 결과 ────────────────────────────────────────────────
  function history(T, max = 20) {
    const out = [], by = new Map(T.scope.map(r => [r.key, r]));
    for (const d of [...T.logs].filter(x => C.dnum(x.date) < T.apply).sort((a, b) => (a.date < b.date ? 1 : -1))) for (const it of d.items || []) {
      const n = C.dnum(d.date), r = by.get(it.key), a = r ? total(T.X, r.idx, n - 3, n - 1) : null, b = r ? total(T.X, r.idx, n, Math.min(n + 2, T.y)) : null;
      out.push({ ...it, date: d.date, now: r ? r.id : '', before: a && a.cost ? r100(a.trev, a.cost) : null, after: b && b.cost ? r100(b.trev, b.cost) : null, afterDays: b ? b.days : 0 });
      if (out.length >= max) return out;
    }
    return out;
  }

  // ── Claude 에 붙일 요약 ─────────────────────────────────────────────
  // 근거로 쓸 수 있는 숫자 이름 → 값. 답의 근거 숫자를 이 값과 맞춰 본다
  const EV = {
    현재: r => r.cur, 금주광고비: r => r.wk.cost, 금주총결제ROAS: r => r.kw.roas, 금주총결제고객수: r => r.wk.tpay, 금주가입: r => r.wk.join, 금주첫구매: r => r.wk.fp, 판정ROAS: r => r.judge, 어제소진: r => r.t1.cost, 소진율: r => r.burn, 광고비7일: r => r.t7.cost, 총결제ROAS7일: r => r.k7.roas, 총결제ROAS직전7일: r => r.kp.roas, 순결제ROAS7일: r => r.k7.nroas, CTR7일: r => r.k7.ctr, CTR직전7일: r => r.kp.ctr,
    CPC7일: r => r.k7.cpc, CPUV7일: r => r.k7.cpuv, CR7일: r => r.k7.cr, 가입CPA7일: r => r.k7.jcpa, 첫구매CPA7일: r => r.k7.fcpa, 집행일수: r => r.all.days, 누적광고비: r => r.all.cost, 누적총결제ROAS: r => r.ka.roas,
    예상총결제ROAS: r => (r.src === '거래액확대' ? toKpi(r.src, r.rate) : null), 예상가입CPA: r => (r.src === '신규고객확대' ? toKpi(r.src, r.rate) : null),
  };
  const DP = { CTR7일: 2, CTR직전7일: 2, CR7일: 2 };
  const evNum = (k, r) => { const v = EV[k](r); return v == null || !isFinite(v) ? null : +v.toFixed(DP[k] || 0); };
  const pc = v => (v == null ? '-' : Math.round(v) + '%');
  function prompt(T, o = {}) {
    const L = [], evs = Object.keys(EV), run = T.scope.filter(r => r.state === 'run' || r.state === 'off');
    L.push(`LF몰 DA 캠페인 조정안을 만들어 주세요. ${T.span > 1 ? `적용 기간은 ${md(T.apply)}~${md(T.to)} ${T.span}일(${C.iso(T.apply)} 시작)이고` : `적용일은 ${C.iso(T.apply)} ${md(T.apply)}이고`} 이번 주는 ${md(T.end)}까지 ${T.remain}일 남았습니다. 실적은 ${md(T.y)}까지입니다.`,
      '금액 증감에 그치지 말고 지면 켜기 · 끄기, 타겟, 소재, 입찰까지 넓게 보고 판단해 주세요. 아래 참고안은 단순 규칙으로 낸 비교용이니 따를 필요가 없고, 판단 원칙과 다르면 원칙이 먼저입니다. 바꿀 이유가 없으면 유지가 맞습니다.', ...(T.span > 1 ? [`이번 조정은 ${T.span}일치를 한 번에 정하는 것이고 그 사이에 다시 고치지 못할 수 있습니다. ${T.segs.length > 1 ? `${T.segs[0].m}월과 ${T.segs[1].m}월은 월 예산이 달라 금액을 따로 정한다. budget은 ${segName(T.segs[0])}의 **하루 평균 금액**, budget2는 ${segName(T.segs[1])}의 **하루 평균 금액**이다.` : 'budget은 적용 기간의 **하루 평균 금액**이다.'} 요일별 배분은 프로그램이 계산한다. 중간에 끝나거나 시작하는 행사 · 과소진 위험을 감안해 주세요.`] : []), '');
    const M = T.month, eff = T.mode === 'eff', kv = (x, v) => (v == null ? '-' : x.k === 'roas' ? pc(v) : won(v) + '원');
    L.push(`## 오늘 조정 방식: ${eff ? '효율 우선' : '예산 우선'}`);
    if (eff) {
      L.push('월말 예상 효율이 목표에 닿게 조정한다. 예산은 넘지 말아야 할 상한이다.', `한도를 다 채우지 않아도 된다. 전체 합산 ROAS ${pc(T.goal.set && T.goal.roas ? T.goal.roas : DEF.goal)}에 가까워지도록 정한다.`, `월말까지 ${M.remain}일. 예상은 최근 7일 효율이 그대로 이어진다고 본 값이라, 증액하면 효율이 떨어질 수 있다는 점을 감안한다.`);
      for (const x of project(T, r => r.cur)) if (x.cost > 0) L.push(`- ${x.name}: ${x.k === 'roas' ? '' : `목표 ${kv(x, x.goal)}, `}이달 지금까지 ${kv(x, x.now)}, 지금 세팅대로면 월말 ${kv(x, x.proj)}${x.need != null && x.k !== 'roas' ? `, 남은 기간에 필요한 효율 ${kv(x, x.need)}` : ''}`);
      if (T.goal.set) L.push(`담당자가 정한 목표: DA 전체(포탈 + SNS, 거래액확대 + 신규고객확대) 월말 누적 순결제 ROAS ${pc(T.goal.nroas)}. 최근 28일 비율로 환산한 총결제 ${pc(T.goal.roas)}. 판단 원칙의 전체 합산 목표 대신 이 목표를 쓴다. 이 양식의 숫자는 총결제이므로 환산한 총결제 값과 비교한다. 매체마다 맞출 필요는 없고 합계만 닿으면 된다.`);
      L.push('summary에 제안대로 했을 때 목표에 닿는지와, 닿지 않으면 무엇이 더 필요한지 적어 주세요.');
    } else {
      const own = T.limits.find(p => p.own), S2 = T.segs[1], own2 = S2 && S2.limits.find(p => p.own);
      L.push('하루에 쓸 수 있는 금액에 합계를 맞추고, 그 안에서 효율이 좋은 곳으로 옮긴다.', '합계를 한도에 맞추는 것이 먼저다. 효율이 떨어질 것을 걱정해 한도를 남기지 않는다.');
      if (own) L.push(`하루 목표예산은 담당자가 ${won(own.avail)}원으로 정했다. 아래 월 목표로 계산한 금액(하루 ${won(own.calc)}원)이 아니라 이 금액이 한도다.`);
      for (const M of groupsOn(T).map(g => T.months[g.key])) if (M.target) L.push(`- ${M.m}월 ${M.key} 목표 광고비 ${won(M.target)}원, 지금까지 ${won(M.spent)}원(${pc(M.burn)}, 날짜로는 ${pc(M.pace)} 지남). ${M.gap >= 0 ? `계획보다 ${won(M.gap)}원 덜 써서` : `계획보다 ${won(-M.gap)}원 더 써서`} 남은 ${M.remain}일에 고르게 나눴다.`);
      if (S2) for (const M of groupsOn(S2.N).map(g => S2.N.months[g.key])) if (M.target) L.push(`- ${M.m}월 ${M.key} 목표 광고비 ${won(M.target)}원. ${M.remain}일에 고르게 나눴다.`);
      if (own2) L.push(`${S2.m}월 하루 목표예산은 담당자가 ${won(own2.avail)}원으로 정했다. 이 금액이 한도다.`);
    }
    L.push('');
    if (T.nextM) L.push(`${md(T.nextM)}부터는 다음 달 예산으로 따로 조정하므로 이번 답은 ${md(T.to)}까지만 정한다.`, '');
    L.push('## 반드시 지킬 한도', '- 금액은 모두 하루 예산(원). 바꾸는 금액은 1만원 단위로 적는다(예: 70000, 120000). 바꾸지 않는 행은 끝수가 있어도 지금 금액 그대로 둔다.');
    for (const s of T.segs) for (const p of s.limits) { const ms = p.media.filter(m => T.scope.some(r => r.media === m)), m = (T.segs.length > 1 ? `[${s.m}월 ${segName(s)}] ` : '') + ms.join(' + '), bk = s.i ? 'budget2' : 'budget'; if (ms.length) L.push(p.avail == null ? `- ${m} 거래액확대 + 신규고객확대: 예산 미입력. 지금 합계 ${won(p.cur)}원을 넘지 않게.` : `- ${m} 거래액확대 + 신규고객확대 합계(총액 고정 행 제외): ${p.avail < T.P.min && p.cur > 0 ? '월 목표를 거의 다 써서 남은 금액이 없다. 지금 합계보다 늘리지 말고 줄일 수 있는 곳을 제안.' : `${bk} 합계는 하루 평균 ${won(p.avail)}원 이내${eff ? '' : ', 되도록 이 금액에 맞춤'}. 한도는 하루가 아니라 ${T.segs.length > 1 ? '이 구간' : '적용 기간'} 합계로 본다.`} 지금 합계 ${won(p.cur)}원. 새로 켜는 제안의 금액도 이 안에 포함.`); }
    L.push(`- 켜 두는 그룹은 최소 ${won(T.P.min)}원. 더 줄여야 하면 OFF. (총액 고정 행은 예외. 새로 켜는 지면은 총액 고정이어도 이 금액 이상)`, '- 총액 고정 행(e영업 등)은 기획전별로 받은 돈이다. 같은 기획전 안에서는 상품 · 그룹 사이로 옮길 수 있지만 총액을 넘거나 다른 기획전 · 다른 비용출처로 옮길 수 없다.', '- e영업 · 브랜드비용은 budget의 비율대로 프로그램이 기획전의 남은 돈을 나눈다. 새 지면(ideas) 금액 × 남은 일수를 먼저 뺀다.');
    if (T.chs.day > 0 || T.chs.l.length) L.push(`- 톡채널검색 첫구매 지출은 이번 달 쓴 돈${T.month.chs ? `(${won(T.month.chs)}원)` : ''}${T.limitOf('카카오').own ? '에 포함한다' : '과 하루 한도에 모두 포함한다'}. ${T.limitOf('카카오').avail == null ? `하루 약 ${won(T.chs.day)}원을 쓴다.` : T.limitOf('카카오').own ? `위 하루 금액에는 넣지 않는다(하루 약 ${won(T.chs.day)}원을 따로 쓴다).` : `위 하루 금액은 여기에 드는 하루 약 ${won(T.chs.day)}원을 이미 뺀 값이다.`}`);
    if (T.scope.some(r => r.media === IG)) L.push(...(T.limits.some(p => p.groups && p.media.length > 1) ? ['- 포탈과 SNS의 광고비는 합계만 지키면 된다. 카카오 · 네이버 · 인스타그램 사이로 금액을 자유롭게 옮길 수 있고, 매체별 한도는 없다.'] : []), '- 인스타그램 카탈로그는 상품 피드로 도는 광고라 기획전번호가 없다. 포탈과 ROAS 수준이 다르니 인스타그램끼리 비교한다.');
    if (T.caps.length) { L.push('', '남은 돈 = 총예산 - 쓴 돈', '비용출처|기획전|이름|총예산|쓴 돈|남은 돈|행(남은 일수)'); for (const c of T.caps) L.push([c.src, c.pno, c.name, c.total ? won(c.total) : '시트에 없음(늘리지 말 것)', won(c.spent), c.total ? won(c.rest) : '-', c.rows.map(r => `${r.id}(${r.state === 'off' ? '꺼짐, 켜면 ' : r.state === 'wait' ? '예정 ' : ''}${r.left}일)`).join(' ')].join('|')); }
    L.push('', '## 숫자 기준', "- 이 양식의 ROAS와 거래액은 모두 총결제 기준이다. 순결제는 이름에 '순결제'가 붙은 열뿐이고 참고용이다. 아래 원칙이나 지난 답에 순결제로 적힌 ROAS 기준이 있어도 총결제로 판단한다.");
    L.push(`- 시간대 소진 비중(그 시각까지 하루 금액 중 쓰는 몫): ${HOURS.slice(1, -1).map(([h, v]) => `${h}시 ${v.toFixed(2)}%`).join(', ')}. ${T.now ? `판정ROAS에는 ${T.now.hour}시 ${(shareAt(T.now.hour) * 100).toFixed(2)}%를 썼다.` : '당일 실적을 받지 않아 판정ROAS는 금주 누적만으로 계산했다.'}`, "- 소진율이 '판단 제외'인 행은 어제 설정을 바꿔 하루 금액과 견줄 수 없다. 소진율로 판단하지 않는다.");
    if (T.now && T.now.est) L.push('- 당일 거래액은 순결제로 받아 최근 28일 비율로 총결제로 환산한 값이다.');
    if (T.X.back && T.X.back.n) L.push(`- e영업 · 브랜드비용의 정산 차감(광고비 음수) 행 ${T.X.back.n}건 ${won(T.X.back.cost)}원은 이미 뺐다.`);
    L.push('', '## 판단 원칙', RULES);
    L.push('', '## 참고 (지난 운영 기준과 테스트 결과. 그대로 따를 필요는 없고 판단은 직접 한다)', (o.principles || PRINCIPLES).trim());
    if (o.memo && o.memo.trim()) L.push('', '## 오늘 메모 (우선 반영)', o.memo.trim());
    if (o.agency && o.agency.trim()) L.push('', '## 대행사 코멘트', '매체를 직접 운영하는 대행사가 보낸 의견이다. 그대로 따르지 말고 아래 숫자로 확인해서 판단한다. 메모와 어긋나면 메모가 먼저다. 표로 확인할 수 없는 말(심사 · 입찰 경쟁 · 소재 상태 등)은 확인할 수 없다고 적는다.', '의견마다 agency에 하나씩 답하고, 받아들이는 것은 rows나 ideas에도 넣는다.', '<코멘트>', o.agency.trim(), '</코멘트>', ...(ag => (ag.length ? ['', '의견은 기획전번호, 지면(모먼트=디스플레이), ADID/관심사/E(e영업)가 모두 맞는 행에만 연결한다. 하나라도 다르면 ids에 넣지 않고, 적혀 있지 않아 알 수 없으면 ids를 비우고 reply에서 어느 지면 · 타겟인지 묻는다.','줄 번호|자동으로 찾은 행|후보(붙이지 않음)|내용', ...ag] : []))(matchAgency(T, o.agency, o.agMap).map((x, i) => `C${i + 1}|${x.ids.join(' ') || '-'}${x.broad.length ? `(${x.broad.join(', ')} 표기가 없어 붙이지 않음)` : ''}|${x.cand.join(' ') || '-'}|${x.text.slice(0, 80)}`)));
    L.push('', '## 상품별 평균', '상품|비용출처|총결제ROAS7일|총결제ROAS28일|순결제ROAS28일|CTR7일|CPUV7일|가입CPA28일|첫구매CPA28일|광고비28일');
    for (const [k, a] of Object.entries(T.avg)) if (a.k28.cost > 0) { const [m, p, s] = k.split('|'); L.push([`${m} ${p || '전체'}`, s, pc(a.k7.roas), pc(a.k28.roas), pc(a.k28.nroas), a.k7.ctr == null ? '-' : a.k7.ctr.toFixed(2) + '%', won(a.k7.cpuv), won(a.k28.jcpa), won(a.k28.fcpa), won(a.k28.cost)].join('|')); }
    L.push('', '## 그룹별 현황', 'id는 예산시트의 행 번호다. 설명과 reason에서도 이 번호(예: ' + (run[0] || { id: '6행' }).id + ')로 부른다.', ...(run.some(r => r.shaped) ? ['현재 = 적용 기간의 하루 평균 금액.'] : []), `id|매체상품|비용출처|기획전|이름|그룹|상태|변경|${evs.join('|')}|참고안${T.segs.length > 1 ? `(${T.segs[0].m}월 / ${T.segs[1].m}월)` : ''}|신호`);
    for (const r of run) L.push([r.id, `${r.media} ${r.product}`, r.src, r.pno || '-', r.name, r.grp, r.state === 'off' ? '꺼짐' : r.fixed ? '총액고정' : '집행중', (c => (c ? c.text + (c.un ? '(적용일 미확인)' : '') : '-'))(lastChange(r)), ...evs.map(k => { if (k === '소진율' && r.burnX) return '판단 제외'; const v = evNum(k, r); return v == null ? '-' : v; }), r.state === 'run' ? `${r.ref ? won(r.ref).replace(/,/g, '') : 'OFF'}${T.segs.length > 1 && !r.fixed ? ` / ${(z => (z ? won(z).replace(/,/g, '') : 'OFF'))(T.segs[1].row(r).ref)}` : ''}${r.why ? `(${r.why})` : ''}` : '-', [...r.sig, ...(r.chg ? [`${md(r.chg.n)} 세팅 변경 ${won(r.chg.from)}→${won(r.chg.to)}`] : []), ...(r.mates ? [`실적이 ${r.mates.map(q => q.id).join('+')}와 섞여 있음(소진율은 합친 기준)`] : []), ...(r.via === 'name' ? ['다른 기획전으로 돌던 같은 이름 그룹의 실적'] : []), ...(!r.idx.length && r.started ? ['로우 연결 안 됨'] : [])].join(', ') || '-'].join('|'));
    const hl = run.flatMap(r => r.hist.map(x => [r, x])), cell = v => String(v || '').replace(/\s*[|\n]\s*/g, ' / '), rec = hl.filter(([, x]) => x.st !== '취소' && x.st !== '대기' && T.apply - C.dnum(histOn(x) || '2000-01-01') <= 14);
    if (rec.length) L.push('', '## 타겟 · 소재 변경 이력 (최근 14일)', '변경 전 = 적용일 전날까지 최대 7일, 변경 후 = 적용일 다음 날부터 어제까지. 적용일 당일은 뺐다. ROAS는 총결제. 적용일이 미확인이면 아래 날짜는 요청일이고 전후 실적을 계산하지 않았다.', '행|적용일|구분|변경 내용|변경 전 실적|변경 후 실적', ...rec.map(([r, x]) => { const s = histStat(T, r, x); return [r.id, x.app ? md(C.dnum(x.app)) : `적용일 미확인(${md(C.dnum(x.req))} 요청)`, x.kind, cell(x.text), s ? histText(r, s.before) : '-', s ? histText(r, s.after) : '-'].join('|'); }));
    const dec = T.hist.filter(x => x.st === '대기'); if (dec.length) L.push('', '## 결정할 변경', '아직 진행하지 않고 결정을 기다리는 변경이다. 오늘 실적을 보고 진행할지 ideas에 적는다.', '행|기획전|지면|구분|변경 내용|요청일', ...dec.map(x => [x, x.row || {}]).map(([x, r]) => [r.id || '-', cell([x.pno || r.pno, x.name || r.name].filter(Boolean).join(' ')) || '-', [x.media || r.media, x.product || r.product, x.tg || (x.row ? rowTg(r) : '')].filter(Boolean).join(' '), x.kind, cell(x.text), x.req ? md(C.dnum(x.req)) : '-'].join('|')));
    const fr = v => (v && v.cost > 0 ? pc(v.trev / v.cost * 100) : '-'), fc = v => (v && v.none ? '당일 실적 없음' : v ? `${v.cost == null ? '-' : won(v.cost)}/${won(v.trev)}/${v.cost == null ? '-' : fr(v)}` : '-');
    L.push('', `## 예상 실적 (지금 세팅대로, 광고비/총결제거래액/총결제ROAS)`, `앞으로 쓸 돈은 최근 7일 ROAS로 번다고 본 값.`, `구분|${T.now ? `${md(T.D)} ${T.now.hour}시까지|` : ''}${md(T.D)} 마감 예상|이번 주 예상|${+C.iso(T.D).slice(5, 7)}월 예상|월 목표`);
    const fs = forecast(T, r => r.cur), all = fs.filter(x => x.total), addUp = k => (all.every(x => x[k]) ? { cost: all.every(x => x[k].cost != null) ? sum(all, x => x[k].cost) : null, trev: sum(all, x => x[k].trev) } : null);
    if (all.length > 1) fs.push({ name: '전체 합산', sofar: addUp('sofar'), today: addUp('today'), week: addUp('week'), month: addUp('month'), target: addUp('target') });
    for (const x of fs) L.push([x.name, ...(T.now ? [fc(x.sofar)] : []), fc(x.today), fc(x.week), fc(x.month), x.target ? `${won(x.target.cost)}/${won(x.target.trev)}` : '-'].join('|'));
    if (T.now) { L.push('', `## 당일 실적 (${md(T.D)} ${T.now.hour}시까지)`, '하루가 끝나지 않은 숫자다. 거래액은 늦게 잡힐 수 있으니 이것만으로 크게 바꾸지 말고 금주 누적과 합친 판정ROAS로 본다.', ...(T.now.hasCost ? [] : MEDIA.filter(m => T.scope.some(r => r.media === m)).map(m => `- ${m}: 당일 광고비를 받지 못했다. 당일 ROAS와 남은 금액을 계산하지 않는다.`)), `id|${T.now.hasCost ? '광고비|' : ''}총결제거래액|${T.now.hasCost ? '총결제ROAS|' : ''}총결제고객수|가입|첫구매`); for (const r of run) if (r.now) L.push([r.id, ...(T.now.hasCost ? [won(r.now.cost)] : []), won(r.now.trev), ...(T.now.hasCost ? [fr(r.now)] : []), ...['tpay', 'join', 'fp'].map(k => (T.now.cols.includes(k) ? won(r.now[k]) : '-'))].join('|')); const no = run.filter(r => r.noNow && r.state === 'run'); if (no.length) L.push(`당일 실적 없음: ${no.map(r => r.id).join(' ')}. 0이 아니라 받지 못한 것이다. 이 행의 판정ROAS는 어제까지 실적으로만 계산했다.`); }
    const dt = run.filter(r => r.dated); if (dt.length) L.push('', '## 날짜별 금액이나 종료일이 정해진 행', '적지 않으면 아래 금액 그대로 쓴다. 바꾸려면 days에 날짜별로 적는다. 아래에 없는 날은 집행하지 않는다.', ...dt.map(r => `${r.id}|${r.name}|${T.sheet.days.map((n, i) => (n >= T.apply && r.plan[i] ? `${md(n)} ${won(r.plan[i])}` : '')).filter(Boolean).join(', ')}`));
    const wait = T.scope.filter(r => r.state === 'wait');
    if (wait.length) { L.push('', '집행 예정(금액은 이미 떼어 둠)'); for (const r of wait) L.push(`${r.id}|${r.media} ${r.product}|${r.src}|${r.pno}|${r.name}|${T.sheet.days.map((n, i) => (n >= T.apply && r.plan[i] ? `${md(n)} ${won(r.plan[i])}` : '')).filter(Boolean).join(', ')}`); }
    const leak = [...run.map(r => [r, offDays(T, r)]).filter(x => x[1].length).map(([r, l]) => [r.id, `${r.media} ${r.product}`, r.src, r.pno || '-', label(r), spentOn(l), '시트에서 OFF']), ...T.linked.stray.map(x => [x.sib ? x.sib.join(' ') + ' 옆' : '-', `${x.media} ${x.product}`, x.src, x.pno || '-', x.name || '-', spentOn(x.days), x.sib ? '시트에 기획전은 있으나 이 그룹 행이 없음' : '시트에 행이 없음'])];
    if (leak.length) L.push('', '## 경고: 시트에 행이 없거나 OFF인데 지출이 있는 집행 (이번 주)', '쓴 돈에는 이미 들어 있다. 매체에서 꺼졌는지 확인이 필요하면 ideas에 적는다.', 'id|매체상품|비용출처|기획전|그룹 이름|날짜별 지출|상태', ...leak.map(x => x.join('|')));
    const tg = new Map(); for (const r of run) if (r.tgt) { const k = [r.tgt.text, r.tgt.opt].join('|'); if (!tg.has(k)) tg.set(k, []); tg.get(k).push(r.id); }
    if (tg.size) { L.push('', '## 그룹별 타겟팅 (미디어믹스 기준. 타겟 제안은 이 내용과 겹치지 않게)', 'id|타겟팅|최적화'); for (const [k, ids] of tg) L.push(`${ids.join(' ')}|${k}`); }
    const ads = run.filter(r => r.ads.length > 1 && r.state === 'run');
    if (ads.length) { L.push('', '## 소재별 최근 7일 (그룹마다 광고비 큰 순 4개. 신규고객확대는 가입이 나온 소재를 모두 넣음)', 'id|소재|광고비|총결제ROAS|CTR|가입|가입CPA|첫구매|집행일수'); for (const r of ads) for (const a of r.ads.filter((a, i) => i < 4 || (r.src === '신규고객확대' && a.join > 0))) L.push([r.id, a.name, won(a.cost), pc(a.roas), a.ctr == null ? '-' : a.ctr.toFixed(2) + '%', won(a.join), won(a.jcpa), won(a.fp), a.days].join('|')); }
    L.push('', '## 기획전별 지면 운영', '켜짐 = 운영 중, 꺼짐 = 시트에 있으나 OFF, 미운영 = 시트에 없음. ROAS(총결제)는 최근 두 달 누적.', `비용출처|기획전|이름|${PLACES.map(p => p.join(' ').trim()).join('|')}`);
    for (const g of placements(T, o.similar)) L.push([g.src, g.pno, g.name, ...g.cells.map(c => `${{ run: '켜짐', wait: '예정', off: '꺼짐', none: '미운영' }[c.st]}${c.cost > 0 ? ` ROAS ${pc(c.roas)}(${won(c.cost)}원)` : ''}${c.like.length ? ` 비슷한 기획전: ${c.like.map(x => `${x.name} ${pc(x.roas)}(${won(x.cost)}원, ~${x.last})`).join(', ')}` : ''}`)].join('|'));
    const hs = history(T);
    if (hs.length) { L.push('', '## 지난 조정과 결과 (조정 전 3일 → 후 최대 3일 총결제ROAS)'); for (const h of hs) L.push(`${h.date}|${h.now || '-'}|${h.name}|${h.what}|${h.status === 'hold' ? '담당자가 보류' : '적용'}|${pc(h.before)} → ${h.status === 'hold' || !h.afterDays ? '-' : `${pc(h.after)}(${h.afterDays}일)`}`); }
    L.push('', '## 답 형식', '먼저 오늘 판단을 5줄 안으로 설명하고, 이어서 아래 모양의 JSON 코드블록 하나를 붙여 주세요. 화면이 이 JSON을 읽습니다.',
      `- rows: 그룹별 현황의 모든 그룹(${run.length}개). 바꾸지 않는 그룹도 넣고 budget에 현재 금액을 그대로 적는다. action은 증액 · 감액 · 유지 · OFF 중 하나. 유지는 reason을 한 문장으로 짧게 쓰고 evidence는 비워도 된다. budget은 ${T.segs.length > 1 ? `${segName(T.segs[0])} 하루 평균 금액, budget2는 ${segName(T.segs[1])} 하루 평균 금액(둘 다 빠짐없이 적는다. action은 budget 기준. 총액고정 행은 두 달을 나누지 않으므로 budget만 적는다)` : T.span > 1 ? '적용 기간의 하루 평균 금액' : '하루 예산'}, 끄면 0. 이미 꺼진 그룹을 그대로 두면 유지에 0, 다시 켜면 증액.${T.span > 1 ? ` 행사 종료처럼 날짜별 금액이 정해진 행만 days에 적는다. 요일 효율 때문에 나누지는 않는다. 예: "days":{"${C.iso(T.to)}":50000}` : ''}`, '- ideas: 시트에 없는 지면 · 타겟을 새로 켜거나, 소재 · 타겟 · 입찰처럼 예산이 아닌 조치. 금액이 들지 않으면 budget은 0. 기존 그룹에 대한 조치면 id를 적는다.', `- ideas의 todo는 대행사가 할 일이다. ${o.agency && o.agency.trim() ? 'reply와 같은 말투로 쓰고, reply에 이미 적은 요청은 다시 넣지 않는다' : '짧은 명사형으로 쓰고 행 번호는 쓰지 않는다'}. 대행사가 할 일이 없으면 빈 문자열로 둔다.`, `- product는 ${PRODUCTS.map(p => p[1]).join(' · ')} 중 하나.`,
      `- evidence: 위 '그룹별 현황' 표에서 그대로 옮긴 숫자. metric은 열 이름(${evs.join(', ')}), 단위 기호 없이.`, '- 근거가 표에 없으면 지어내지 말고 reason에 추정이라고 적는다. confidence는 상 · 중 · 하.', ...(o.agency && o.agency.trim() ? ['- agency: 대행사 의견마다 하나. verdict는 반영 · 일부 반영 · 보류 중 하나, lines는 그 의견이 적힌 줄 번호(위 표의 C번호)를 모두 적고, comment는 요약하지 말고 빈 문자열로 둔다. ids는 그 의견이 가리키는 행의 id 전부(특정 행이 아니면 빈 배열). 형식: "agency":[{"lines":["C1"],"ids":["6행"],"comment":"","verdict":"보류","reply":"답변"}]', "- reply는 짧은 명사형으로 쓴다. 조치가 여러 개면 줄바꿈(\\n)으로 나눈다. 숫자는 꼭 필요할 때만 쓴다. 대행사에 받을 것이 있을 때만 '공유 부탁드립니다', '제안 요청'처럼 쓴다. 행 번호는 쓰지 않는다. 코멘트에 지면이 여러 개면 지면마다 답을 빠뜨리지 않는다. 예시:", '  진행', '  확인, 내일까지 모니터링 후 격차 유지되면 교체', '  당일 거래액 발생해 기존 소재 유지, 고단가 아우터 소재 추가', '  모먼트는 CTR 낮아 타겟 유지하고 소재 교체 제안 요청', '  진행해주시고 적용할 연령대 공유 부탁드립니다'] : []), '```json',
      '{"summary":"오늘 핵심 한두 문장",', ` "rows":[{"id":"6행","action":"증액","budget":70000,${T.segs.length > 1 ? '"budget2":60000,' : ''}"reason":"왜","effect":"기대 효과","confidence":"중","evidence":[{"id":"6행","metric":"총결제ROAS7일","value":512}]},`, `         {"id":"7행","action":"유지","budget":50000,${T.segs.length > 1 ? '"budget2":50000,' : ''}"reason":"한 문장","evidence":[]}],`, ' "ideas":[{"type":"지면|타겟|소재|입찰|기타","id":"","src":"거래액확대","pno":"123456","product":"홈피드","title":"한 줄 제안","todo":"대행사가 할 일","budget":50000,"reason":"왜","effect":"기대 효과","confidence":"중","evidence":[]}]}', '```');
    return L.join('\n');
  }

  // ── 답 읽기 · 검산 ──────────────────────────────────────────────────
  function jsonIn(text) {
    const raw = String(text || '').replace(/\u00a0/g, ' '); return jsonOf(raw) || jsonOf(raw.replace(/[“”]/g, '"'));      // 이유 문장 안의 둥근 따옴표를 바꾸면 JSON이 깨지므로 그대로 먼저 읽는다
  }
  function jsonOf(t) {
    const found = [];
    for (let i = t.indexOf('{'); i >= 0; i = t.indexOf('{', i + 1)) {
      let d = 0, q = false, j = i;
      for (; j < t.length; j++) { const c = t[j]; if (q) { if (c === '\\') j++; else if (c === '"') q = false; } else if (c === '"') q = true; else if (c === '{') d++; else if (c === '}' && !--d) break; }
      if (j >= t.length) continue;
      try { const o = JSON.parse(t.slice(i, j + 1).replace(/,\s*([}\]])/g, '$1')); if (o && (Array.isArray(o.rows) || Array.isArray(o.ideas))) { found.push(o); i = j; } } catch (e) { /* 다음 괄호부터 */ }
    }
    // 답이 여러 덩어리로 나뉘어 오면 합친다. 같은 행은 뒤의 것, 제안 · 코멘트 답변은 행이 겹치면(고쳐 쓴 답) 뒤의 것만
    const ids = o => new Set((o.rows || []).map(x => String((x && x.id) || '').trim().toUpperCase()));
    return found.reduce((a, b) => {
      if (!a) return b;
      const A = ids(a), B = ids(b), again = [...B].some(x => A.has(x)), l = (o, k) => (Array.isArray(o[k]) ? o[k] : []), both = k => (again && l(b, k).length ? b[k] : l(a, k).concat(l(b, k)));
      return { ...a, ...b, summary: b.summary || a.summary, rows: l(a, 'rows').filter(x => !B.has(String((x && x.id) || '').trim().toUpperCase())).concat(l(b, 'rows')), ideas: both('ideas'), agency: both('agency') };
    }, null);
  }
  // 요약을 복사한 뒤나 답을 넣은 뒤에 시트 행이 바뀌어도 답을 잃지 않게, 예전 행 번호를 같은 광고의 지금 행 번호로 잇는다
  const rowIds = sheet => sheet.rows.map(r => ({ id: r.id, no: r.no, key: r.key, gid: r.gid }));
  function linkIds(old, now) {
    const to = new Map(), left = [...now];
    for (const same of [(a, b) => a.key === b.key && a.gid === b.gid, (a, b) => a.key === b.key, (a, b) => a.gid && a.gid === b.gid && a.key.split('|').slice(0, 2).join() === b.key.split('|').slice(0, 2).join()])
      for (const r of old) { if (to.has(r.id)) continue; const i = left.findIndex(x => same(r, x)); if (i >= 0) to.set(r.id, left.splice(i, 1)[0].id); }
    return { to, same: old.length === now.length && old.every(r => to.get(r.id) === r.id) };
  }
  // 앱이 가진 시트와 지금 시트의 행이 같은 줄에 있는지. 다르면 붙여넣을 때 금액이 다른 행으로 밀린다
  function rowDiff(a, b) { const o = rowIds(a), n = rowIds(b), k = linkIds(o, n), on = new Set(k.to.values()); return { same: k.same, added: n.filter(r => !on.has(r.id)).map(r => r.id), gone: o.filter(r => !k.to.has(r.id)).length }; }
  function moveSt(st, link) { const out = {}; for (const [k, v] of Object.entries(st || {})) { const n = /행$/.test(k) ? link.to.get(k) : k; if (n) out[n] = v; } return out; }
  function moveAnswer(text, old, link) {
    const o = link.same ? null : jsonIn(text); if (!o) return text;
    const id = v => link.to.get(idOf(old, v)) || '', say = v => (typeof v === 'string' ? v.replace(/(?<![\d.,])(\d{1,4})\s*행(?![가-힣]*사)/g, (m, n) => link.to.get(n + '행') || m) : v), l = v => (Array.isArray(v) ? v : []);
    const one = x => { const y = Object.fromEntries(Object.entries(x).map(([k, v]) => [k, say(v)])); if (Array.isArray(x.evidence)) y.evidence = x.evidence.map(e => (e && e.id ? { ...e, id: id(e.id) } : e)); return y; };
    return JSON.stringify({ ...o, summary: say(o.summary), rows: l(o.rows).filter(x => x && id(x.id)).map(x => ({ ...one(x), id: id(x.id) })), ideas: l(o.ideas).map(x => ({ ...one(x), id: x.id ? id(x.id) : '' })), agency: l(o.agency).map(x => ({ ...one(x), ids: (Array.isArray(x.ids) ? x.ids : x.id ? [x.id] : []).map(id).filter(Boolean) })) }, null, 1);
  }
  const amount = v => (typeof v === 'number' ? (isFinite(v) ? v : null) : /^off$/i.test(String(v || '').trim()) ? 0 : money(v));
  function parseAnswer(T, text) {
    const o = jsonIn(text);
    if (!o) throw new Error('답에서 JSON을 찾지 못했습니다. Claude의 답 전체를 복사했는지, 중간에 끊기지 않았는지 확인해 주세요');
    const by = new Map(T.scope.map(r => [r.id, r])), warn = [], rows = new Map(), ideas = []; let acts = 0;
    const evid = list => (Array.isArray(list) ? list : []).map(e => {
      const r = by.get(idOf(T.scope, e.id)), k = sq(e.metric), num = typeof e.value === 'number' ? e.value : parseFloat(String(e.value).replace(/[,%원\s]/g, ''));
      const real = r && EV[k] ? evNum(k, r) : null;
      return { id: r ? r.id : String(e.id || ''), metric: k, value: num, real, ok: real != null && Math.abs(real - num) <= Math.max(DP[k] ? 0.011 : 1, Math.abs(real) * 0.01) };
    });
    const text1 = v => (v == null ? '' : String(v)).trim(), two = T.segs.length > 1, one2 = [], cut = [];
    // 바꾸는 금액은 만원 단위로 맞춘다. 지금 금액 그대로면 끝수를 건드리지 않는다
    const step = (v, cur, id) => { const z = Math.abs(v - cur) < 1 ? cur : v > 0 ? Math.max(Math.round(v / T.P.unit), 1) * T.P.unit : 0; if (Math.abs(z - v) >= 1 && !cut.includes(id)) cut.push(id); return z; };
    for (const x of o.rows || []) {
      const id = idOf(T.scope, x.id), r = by.get(id);
      let b = amount(x.budget); if (b == null && r) b = /유지/.test(x.action || '') ? r.cur : /OFF/i.test(x.action || '') ? 0 : null;
      if (!r) { warn.push(`${id || '(id 없음)'}: 시트에 없는 행이라 뺐습니다`); continue; }
      if (b == null || b < 0) { warn.push(`${id}: 금액을 읽지 못해 뺐습니다`); continue; }
      if (rows.has(id)) warn.push(`${id}: 두 번 나와 뒤의 것을 썼습니다`);
      if (r.state === 'wait' || r.state === 'done') { warn.push(`${id}: ${r.state === 'wait' ? '집행 예정' : '이번 주 집행이 끝난'} 행이라 뺐습니다`); continue; }
      // 유지라고 했으면 끝수 차이는 현재 금액으로 맞추고, 말과 금액이 다르면 금액을 쓰되 알린다
      const act = (/증액|감액|유지|OFF/i.exec(text1(x.action)) || [''])[0].toUpperCase(), n = act === '유지' && Math.abs(b - r.cur) < T.P.unit ? r.cur : step(b, r.cur, id), real = n === r.cur ? '유지' : n === 0 ? 'OFF' : n > r.cur ? '증액' : '감액';
      if (act && act !== real && !x.days && !(act === 'OFF' && n === 0)) warn.push(`${id}: 답에는 '${act}'인데 금액은 ${won(r.cur)} → ${won(n)}원(${real})입니다. 금액대로 읽었습니다`);
      acts += act ? 1 : 0;
      const d = {}; let next = null, acts2 = '';
      // 월이 바뀌는 기간: budget = 이번 달 하루 평균, budget2 = 다음 달 하루 평균 → 날짜별 금액으로 바꿔 둔다
      if (two && !r.fixed) {
        next = amount(x.budget2); if (next == null || next < 0) { next = n; one2.push(id); } next = step(next, r.cur, id);
        if (n !== r.cur || next !== r.cur) T.segs.forEach((s, i) => Object.assign(d, segDays(T, s, r, i ? next : n)));
        const way = v => (v === r.cur ? '유지' : v === 0 ? 'OFF' : v > r.cur ? '증액' : '감액'); if (way(n) !== way(next)) acts2 = `${T.segs[0].m}월 ${way(n)} · ${T.segs[1].m}월 ${way(next)}`;
      }
      for (const [k, w] of Object.entries(x.days && typeof x.days === 'object' ? x.days : {})) { const iso = dateOf(k), m = T.sheet.days.find(q => (iso ? C.iso(q) === iso : String(k).trim().charAt(0) === C.WD[C.dow(q)]) && q >= T.apply && q <= T.to), z = amount(w); if (m != null && z != null && z >= 0) d[C.iso(m)] = step(z, r.plan[T.sheet.days.indexOf(m)], id); }
      const has = Object.keys(d).length > 0, gap = has ? dayMean(T, r, daysOf(T, r, n, d)) - dayMean(T, r, daysOf(T, r, r.cur)) : 0;
      rows.set(id, { id, next, action: acts2 ? acts2 : has ? (gap > 0.5 ? '증액' : gap < -0.5 ? '감액' : '요일별') : real, budget: n, days: has ? d : null, reason: text1(x.reason), effect: text1(x.effect), conf: text1(x.confidence), ev: evid(Array.isArray(x.evidence) ? x.evidence.map(e => ({ id, ...e })) : []) });
    }
    const lost = T.scope.filter(r => (r.state === 'run' || r.state === 'off') && !rows.has(r.id)).map(r => r.id);
    if (lost.length) warn.push(`답에 빠진 그룹 ${lost.length}개: ${lost.join(', ')}. 지금 금액을 그대로 둡니다${acts ? '' : '. 바꾸는 그룹만 적던 예전 형식의 답으로 보입니다'}`);
    if (cut.length) warn.push(`만원 단위가 아닌 금액을 만원 단위로 맞춘 행 ${cut.length}개: ${cut.join(', ')}`);
    if (one2.length) warn.push(`${T.segs[1].m}월 금액(budget2)이 없는 그룹 ${one2.length}개: ${one2.join(', ')}. ${T.segs[0].m}월과 같은 금액으로 넣었습니다`);
    (o.ideas || []).forEach((x, i) => {
      const r = by.get(idOf(T.scope, x.id)), p = PRODUCTS.find(([, n]) => sq(x.product).includes(n)) || (/모먼트/.test(x.product || '') ? PRODUCTS[0] : mediaOf(x.product) === IG ? [IG, '기타'] : null);
      ideas.push({ i, type: text1(x.type) || '기타', id: r ? r.id : '', src: srcOf(x.src || '') || (r ? r.src : ''), pno: pnoOf(x.pno) || (r ? r.pno : ''), media: p ? p[0] : r ? r.media : '', product: p ? p[1] : r ? r.product : '', title: text1(x.title), todo: text1(x.todo), budget: Math.max(0, Math.round(amount(x.budget) || 0)), reason: text1(x.reason), effect: text1(x.effect), conf: text1(x.confidence), ev: evid(x.evidence) });
    });
    const agency = (Array.isArray(o.agency) ? o.agency : []).map((x, i) => ({ i, comment: text1(x.comment), verdict: text1(x.verdict), reply: text1(x.reply), lines: (Array.isArray(x.lines) ? x.lines : x.lines != null ? [x.lines] : []).map(v => parseInt(String(v).replace(/\D/g, ''), 10)).filter(v => v > 0), ids: [...new Set((Array.isArray(x.ids) ? x.ids : x.id ? [x.id] : []).map(v => idOf(T.scope, v)))].filter(v => by.has(v)) })).filter(x => x.comment || x.reply);
    return { summary: text1(o.summary), rows, ideas, agency, warn, lost };
  }

  // 답에 빠진 그룹만 같은 대화에서 다시 묻는 글
  const askLost = (T, ids) => [`방금 답의 rows에 아래 그룹 ${ids.length}개가 빠졌습니다. 이 그룹만 같은 JSON 형식(\`\`\`json 블록, rows만)으로 답해 주세요. 바꾸지 않아도 action은 유지, budget${T.segs.length > 1 ? `(${T.segs[0].m}월)과 budget2(${T.segs[1].m}월)` : ''}은 지금 금액으로 적고 reason을 한 문장 적어 주세요. 앞에서 답한 그룹은 다시 적지 마세요.`, '', 'id|매체 상품|비용출처|기획전|그룹|지금 하루 금액', ...T.scope.filter(r => ids.includes(r.id)).map(r => `${r.id}|${r.media} ${r.product}|${r.src}|${r.pno}|${r.grp}|${r.cur ? won(r.cur) : 'OFF'}`)].join('\n');

  // 고친 금액(st: {행id: {s:'ok', v: 하루 금액, d: {날짜: 그날 금액}}}, 새로 해볼 것은 'i0': {s:'ok'|'hold', v})을 반영한 금액과 한도 확인
  // 정하는 순서: 날짜별로 고친 금액 → 고친 하루 평균 → Claude 가 days 로 적은 금액 → 총액 고정은 남은 돈을 나눈 것 → Claude 의 하루 평균을 요일별로 → 시트 금액
  function check(T, ans, st = {}) {
    const fromAns = capSplit(T, ans, st), byWeek = new Set(), over = (l, d) => (d ? l.map((x, i) => { const v = T.sheet.days[i] >= T.apply ? d[C.iso(T.sheet.days[i])] : null; return v != null ? v : x; }) : l);
    const said = (r, a) => (a.days ? daysOf(T, r, a.budget, a.days) : fromAns.get(r.id) || spread(T, r, a.budget));
    // 조정 금액 = 고친 금액 → Claude 제안 → 지금 금액. all = 고치기 전 Claude 제안 그대로
    const eff = (r, all) => { const a = ans && ans.rows.get(r.id), s = all ? {} : st[r.id] || {}; if (s.s === 'hold') return daysOf(T, r, r.cur); return over(s.v != null ? spread(T, r, s.v) : a ? said(r, a) : daysOf(T, r, r.cur), s.d); };
    const base = (r, all) => { const a = ans && ans.rows.get(r.id), s = all ? {} : st[r.id] || {}; if (s.s === 'hold') return r.cur; if ((s.d && Object.keys(s.d).length) || (s.v == null && a && (a.days || fromAns.has(r.id)))) return null; return s.v != null ? s.v : a ? a.budget : r.cur; };
    const memo = [new Map(), new Map()], val = (r, all) => { const m = memo[all ? 1 : 0]; if (!m.has(r.id)) { const v = base(r, all); m.set(r.id, v != null ? v : dayMean(T, r, eff(r, all))); } return m.get(r.id); };
    const rest = (r, all) => sum(eff(r, all).filter((_, i) => T.sheet.days[i] >= T.apply), x => x), mean = (r, all) => dayMean(T, r, eff(r, all));
    const ideas = ans ? ans.ideas.map(x => { const s = st['i' + x.i] || {}; return { x, s: s.s || '', v: s.v != null ? s.v : x.budget }; }) : [];
    // 기존 행의 금액은 rows 로만 바꾼다 — 제안에 id 가 있으면 금액은 세지 않는다 (두 번 더해지지 않게)
    const money1 = ideas.filter(k => k.v > 0 && !k.x.id), res = { pools: {}, caps: [], errors: [], errFit: [], soft: new Set(), warns: [], val: new Map(), mean: new Map(), byWeek, days: new Map(), plan: new Map(), chg: new Set() };
    for (const r of T.scope) { const l = eff(r, false), now = daysOf(T, r, r.cur); res.val.set(r.id, val(r, false)); res.days.set(r.id, l); res.plan.set(r.id, now); res.mean.set(r.id, dayMean(T, r, l)); if (l.some((x, i) => x !== now[i])) res.chg.add(r.id); const s = st[r.id] || {}, a = ans && ans.rows.get(r.id); if (!s.d && (s.v != null || (a && !a.days))) byWeek.add(r.id); }
    const calc = all => {
      const on = money1.filter(k => k.s === 'ok' || (all && k.s !== 'hold'));
      const pool = (m, s) => sum(segRows(T, s, [m]), r => segMean(T, s, eff(r, all))) + sum(on.filter(k => k.x.media === m && POOL.includes(k.x.src)), k => k.v);
      const cap = c => sum(c.rows, r => (r.state === 'done' || (r.state === 'off' && !val(r, all)) ? 0 : rest(r, all))) + sum(on.filter(k => `${k.x.src}|${k.x.pno}` === c.key && !POOL.includes(c.src)), k => k.v * c.left);
      return { pool, cap };
    };
    const A = calc(true), B = calc(false);
    for (const s of T.segs) for (const p of s.limits) {
      const m = s.key(p), name = (p.groups ? `${p.groups.join(' + ')} 합계` : p.key) + (T.segs.length > 1 ? ` ${segName(s)}` : ''), v = { avail: p.avail, cur: p.cur, plan: sum(p.media, k => A.pool(k, s)), done: sum(p.media, k => B.pool(k, s)) };
      const tol = TOL / s.span; v.over = p.avail != null && v.done > p.avail + tol; v.keep = v.over && v.done <= p.cur + 0.5; v.planOver = p.avail != null && v.plan > p.avail + tol; res.pools[m] = v;
      if (v.keep) res.warns.push(`${name}: ${p.own ? '직접 정한 목표예산' : '월 목표로 계산한 금액'}보다 하루 ${won(v.done - p.avail)}원 많습니다. 지금 세팅보다 늘린 것은 아니라 복사는 막지 않습니다`);
      else if (v.over) res.soft.add(res.errors.length), res.errFit[res.errors.length] = m, res.errors.push(s.span > 1 ? `${name}: 기간 합계 ${won(v.done * s.span)}원이 한도 ${won(p.avail * s.span)}원(하루 ${won(p.avail)}원 × ${s.span}일)보다 ${won((v.done - p.avail) * s.span)}원 많습니다` : `${name}: 조정 금액 합계가 쓸 수 있는 금액보다 하루 ${won(v.done - p.avail)}원 많습니다`);
      else if (T.mode !== 'eff' && p.avail != null && v.done < p.avail - T.P.unit) res.warns.push(`${name}: 하루 ${won(p.avail - v.done)}원이 남습니다`);
      if (p.avail == null && T.scope.some(r => p.media.includes(r.media) && !r.fixed)) res.warns.push(`${name}: 예산이 없어 합계를 확인하지 못했습니다`);
    }
    for (const c of T.caps) {
      const v = { c, plan: A.cap(c), done: B.cap(c) }; const left = Math.max(0, c.rest); v.over = c.total > 0 && v.done > left + TOL; v.planOver = c.total > 0 && v.plan > left + TOL; res.caps.push(v);
      if (v.over) res.soft.add(res.errors.length), res.errFit[res.errors.length] = c.key, res.errors.push(`${c.src} 기획전 ${c.pno} ${c.name}: 남은 총예산보다 ${won(v.done - Math.max(0, c.rest))}원 많습니다`);
    }
    for (const r of T.scope) { const now = res.plan.get(r.id), v = res.days.get(r.id).find((x, i) => T.sheet.days[i] >= T.apply && x > 0 && x < T.P.min && x !== now[i]); if (v != null && !r.fixed) res.errors.push(`${r.id} ${label(r)}: ${won(v)}원은 최소 일예산 ${won(T.P.min)}원보다 적습니다`); }
    for (const k of money1.filter(k => k.s === 'ok')) {
      const { x } = k;
      if (!x.media || !x.src) res.errors.push(`새로 해볼 것 '${x.title}': 상품이나 비용출처가 없어 어느 예산인지 알 수 없습니다`);
      else if (!POOL.includes(x.src) && !T.caps.some(c => c.key === `${x.src}|${x.pno}`)) res.errors.push(`새로 해볼 것 '${x.title}': ${x.src} 기획전 ${x.pno || '?'}의 총예산이 시트에 없습니다`);
      if (k.v < T.P.min) res.errors.push(`새로 해볼 것 '${x.title}': 최소 일예산보다 적습니다`);
    }
    // 새로 시작한 그룹(오늘이 이틀째까지 = 어제까지 집행 1일 이하, 누적 10만원 미만)은 OFF 기준을 미룬다
    const fresh = r => r.all.days < 2 && r.all.cost < DEF.minCost;
    // 판단 원칙과 어긋난 행은 알리기만 하고 금액은 바꾸지 않는다
    if (ans || Object.keys(st).length) {
      const run = T.scope.filter(r => r.state === 'run' || r.state === 'off'), m = r => res.mean.get(r.id), say = (t, l, f) => { if (l.length) res.warns.push(`${t}: ${l.map(f).join(', ')}`); }, nowOf = r => dayMean(T, r, res.plan.get(r.id)), sale = run.filter(r => r.src === '거래액확대' && r.judge != null && r.hasData);
      say(`증액 누락. 판정ROAS ${T.P.goal}% 이상인데 늘리지 않은 행`, sale.filter(r => r.state === 'run' && r.judge >= T.P.goal && T.segs.every(s => segMean(T, s, res.days.get(r.id)) <= segMean(T, s, res.plan.get(r.id)) + 0.5)), r => `${r.id}(${pc(r.judge)})`);
      if (C.dow(T.apply) !== 1) say(`OFF 누락. 판정ROAS ${T.P.low}% 미만인데 켜 둔 행`, sale.filter(r => r.judge < T.P.low && m(r) > 0 && !r.lday && !fresh(r) && !r.chgToday), r => `${r.id}(${pc(r.judge)})`);
      say('오늘 타겟 · 소재를 바꾼 행인데 OFF', run.filter(r => { const i = T.sheet.days.indexOf(T.apply); return r.chgToday && r.state === 'run' && !(res.days.get(r.id)[i] > 0); }), r => r.id);
      if (ans) say('행 누락. Claude 답에 없는 그룹', ans.lost, x => x);
      if (ans) say('날짜별 금액이 정해진 행인데 days 없이 금액만 바뀐 행(적힌 날마다 같은 금액으로 넣음)', run.filter(r => { const a = ans.rows.get(r.id), v = r.plan.filter((x, i) => x > 0 && T.sheet.days[i] >= T.apply); return r.dated && a && !a.days && a.budget > 0 && a.budget !== r.cur && !(st[r.id] || {}).d && v.some(x => x !== v[0]); }), r => r.id);
    }
    const adds = all => money1.filter(k => k.s === 'ok' || (all && k.s !== 'hold')).map(k => ({ media: k.x.media, product: k.x.product, src: k.x.src, v: k.v }));
    const m1 = all => r => (T.segs.length > 1 ? segMean(T, T.segs[0], eff(r, all)) : val(r, all));      // 월말 예상은 이 달 구간의 금액으로
    res.goal = { now: project(T, r => r.cur), plan: project(T, m1(true), adds(true)), done: project(T, m1(false), adds(false)) };
    if (T.mode === 'eff') for (const x of res.goal.done) if (x.ok === false) res.warns.push(`DA 전체: 조정 금액대로면 월말 예상 ${x.k === 'roas' ? `ROAS ${pc(x.proj)}로 목표 ${pc(x.goal)}` : `가입CPA ${won(x.proj)}원으로 목표 ${won(x.goal)}원`}에 못 미칩니다`);
    res.adds = adds(false); res.ideas = ideas; return res;
  }
  // 제안 전체(보류 제외)를 한도에 맞게 줄이거나 늘린다 → 바꿀 상태만 돌려준다
  function rebalance(T, ans, st, scopeKey) {
    const out = {}, ck = check(T, ans, st), val = r => ck.mean.get(r.id);
    const s = T.segs.find(q => q.limits.some(x => q.key(x) === scopeKey)), p = s && s.limits.find(x => s.key(x) === scopeKey);
    if (p && T.segs.length > 1) {      // 한 달치만 맞춘다 → {행id: {날짜: 금액}}
      if (p.avail == null) return out;
      const v1 = r => segMean(T, s, ck.days.get(r.id)), rs = segRows(T, s, p.media).filter(r => v1(r) > 0), free = rs.filter(r => (r.state === 'run' || r.state === 'off') && (st[r.id] || {}).s !== 'hold');
      const extra = sum(ck.ideas.filter(k => k.s !== 'hold' && k.v > 0 && !k.x.id && p.media.includes(k.x.media) && POOL.includes(k.x.src)), k => k.v);
      const f = fit(free.map(v1), p.avail - extra - sum(rs.filter(r => !free.includes(r)), v1), T.P); if (!f.ok) return null;
      free.forEach((r, i) => { out[r.id] = segDays(T, s, r, f.v[i]); });
    } else if (p) {
      if (p.avail == null) return out;
      const rs = T.scope.filter(r => p.media.includes(r.media) && !r.fixed && r.state !== 'wait' && val(r) > 0);
      const extra = sum(ck.ideas.filter(k => k.s !== 'hold' && k.v > 0 && !k.x.id && p.media.includes(k.x.media) && POOL.includes(k.x.src)), k => k.v);
      const free = rs.filter(r => (st[r.id] || {}).s !== 'hold'), kept = sum(rs.filter(r => !free.includes(r)), r => r.cur);
      const f = fit(free.map(val), p.avail - extra - kept, T.P); if (!f.ok) return null;
      free.forEach((r, i) => { out[r.id] = f.v[i]; });
    } else {
      const c = T.caps.find(x => x.key === scopeKey); if (!c || !c.total) return out;
      const extra = sum(ck.ideas.filter(k => k.s !== 'hold' && k.v > 0 && !k.x.id && `${k.x.src}|${k.x.pno}` === c.key), k => k.v * c.left);
      const on = c.rows.filter(r => (r.state === 'run' || r.state === 'off') && val(r) > 0), free = on.filter(r => (st[r.id] || {}).s !== 'hold');
      const kept = sum(on.filter(r => !free.includes(r)), r => restOf(T, r, r.cur));
      for (const [id, v] of fitCap({ ...c, rest: c.rest - extra - kept }, new Map(free.map(r => [r.id, val(r)])))) out[id] = v;
    }
    return out;
  }

  // ── 내보내기 ────────────────────────────────────────────────────────
  // 시트에 그대로 붙이는 세팅 일예산 열 — 붙여넣은 표의 줄 순서 · 빈 줄 유지
  // 복사는 첫 데이터 행부터 마지막 광고 행까지만. 그 아래 빈 줄과 TOTAL 합계표까지 넣으면 시트의 합계 수식이 숫자로 덮인다
  function pasteSpan(T) { const l = T.rows.filter(r => r.scope), last = Math.max(...(l.length ? l : T.rows).map(r => r.line)), top = +T.rows[0].id.replace(/\D/g, '') - T.rows[0].line; return { n: last + 1, from: top, to: top + last }; }
  function sheetColumn(T, ck, allDays) {
    const i0 = T.sheet.days.indexOf(T.apply);
    return sheetCells(T, ck, T.sheet.days.slice(i0, allDays ? undefined : i0 + T.span).map((_, j) => i0 + j)).slice(0, pasteSpan(T).n).map(l => l.join('\t')).join('\n');
  }
  // 하루치 열 하나
  const dayColumn = (T, ck, n) => sheetCells(T, ck, [T.sheet.days.indexOf(n)]).slice(0, pasteSpan(T).n).map(l => l[0]).join('\n');
  // 예산시트와 같은 표(제목 줄부터, 행 · 열 순서 그대로)에서 적용 기간의 세팅 칸만 조정 금액으로 바꾼 것
  // 시트에 넣는 금액은 쉼표 없는 숫자로 쓴다. '50,000'은 글자로 들어가 합계 수식에서 빠질 수 있다
  const num = v => String(Math.round(v)), plain = v => (/^\s*-?\d{1,3}(,\d{3})+(\.0+)?\s*$/.test(v) ? v.replace(/[,\s]|\.0+\s*$/g, '') : v);
  // 시트 아래쪽 합계 행의 이름 → 더할 행
  const SUMROW = [[/^(TOTAL|합계|총합계)$/i, () => true], [/^EMKT/i, r => r.src !== 'e영업'], [/^거래액확대$/, r => r.src === '거래액확대'], [/^신규고객확대$/, r => r.src === '신규고객확대'], [/^e영업$/i, r => r.src === 'e영업'], [/^(카카오|네이버|인스타그램)$/, (r, k) => r.media === k && r.src !== 'e영업']];
  function sheetTable(T, ck) {
    const i0 = T.sheet.days.indexOf(T.apply), cols = Array.from({ length: T.span }, (_, j) => i0 + j), v = sheetCells(T, ck, cols), row = r => Array.from({ length: T.sheet.lastCol + 1 }, (_, i) => plain(r[i] || ''));
    const at = new Map(T.rows.map(r => [r.line, r])), last = Math.max(...at.keys()), sumOf = r => { const k = sq(r[T.sheet.head.indexOf('비용출처')]), hit = SUMROW.find(x => x[0].test(k)); return hit && (q => hit[1](q, k)); };
    return [row(T.sheet.head), ...T.sheet.body.map((r, l) => { const o = row(r), f = l > last && !at.has(l) && sumOf(r); cols.forEach((c, j) => { o[T.sheet.setCols[c]] = f ? num(sum([...at].filter(([, q]) => f(q)), ([i]) => money(v[i][j]) || 0)) : v[l][j]; }); return o; })];
  }
  function sheetCells(T, ck, cols) {
    const by = new Map(T.rows.map(r => [r.line, r]));
    return T.sheet.body.map((cells, line) => { const r = by.get(line); return cols.map(i => {
      const raw = plain(cells[T.sheet.setCols[i]] || '');
      if (!r || !r.scope || r.state === 'wait' || r.state === 'done') return raw;
      const v = ck.days.get(r.id)[i], now = ck.plan.get(r.id)[i];
      if (v === now && !(ck.chg.has(r.id) && v)) return r.state === 'off' ? raw || 'OFF' : now ? num(now) : raw;
      if (!v) return r.fixed && T.sheet.days[i] > lastDay(T, r) ? raw : 'OFF';
      return num(v);
    }); });
  }
  const spanName = T => (T.span > 1 ? `${md(T.apply)}~${md(T.to)}` : md(T.apply));
  function newRows(T, ck) { return ck.ideas.filter(k => k.s === 'ok' && k.v > 0 && !k.x.id).map(({ x, v }) => ['', x.src, x.media, x.product, '', x.title, '', x.pno, '집행예정', ...T.sheet.days.map(n => (n >= T.apply && n <= T.to ? num(v) : ''))].join('\t')).join('\n'); }
  // ── 대행사 코멘트를 줄마다 시트 행에 붙인다 ─────────────────────────
  // 행 id · 광고그룹ID → 기획전번호 → 그룹 · 행사 이름(전체 → 일부) 순으로 찾고, 줄에 적힌 매체 · 상품 · 타겟 · 비용출처 · (여성) 같은 구분으로 좁힌다
  // 이름만 있는 줄은 제목으로 보고 아래 줄에 이어 쓴다. map = 사람이 고친 것 {줄: '행 id' | '-'}
  const cmtKey = v => sq(v).toLowerCase().replace(/[_\-·:,.()\[\]{}<>*#■□●○▶▷◆◇※~!?'"“”‘’\/|+]/g, '');
  const JOSA = /(으로|에서|까지|부터|은|는|이|가|을|를|의|도|만|에|로|와|과|및)$/;
  const GENERIC = /^(기획전|시즌오프|디스플레이|비즈보드|스마트채널|홈피드|모먼트|카카오|네이버|인스타그램?|카탈로그|이미지|동영상|소재|타겟|타겟팅|캠페인|광고그룹|그룹|광고비|거래액|거래액확대|신규고객확대|신규고객|신규가입|브랜드|브랜드비용|구매|고객|고객사|장바구니|관심사|adid|roas|cpa|ctr|cpc|cvr|예산|일예산|증액|감액|유지|제안|요청|진행|교체|효율|전환|노출|클릭|세팅|여성|남성|여성의류|크리스마스|아울렛|페스타|세일|위크|12월|11월|1월)$/;
  const HELLO = /^(?=.{0,24}$)(안녕하세요|안녕하십니까|감사합니다|수고하세요|수고하십니다|고맙습니다|확인부탁드립니다|금일의견드립니다)/;
  // ── 타겟 · 소재 변경 이력 ─────────────────────────────────────────
  // 한 건 = {id, n(넣은 순서), req 요청일, app 적용일('' = 미확인), gid, pno, name, media, product 지면, tg 타겟구분, kind, text, st, pin: 화면에서 고른 행 {gid, key}, ts, del: 지운 것}
  // 행 번호는 주차마다 바뀌므로 저장하지 않는다. 광고그룹ID → 기획전번호 + 매체 + 지면 + 타겟구분 순으로 그 주 시트의 행에 잇는다
  const HKIND = ['타겟', '소재', '신규'], HST = ['요청', '적용', '대기', '취소'], HTG = ['ADID', '관심사', 'E'];
  const HCOL = { 요청일: 'req', 적용일: 'app', 광고그룹id: 'gid', 그룹id: 'gid', 기획전번호: 'pno', 기획전명: 'name', 기획전: 'name', 매체: 'media', 지면: 'product', 상품: 'product', 상품명: 'product', 타겟구분: 'tg', 구분: 'kind', 변경내용: 'text', 내용: 'text', 상태: 'st' };
  const H8 = ['gid', 'pno', 'media', 'product', 'tg', 'kind', 'text', 'st'], H11 = ['req', 'app', 'gid', 'pno', 'name', 'media', 'product', 'tg', 'kind', 'text', 'st'];
  const rowTg = r => (r.src === 'e영업' ? 'E' : tgOf(r.grp) || tgOf(r.sub));
  const histKey = x => [x.req, x.gid, x.pno, x.media, x.product, x.tg, x.kind, sq(x.text)].join('|');
  function histDate(v, ref) {      // 2026-12-29 · 12/29 · 12.29(화). 해가 없으면 ref 에 가장 가까운 해
    const m = /^(?:(\d{4}|\d{2})[-/.])?(\d{1,2})[-/.](\d{1,2})(?:\D*)$/.exec(sq(v)); if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return '';
    const at = y => `${y}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`, r = C.dnum(ref), y = +ref.slice(0, 4), d = m[1] ? at(m[1].length === 2 ? '20' + m[1] : m[1]) : [y - 1, y, y + 1].map(at).sort((a, b) => Math.abs(C.dnum(a) - r) - Math.abs(C.dnum(b) - r))[0];
    return C.iso(C.dnum(d)) === d ? d : '';
  }
  // 여러 줄 붙여넣기. 칸은 | 나 탭으로 나누고, 제목 줄이 있으면 그 순서, 없으면 8칸(광고그룹ID부터) · 11칸(요청일부터)으로 읽는다
  function parseHist(text, { req, ref = req, have = [] } = {}) {
    const items = [], bad = [], seen = new Set(have.map(histKey)); let cols = null, dup = 0;
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim(), rq = /요청일[은:\s]*(\d{4}-\d{1,2}-\d{1,2})/.exec(line); if (!line) continue;
      if (rq) req = histDate(rq[1], ref) || req;
      const tab = raw.includes('\t'); let c = (tab ? raw : line.replace(/^열\s*:/, '').replace(/^\||\|$/g, '')).split(tab ? '\t' : '|').map(v => v.trim()); if (c.length < 6) continue;
      const h = c.map(v => HCOL[sq(v).toLowerCase()]); if (h.filter(Boolean).length >= 5) { cols = h; continue; } if (c.every(v => /^:?-{2,}:?$/.test(v))) continue;
      while (!cols && c.length > 8 && c.length !== 11 && c[c.length - 1] === '') c.pop();
      const k = cols || (c.length === 8 ? H8 : c.length === 11 ? H11 : null); if (!k) { bad.push({ line, why: `칸이 ${c.length}개라 읽지 못함(8칸 또는 11칸)` }); continue; }
      const x = { req: '', app: '', gid: '', pno: '', name: '', media: '', product: '', tg: '', kind: '', text: '', st: '' }; k.forEach((f, i) => { if (f) x[f] = /^[-–—]$/.test(c[i] || '') ? '' : c[i] || ''; });
      const w = [], dt = f => { if (!x[f]) return ''; const d = histDate(x[f], ref); if (!d) w.push(`${f === 'req' ? '요청일' : '적용일'} '${x[f]}'`); return d; };
      x.req = dt('req') || req; x.app = dt('app'); Object.assign(x, histNorm(x)); x.st = x.st || '요청';
      if (!HKIND.includes(x.kind)) w.push(`구분 '${x.kind}'`); if (!HST.includes(x.st)) w.push(`상태 '${x.st}'`); if (!x.text) w.push('변경 내용 없음'); if (!x.gid && !x.pno && !x.name) w.push('광고그룹ID와 기획전번호 없음');
      if (w.length) { bad.push({ line, why: w.join(', ') }); continue; }
      if (seen.has(histKey(x))) { dup++; continue; } seen.add(histKey(x)); items.push(x);
    }
    return { items, bad, dup };
  }
  function histNorm(x) {
    const m = mediaOf(x.media), t = sq(x.tg);
    return { gid: String(x.gid || '').replace(/\D/g, ''), pno: pnoOf(x.pno) || '', media: m || x.media || '', product: (m && productOf(m, x.product)) || x.product || '', tg: /^(e|e영업|이영업)$/i.test(t) ? 'E' : tgOf(t) || t.replace(/^[-–—]$/, '') };
  }
  // 이력 한 건 → {row} 또는 {cand: 화면에서 고를 행}. 하나로 정해지지 않으면 붙이지 않는다
  function histRow(scope, x) {
    if (x.pin) { let l = scope.filter(r => x.pin.gid && r.gid === x.pin.gid); if (l.length !== 1) l = scope.filter(r => r.key === x.pin.key); if (l.length === 1) return { row: l[0], how: '직접 고름' }; }
    const eq = r => (!x.pno || r.pno === x.pno) && (!x.media || r.media === x.media) && (!x.product || r.product === x.product) && (!x.tg || rowTg(r) === x.tg);
    let g = x.gid ? scope.filter(r => r.gid === x.gid) : []; if (g.length > 1 && g.some(eq)) g = g.filter(eq);
    if (g.length) return g.length === 1 ? { row: g[0], how: 'ID' } : { cand: g };
    if (!x.media || !x.product || (!x.pno && x.media !== IG)) return { cand: [] };
    const at = scope.filter(r => (r.pno || '') === x.pno && r.media === x.media && r.product === x.product), l = at.filter(r => rowTg(r) === x.tg);
    return l.length === 1 ? { row: l[0], how: '기획전 · 지면' } : { cand: l.length ? l : x.tg && x.kind === '신규' ? [] : at };
  }
  // 대행사 회신 글([코멘트 회신] · [추가 요청]) → 이력. '기획전번호_이름' 아래 'ㄴ 지면(타겟) - 의견'과 '> 회신'을 읽는다. Claude 는 쓰지 않는다
  // {items: [이력 + from 원래 줄, row, same 겹치는 기존 이력], skip: [{line, why}]}. 하나로 정하지 못한 것은 화면에서 확인한다
  const PLACE = '(?:인스타(?:그램)?\\s*(?:이미지|카탈로그|동영상)|(?:카카오\\s*)?(?:모먼트|디스플레이|비즈보드)|(?:네이버\\s*)?(?:스마트채널|스채|홈피드))\\s*(?:\\(\\s*(?:ADID|관심사|E|[eE이]\\s*영업)\\s*\\))?';
  const isReply = text => /^\s*\d{5,7}\s*[_ ]/m.test(text) && /^\s*[>›]/m.test(text);
  function headPlaces(v) {      // 앞머리에 이어 적힌 지면들과 나머지 글
    const m = new RegExp(`^\\s*(?:${PLACE}(?:\\s*[/,·+&]\\s*|\\s+(?=${PLACE})|(?:와|과|및)\\s*)?)+`, 'i').exec(v); if (!m) return { places: [], rest: v.trim() };
    const places = [...m[0].matchAll(new RegExp(PLACE, 'gi'))].map(([s]) => { const t = /\(\s*([^)]*)\)/.exec(s), b = sq(s.replace(/\(.*/, '')).replace('스채', '스마트채널'), p = PRODUCTS.find(([md, n]) => productOf(md, b) === n && (md !== IG || /인스타/.test(b))); return p && { media: p[0], product: p[1], tg: t ? (/adid/i.test(t[1]) ? 'ADID' : /관심사/.test(t[1]) ? '관심사' : 'E') : '' }; }).filter(Boolean);
    return { places, rest: v.slice(m[0].length).replace(/^\s*(?:은|는|도|만|의)(?=\s)/, '').replace(/^\s*(?:모두|둘 다|전부)\s+/, '').trim() };
  }
  const VERB = /변경|교체|추가|확장|확대|축소|수정|압축|재조정|필터링|중심|활용|전환|준비/, W_TG = /타겟|연령|데모|\d+\s*(?:세|대\b)|모수|장바구니|ADID|관심사|리타겟|유사/i, W_CR = /소재|\d+\s*번|배너|카피|이미지|문구/;
  // 한 마디씩 보고 바꾸는 것이 타겟인지 소재인지. '유지'만 적힌 마디는 바꾼 것이 아니다
  function kindsOf(v) { const o = new Set(); for (const c of v.split(/,\s|하고\s|하되\s|[.]\s|\s\/\s/)) if (/(?:OFF|오프|중단|제외|끄기|끕니다|꺼\s*주)/i.test(c) && W_CR.test(c) && !/유지(?!되)/.test(c)) o.add('소재'); else if (VERB.test(c) && !/유지(?!되)/.test(c)) { if (W_CR.test(c)) o.add('소재'); else if (W_TG.test(c)) o.add('타겟'); } return [...o]; }
  // 대행사 의견에서 제안한 내용만: '… 판단 > 1개월 → 3개월로 확장 제안' → '1개월 → 3개월'
  function proposal(cmt, reply) {
    const seg = cmt.split(/[.]\s+|[.]$|,\s+/).map(s => s.trim()).filter(s => /제안|요청/.test(s) || VERB.test(s)), words = v => new Set(String(v).split(/[^가-힣A-Za-z0-9]+/).map(w => w.replace(/(?:으로|로|은|는|을|를|이|가)$/, '')).filter(w => w.length > 2)), rw = words(reply);
    const hit = seg.filter(s => [...words(s)].some(w => rw.has(w))); let s = (hit.length ? hit : seg).slice(-1)[0] || ''; const i = s.search(/\s>\s/);
    if (i > 0 && (/(판단|타겟|소재)$/.test(s.slice(0, i)) || i > 25)) s = s.slice(i + 3);
    const kind = kindsOf(s)[0] || (W_CR.test(s) ? '소재' : W_TG.test(s) ? '타겟' : '');
    return { kind, text: s.replace(/\s>\s/g, ' → ').replace(/(?<=[가-힣A-Za-z0-9)])(?:으로|로)\s*(?:수정|변경|교체|확장|조정)(?:\s.*)?$/, '').replace(/\s*제안$/, '').trim() };
  }
  function parseReply(scope, text, { req, have = [] } = {}) {
    const items = [], skip = [], blocks = []; let b = null, g = null;
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim(); if (!line || /^\[.*\]$/.test(line)) { if (line) b = g = null; continue; }
      const h = /^(\d{5,7})\s*(?:[_ ]\s*(.*))?$/.exec(line); if (h) { blocks.push(b = { pno: h[1], name: (h[2] || '').trim(), groups: [] }); b.groups.push(g = { places: [], cmt: '', re: [] }); continue; }
      if (!b) { skip.push({ line, why: '기획전번호 줄 앞에 있음' }); continue; }
      if (/^[>›]/.test(line)) { g.re.push([line.replace(/^[>›]\s*/, '')]); continue; }
      const sub = /^[ㄴ└∟]/.test(line), v = line.replace(/^[ㄴ└∟]\s*/, ''), p = sub ? headPlaces(v) : { places: [] };
      if (p.places.length) b.groups.push(g = { places: p.places, cmt: p.rest.replace(/^[-–—:]\s*/, ''), re: [] }); else if (g.re.length) g.re[g.re.length - 1].push(v); else g.cmt = [g.cmt, v].filter(Boolean).join(' ');
    }
    for (const B of blocks) for (const G of B.groups) for (const R of G.re) {
      const { places, rest } = headPlaces(R[0]), all = [rest, ...R.slice(1)].join(', '), line = R.join(' / '), prop = proposal(G.cmt, rest);
      const at = (places.length ? places : G.places).map(p => ({ ...p, tg: p.tg || (G.places.find(q => q.product === p.product) || {}).tg || '' }));
      const nw = /신규|새\s*(?:지면|그룹)/.test(all) && /일\s*예산|지면|그룹|시작|세팅/.test(all), go = /^(?:네[,.]?\s*)?(?:진행|반영|동의|적용)/.test(rest), refer = go || /제안(?:하신|해주신)?\s*(?:타겟|소재|내용|대로)/.test(rest);
      let kinds = nw ? ['신규'] : kindsOf(rest); if (refer || (!kinds.length && VERB.test(rest) && !/유지(?!되)/.test(rest))) kinds = prop.kind ? [prop.kind] : kinds;
      if (!kinds.length) { skip.push({ line, why: go ? '무엇을 바꾸는지 알 수 없음' : '바꾸는 내용이 없음' }); continue; }
      if (!at.length) { skip.push({ line, why: '지면을 알 수 없음' }); continue; }
      const wait = !/바로|기다리지\s*않/.test(rest) && /제안\s*(?:요청|부탁)|(?:확인|모니터링|보고)\s*후|유지되면|결정|검토/.test(rest), own = [rest, ...R.slice(1)].join(' · ');
      const short = go && /^(?:네[,.]?\s*)?(?:진행|반영|동의|적용)(?:해\s*주세요|\s*부탁드립니다|합니다|할게요)?[.]?$/.test(rest), vague = !kindsOf(rest).length;
      const txt = refer && prop.text ? (short || !go ? prop.text : `${prop.text} (${rest})`) : vague && !nw && prop.text ? `${prop.text} (${own})` : own;
      for (const kind of kinds) for (const p of at) {
        const x = { req, app: '', gid: '', pno: B.pno, name: B.name, ...p, kind, text: txt, st: wait ? '대기' : '요청' }, on = scope.filter(r => r.pno === x.pno && r.media === x.media && r.product === x.product);
        if (!x.tg && on.length === 1 && kind !== '신규') x.tg = rowTg(on[0]);
        const m = histRow(scope, x); if (m.row) x.gid = m.row.gid; const same = (l, f) => l.find(y => y.pno === x.pno && y.media === x.media && y.product === x.product && y.tg === x.tg && y.kind === kind && f(y));
        const d = same(items, y => y.st === x.st && (sq(y.text).includes(sq(txt)) || sq(txt).includes(sq(y.text)))); if (d) { if (txt.length > d.text.length) Object.assign(d, { text: txt, from: line }); continue; }      // 두 묶음에 같은 말이 있으면 자세한 쪽만
        items.push({ ...x, from: line, row: m.row || null, cand: m.cand || [], same: same(have, y => !y.app && y.st !== '취소') || have.find(y => !y.app && y.st !== '취소' && y.kind === kind && y.gid && [m.row, ...(m.cand || [])].some(r => r && r.gid === y.gid)) || null });
      }
    }
    return { items, skip };
  }
  const histOn = x => x.app || x.req || '';
  function linkHist(T, hist) {
    for (const r of T.scope) r.hist = [];
    T.hist = Object.values(hist || {}).filter(x => x && !x.del).sort((a, b) => histOn(b).localeCompare(histOn(a)) || (a.n || 0) - (b.n || 0)).map(x => { const z = { ...x, cand: [], ...histRow(T.scope, x) }; if (z.row) z.row.hist.push(z); return z; });
    for (const r of T.scope) r.chgToday = r.hist.some(x => x.app === C.iso(T.apply) && x.st !== '취소' && x.st !== '대기');
  }
  // 최근 변경: 취소 · 대기는 빼고 가장 늦은 날의 구분 (적용일이 없으면 요청일)
  function lastChange(r) {
    const l = (r.hist || []).filter(x => x.st !== '취소' && x.st !== '대기' && histOn(x)); if (!l.length) return null;
    const d = histOn(l[0]), on = l.filter(x => histOn(x) === d); return { date: d, text: `${+d.slice(5, 7)}/${+d.slice(8)} ${[...new Set(on.map(x => x.kind))].join('·')}`, un: on.some(x => !x.app) };
  }
  // 변경 전 = 적용일 전날까지 최대 7일, 변경 후 = 적용일 다음 날부터 어제까지. 적용일 당일은 섞여 있어 뺀다
  function histStat(T, r, x) {
    if (!x.app) return null; const a = C.dnum(x.app), one = (f, t) => { const o = f > t ? null : total(T.X, r.idx, f, t); return o && o.cost > 0 ? { days: o.days, ...kpi(o) } : null; };
    return { before: one(a - 7, Math.min(a - 1, T.y)), after: one(a + 1, T.y) };
  }
  const histText = (r, o) => (!o ? '아직 없음' : [`${o.days}일`, `광고비 ${won(o.cost)}`, `ROAS ${pc(o.roas)}`, `CTR ${o.ctr == null ? '-' : o.ctr.toFixed(2) + '%'}`, `CPUV ${won(o.cpuv)}`, ...(r.src === '신규고객확대' ? [`가입CPA ${o.jcpa == null ? '가입 없음' : won(o.jcpa)}`] : [])].join(' · '));
  function matchAgency(T, text, map = {}) {
    const rs = T.scope.map(r => {
      const sub = cmtKey(r.sub || r.name), grp = cmtKey(String(r.grp).replace(/_\d+$/, '')), names = [...new Set([sub, grp, cmtKey(core(r.grp)), cmtKey(core(r.sub || r.name)), cmtKey(String(r.sub || r.name).replace(/\((ADID|관심사)\)/gi, ''))])].filter(n => n.length > 1);
      return { r, names, tag: igTag(r), tg: tgOf(r.grp) };
    });
    const facts = v => {
      const u = sq(v).toLowerCase(), media = [], product = [];
      if (/카카오|모먼트|비즈보드/.test(u)) media.push('카카오'); if (/네이버|스마트채널|스채|홈피드|gfa/.test(u)) media.push('네이버'); const ig = /인스타|메타|페이스북|fb\/ig/.test(u); if (ig) media.push(IG);
      if (/디스플레이|모먼트/.test(u)) product.push('디스플레이'); if (/비즈보드/.test(u)) product.push('비즈보드'); if (/스마트채널|스채/.test(u)) product.push('스마트채널'); if (/홈피드/.test(u)) product.push('홈피드'); if (/카탈로그/.test(u)) product.push('카탈로그');
      if (ig && /이미지/.test(u)) product.push('이미지'); if (ig && /영상|릴스/.test(u)) product.push('동영상');
      return { media, product, tg: ['ADID', '관심사'].filter(t => u.includes(t.toLowerCase())), src: ['거래액확대', '신규고객확대', 'e영업', '브랜드비용'].filter(x => u.includes(x.toLowerCase())) };
    };
    const fit = (l, f) => { const a = l.filter(({ r }) => (!f.media.length || f.media.includes(r.media)) && (!f.product.length || f.product.includes(r.product)) && (!f.src.length || f.src.includes(r.src))); return f.tg.length ? a.filter(x => f.tg.includes(x.tg)) : a; };      // ADID · 관심사를 적었으면 그 타겟만
    // 지면 · 기획전 · ADID/관심사 가운데 줄에 적히지 않아 하나로 좁혀지지 않는 것 → 붙이지 않고 후보로 보여 준다
    const vague = (l, f, no) => { const n = g => new Set(l.map(g).filter(Boolean)).size, e = x => x.r.pno || cmtKey(x.r.sub || x.r.name); const pl = q => new Set(q.map(x => `${x.r.media} ${x.r.product}`)).size, two = f.media.length > 1 ? MEDIA.some(m => pl(l.filter(x => x.r.media === m)) > 1) : pl(l) > 1; return [!f.product.length && two ? '지면' : '', !no && n(e) > 1 ? '기획전' : '', new Set(l.map(x => x.tg)).size > 1 && !f.tg.length ? 'ADID/관심사' : ''].filter(Boolean); };
    // 이름 찾기: 줄에 통째로 든 이름(더 긴 이름에 들어 있는 짧은 이름은 버림) → 없으면 줄의 낱말이 이름의 일부인 것
    const byName = (l, v) => {
      const k = cmtKey(v); let hit = [...new Set(l.flatMap(x => x.names))].filter(n => k.includes(n)); hit = hit.filter(n => !hit.some(m => m !== n && m.includes(n)));
      const long = hit.filter(n => n.length > 3); if (long.length) hit = long;
      const most = (ws, ok) => { const s = l.map(x => ws.filter(w => ok(x, w)).length), top = Math.max(0, ...s); return l.filter((x, i) => top && s[i] === top); };      // 적힌 이름이 가장 많이 맞는 행만
      if (hit.length) return { l: most(hit, (x, w) => x.names.includes(w)), used: hit };
      const words = [...new Set(String(v).split(/[\s,()\[\]{}\/|·:_~]+/).map(w => { const a = cmtKey(w), b = a.replace(JOSA, ''); return b.length >= 2 ? b : a; }))].filter(w => w.length >= 2 && !/^\d+$/.test(w) && !/^[\d.%]+(원|만원?|천원?|일|주|월)?$/.test(w) && !GENERIC.test(w));
      // 두 글자 낱말은 이름의 앞이나 끝에 있을 때만 (관심사의 '심사' 같은 우연을 막는다)
      const part = (x, w) => x.names.some(n => { const m = n.replace(/adid|관심사/g, ''); return w.length > 2 ? m.includes(w) : m.startsWith(w) || m.endsWith(w); });
      const ok = words.filter(w => l.some(x => part(x, w))), max = ok.filter(w => w.length >= 3), use = max.length ? max : ok;
      return use.length ? { l: most(use, part), used: use } : { l: [], used: [] };
    };
    const byTag = (l, v) => { const tags = new Set(l.map(x => x.tag).filter(Boolean)); if (tags.size < 2) return l; const k = igSame(cmtKey(v)), on = [...tags].filter(t => k.includes(t)); return on.length ? l.filter(x => !x.tag || on.includes(x.tag)) : l; };
    // 'ACC/골프/여성(ADID)'처럼 묶어 쓴 이름 → 하나하나 찾아 모두 붙인다. 앞에 적힌 상품 · 행사는 뒤의 이름에, 뒤에 적힌 타겟은 앞의 이름에도 걸린다
    const byList = (l, v, f, own, min = 2) => {      // min 1 = '여성'처럼 흔한 낱말 하나만 적힌 줄
      const ps = String(v).split(/\s*[/,·+&]\s*|\s+및\s+/).map(x => x.trim()).filter(Boolean); if (ps.length < min) return null;
      const fs = ps.map(facts); let md = null;
      fs.forEach(x => { if (x.media.length || x.product.length) md = x; else if (md) { x.media = md.media; x.product = md.product; } else { x.media = f.media; x.product = f.product; } });
      for (let i = fs.length - 1, tg = null; i >= 0; i--) { if (fs[i].tg.length) tg = fs[i].tg; else fs[i].tg = tg || (own.tg.length ? [] : f.tg); if (!fs[i].src.length) fs[i].src = f.src; }
      const at = (x, w) => { const g = cmtKey(core(x.r.grp)).replace(/adid|관심사/g, ''), k = igSame(w); const t = [igSame(g), ...x.names.map(n => igSame(n.replace(/adid|관심사/g, '')))]; return t[0] === k ? 4 : t[0].startsWith(k) || t[0].endsWith(k) ? 3 : t[0].includes(k) ? 2 : t.slice(1).some(n => n.startsWith(k) || n.endsWith(k) || (k.length > 2 && n.includes(k))) ? 1 : 0; };
      const out = new Set(), used = [], miss = [], groups = []; let hits = 0, base = null;
      ps.forEach((p, i) => {
        const ws = p.split(/[\s()[\]{}|:_~]+/).map(cmtKey).filter(w => w.length > 1 && !/^[\d.%]+(원|만원?|천원?|일|주|월|종)?$/.test(w) && (!GENERIC.test(w) || /^(여성|남성|여성의류|이미지|아울렛)$/.test(w)));
        const pool = fit(l, fs[i]), got = ws.map(w => { const s = pool.map(x => [x, at(x, w)]), top = Math.max(0, ...s.map(y => y[1])); return top ? { w, l: s.filter(y => y[1] === top).map(y => y[0]) } : null; }).filter(Boolean);
        if (!got.length) { if (ws.length === 1) miss.push(p); return; }
        let cur = got[0].l; for (const g of got.slice(1)) { const both = cur.filter(x => g.l.includes(x)), wide = cur.filter(x => at(x, g.w)); cur = both.length ? both : wide.length ? wide : cur; }
        if (got.length > 1 && !base) base = got[0].w; else if (base) { const both = pool.filter(x => at(x, base) && got.every(g => at(x, g.w))); if (both.length) cur = both; }
        hits++; got.forEach(g => used.push(g.w)); cur.forEach(x => out.add(x)); groups.push([cur, fs[i]]);
      });
      return hits >= min ? { l: l.filter(x => out.has(x)), used, miss, groups } : null;
    };
    const rest = (v, used) => { let k = cmtKey(v); for (const w of [...used, '카카오', '네이버', '인스타그램', '인스타', '메타', '디스플레이', '모먼트', '비즈보드', '스마트채널', '홈피드', '카탈로그', '이미지', '동영상', 'adid', '관심사', '거래액확대', '신규고객확대', 'e영업', '기획전', '캠페인', '그룹', '관련', '의견', '코멘트', '전체']) k = k.split(cmtKey(w)).join(''); return k.replace(/\d+/g, ''); };
    // 기획전번호를 아는 줄: 그 번호의 행 가운데 줄에 적힌 지면(타겟) 짝과 모두 맞는 행만. '모먼트(ADID), 비즈보드(E)'처럼 지면마다 타겟이 다를 수 있다
    const tagOf = r => (r.src === 'e영업' ? 'E' : tgOf(r.grp)), hasTag = (r, t) => (t === 'E' ? r.src === 'e영업' : tgOf(r.grp) === t || (r.media === IG && !tgOf(r.grp)));
    const pairs = v => {
      const ig = /인스타|메타|페이스북|fb\/ig/i.test(v), segs = [], first = []; let s = null;
      for (const [w, tag] of String(v).matchAll(/(ADID|관심사|(?:e|이)\s*영업|(?<![A-Za-z])E(?![A-Za-z가-힣]))|모먼트|디스플레이|비즈보드|스마트채널|스채|홈피드|카카오|네이버|인스타(?:그램)?|카탈로그|이미지|동영상/gi)) {
        if (tag) { const t = /^adid$/i.test(tag) ? 'ADID' : tag === '관심사' ? tag : 'E'; (s ? s.tg : first).push(t); continue; }
        const p = facts(ig && !/인스타/.test(w) ? '인스타 ' + w : w), one = [p.media[0], p.product[0]]; if (/^(카탈로그|이미지|동영상)$/.test(w) && !ig) continue;
        if (ig && !/^(카탈로그|이미지|동영상|인스타.*)$/.test(w)) { const q = facts(w); one[0] = q.media[0]; one[1] = q.product[0]; }
        if (!s || s.tg.length) segs.push(s = { pl: [], tg: [] });
        const last = s.pl[s.pl.length - 1]; if (last && last[0] === one[0] && !last[1]) last[1] = one[1]; else s.pl.push(one);      // '카카오 비즈보드'는 지면 하나
      }
      if (!segs.length && first.length) segs.push({ pl: [], tg: first }); else for (const x of segs) if (!x.tg.length) x.tg = segs.length === 1 || x !== segs[segs.length - 1] ? first.slice() : [];
      for (let i = segs.length - 2; i >= 0; i--) if (!segs[i].tg.length) segs[i].tg = segs[i + 1].tg;
      return segs;
    };
    const byNo = (nos, who, up) => {
      const pool = rs.filter(x => nos.includes(x.r.pno)), sure = new Set(), cand = new Set(), broad = new Set(), why = new Set(); let segs = pairs(who);
      if (!segs.length) segs = up && up.length ? up : [{ pl: [], tg: [] }]; else if (up && up.length === 1) segs = segs.map(x => ({ pl: x.pl.length ? x.pl : up[0].pl, tg: x.tg.length ? x.tg : up[0].tg }));
      for (const x of segs) for (const p of x.pl.length ? x.pl : [null]) {
        const at = p ? pool.filter(q => (!p[0] || q.r.media === p[0]) && (!p[1] || q.r.product === p[1])) : pool, spots = new Set(at.map(q => `${q.r.media}|${q.r.product}`));
        let l = x.tg.length ? at.filter(q => x.tg.some(t => hasTag(q.r, t))) : at; if (x.tg.length && !x.tg.includes('E') && l.some(q => q.r.src !== 'e영업')) l = l.filter(q => q.r.src !== 'e영업');
        if (!l.length) { (at.length ? at : pool).forEach(q => cand.add(q)); why.add('지면 · 타겟'); continue; }
        const wide = (!p || !p[1]) && new Set(l.map(q => `${q.r.media}|${q.r.product}`)).size > 1, mix = !x.tg.length && new Set(l.map(q => tagOf(q.r))).size > 1;
        if (wide || mix) { l.forEach(q => cand.add(q)); if (wide) broad.add('지면'); if (mix) broad.add('ADID/관심사/E'); continue; }
        for (const s of spots) { const g = l.filter(q => `${q.r.media}|${q.r.product}` === s); if (!g.length) continue; const t = byTag(g, who), n = t.length > 1 ? byName(t, who).l : t; (n.length ? n : t).forEach(q => sure.add(q)); }      // 같은 지면 · 타겟이 여럿이면 이름으로
      }
      return { l: rs.filter(q => sure.has(q)), cand: [...cand].filter(q => !sure.has(q)), broad: [...broad], why: [...why], segs };
    };
    const out = [], raws = String(text || '').split(/\r?\n/); let ctx = null, prev = null, pn = null;      // pn = 지금 줄이 속한 기획전 {nos, segs, title}
    for (let at = 0; at < raws.length; at++) {
      const raw = raws[at];
      const line = raw.replace(/\t+/g, ' ').trim(), k = cmtKey(line);
      if (!k || HELLO.test(k)) continue;
      // 'ACC/골프(ADID) - 단가 부담 …'은 앞쪽이 대상, 뒤쪽이 의견. 앞쪽에서 행을 찾으면 뒤쪽에 나온 이름은 보지 않는다
      const cut = line.replace(/^[-•*·]\s*/, '').split(/\s+[-–—:>]+\s+|:\s+|\s*(?:→|->|=>)\s*/).filter(x => cmtKey(x)), who = cut.length > 1 && !/^(ㄴ|└|↳)$/.test(cut[0]) && (() => { const o = facts(cut[0]), n = cut[0].match(/\d{6,}/g) || []; return byList(rs, cut[0], o, o, 1) || byName(rs, cut[0]).l.length || rs.some(x => x.r.pno && n.includes(x.r.pno)); })() ? cut[0] : line;
      const own = facts(who), sub = /^(ㄴ|└|→|->|=>|↳|>)/.test(line) || /^[ \t]{2,}/.test(raw);
      const f = { ...own }; if (ctx) { if (!own.media.length && !own.product.length) { f.media = ctx.f.media; f.product = ctx.f.product; } else if (!own.product.length && ctx.f.product.length && own.media.every(m => ctx.f.media.includes(m))) f.product = ctx.f.product; if (!own.tg.length) f.tg = ctx.f.tg; if (!own.src.length) f.src = ctx.f.src; }
      const ids = [...line.matchAll(/(?<![\d.,])(\d{1,3})\s*행(?=$|[^가-힣]|[은는이의을도과와에])/g)].map(x => x[1] + '행'), nums = line.match(/\d{6,}/g) || [];
      // ── 기획전번호로 시작하는 제목과 그 아래 줄
      const lead = /^[\s\-•*·■□●○▶▷◆◇※#\[({【<]*(1\d{5}|\d{6})(?!\d)[\s_\-.:)\]}】>]*(.*)$/.exec(line), nosIn = nums.filter(n => rs.some(x => x.r.pno === n)), mark = v => /^\s*(ㄴ|└|↳|→|->|=>|>|[-•*·])/.test(v || ''), next = raws.slice(at + 1).find(v => v.trim());
      if (lead && !ids.length && /^\d{6}$/.test(lead[1]) && !/^2[4-9](0[1-9]|1[0-2])\d\d$/.test(lead[1]) && !own.product.length && !own.media.length && !/\s[-–—:>]+\s/.test(lead[2]) && (mark(next) || !/\s/.test(lead[2].trim())) && (nosIn.length || mark(next))) {
        pn = { nos: nosIn, lost: nosIn.length ? [] : [lead[1]], segs: pairs(line), title: at, no: lead[1] }; ctx = null; prev = null; continue;
      }
      if (/^[■□●○▶▷◆◇【\[]/.test(line) && !nosIn.length) pn = null;
      if (pn && !nosIn.length && !sub && !mark(raw)) { const n = byName(rs, who), k = cmtKey(who); if (n.l.length && n.used.some(u => u.length > 3 && k.startsWith(u)) && !n.l.some(x => pn.nos.includes(x.r.pno))) pn = null; }      // 번호 없이 다른 행사 이름으로 시작하는 줄
      if (!ids.length && !nums.some(n => rs.some(x => x.r.gid === n)) && (nosIn.length || pn)) {
        const cut2 = line.replace(/^(?:[-•*·ㄴ└↳]\s*)+/, '').split(/\s+[-–—:>]+\s+|:\s+|\s*(?:→|->|=>)\s*/).filter(x => cmtKey(x)), w = cut2.length > 1 && pairs(cut2[0]).length ? cut2[0] : line, here = nosIn.length ? { nos: nosIn, segs: [], lost: [], title: null } : pn, segs = pairs(w);
        const g = !segs.length && prev && prev.pn === here ? prev.g : byNo(here.nos, w, here.segs), man = map[line], cand = here.lost.length ? [] : g.cand.map(x => x.r.id); let all = g.l.map(x => x.r.id);
        if (man) { const on = man.split(','); all = man === '-' ? [] : T.scope.some(r => on.includes(r.id)) ? T.scope.filter(r => on.includes(r.id)).map(r => r.id) : all; }
        out.push({ text: line.replace(/^(?:[-•*·ㄴ└↳]\s*)+/, ''), key: line, ids: all, wide: null, man: !!man, miss: man ? [] : here.lost.map(n => `기획전 ${n}`), cand: man ? [] : cand, why: g.why, broad: man ? [] : g.broad, allow: [...new Set([...all, ...(g.broad.length ? cand : [])])], at, cont: !segs.length && !!prev && prev.pn === here, no: nosIn[0] || (pn && pn.no), title: here.title });
        prev = { pn: here, g, l: g.l, cand: g.cand, why: g.why, broad: g.broad, vgs: [], no: true }; continue;
      }
      let l = rs.filter(x => ids.includes(x.r.id) || (x.r.gid && nums.includes(x.r.gid))), used = [], named = l.length > 0, miss = [], groups = l.length ? [] : null;      // groups = 이름마다 찾은 행 (행 번호 · 그룹ID로 찾았으면 따질 것이 없다)
      const strict = n => { l = byTag(fit(n, f), who); groups = [[l, f]]; if (!l.length) { const o = byTag(fit(n, own), who); groups = o.length ? [[o, f, ['지면']]] : [[n, f, ['지면 · 타겟']]]; }  };
      const cand = new Set(), why = new Set(), sureOf = new Set(), broad = new Set(), vgs = [];      // broad = 줄에 적히지 않아 붙이지 못한 것, vgs = 그 묶음들(아래 줄에 표기가 나오면 다시 본다)
      const place = (g, f0, num) => { const v = vague(g, f0, num); if (v.length) { g.forEach(x => cand.add(x)); v.forEach(x => broad.add(x)); vgs.push(g); } else g.forEach(x => sureOf.add(x)); };
      if (!l.length) {
        const no = rs.filter(x => x.r.pno && nums.includes(x.r.pno)), many = byList(no.length ? no : rs, who, f, own);
        const lost = nums.filter(n => /^\d{6}$/.test(n) && !/^2[4-9](0[1-9]|1[0-2])\d\d$/.test(n) && !/000$/.test(n) && !new RegExp(n + '\\s*(원|회|건|명)').test(line) && !rs.some(x => x.r.pno === n));
        if (!no.length && lost.length) { const n = byName(rs, who); named = true; l = []; groups = n.l.length ? [[byTag(fit(n.l, f), who), f, ['기획전번호']]] : []; miss = lost.map(n => `기획전 ${n}`); used = nums; }      // 번호를 적었는데 시트에 없으면 이름으로 넘겨짚지 않는다
        else if (many) { named = true; groups = many.groups; l = many.l; used = nums.concat(many.used); miss = many.miss; }
        else if (no.length) { named = true; used = nums; const n = byName(no, who); strict(n.l.length ? n.l : no); used = used.concat(n.used); }
        else { const n = byName(rs, who); if (n.l.length) { named = true; used = n.used; strict(n.l); } else { const g = /여성|남성|아울렛/.test(who) && !(ctx && ctx.l) && byList(rs, who, f, own, 1); if (g) { named = true; l = g.l; used = g.used; groups = g.groups; } } }
        // 하나로 좁혀지지 않은 이름은 후보로
        const num = nums.some(n => rs.some(x => x.r.pno === n)) || !!(ctx && ctx.no); for (const g of groups || []) { if (g[2]) { g[0].forEach(x => cand.add(x)); g[2].forEach(x => why.add(x)); } else place(g[0], g[1], num); }
        if (groups) l = rs.filter(x => sureOf.has(x));
      }
      const head = rest(line, used).length < 2;
      if (head) { ctx = { f: named || !ctx || own.media.length || own.product.length ? f : ctx.f, l: named ? l : null, cand: [...cand], why: [...why], broad: [...broad], vgs, no: nums.some(n => rs.some(x => x.r.pno === n)) }; if (!named && (own.media.length || own.product.length)) ctx.f = own; prev = null; continue; }      // 제목 줄
      if (!named) {
        const up = sub && prev ? prev : ctx && ctx.l ? ctx : null;
        if (up) { l = up === prev ? up.l : byTag(fit(up.l, f), line); const seen = new Set(up.vgs.flat()); byTag(fit(up.cand.filter(x => !seen.has(x)), f), line).forEach(x => cand.add(x)); if (cand.size) up.why.forEach(x => why.add(x));
          for (const g of up.vgs) place(byTag(fit(g, f), line), f, up.no); l = rs.filter(x => l.includes(x) || sureOf.has(x)); }
      }
      // Claude 가 고른 행도 이 안에서만 받는다: 줄에 적힌 지면 · 타겟과 어긋나지 않고, 찾은 기획전과 같은 행
      const near = [...l, ...cand], evs = new Set(near.map(x => x.r.pno || x.r.id)), allow = (ids.length ? l : why.has('기획전번호') ? [] : fit(rs, f).filter(x => !near.length || evs.has(x.r.pno || x.r.id))).map(x => x.r.id);
      let man = map[line], all = l.map(x => x.r.id);
      if (man) { const on = man.split(','); all = man === '-' ? [] : T.scope.some(r => on.includes(r.id)) ? T.scope.filter(r => on.includes(r.id)).map(r => r.id) : all; }      // 여러 행은 '15행,16행'
      // 그룹 이름 없이 매체 · 상품만 적힌 줄은 그 매체 전체에 대한 의견
      const wide = !all.length && !cand.size && !man && !named && (f.media.length || f.product.length) ? { media: f.media, product: f.product } : null;
      out.push({ text: line.replace(/^(?:[-•*·ㄴ└↳]\s*)+/, ''), key: line, ids: all, wide, man: !!man, miss: man ? [] : miss, cand: man ? [] : [...cand].filter(x => !l.includes(x)).map(x => x.r.id), why: [...why], broad: man ? [] : [...broad], allow, at, cont: !named && !!prev, no: '', title: null }); prev = { l, cand: [...cand], why: [...why], broad: [...broad], vgs, no: nums.some(n => rs.some(x => x.r.pno === n)) || !!(ctx && ctx.no) };
    }
    return out;
  }
  // 코멘트 앞에 붙일 '기획전번호_기획전명': 네이버 · 카카오의 하위캠페인명 → 다른 행의 이름
  const evOf = (T, no) => { const l = T.scope.filter(r => r.pno === no), r = l.find(x => x.sub && x.media !== IG) || l.find(x => x.sub) || l[0]; return r ? `${no ? no + '_' : ''}${(r.sub || r.name).replace(/_(이미지|동영상|카탈로그)$/, '').replace(/^M인스타그램_/, '')}` : no; };
  const spot = (m, p) => (p === '디스플레이' ? '모먼트' : m === IG ? `인스타그램 ${p}`.trim() : p || m);
  // 대행사에 그대로 붙여넣는 회신. cm = answerAgency 의 줄 목록(원문 줄 번호 at), st = 담당자가 고친 회신(a번호)과 보류한 제안
  function agencyReply(T, text, cm, ans, st = {}) {
    const raws = String(text || '').split(/\r?\n/), sec = new Map(), by = new Map(T.scope.map(r => [r.id, r])), rest = [], lines = v => String(v || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean).map(x => '> ' + x.replace(/^>\s*/, ''));
    const say = a => { const s = st['a' + a.i]; return s && s.reply != null ? s.reply : a.reply; }, open = (k, title) => { if (!sec.has(k)) sec.set(k, { title, body: [] }); return sec.get(k); };
    const titles = new Set(cm.map(c => c.title).filter(x => x != null)), lastOf = new Map(); let empty = 0;
    // 답은 그 답이 가리키는 마지막 줄 뒤에. 이어지는 줄(답이 따로 없는)까지 원문을 먼저 넣는다
    cm.forEach((c, i) => { let j = i; while (cm[j + 1] && cm[j + 1].cont && !(cm[j + 1].ans || []).length) j++; for (const a of c.ans || []) lastOf.set(a, Math.max(j, lastOf.get(a) || 0)); });
    let from = 0;
    cm.forEach((c, i) => {
      const pnos = [...new Set(c.ids.map(id => by.get(id)).filter(Boolean).map(r => r.pno || r.sub))], no = c.no || (pnos.length === 1 ? pnos[0] : ''), s = open(no || '', c.title != null ? raws[c.title].trimEnd() : no ? (/^\d+$/.test(no) ? evOf(T, no) : no.replace(/^M인스타그램_/, '')) : '');
      for (let k = from; k < c.at; k++) if (raws[k].trim() && !titles.has(k) && !HELLO.test(cmtKey(raws[k]))) s.body.push(raws[k]);      // 지면만 적힌 제목 줄도 원문 그대로
      s.body.push(raws[c.at]); from = c.at + 1;
      for (const [a, j] of lastOf) if (j === i) s.body.push(...lines(say(a)));
      if (!(c.ans || []).length && !c.cont) empty++;
    });
    if (cm.length) { const s = [...sec.values()].pop(); for (let k = from; k < raws.length; k++) if (raws[k].trim() && !HELLO.test(cmtKey(raws[k]))) s.body.push(raws[k]); }
    // 추가 요청: 대행사가 할 일이 있는 제안만. 같은 기획전의 회신에 이미 있는 말은 뺀다
    const gram = v => { const k = cmtKey(v), o = new Set(); for (let i = 0; i < k.length - 1; i++) o.add(k.slice(i, i + 2)); return o; }, said = [...lastOf].flatMap(([a, j]) => String(say(a)).split(/\r?\n/).map(t => [cm[j].no || (by.get(cm[j].ids[0]) || {}).pno || '', gram(t)]));
    const near = (a, b) => a.size && b.size && [...a].filter(x => b.has(x)).length / Math.min(a.size, b.size) >= 0.6, add = new Map();
    for (const x of ans ? ans.ideas : []) {
      if (!x.todo || (st['i' + x.i] || {}).s === 'hold') continue;
      const r = by.get(x.id), no = x.pno || '', key = no || (r ? r.sub || r.name : ''), g = gram(x.todo); if (said.some(([n, q]) => n === no && near(g, q))) continue;
      const tag = r ? tgOf(r.grp) && r.src !== 'e영업' ? tgOf(r.grp) : r.src === 'e영업' ? 'E' : '' : x.src === 'e영업' ? 'E' : tgOf(x.title) || tgOf(x.todo), place = x.product || x.media ? spot(x.media, x.product) : '';
      if (!add.has(key)) add.set(key, { title: no ? (sec.get(no) || {}).title || evOf(T, no) : key.replace(/^M인스타그램_/, ''), body: new Map() });
      const b = add.get(key).body, h = place ? `ㄴ ${place}${tag ? `(${tag})` : ''}` : ''; if (!b.has(h)) b.set(h, []); for (const t of lines(x.todo)) if (!b.get(h).includes(t)) b.get(h).push(t);
    }
    const order = [...sec.keys()], keys = [...add.keys()].sort((a, b) => (order.includes(a) ? order.indexOf(a) : 1e6) - (order.includes(b) ? order.indexOf(b) : 1e6));
    const A1 = [...sec.values()].map(s => [s.title, ...s.body].filter(Boolean).join('\n')), A2 = keys.map(k => { const s = add.get(k); return [s.title, ...[...s.body].flatMap(([h, l]) => [h, ...l])].filter(Boolean).join('\n'); });
    return { text: [...(A1.length ? ['[코멘트 회신]', ...A1] : []), ...(A2.length ? ['[추가 요청]', ...A2] : [])].join('\n\n'), empty, asks: A2.length };
  }
  // Claude 가 답에서 고른 행으로 바꾼다 (사람이 고친 줄은 그대로). same = 답을 받은 뒤 코멘트가 바뀌지 않았는지
  function answerAgency(cm, list, same) {
    const gram = v => { const k = cmtKey(v), o = new Set(); for (let i = 0; i < k.length - 1; i++) o.add(k.slice(i, i + 2)); return o; };
    const used = new Set(), out = cm.map((c, i) => {
      let on = same ? list.filter(a => (a.lines || []).includes(i + 1)) : [], exact = on.length > 0;
      if (!on.length) { const g = gram(c.text), s = list.filter(a => !(same && a.lines && a.lines.length)).map(a => { const q = gram(a.comment); return [a, q.size ? [...q].filter(x => g.has(x)).length / Math.min(q.size, g.size || 1) : 0]; }).sort((a, b) => b[1] - a[1])[0]; if (s && s[1] >= 0.6) on = [s[0]]; }
      if (!on.length) return { ...c, ans: [] };
      on.forEach(a => used.add(a)); const said = [...new Set(on.flatMap(a => a.ids))], ids = said.filter(x => !c.allow || c.allow.includes(x)), off = said.filter(x => !ids.includes(x));
      if (off.length && !c.man) return { ...c, ans: on, ids: ids.length ? ids : c.ids, cand: off.filter(x => !(ids.length ? ids : c.ids).includes(x)), miss: [], broad: [], why: ['Claude가 고른 행의 기획전 · 지면 · 타겟'], wide: ids.length ? null : c.wide, claude: ids.length > 0 };
      return c.man || (!ids.length && !exact) ? { ...c, ans: on } : { ...c, ans: on, ids, cand: [], miss: [], broad: [], wide: ids.length ? null : c.wide, claude: true };
    });
    return { list: out, rest: list.filter(a => !used.has(a)) };
  }
  // 적용 기간의 날짜별 변화 → [{from, to, a: 지금, b: 바꿀 금액}] (이어지는 같은 변화는 묶는다)
  function changes(T, ck, r) {
    const l = ck.days.get(r.id), p = ck.plan.get(r.id), out = [];
    T.sheet.days.forEach((n, i) => { if (n < T.apply || n > Math.min(T.to, lastDay(T, r))) return; const z = out[out.length - 1]; if (z && z.a === p[i] && z.b === l[i]) z.to = n; else out.push({ from: n, to: n, a: p[i], b: l[i] }); });
    return out;
  }
  function logItems(T, ans, st, ck) {
    const out = [], what = (r, v) => (!v ? 'OFF' : !r.cur ? `다시 ON ${won(v)}` : `${won(r.cur)} → ${won(v)}`);
    for (const r of T.scope) {
      const v = ck.val.get(r.id), a = ans && ans.rows.get(r.id), s = st[r.id] || {}, l = changes(T, ck, r);
      if (ck.chg.has(r.id)) out.push({ key: r.key, name: label(r), what: l.length < 2 || ck.byWeek.has(r.id) ? (Math.abs(v - r.cur) < 0.5 && l.length > 1 ? `하루 평균 ${won(v)} 요일별 배분` : what(r, l.length === 1 ? l[0].b : v)) : l.filter(z => z.a !== z.b).map(z => `${md(z.from)}${z.to > z.from ? `~${md(z.to)}` : ''} ${z.a ? won(z.a) : 'OFF'} → ${z.b ? won(z.b) : 'OFF'}`).join(', '), status: 'ok', reason: a ? a.reason : '' });
      else if (a && a.action !== '유지' && (s.s === 'hold' || s.v != null || s.d)) out.push({ key: r.key, name: label(r), what: what(r, a.budget), status: 'hold', reason: a.reason });
    }
    for (const { x, s } of ck.ideas) if (s) { const r = T.scope.find(q => q.id === x.id); out.push({ key: r ? r.key : '', name: x.title, what: x.type, status: s, reason: x.reason }); }
    return out;
  }
  // 저장 내용 합치기 — 원칙 · 주예산 · 날짜별 작업 모두 나중에 고친 쪽
  function mergeStore(a, b) {
    const out = { principles: null, params: null, mode: null, mix: null, capx: null, codes: null, hist: {}, weeks: {}, days: {} };
    for (const s of [a, b]) if (s) {
      for (const k of ['principles', 'params', 'mode', 'mix', 'capx', 'codes']) if (s[k] && (!out[k] || (s[k].ts || 0) >= (out[k].ts || 0))) out[k] = s[k];
      for (const k of ['hist', 'weeks', 'days']) for (const [d, v] of Object.entries(s[k] || {})) if (!out[k][d] || (v.ts || 0) >= (out[k][d].ts || 0)) out[k][d] = v;
    }
    // 붙여넣은 시트 · 답 원문은 최근 14일치만 (확정 이력은 계속 남긴다)
    const old = Object.keys(out.days).sort().slice(0, -14);
    for (const d of old) { const { ts, log } = out.days[d]; if (log) out.days[d] = { ts, log }; else delete out.days[d]; }
    return out;
  }

  const api = { DEF, HKIND, HST, HTG, parseHist, parseReply, isReply, histNorm, histKey, histStat, histText, histDate, lastChange, rowTg, segName, refDays, PARAM_NAME, PRINCIPLES, RULES, agencyReply, HOURS, shareAt, PRODUCTS, MEDIA, GROUPS, groupsOn, POOL, EV, parseSheet, padSheet, renumber, rowIds, linkIds, rowDiff, moveSt, moveAnswer, readToday, forecast, todayOf, spanName, tableauCsv, matchAgency, answerAgency, indexRaw, SPANS, spanOf, sums, daily, askLost, daysOf, weekRoas, NET, targeting, mixDims, build, project, placements, similarFinder, history, prompt, parseAnswer, check, rebalance, fit, spread, weightsOf, dayWeights, splitTotal, splitEvent, splitAvg, weekShaped, offHold, expectToday, monthEnd, defaultTo, weekTarget, periodSum, freeze, WEIGHTS, sheetColumn, dayColumn, pasteSpan, sheetTable, newRows, logItems, mergeStore, label, evNum, won, md, money, srcOf, productOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.DaAdjust = api;
})(typeof window !== 'undefined' ? window : globalThis);
