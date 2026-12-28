/* DA 광고 실적 대시보드 v2 — 공식 산식 (화면과 테스트가 함께 쓴다)
 * 브라우저: window.DaCalc / Node: require('./calc.js')
 * 원칙(기존 dashboard.py 와 같다)
 *  - 비율 · 단가 지표는 기간 합계 ÷ 합계 (일평균의 평균이 아님)
 *  - 일평균 = 기간 합계 ÷ 집행일수(선택 조건에서 데이터가 있는 날짜 수)
 *  - 전년비 = 동요일 기준(-364일), 전전년비 = -728일. 진행 중인 기간은 데이터가 있는 날짜만 비교(MTD)
 */
(function (root) {
  'use strict';

  // ── 지표 ───────────────────────────────────────────────────────────
  // kind: money(원 → 백만원 표기) · won(원 그대로: CPA·CPC) · count(수) · ratio(0~1 → %) · roas(0~ → %)
  const BASE = ['imp', 'clk', 'cost', 'uv', 'uvm', 'pvm', 'join', 'npay', 'tpay', 'nrev', 'trev', 'fp', 'fpr', 'fpt', 'fprt',
    'nb', 'nbr', 'wb', 'wbr', 'wbt', 'wbrt', 'vv', 'rd', 'pp', 'bk', 'sv', 'gd', 'pt', 'sp'];
  const M = (k, n, kind, base, f, o = {}) => ({ k, n, kind, base, f, ...o });
  const METRIC_LIST = [
    M('cost', '광고비', 'money', ['cost'], s => s.cost),
    M('nrev', '거래액(순결제)', 'money', ['nrev'], s => s.nrev),
    M('roas', 'ROAS(순결제)', 'roas', ['nrev', 'cost'], s => div(s.nrev, s.cost)),
    M('npr', '순결제비중', 'ratio', ['npay', 'tpay'], s => div(s.npay, s.tpay), { dp: 1 }),
    M('trev', '거래액(총결제)', 'money', ['trev'], s => s.trev),
    M('troas', 'ROAS(총결제)', 'roas', ['trev', 'cost'], s => div(s.trev, s.cost)),
    M('uv', 'UV', 'count', ['uv'], s => s.uv),
    M('crt', 'CR(총결제)', 'ratio', ['tpay', 'uv'], s => div(s.tpay, s.uv), { dp: 2 }),
    M('crct', 'CR(클릭기준·총결제)', 'ratio', ['tpay', 'clk'], s => div(s.tpay, s.clk), { dp: 2 }),
    M('aovt', '객단가(총결제)', 'won', ['trev', 'tpay'], s => div(s.trev, s.tpay)),
    M('cpc', 'CPC', 'won', ['cost', 'clk'], s => div(s.cost, s.clk), { lowerBetter: true }),
    M('ctr', 'CTR', 'ratio', ['clk', 'imp'], s => div(s.clk, s.imp), { dp: 2 }),
    M('cpuv', 'CPUV', 'won', ['cost', 'uv'], s => div(s.cost, s.uv), { lowerBetter: true }),
    M('join', '가입수', 'count', ['join'], s => s.join),
    M('jcpa', '가입CPA', 'won', ['cost', 'join'], s => div(s.cost, s.join), { lowerBetter: true }),
    M('nbr', '신규거래액', 'money', ['nbr'], s => s.nbr),
    M('fp', '첫구매수', 'count', ['fp'], s => s.fp),
    M('fcpa', '첫구매CPA', 'won', ['cost', 'fp'], s => div(s.cost, s.fp), { lowerBetter: true }),
    M('ncpa', '신규CPA', 'won', ['cost', 'nb'], s => div(s.cost, s.nb), { lowerBetter: true }),
    // 상세 표에만
    M('imp', '노출수', 'count', ['imp'], s => s.imp),
    M('clk', '클릭수', 'count', ['clk'], s => s.clk),
    M('cpm', 'CPM', 'won', ['cost', 'imp'], s => div(s.cost * 1000, s.imp), { lowerBetter: true }),
    M('npay', '결제고객수(순)', 'count', ['npay'], s => s.npay),
    M('crn', 'CR(순결제)', 'ratio', ['npay', 'uv'], s => div(s.npay, s.uv), { dp: 2 }),
    M('aovn', '객단가(순결제)', 'won', ['nrev', 'npay'], s => div(s.nrev, s.npay)),
    M('tpay', '결제고객수(총)', 'count', ['tpay'], s => s.tpay),
    M('uvc', 'UV/클릭', 'ratio', ['uv', 'clk'], s => div(s.uv, s.clk), { dp: 2 }),
    M('jr', '가입률', 'ratio', ['join', 'uv'], s => div(s.join, s.uv), { dp: 3 }),
    M('fpu', '첫구매율', 'ratio', ['fp', 'uv'], s => div(s.fp, s.uv), { dp: 3 }),
    M('fpr', '첫구매거래액', 'money', ['fpr'], s => s.fpr),
    M('fps', '첫구매비중', 'ratio', ['fpr', 'trev'], s => div(s.fpr, s.trev), { dp: 2 }),
    M('nb', '신규고객수', 'count', ['nb'], s => s.nb),
    M('nbs', '신규비중', 'ratio', ['nbr', 'trev'], s => div(s.nbr, s.trev), { dp: 2 }),
    M('wb', '윈백고객수', 'count', ['wb'], s => s.wb),
    M('wbr', '윈백거래액', 'money', ['wbr'], s => s.wbr),
    M('wbs', '윈백비중', 'ratio', ['wbr', 'trev'], s => div(s.wbr, s.trev), { dp: 2 }),
  ];
  const METRIC = Object.fromEntries(METRIC_LIST.map(m => [m.k, m]));
  // 요약 타일 · 추이 차트 (기존 대시보드 전체요약 순서)
  const SUMMARY = ['cost', 'nrev', 'roas', 'npr', 'trev', 'troas', 'uv', 'crt', 'crct', 'aovt', 'cpc', 'ctr', 'cpuv', 'join', 'jcpa', 'nbr', 'fp', 'fcpa', 'ncpa'];
  // 기간별 상세 표 (기존 dashboard.py DAILY_DETAIL_SPEC 순서)
  const DETAIL = ['imp', 'clk', 'ctr', 'crn', 'aovn', 'npay', 'cpm', 'cpc', 'cpuv', 'uv', 'cost', 'nrev', 'roas', 'npr', 'trev', 'troas',
    'uvc', 'crt', 'crct', 'aovt', 'tpay', 'jr', 'join', 'jcpa', 'fpu', 'fp', 'fcpa', 'fpr', 'fps', 'nb', 'ncpa', 'nbr', 'nbs', 'wb', 'wbr'];

  // 비용출처 묶음 — dashboard.py COST_BUCKETS 와 같다 (공백 · 대소문자 · 전각 슬래시 무시하고 비교)
  const COST_BUCKETS = {
    'TOTAL': ['거래액확대', '신규고객확대', '인지도제고', 'E영업/광고주직접정산', '신규고객확대-실적구분', '브랜드비용', '거래액확대-실적구분',
      '서비스비용-정산제외', '브랜드/정산제외', '인지도제고/브랜딩', '서비스비용-e영업', '서비스비용-E영업', '서비스비용-거래액확대',
      '서비스비용-인지도제고', 'E영업/정산제외'],
    'TOTAL(서비스비용미반영)': ['거래액확대', '신규고객확대', '인지도제고', 'E영업/광고주직접정산', '신규고객확대-실적구분', '브랜드비용',
      '거래액확대-실적구분', '브랜드/정산제외', '인지도제고/브랜딩', 'E영업/정산제외'],
    '거래액확대': ['거래액확대', '거래액확대-실적구분', 'E영업/광고주직접정산', 'E영업/정산제외', '서비스비용-거래액확대', '서비스비용-e영업', '서비스비용-E영업'],
    '신규고객확대': ['신규고객확대', '신규고객확대-실적구분'],
    '인지도제고': ['인지도제고', '서비스비용-인지도제고', '인지도제고/브랜딩'],
    // 원천 비용출처 하나만 보는 묶음
    'E영업/광고주직접정산': ['E영업/광고주직접정산'],
    '브랜드비용': ['브랜드비용'],
  };
  const normCost = s => String(s).replace(/[ 　]/g, '').replace(/／/g, '/').toLowerCase();
  function bucketValues(vals, bucket) {
    const set = new Set((COST_BUCKETS[bucket] || []).map(normCost));
    return vals.filter(v => set.has(normCost(v)));
  }

  function div(a, b) { return b ? a / b : null; }
  function pct(a, b) { return (a == null || b == null || !b || !isFinite(a) || !isFinite(b)) ? null : (a - b) / Math.abs(b) * 100; }

  // ── 날짜 ───────────────────────────────────────────────────────────
  const DAY = 864e5;
  function dnum(iso) { return Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY); }
  function iso(n) { return new Date(n * DAY).toISOString().slice(0, 10); }
  function dow(n) { return new Date(n * DAY).getUTCDay(); } // 0=일
  function monthDays(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  const SHIFT = { yoy: 364, yoy2: 728 };

  // 차트 세로 점선 — 필요하면 추가 ({date, label})
  const EVENTS = [];

  // ── 데이터셋 ───────────────────────────────────────────────────────
  function prepare(sec) {
    const n = sec.n != null ? sec.n : sec.f.d.length;
    const ds = { dates: sec.dates, dn: Int32Array.from(sec.dates.map(dnum)), n, dims: sec.dims, dimKeys: Object.keys(sec.dims), f: {}, byNum: new Map() };
    ds.dates.forEach((d, i) => ds.byNum.set(ds.dn[i], i));
    ds.f.d = Int32Array.from(sec.f.d);
    for (const k of ds.dimKeys) ds.f[k] = sec.f[k] ? Int32Array.from(sec.f[k]) : new Int32Array(n);   // 값 배열이 빠진 구분은 첫 값으로
    const zero = new Float64Array(n);
    for (const m of BASE) ds.f[m] = sec.f[m] ? Float64Array.from(sec.f[m]) : zero;
    return ds;
  }

  // 이름 검색 — '단호박, 앵커, -0107' = (단호박|앵커) 포함 · 0107 포함은 제외 (dashboard.py _apply_name_search 와 같다)
  function nameMatcher(q) {
    const toks = String(q || '').split(',').map(t => t.trim()).filter(Boolean);
    const inc = toks.filter(t => !t.startsWith('-')).map(t => t.toLowerCase());
    const exc = toks.filter(t => t.startsWith('-')).map(t => t.slice(1).trim().toLowerCase()).filter(Boolean);
    if (!inc.length && !exc.length) return null;
    return v => { const s = String(v).toLowerCase(); return (!inc.length || inc.some(t => s.includes(t))) && !exc.some(t => s.includes(t)); };
  }

  // 조건 → 행 마스크 함수. where = {구분키: 값 배열|Set} · names = {구분키: 검색어} · bucket = 비용출처 묶음 이름
  // any = {keys: [구분키…], q: 검색어} — 그중 하나라도 이름이 맞는 행 (드릴다운 검색: 단계에 없는 캠페인 이름도 찾는다)
  function rowTest(ds, { where = null, names = null, bucket = null, any = null } = {}) {
    const conds = [];
    const add = (k, okVals) => { const set = okVals instanceof Set ? okVals : new Set(okVals); conds.push([ds.f[k], Uint8Array.from(ds.dims[k].map(v => set.has(v) ? 1 : 0))]); };
    if (where) for (const [k, v] of Object.entries(where)) if (v && ds.dims[k]) add(k, v);
    if (names) for (const [k, q] of Object.entries(names)) { const fn = nameMatcher(q); if (fn && ds.dims[k]) add(k, ds.dims[k].filter(fn)); }
    if (bucket && COST_BUCKETS[bucket] && ds.dims.src) add('src', bucketValues(ds.dims.src, bucket));
    const anyFn = any && nameMatcher(any.q);
    const anyC = anyFn ? any.keys.filter(k => ds.dims[k]).map(k => [ds.f[k], Uint8Array.from(ds.dims[k].map(v => anyFn(v == null ? '' : v) ? 1 : 0))]) : [];
    if (!conds.length && !anyC.length) return null;
    return i => {
      for (const [col, mask] of conds) if (!mask[col[i]]) return false;
      if (anyC.length) { for (const [col, mask] of anyC) if (mask[col[i]]) return true; return false; }
      return true;
    };
  }

  // 일자별 합계 시리즈. group(i) 로 나누면 Map(그룹 → 시리즈), 아니면 시리즈 하나
  // 시리즈 = {지표: Float64Array(날짜수)} + has(그날 조건에 맞는 행이 있었는지)
  function emptySeries(nd) { const o = {}; for (const m of BASE) o[m] = new Float64Array(nd); o.has = new Uint8Array(nd); return o; }
  function daily(ds, filt = {}, group = null) {
    const nd = ds.dates.length, test = rowTest(ds, filt), out = new Map();
    const F = BASE.map(m => ds.f[m]);
    for (let i = 0; i < ds.n; i++) {
      if (test && !test(i)) continue;
      const key = group ? group(i) : '_';
      if (key == null) continue;
      let o = out.get(key);
      if (!o) { o = emptySeries(nd); out.set(key, o); }
      const d = ds.f.d[i];
      o.has[d] = 1;
      for (let j = 0; j < BASE.length; j++) o[BASE[j]][d] += F[j][i];
    }
    if (group) return out;
    return out.get('_') || emptySeries(nd);
  }

  // ── 기간 ───────────────────────────────────────────────────────────
  // 주 = ISO 주(월~일). 표시 'YY년 M월 N주차'는 그 주 목요일 기준 (dashboard.py week_of_month_label 과 같다)
  function weekInfo(n) {
    const mon = n - ((dow(n) + 6) % 7), t = iso(mon + 3);
    return { mon, key: iso(mon), y: +t.slice(0, 4), m: +t.slice(5, 7), w: Math.floor((+t.slice(8, 10) - 1) / 7) + 1 };
  }
  function periods(ds, grain) {
    const map = new Map(), list = [];
    for (let i = 0; i < ds.dates.length; i++) {
      const n = ds.dn[i], d = ds.dates[i];
      let key, label, short, y, m, start, end;
      if (grain === 'month') {
        y = +d.slice(0, 4); m = +d.slice(5, 7); key = d.slice(0, 7);
        label = `${String(y).slice(2)}년 ${m}월`; short = `${String(y).slice(2)}.${String(m).padStart(2, '0')}`;
        start = dnum(`${key}-01`); end = start + monthDays(y, m) - 1;
      } else if (grain === 'week') {
        const w = weekInfo(n); y = w.y; m = w.m; key = w.key;
        label = `${String(y).slice(2)}년 ${m}월 ${w.w}주차`; short = `${m}월${w.w}주`;
        start = w.mon; end = w.mon + 6;
      } else {
        y = +d.slice(0, 4); m = +d.slice(5, 7); key = d;
        label = `${String(y).slice(2)}년 ${m}월 ${+d.slice(8, 10)}일(${WD[dow(n)]})`; short = `${m}/${+d.slice(8, 10)}`;
        start = end = n;
      }
      let p = map.get(key);
      if (!p) { p = { key, label, short, y, m, start, end, idx: [] }; map.set(key, p); list.push(p); }
      p.idx.push(i);
    }
    list.sort((a, b) => a.start - b.start);
    for (const p of list) {
      p.lastN = ds.dn[p.idx[p.idx.length - 1]];
      p.partial = p.lastN < p.end;
      p.range = `${iso(p.start)} ~ ${iso(Math.min(p.end, p.lastN))}`;
    }
    return list;
  }
  // 현재 기간에서 실제로 쓰는 날짜 = 기간 날짜 중 조건에 맞는 데이터가 있는 날
  function curIdx(p, series) { return series ? p.idx.filter(i => series.has[i]) : p.idx.slice(); }
  // 비교 기간 날짜 인덱스
  //  - yoy / yoy2: 현재 날짜 각각의 364 / 728일 전 (동요일)
  //  - pop(직전 기간): 월 = 전월(진행 중이면 같은 일자까지), 주 = 7일 전, 일 = 1일 전
  function compareIdx(ds, p, grain, cmp, cur) {
    const out = [], take = n => { const i = ds.byNum.get(n); if (i != null) out.push(i); };
    if (cmp === 'pop' && grain === 'month') {
      let y = p.y, m = p.m - 1; if (!m) { m = 12; y -= 1; }
      const md = monthDays(y, m), lim = p.partial ? Math.min(md, p.lastN - p.start + 1) : md;
      const s = dnum(`${y}-${String(m).padStart(2, '0')}-01`);
      for (let k = 0; k < lim; k++) take(s + k);
      return out;
    }
    const shift = SHIFT[cmp] || (grain === 'week' ? 7 : 1);
    for (const i of cur) take(ds.dn[i] - shift);
    return out;
  }
  // 날짜 범위(포함) → 데이터 날짜 인덱스
  function rangeIdx(ds, from, to) {
    const a = dnum(from), b = dnum(to), out = [];
    for (let i = 0; i < ds.dates.length; i++) if (ds.dn[i] >= a && ds.dn[i] <= b) out.push(i);
    return out;
  }
  function cmpLabel(cmp, grain) { return cmp === 'yoy' ? '전년비' : cmp === 'yoy2' ? '전전년비' : ({ month: '전월비', week: '전주비', day: '전일비' })[grain]; }
  function cmpName(cmp, grain) { return cmp === 'yoy' ? '전년' : cmp === 'yoy2' ? '전전년' : ({ month: '전월', week: '전주', day: '전일' })[grain]; }

  // ── 합계 · 값 ──────────────────────────────────────────────────────
  function sumIdx(series, idx) {
    const s = { days: 0 };
    for (const m of BASE) { let v = 0; const a = series[m]; for (const i of idx) v += a[i]; s[m] = v; }
    for (const i of idx) if (series.has[i]) s.days++;
    return s;
  }
  // mode: 'sum' 누계 · 'avg' 일평균(합계형 지표만 ÷ 집행일수). 데이터가 없으면 null
  function value(metric, sums, mode) {
    if (!sums || !sums.days) return null;
    const v = metric.f(sums);
    if (v == null || !isFinite(v)) return null;
    if (mode === 'avg' && (metric.kind === 'money' || metric.kind === 'count')) return v / sums.days;
    return v;
  }

  // ── 드릴다운 트리 ──────────────────────────────────────────────────
  // 날짜 집합 여러 개(sets[0]=현재, [1]=비교 …)에 대해 dims 순서대로 단계별 합계 (광고 신규 실적 대시보드와 같은 방식)
  // 노드 키 = 값 인덱스를 '|' 로 이은 접두사. 노드.s[k] = k번째 집합의 합계(+ days)
  // promo(구분 키, 예: 'pno')를 주면 노드.pk = 그 노드 행들의 값이 하나뿐일 때 그 값 인덱스, 여럿이면 -1 (기존 _drill_promo_of)
  function tree(ds, filt, dims, sets, promo = null) {
    const nd = ds.dates.length, K = sets.length, test = rowTest(ds, filt);
    const slots = sets.map(set => { const a = new Uint8Array(nd); for (const i of set) a[i] = 1; return a; });
    const cols = dims.map(k => ds.f[k]), F = BASE.map(m => ds.f[m]);
    const zero = () => { const o = {}; for (const m of BASE) o[m] = 0; o._d = new Set(); o.first = Infinity; o.last = -1; return o; };   // first · last = 집행된 첫 · 마지막 날짜 번호
    const nodes = new Map(), total = sets.map(zero), hit = new Int8Array(K), pc = promo && ds.f[promo] ? ds.f[promo] : null;
    const add = (o, i, d) => { for (let j = 0; j < BASE.length; j++) o[BASE[j]] += F[j][i]; o._d.add(d); if (d < o.first) o.first = d; if (d > o.last) o.last = d; };
    for (let i = 0; i < ds.n; i++) {
      const d = ds.f.d[i];
      let any = false;
      for (let k = 0; k < K; k++) { hit[k] = slots[k][d]; if (hit[k]) any = true; }
      if (!any || (test && !test(i))) continue;
      let key = '';
      for (let L = 0; L < cols.length; L++) {
        key = L ? key + '|' + cols[L][i] : String(cols[L][i]);
        let node = nodes.get(key);
        if (!node) { node = { key, level: L, dim: dims[L], v: ds.dims[dims[L]][cols[L][i]], s: sets.map(zero), pk: pc ? pc[i] : -1 }; nodes.set(key, node); }
        else if (pc && node.pk !== pc[i]) node.pk = -1;
        for (let k = 0; k < K; k++) if (hit[k]) add(node.s[k], i, d);
      }
      for (let k = 0; k < K; k++) if (hit[k]) add(total[k], i, d);
    }
    const fin = o => { o.days = o._d.size; delete o._d; };
    total.forEach(fin); for (const n of nodes.values()) n.s.forEach(fin);
    return { nodes, total };
  }
  function children(t, parentKey, level) {
    const out = [];
    for (const n of t.nodes.values()) {
      if (n.level !== level) continue;
      if (level > 0 && n.key.slice(0, n.key.lastIndexOf('|')) !== parentKey) continue;
      out.push(n);
    }
    return out;
  }
  // 노드 키 → 그 노드만 고르는 조건 (추이 그리기용)
  function keyWhere(ds, dims, key) {
    const w = {};
    key.split('|').map(Number).forEach((ix, L) => { w[dims[L]] = [ds.dims[dims[L]][ix]]; });
    return w;
  }

  // ── 목표 (보고서 엑셀 → targets.py) ──────────────────────────────────
  // T = {monthly: {묶음: {'YYYY-MM': {spend, rev}}}, weekly: {'월요일 YYYY-MM-DD': {spend, rev}}, weekly_rows: {'YYYY-MM': [[시작일, spend, rev], …]}}
  // dashboard.py _period_target 과 같다: TOTAL · TOTAL(서비스비용미반영) 만, 진행 중인 달 = 주차 목표 MTD, 진행 중인 주 = 주 목표 × 경과일/7
  function tgtOf(sp, rv) { return (sp > 0 || rv > 0) ? { spend: sp, rev: rv, roas: sp ? rv / sp : null } : null; }
  function periodTarget(T, bucket, grain, p, lastDate) {
    if (!T || !['TOTAL', 'TOTAL(서비스비용미반영)'].includes(bucket)) return null;
    const last = dnum(lastDate);
    if (grain === 'month') {
      const ym = p.key, base = ((T.monthly || {})[bucket] || {})[ym];
      if (p.partial && last >= p.start && last < p.end) {
        const rows = (T.weekly_rows || {})[ym];
        if (rows && rows.length) {
          let sp = 0, rv = 0;
          rows.forEach((r, i) => {
            const sd = dnum(r[0]); if (sd > last) return;
            const nxt = i + 1 < rows.length ? dnum(rows[i + 1][0]) : null;
            const f = nxt != null && nxt <= last ? 1 : Math.min(Math.max(last - sd + 1, 0), 7) / 7;
            sp += r[1] * f; rv += r[2] * f;
          });
          const t = tgtOf(sp, rv); if (t) return t;
        }
      }
      return base ? tgtOf(base.spend || 0, base.rev || 0) : null;
    }
    if (grain === 'week') {
      const w = (T.weekly || {})[p.key]; if (!w) return null;
      const f = last < p.end ? Math.min(Math.max(last - p.start + 1, 0), 7) / 7 : 1;
      return tgtOf((w.spend || 0) * f, (w.rev || 0) * f);
    }
    return null;
  }
  // 직접 지정 기간(from ~ to, 데이터 마지막 날까지) 목표 — 날짜별로 나눠 더한다
  //  주차 목표가 있는 날 = 그 주 목표 ÷ 그 주 일수(다음 주차 시작 전까지, 최대 7일), 없는 날 = 월 목표 ÷ 그 달 일수
  function rangeTarget(T, bucket, from, to, lastDate) {
    if (!T || !['TOTAL', 'TOTAL(서비스비용미반영)'].includes(bucket)) return null;
    const a = dnum(from), b = Math.min(dnum(to), dnum(lastDate));
    if (b < a) return null;
    const wr = Object.values(T.weekly_rows || {}).flat().map(r => [dnum(r[0]), r[1] || 0, r[2] || 0]).sort((x, y) => x[0] - y[0]);
    const span = wr.map((r, i) => Math.min(i + 1 < wr.length ? wr[i + 1][0] - r[0] : 7, 7));
    const mon = (T.monthly || {})[bucket] || {};
    let sp = 0, rv = 0, wi = 0;
    for (let n = a; n <= b; n++) {
      while (wi + 1 < wr.length && wr[wi + 1][0] <= n) wi++;
      if (wr.length && wr[wi][0] <= n && n < wr[wi][0] + span[wi]) { sp += wr[wi][1] / span[wi]; rv += wr[wi][2] / span[wi]; continue; }
      const d = iso(n), m = mon[d.slice(0, 7)];
      if (!m) continue;
      const dim = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).getUTCDate();
      sp += (m.spend || 0) / dim; rv += (m.rev || 0) / dim;
    }
    return tgtOf(sp, rv);
  }
  function sumTargets(list) { let sp = 0, rv = 0, n = 0; for (const t of list) if (t) { sp += t.spend; rv += t.rev; n++; } return n ? tgtOf(sp, rv) : null; }

  // ── 목표 엑셀에서 매체별 주차 목표 읽기 (브라우저에서 바로) ─────────
  // 서버(targets.py)와 같은 규칙. 서버가 옛 버전으로 켜져 있어도 읽히게 화면에서도 읽는다
  async function xlsxSheets(b) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength), dec = new TextDecoder(), files = {};
    let e = b.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('엑셀(.xlsx) 파일이 아닙니다');
    for (let i = 0, p = v.getUint32(e + 16, true); i < v.getUint16(e + 10, true); i++) {
      const n = v.getUint16(p + 28, true); files[dec.decode(b.subarray(p + 46, p + 46 + n))] = { how: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true) };
      p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    const text = async name => {
      const f = files[name]; if (!f) return '';
      const s = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true), d = b.subarray(s, s + f.size);
      return f.how === 0 ? dec.decode(d) : new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
    const un = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, k) => String.fromCodePoint(+k)).replace(/&amp;/g, '&');
    const at = (tag, k) => { const m = tag.match(new RegExp(`(?:^|\\s)${k}="([^"]*)"`)); return m ? un(m[1]) : ''; }, ts = s => un([...s.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(''));
    const rel = {}; for (const m of (await text('xl/_rels/workbook.xml.rels')).matchAll(/<Relationship\s[^>]*>/g)) rel[at(m[0], 'Id')] = at(m[0], 'Target').replace(/^\/?(xl\/)?/, 'xl/');
    const list = [...(await text('xl/workbook.xml')).matchAll(/<sheet\s[^>]*>/g)].map(m => ({ name: at(m[0], 'name').trim(), path: rel[at(m[0], 'r:id')] })), ss = [...(await text('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => ts(m[1]));
    const rows = async path => [...(await text(path)).matchAll(/<row[\s>][\s\S]*?<\/row>/g)].map(r => {
      const o = []; for (const c of r[0].matchAll(/<c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const t = at(c[1] || '', 't'), x = c[2] || '', val = (x.match(/<v[^>]*>([\s\S]*?)<\/v>/) || [])[1], col = [...at(c[1] || '', 'r').replace(/\d/g, '')].reduce((a, q) => a * 26 + q.charCodeAt(0) - 64, 0) - 1;
        o[col < 0 ? o.length : col] = t === 's' ? ss[+val] : t === 'inlineStr' ? ts(x) : val == null ? '' : un(val);
      } return Array.from(o, q => (q == null ? '' : String(q).trim()));
    });
    return { list, rows };
  }
  async function weeklyMedia(bytes) {
    const { list, rows } = await xlsxSheets(bytes), media = ['SNS', '버즈빌', '포탈'], pick = ['통합_전체', '누계'], out = {}; let why = '';
    for (const s of [...list].sort((a, b) => (pick.indexOf(b.name) >= 0) - (pick.indexOf(a.name) >= 0) || pick.indexOf(a.name) - pick.indexOf(b.name))) {
      const l = await rows(s.path), h = l.findIndex(r => r.includes('기간') && r.includes('광고유형') && r.includes('광고비')); if (h < 0) continue;
      const k = Object.fromEntries(['연도', '월', '기간', '광고유형', '광고비', '거래액'].map(x => [x, l[h].indexOf(x)])), last = {}, n = v => +String(v || '').replace(/[,원\s]/g, '') || 0, types = new Set(); let hit = 0;
      for (const r of l.slice(h + 1)) {
        for (const x of ['연도', '월', '기간']) if (k[x] >= 0 && r[k[x]]) last[x] = r[k[x]];      // 합쳐진 칸은 위의 값
        const g = r[k.광고유형] || '', md = media.find(x => g.toUpperCase() === x), w = String(last.기간 || '').match(/\((\d{1,2})\/(\d{1,2})/), y = n(String(last.연도 || '').replace('년', '')), m = n(String(last.월 || '').replace('월', '')), sp = n(r[k.광고비]), rv = n(r[k.거래액]); if (g) types.add(g);
        if (!md || !w || /TOTAL/i.test(last.기간) || !y || !m || !(sp || rv)) continue;
        const p2 = q => String(q).padStart(2, '0'), ym = `${y}-${p2(m)}`, d = `${y}-${p2(w[1])}-${p2(w[2])}`, a = (out[md] || (out[md] = {}))[ym] || (out[md][ym] = []), z = a.find(q => q[0] === d);
        if (z) { z[1] += sp; z[2] += rv; } else a.push([d, sp, rv]); hit++;
      }
      if (hit) { for (const q of Object.values(out)) for (const a of Object.values(q)) a.sort((x, z) => (x[0] < z[0] ? -1 : 1)); return { weekly_media: out }; }
      why = why || `'${s.name}' 시트에서 SNS · 포탈의 주차 행을 찾지 못했습니다(광고유형: ${[...types].slice(0, 6).join(', ') || '비어 있음'})`;
    }
    return { why: why || `기간 · 광고유형 · 광고비 열이 있는 시트가 없습니다(시트: ${list.map(s => s.name).slice(0, 12).join(', ')})` };
  }

  // ── 백업 합치기 ────────────────────────────────────────────────────
  // 브라우저에 저장된 백업(base)에 새 백업(add)을 합친다
  //  - add 가 24년 파일(lock 있음): base 의 고정 구간(~lock) 전체와 add 의 날짜를 add 로 교체
  //  - base 에 고정 구간이 있으면: add 의 그 구간 날짜는 버린다(24년 파일 값 유지)
  //  - 그 외: add 에 있는 날짜는 교체, 나머지는 base 유지
  // 목표: 목표만 담은 파일은 일부러 넣은 것이라 그대로 바꾼다. 매일 백업에 딸려 온 목표는 더 새것일 때만 바꾼다(PC에 남은 지난달 목표가 새 목표를 덮지 않게)
  // 한쪽에만 있는 달은 남긴다
  function mergeTargets(a, b, only) {
    if (!a || !b) return b || a || null;
    const last = t => Object.values(t.monthly || {}).flatMap(o => Object.keys(o || {})).sort().pop() || '';
    const newer = only || (a.at && b.at ? b.at >= a.at : last(a) !== last(b) ? last(b) > last(a) : !!b.at || !a.at), w = newer ? b : a, l = newer ? a : b, out = { ...l, ...w };
    for (const k of ['monthly', 'monthly_media', 'weekly_media']) if (l[k] || w[k]) { const o = out[k] = { ...(w[k] || {}) }; for (const [g, v] of Object.entries(l[k] || {})) o[g] = { ...v, ...(o[g] || {}) }; }
    for (const k of ['weekly', 'weekly_rows']) if (l[k] || w[k]) out[k] = { ...(l[k] || {}), ...(w[k] || {}) };
    if (l.yearly || w.yearly) { const o = out.yearly = { ...(l.yearly || {}) }; for (const [y, v] of Object.entries(w.yearly || {})) if (!o[y] || (v.ts || 0) >= (o[y].ts || 0)) o[y] = v; }   // 고정한 연간 목표 — 월 목표 파일을 새로 넣어도 남는다
    return out;
  }
  // ── 연간 KPI 달성률 — 연간 목표 = 고정한 값(T.yearly[해] = {rev, spend, roas}), 없으면 월 목표 12개월 합. 실적은 필터를 뺀 DA 전체(series), 전년 = 364일 전 같은 요일 ──
  // 예상 = 지금까지 실적 + 남은 날의 전년 같은 요일 실적 × 전년비(이달 7일 이상이면 이달, 아니면 최근 28일). 전년 자료가 없으면 최근 28일 하루 평균 × 남은 날
  function goalYear(ds, series, T, bucket, y) {
    const mon = ((T || {}).monthly || {})[bucket] || {}, keys = Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
    const has = keys.filter(k => mon[k] && (mon[k].spend > 0 || mon[k].rev > 0)), last = ds.dn[ds.dn.length - 1], y0 = dnum(`${y}-01-01`), y1 = dnum(`${y}-12-31`);
    const fx = ((T || {}).yearly || {})[y] || {}, fixed = fx.rev > 0 || fx.spend > 0 || fx.roas > 0 ? fx : null;
    if ((!has.length && !fixed) || last < y0) return null;
    const asof = Math.min(last, y1), live = last < y1, lastDate = iso(last);
    const sum = (a, b, off = 0) => {                              // a~b 를 off 일 당긴 날짜의 합. 전년은 날짜가 하나라도 없으면 null
      const s = { cost: 0, nrev: 0, days: 0 }; let miss = 0;
      for (let n = a; n <= b; n++) { const i = ds.byNum.get(n - off); if (i == null) { miss++; continue; } s.cost += series.cost[i]; s.nrev += series.nrev[i]; s.days++; }
      return off ? (miss || b < a ? null : s) : s.days ? s : null;
    };
    const add = (...L) => { const v = L.filter(Boolean); return v.length ? { cost: v.reduce((a, x) => a + x.cost, 0), nrev: v.reduce((a, x) => a + x.nrev, 0), days: v.reduce((a, x) => a + (x.days || 0), 0) } : null; };
    const ratio = (a, b) => ({ cost: a && b && b.cost > 0 ? a.cost / b.cost : null, nrev: a && b && b.nrev > 0 ? a.nrev / b.nrev : null });
    const am = +iso(asof).slice(5, 7), mS = dnum(`${keys[am - 1]}-01`), r28 = sum(asof - 27, asof), p28 = sum(asof - 27, asof, 364);
    const byM = asof - mS + 1 >= 7, rt = byM ? ratio(sum(mS, asof), sum(mS, asof, 364)) : ratio(r28, p28), avg28 = r28 && { cost: r28.cost / r28.days, nrev: r28.nrev / r28.days };
    const fc = (x, to) => {                                       // x + 남은 날(asof+1 ~ to) 예상
      if (!x) return null; if (to <= asof) return { ...x };
      const p = sum(asof + 1, to, 364), n = to - asof, f = k => (p && rt[k] != null ? p[k] * rt[k] : avg28 ? avg28[k] * n : 0);
      return { cost: x.cost + f('cost'), nrev: x.nrev + f('nrev') };
    };
    const tg = t => (t ? { cost: t.spend || 0, nrev: t.rev || 0 } : null);
    const months = keys.map((k, i) => {
      const a = dnum(`${k}-01`), b = a + monthDays(y, i + 1) - 1, e = Math.min(b, asof), now = live && i + 1 === am && asof < b;
      const part = now ? tg(periodTarget(T, bucket, 'month', { key: k, start: a, end: b, partial: true }, lastDate)) : null;
      return { key: k, m: i + 1, a, b: e, state: a > asof ? '예정' : now ? '진행 중' : '마감', x: a > asof ? null : sum(a, e), p: sum(a, a > asof ? b : e, 364), full: tg(mon[k]), t: now ? part : tg(mon[k]) };
    });
    const x = sum(y0, asof); if (!x) return null;
    const plan = add(...months.map(m => m.full)), pd = add(...months.filter(m => m.state !== '예정').map(m => m.t)), t = plan ? { ...plan } : { cost: 0, nrev: 0 };
    let td = pd || { cost: 0, nrev: 0 };
    if (fixed) {                                                  // 오늘까지 목표 = 고정한 연간 목표 × 월 목표에서 오늘까지가 차지하는 비중(월 목표가 없으면 날짜 비중)
      const f = k => (pd && plan && plan[k] > 0 ? pd[k] / plan[k] : (asof - y0 + 1) / (y1 - y0 + 1));
      if (fx.rev > 0) { t.nrev = fx.rev; td = { ...td, nrev: fx.rev * f('nrev') }; }
      if (fx.spend > 0) { t.cost = fx.spend; td = { ...td, cost: fx.spend * f('cost') }; }
      if (fx.roas > 0) { t.roas = fx.roas; td = { ...td, roas: fx.roas }; }
    }
    const cur = months[am - 1];
    const out = { y, asof, live, el: asof - y0 + 1, days: y1 - y0 + 1, left: y1 - asof, missing: has.length < 12 ? keys.filter(k => !has.includes(k)) : [], months, fixed, plan, avg28, byMonth: byM, noPrev: !sum(asof + 1, y1, 364) && live,
      year: { x, p: sum(y0, asof, 364), t, td, fc: fc(x, y1) } };
    out.need = live && t ? { cost: Math.max(0, t.cost - x.cost) / out.left, nrev: Math.max(0, t.nrev - x.nrev) / out.left } : null;
    if (live) {
      out.month = cur;
    }
    return out;
  }
  // 백업에 같이 담는 목표(보고서 엑셀) · 리뷰 메모 — 메모는 최근 수정본
  function extras(base, add) {
    const memos = { ...((base && base.memos) || {}) };
    for (const [k, v] of Object.entries((add && add.memos) || {})) if (!memos[k] || (v.ts || 0) >= (memos[k].ts || 0)) memos[k] = v;
    return { targets: mergeTargets(base && base.targets, add && add.targets, !!add && !add.row), memos };
  }
  function mergeBackup(base, add) {
    if (!base || !base.row) return base && add ? { ...(add.row ? add : base), ...extras(base, add) } : add;   // 목표만 먼저 넣은 경우도 목표 유지
    if (!add || !add.row) return add ? { ...base, ...extras(base, add) } : base;   // 목표만 담긴 백업
    const B = base.row, A = add.row, sb = base.source || {}, sa = add.source || {};
    const lock = sa.lock || sb.lock || null;
    const addLock = !!sa.lock;
    const keepA = A.dates.map(d => addLock || !lock || d > lock);
    const addDates = new Set(A.dates.filter((d, i) => keepA[i]));
    const keepB = B.dates.map(d => !addDates.has(d) && !(addLock && d <= lock));
    const row = mergeSec(B, A, keepB, keepA);
    const dates = row.dates;
    const files = [...(sb.files || []), ...(sa.files || [])];
    const source = {
      files, files24: (sa.files24 && sa.files24.length ? sa.files24 : sb.files24) || [], lock,
      ...mergeMissing(sb, sa, addLock),
      from: dates[0], to: dates[dates.length - 1], days: dates.length, rows: row.n,
    };
    const replaced = B.dates.filter(d => addDates.has(d) || (addLock && d <= lock)).length;
    return {
      format: add.format, version: add.version, created: add.created, lastDate: source.to, source, ...extras(base, add),
      row, af: mergeAf(base.af, add.af, source.to), quality: mergeQuality(base.quality, add.quality, addDates),
      merged: { added: addDates.size - B.dates.filter(d => addDates.has(d)).length, replaced, kept: keepB.filter(Boolean).length, ignored: keepA.filter(x => !x).length },
    };
  }
  // 원천에 없던 지표 — 24년 고정 구간(missing24)과 매일 구간(missingRow)을 따로 둔다
  //  24년 파일을 다시 넣으면 missing24 는 새 파일 것으로 교체(예전 24년 파일에 없던 지표가 새 파일에 생긴 경우)
  //  예전 백업(missing 하나뿐): 고정 구간이 있으면 그 목록을 24년 것으로 본다
  const miss24 = s => s.missing24 || (s.lock ? s.missing || [] : []);
  const missRow = s => s.missingRow || (s.missing24 || s.lock ? [] : s.missing || []);
  function mergeMissing(sb, sa, addLock) {
    const m24 = [...new Set(addLock ? miss24(sa) : miss24(sb))].sort();
    const mRow = [...new Set([...missRow(sb), ...missRow(sa)])].sort();
    return { missing: [...new Set([...m24, ...mRow])].sort(), missing24: m24, missingRow: mRow };
  }
  // 원천 점검(완전히 같은 행 · 행 밀림) — 새 백업이 다룬 날짜는 새 결과로, 점검한 날짜 목록은 합친다
  function mergeQuality(B, A, addDates) {
    if (!A) return B || null;
    const byDate = (x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0);
    const rows = k => [...((B && B[k]) || []).filter(r => !addDates.has(r[0])), ...(A[k] || [])].sort(byDate);
    const days = k => [...new Set([...((B && B[k]) || []), ...(A[k] || [])])].sort();
    return { dups: rows('dups'), shift: rows('shift'), checked: days('checked'), checkedShift: days('checkedShift') };
  }
  // AF코드 섹션 — 새 쪽 날짜가 이기고, 마지막 날이 든 달 · 그 전월과 전년의 같은 두 달만 남긴다 (build_data.py af_keep 과 같다)
  const ymN = d => +d.slice(0, 4) * 12 + +d.slice(5, 7), AF_MONTHS = [0, 1, 12, 13];
  const afKeep = (d, last) => AF_MONTHS.includes(ymN(last) - ymN(d));
  const pickDates = (S, keep) => mergeSec(S, { dates: [], dims: {}, f: { d: [] } }, S.dates.map(keep), []);
  // 최근 두 달만 — 캠페인 조정이 쓴다(누적에 작년 실적이 섞이지 않게)
  const afRecent = (S, last) => pickDates(S, d => ymN(last) - ymN(d) <= 1);
  function mergeAf(B, A, lastDate) {
    if (!B && !A) return null;
    const ok = d => afKeep(d, lastDate);
    if (!B || !A) {
      const S = A || B;
      return S.dates.every(ok) ? S : pickDates(S, ok);
    }
    const ad = new Set(A.dates);
    return mergeSec(B, A, B.dates.map(d => !ad.has(d) && ok(d)), A.dates.map(ok));
  }
  // 두 섹션을 날짜 단위로 합친다 (keepB · keepA = 날짜 인덱스별로 그 쪽 행을 남길지)
  function mergeSec(B, A, keepB, keepA) {
    const dates = [...new Set([...B.dates.filter((d, i) => keepB[i]), ...A.dates.filter((d, i) => keepA[i])])].sort();
    const dIx = new Map(dates.map((d, i) => [d, i]));
    const dimKeys = [...new Set([...Object.keys(B.dims), ...Object.keys(A.dims)])];
    const mets = BASE.filter(m => B.f[m] || A.f[m]);
    const dims = {}, remap = { B: {}, A: {} };
    for (const k of dimKeys) {
      const bv = B.dims[k] || [''], av = A.dims[k] || [''];
      const vals = [...new Set([...bv, ...av])], ix = new Map(vals.map((v, i) => [v, i]));
      dims[k] = vals; remap.B[k] = bv.map(v => ix.get(v)); remap.A[k] = av.map(v => ix.get(v));
    }
    const f = { d: [] };
    for (const k of [...dimKeys, ...mets]) f[k] = [];
    const push = (S, side, keep) => {
      const n = S.f.d.length;
      for (let i = 0; i < n; i++) {
        const di = S.f.d[i];
        if (!keep[di]) continue;
        f.d.push(dIx.get(S.dates[di]));
        for (const k of dimKeys) f[k].push(S.f[k] ? remap[side][k][S.f[k][i]] : remap[side][k][0]);
        for (const m of mets) f[m].push(S.f[m] ? S.f[m][i] : 0);
      }
    };
    push(B, 'B', keepB);
    push(A, 'A', keepA);
    return { dates, dims, f, n: f.d.length, zero: BASE.filter(m => !mets.includes(m)) };
  }

  // ── 표기 ───────────────────────────────────────────────────────────
  function fmtNum(v, dp = 0) {
    if (v == null || !isFinite(v)) return '–';
    if (Math.abs(v) < 0.5 * Math.pow(10, -dp)) v = 0;
    return v.toLocaleString('ko-KR', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  }
  // 광고비·거래액 = 백만원 소수 1자리 · CPA·CPC 등 = 원 · ROAS = % 정수 · 비율 = % (지표별 자릿수) · 수 = 정수(일평균은 소수 1자리)
  // won = true → 광고비·거래액도 원 단위 전체 숫자 (표의 '원 단위' 보기)
  function fmt(m, v, mode, won) {
    if (v == null || !isFinite(v)) return '–';
    if (m.kind === 'money') return won ? fmtNum(v, 0) : fmtNum(v / 1e6, 1);
    if (m.kind === 'won') return fmtNum(v, 0);
    if (m.kind === 'roas') return fmtNum(v * 100, 0) + '%';
    if (m.kind === 'ratio') return fmtNum(v * 100, m.dp != null ? m.dp : 2) + '%';
    return fmtNum(v, mode === 'avg' && Math.abs(v) < 1000 ? 1 : 0);
  }
  function unit(m, mode, won) {
    const per = mode === 'avg' ? '/일' : '';
    if (m.kind === 'money') return (won ? '원' : '백만원') + per;
    if (m.kind === 'won') return '원';
    if (m.kind === 'roas' || m.kind === 'ratio') return '%';
    return (m.k === 'imp' || m.k === 'clk' || m.k === 'uv' ? '' : '명') + per;
  }
  // 차트 축 값
  function scaled(m, v, won) {
    if (v == null || !isFinite(v)) return null;
    if (m.kind === 'money') return won ? v : v / 1e6;
    if (m.kind === 'roas' || m.kind === 'ratio') return v * 100;
    return v;
  }
  // 증감 '+12.3%' · '△4.5%' (dashboard.py signed_pct 와 같은 기호)
  function signed(p, dp = 1) { if (p == null || !isFinite(p)) return '–'; return (p >= 0 ? '+' : '△') + Math.abs(p).toFixed(dp) + '%'; }
  // 드래그 합계에서 더할 수 있는 지표인지 (같은 단위 · 합산 의미가 있는 것)
  function additive(m) { return m.kind === 'money' || m.kind === 'count'; }

  const api = {
    BASE, METRIC_LIST, METRIC, SUMMARY, DETAIL, COST_BUCKETS, EVENTS, WD,
    normCost, bucketValues, div, pct, dnum, iso, dow, monthDays, weekInfo,
    goalYear, mergeTargets, weeklyMedia, prepare, nameMatcher, rowTest, daily, emptySeries, periods, curIdx, compareIdx, rangeIdx, cmpLabel, cmpName, sumIdx, value,
    mergeBackup, mergeAf, afRecent, mergeSec, mergeQuality, tree, children, keyWhere, periodTarget, rangeTarget, sumTargets, fmtNum, fmt, unit, scaled, signed, additive,
  };
  root.DaCalc = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
