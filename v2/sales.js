/* DA 광고 실적 대시보드 v2 — 판매상품 계산 (화면과 테스트가 함께 쓴다)
 * 브라우저: window.DaSales / Node: require('./sales.js')
 * 데이터는 sales.py 가 만든 정산일 × 상품 × AF코드 × 매장유형그룹 합산. 실적(row)과 따로 저장한다.
 *  - 순거래액 = 판매 거래액 − 반품 · 취소 거래액. 반품은 '반품이 정산된 날' 기준이라 같은 기간 판매분의 반품만은 아니다
 *  - 금액은 부가세 제외. 판매 리스트는 부가세 포함 금액이라 1.1 로 나눈다(prepare). 저장된 데이터는 원래 금액 그대로
 *  - DA 범위의 순거래액 · 판매 거래액 = DA 로데이터의 순결제거래액 · 총결제거래액 (LF몰 매장만, LF몰스토어 제외)
 *  - 자사 상품코드(11자리 · XX 없음)는 뒤 2자리가 컬러 → 앞 9자리로 묶는다. 입점(XX 포함) 코드는 컬러를 알 수 없어 그대로 둔다
 */
(function (root) {
  'use strict';
  const C = root.DaCalc || (typeof require !== 'undefined' ? require('./calc.js') : null);
  const VAT = 1.1, WON = ['sg', 'sl', 'sp', 'rg'];     // 부가세 포함 → 제외
  const KEEP_DAYS = 92;                              // sales.py KEEP_DAYS 와 같다
  const METS = ['sg', 'sq', 'sl', 'sp', 'rg', 'rq'];
  const MASTER = ['n', 'b', 'c1', 'c2', 'c3', 'st'];
  const MEDIA = ['카카오', '네이버', '인스타그램'];
  const SCOPES = [['all', '전체'], ['mall', 'LF몰'], ['DA', 'DA'], ...MEDIA.map(m => [m, m])];
  const RISE = { days: 7, minDays: 3, times: 2, qty: 3, qtyDA: 2 };      // 급상승: 직전 7일 하루 평균의 2배 이상, 하루 3개(DA 2개) 이상
  const DA_DAYS = 800, MONTH_DAYS = 1130;            // 누적 보관: DA 일별 800일(sales.py DA_DAYS), 월별 상품 합계 약 37개월
  const MONTH_TOP = 5000, REST = '~', REST_NAME = '그 외 상품';      // 월별은 판매 상위 5,000개 상품만 이름을 남긴다 (sales.py 와 같다)
  const OTHER_CH = '그 밖';                          // 카테고리 일별의 LF몰 밖 매장 (sales.py 와 같다)
  const RET_MIN = 5;                                 // 반품률 순 정렬은 판매 5개 이상만

  // AF코드 이름 → DA 매체(DA 로데이터의 매체와 같다). 페이코 · 토스 · 크리테오 · RTB하우스 · 네이버/다음 검색 · 쇼핑 광고는 DA 로 보지 않는다
  const afName = s => String(s || '').replace(/^\[[^\]]*\]\s*/, '');
  function media(name) {
    const raw = afName(name).replace(/[\s_]+/g, ''), n = raw.replace(/^[MW](?=[가-힣])/, '');
    if (/^카카오(톡?비즈보드|모먼트|채널검색광고)/.test(n) || /^[MW]다음/.test(raw)) return '카카오';      // M · W 가 붙은 다음 = 쇼핑박스. '다음(상품)' 은 쇼핑 검색
    if (/^네이버GFA/i.test(n)) return '네이버';
    if (/^(인스타그램|페이스북)/.test(n)) return '인스타그램';
    const etc = /^(버즈빌|당근마켓|유튜브|캐시슬라이드)/.exec(n);
    return etc ? etc[1] : '';
  }
  const isDA = scope => scope === 'DA' || MEDIA.includes(scope);
  // 범위(전체 · LF몰 · DA · 매체)에 드는 AF코드 · 매장. DA 는 로데이터처럼 LF몰 매장만
  const inAf = (scope, m) => (scope === 'DA' ? !!m : MEDIA.includes(scope) ? m === scope : true);
  const inCh = (scope, c) => (scope === 'mall' || isDA(scope) ? c === 'LF몰' : true);
  const styleKey = code => (code.length === 11 && !code.includes('XX') ? code.slice(0, 9) : code);

  function prepare(sec) {
    if (!sec || !sec.dates || !sec.dates.length) return null;
    sec = { ...sec, f: { ...sec.f } };
    for (const k of WON) sec.f[k] = sec.f[k].map(v => v / VAT);
    return { sec, dn: sec.dates.map(C.dnum), byNum: new Map(sec.dates.map((d, i) => [C.dnum(d), i])), md: sec.af.n.map(media), last: C.dnum(sec.dates[sec.dates.length - 1]), first: C.dnum(sec.dates[0]), cats: [...new Set(sec.prod.c1)].filter(Boolean).sort() };
  }
  // 기간: '1' · '7' · '28' = 마지막 날에서 끝나는 N일, 'cu' = 직접 지정
  function range(X, span, r0, r1) {
    let a, b = X.last;
    if (span === 'cu') { const cl = d => Math.max(X.first, Math.min(X.last, C.dnum(d))); a = cl(r0 || C.iso(X.last)); b = cl(r1 || C.iso(X.last)); if (a > b) [a, b] = [b, a]; }
    else a = b - (+span || 7) + 1;
    return pick(X, a, b);
  }
  function pick(X, a, b) { const ix = []; for (let n = a; n <= b; n++) if (X.byNum.has(n)) ix.push(X.byNum.get(n)); return { a, b, len: b - a + 1, ix }; }
  // 비교 기간: prev = 바로 앞 같은 길이, week = 같은 요일(7일 단위로 당김), yoy = 전년 같은 요일(364일 전). 실적이 있는 날짜의 짝이 모두 있어야 비교한다
  function compare(X, R, kind) {
    const off = kind === 'week' ? 7 * Math.ceil(R.len / 7) : kind === 'yoy' ? 364 * Math.ceil(R.len / 364) : R.len, p = pick(X, R.a - off, R.b - off), want = R.ix.map(i => X.dn[i] - off);
    return { ...p, ix: want.filter(n => X.byNum.has(n)).map(n => X.byNum.get(n)), ok: want.length > 0 && want.every(n => X.byNum.has(n)) };
  }
  // 월별 보기 — X 가 월 합계(mon)면 그 달 한 칸, 일별(DA)이면 그 달의 날짜들
  const monthLen = ym => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
  const shiftMonth = (ym, n) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);
  function months(X) { return [...new Set(X.sec.dates.map(d => d.slice(0, 7)))]; }
  // days = 그 달에 받은 날짜 수, full = 한 달이 다 있음. upto = 그 달의 1일부터 며칠까지만
  function month(X, ym, upto) {
    const a = C.dnum(ym + '-01'), len = monthLen(ym), dl = X.sec.days;
    if (dl) { const i = X.byNum.get(a); return { a, b: a + (i == null ? len : dl[i]) - 1, len: i == null ? len : dl[i], ix: i == null ? [] : [i], days: i == null ? 0 : dl[i], full: i != null && dl[i] === len }; }
    const p = pick(X, a, a + Math.min(len, upto || len) - 1), end = p.ix.length ? X.dn[p.ix[p.ix.length - 1]] : p.b;
    return { ...p, b: end, len: end - a + 1, days: p.ix.length, full: p.ix.length === len };
  }
  // 월 비교: prev = 전월, yoy = 전년 같은 달. 월 합계는 두 달이 모두 꽉 차야, 일별(DA)은 같은 날짜(1일~N일)까지 모두 있어야 비교한다
  function compareMonth(X, ym, kind) {
    const R = month(X, ym), y = shiftMonth(ym, kind === 'yoy' ? -12 : -1);
    if (X.sec.days) { const p = month(X, y); return { ...p, b: p.a + monthLen(y) - 1, ok: R.full && p.full }; }
    const n = R.full ? monthLen(y) : Math.min(R.len, monthLen(y)), p = month(X, y, n);
    return { ...p, b: p.a + n - 1, ok: R.days > 0 && R.days === R.len && p.days === n };
  }
  // 일평균(o.avg) — 합계를 기간의 날짜 수로 나눈다. 원래 판매 수량은 nq 에 남긴다(반품률 순의 최소 수량)
  const daysOf = (X, ix) => (X.sec.days ? ix.reduce((s, i) => s + X.sec.days[i], 0) : ix.length);
  function perDay(M, n) { for (const t of M.values()) { t.nq = t.sq; if (n) for (const m of METS) t[m] /= n; } return M; }
  // 거르기 — o = {scope, st, cat, c2}
  function filter(X, ix, o) {
    const { f, prod, ch } = X.sec, on = new Set(ix), chOk = ch.map(c => inCh(o.scope, c));
    const afOk = X.md.map(m => inAf(o.scope, m));
    const pOk = prod.p.map((_, i) => (!o.st || prod.st[i] === o.st) && (!o.cat || prod.c1[i] === o.cat) && (!o.c2 || prod.c2[i] === o.c2));
    return i => on.has(f.d[i]) && pOk[f.p[i]] && afOk[f.a[i]] && chOk[f.c[i]];
  }
  // 나누는 기준. 소카테고리는 묶음 절반이 3일에 6개 이하로 팔리고 빈 값도 13%라 쓰지 않는다
  const DIVS = { st: '정상·이월·입점', c1: '대카테고리', c2: '중카테고리' }, SEP = ' › ';
  // 고른 기준 → 실제로 나눌 기준 1~2개. 대카테고리를 골라 놓았으면 중으로, 중까지 골랐으면 정상·이월·입점만. 카테고리끼리는 겹쳐 나누지 않는다
  function dims(o, d1, d2) {
    const on = k => (k === 'c1' || k === 'c2' ? (o.c2 ? '' : o.cat ? 'c2' : k) : k), a = on(d1) || 'st', b = on(d2 || '');
    return !b || (a === 'st') === (b === 'st') ? [a] : [a, b];
  }
  // 나눠 보기 — ds(기준 1~2개)로 나눈 상품 합계: Map(첫째 → { all: Map(상품 → 합계), sub: Map(둘째 → Map(상품 → 합계)) })
  function split(X, ix, o, ds) {
    const { f, prod } = X.sec, ok = filter(X, ix, o), key = o.merge ? prod.p.map(styleKey) : prod.p, out = new Map();
    const at = ds.map(k => { const v = k === 'c2' ? prod.c2.map((c, p) => (o.cat ? '' : prod.c1[p] + SEP) + (c || '')) : prod[k].map(x => x || ''); return i => v[f.p[i]]; });      // 중카테고리는 '여성의류 › 코트' — 같은 이름이 여러 대카테고리에 있다
    const add = (M, i) => { const p = f.p[i], k = key[p]; let t = M.get(k); if (!t) M.set(k, t = { k, ps: new Set(), sg: 0, sq: 0, sl: 0, sp: 0, rg: 0, rq: 0 }); t.ps.add(p); for (const m of METS) t[m] += f[m][i]; };
    for (let i = 0; i < f.d.length; i++) {
      if (!ok(i)) continue;
      const a = at[0](i); let G = out.get(a); if (!G) out.set(a, G = { all: new Map(), sub: new Map() });
      add(G.all, i);
      if (at[1]) { const b = at[1](i); let S = G.sub.get(b); if (!S) G.sub.set(b, S = new Map()); add(S, i); }
    }
    if (o.avg) for (const G of out.values()) for (const M of [G.all, ...G.sub.values()]) perDay(M, daysOf(X, ix));
    return out;
  }
  // 묶음 순서 — 정상·이월·입점은 정해진 순서, 카테고리는 순거래액 순. 이름 없는 묶음은 맨 뒤
  function divOrder(dim, G) {
    const fix = dim === 'st' ? ['정상', '이월', '입점'] : null, at = k => { const i = fix ? fix.indexOf(k) : 0; return !k || k.endsWith(SEP) ? 999 : i < 0 ? 900 : i; };
    return [...G].map(([k, m]) => [k, total(m)]).sort((x, y) => at(x[0]) - at(y[0]) || y[1].g - x[1].g).map(x => x[0]);
  }
  // ── 카테고리 실적 — X 는 일별(카테고리 일별 cat · DA 일별 da) ──
  // key: 'c1' | 'c2' | 'st'. 묶음마다 이번(cur) · 전년(yoy) · 전월(mom) · 전주(wow) 합계와 구분(정상 · 이월 · 입점)별 금액. pers = { cur: ix, yoy: ix|null, … }
  function perf(X, o, key, pers) {
    const { f, prod } = X.sec, names = Object.keys(pers).filter(k => pers[k]), T = new Map(), all = mk('');
    function mk(k) { const t = { k, st: {} }; for (const n of names) t[n] = { sg: 0, sq: 0, sl: 0, sp: 0, rg: 0, rq: 0 }; return t; }
    const days = [...new Set(names.flatMap(n => pers[n]))], ok = filter(X, days, o), sets = names.map(n => new Set(pers[n])), at = X.sec.dates.map((_, d) => names.filter((n, j) => sets[j].has(d)));
    for (let i = 0; i < f.d.length; i++) {
      if (!ok(i)) continue;
      const p = f.p[i], k = prod[key][p] || ''; let t = T.get(k); if (!t) T.set(k, t = mk(k));
      for (const n of at[f.d[i]]) { for (const m of METS) { t[n][m] += f[m][i]; all[n][m] += f[m][i]; } if (n === 'cur') for (const x of [t, all]) x.st[prod.st[p]] = (x.st[prod.st[p]] || 0) + f.sg[i]; }
    }
    const fin = t => { for (const n of names) { if (o.avg) perDay(new Map([[0, t[n]]]), daysOf(X, pers[n])); t[n] = done(t[n]); } return t; };
    return { all: fin(all), rows: [...T.values()].map(fin) };
  }
  // 증감률 — 비교 값이 0 이하(반품이 더 많던 때)면 뜻이 없어 비운다
  const rate = (a, b) => (a == null || b == null || !(b > 0) ? null : (a / b - 1) * 100);
  // 판정: 전년비가 ±FLAT% 를 넘으면 상승 · 하락, 안이면 보합. 비중이 SMALL 보다 작으면 판정하지 않는다
  const FLAT = 3, SMALL = 0.003;
  const verdict = (y, share) => (y == null || !(share >= SMALL) ? '' : y > FLAT ? '상승' : y < -FLAT ? '하락' : '보합');
  // 기간별 추이 — per = [{ ix: 그 기간 날짜, y: 전년 날짜 | null }]. 묶음마다 기간별 값(c)과 전년 값(p, 없으면 null)
  function trend(X, o, key, per) {
    const c = new Map(), p = new Map(); per.forEach((m, j) => { for (const d of m.ix) c.set(d, j); for (const d of m.y || []) p.set(d, j); });
    const { f, prod } = X.sec, ok = filter(X, [...new Set([...c.keys(), ...p.keys()])], o), T = new Map(), z = () => ({ g: 0, sg: 0, q: 0 }), mk = () => ({ c: per.map(z), p: per.map(m => (m.y ? z() : null)) }), all = mk();
    for (let i = 0; i < f.d.length; i++) {
      if (!ok(i)) continue;
      const k = prod[key][f.p[i]] || ''; let t = T.get(k); if (!t) T.set(k, t = mk());
      for (const [M, w] of [[c, 'c'], [p, 'p']]) { const j = M.get(f.d[i]); if (j == null) continue; for (const x of [t, all]) { const v = x[w][j]; v.g += f.sg[i] - f.rg[i]; v.sg += f.sg[i]; v.q += f.sq[i] - f.rq[i]; } }
    }
    if (o.avg) for (const t of [all, ...T.values()]) per.forEach((m, j) => { for (const [v, n] of [[t.c[j], m.ix.length], [t.p[j], (m.y || []).length]]) if (v && n) for (const k in v) v[k] /= n; });
    return { all, rows: T };
  }
  // 늘고 준 상품 — 비교 기간에만 팔린 상품도 넣는다. cutoff(월별 상위만 저장)면 양쪽에 다 있는 상품만
  function movers(cur, prev, m, cutoff) {
    const out = [], z = { sg: 0, sq: 0, sl: 0, sp: 0, rg: 0, rq: 0 };
    for (const k of new Set([...cur.keys(), ...prev.keys()])) {
      const a = cur.get(k), b = prev.get(k); if (k[0] === REST || (cutoff && !(a && b))) continue;
      const x = done(a || { ...z, k, ps: b.ps }), y = done(b || z); out.push({ ...x, k, ps: (a || b).ps, now: x[m], was: y[m], up: x[m] - y[m] });
    }
    return out.sort((x, y) => y.up - x.up);
  }
  // o = {scope, by: 'prod'|'b'|'c1', merge, st, cat, c2} → Map(이름 → 합계)
  function aggregate(X, ix, o) {
    const { f, prod } = X.sec, ok = filter(X, ix, o), out = new Map(), n = f.d.length;
    const key = o.by === 'b' || o.by === 'c1' ? prod[o.by] : o.merge ? prod.p.map(styleKey) : prod.p;
    for (let i = 0; i < n; i++) {
      const p = f.p[i];
      if (!ok(i)) continue;
      const k = key[p]; let t = out.get(k);
      if (!t) out.set(k, t = { k, ps: new Set(), sg: 0, sq: 0, sl: 0, sp: 0, rg: 0, rq: 0 });
      t.ps.add(p); for (const m of METS) t[m] += f[m][i];
    }
    return o.avg ? perDay(out, daysOf(X, ix)) : out;
  }
  const done = t => ({ ...t, g: t.sg - t.rg, q: t.sq - t.rq, rr: t.sg > 0 ? t.rg / t.sg : null, dc: t.sl > 0 ? 1 - t.sp / t.sl : null });
  function total(map) { const t = { sg: 0, sq: 0, sl: 0, sp: 0, rg: 0, rq: 0, n: 0 }; for (const x of map.values()) { for (const m of METS) t[m] += x[m]; if (x.sg > 0) t.n++; } return done(t); }
  const SORTS = { g: '순거래액', sg: '판매 거래액', q: '순수량', up: '순거래액 증가액', rr: '반품률', dc: '할인율' };
  // 순위표 — 순위 · 비교 기간 순위(pr) · 증감
  // cutoff: 비교 쪽에 이름이 없는 상품이 '안 팔림'이 아니라 '상위 밖'일 수 있을 때(월별) 증감을 비운다
  function rank(cur, prev, sort, cutoff) {
    const rows = [...cur.values()].map(done), pv = prev && new Map([...prev.values()].map(t => [t.k, done(t)]));
    for (const r of rows) { r.p = pv ? pv.get(r.k) || null : null; r.up = pv && (r.p || !cutoff) ? r.g - (r.p ? r.p.g : 0) : null; }
    const s = sort === 'up' && !pv ? 'g' : sort, cmp = (a, b) => (b[s] == null ? -Infinity : b[s]) - (a[s] == null ? -Infinity : a[s]) || b.sg - a.sg || (a.k < b.k ? -1 : 1);
    const named = rows.filter(r => r.k[0] !== REST);      // 월별의 '그 외 상품' 묶음은 합계에만 들어간다
    const list = (s === 'rr' ? named.filter(r => (r.nq == null ? r.sq : r.nq) >= RET_MIN) : s === 'dc' ? named.filter(r => r.dc != null) : named).sort(cmp);
    list.forEach((r, i) => { r.rank = i + 1; });
    // 순위 변동은 금액 · 수량 정렬에서만 (비율 · 증가액은 비교 순위가 뜻이 없다)
    if (pv && ['g', 'sg', 'q'].includes(s)) {
      const pr = new Map([...pv.values()].filter(x => x.k[0] !== REST && (x.sg > 0 || x.rg > 0)).sort(cmp).map((x, i) => [x.k, i + 1]));
      for (const r of list) r.pr = pr.get(r.k) || null;
    }
    return list;
  }
  // 이름 — 묶인 코드 중 판매가 가장 많은 코드의 상품명
  function info(X, r) {
    const { prod } = X.sec, ps = [...r.ps];
    let best = ps[0];
    if (ps.length > 1) { if (!X.sold) { X.sold = new Float64Array(prod.p.length); const { f } = X.sec; for (let i = 0; i < f.p.length; i++) X.sold[f.p[i]] += f.sg[i]; } for (const p of ps) if (X.sold[p] > X.sold[best]) best = p; }
    return { code: prod.p[best], name: prod.n[best], b: prod.b[best], c1: prod.c1[best], c2: prod.c2[best], st: prod.st[best], n: new Set(ps.map(p => prod.p[p])).size };
  }
  // 급상승 — 기준 기간의 마지막 날 판매가 그 앞 7일 하루 평균의 2배 이상 (반품은 빼지 않은 판매 기준: 늦게 정산된 반품에 흔들리지 않게)
  function rising(X, end, o) {
    o = { ...o, avg: false };
    const base = pick(X, end - RISE.days, end - 1), day = pick(X, end, end);
    if (base.ix.length < RISE.minDays || !day.ix.length) return { ok: false, days: base.ix.length, list: [] };
    const cur = aggregate(X, day.ix, o), prv = aggregate(X, base.ix, o), min = isDA(o.scope) ? RISE.qtyDA : RISE.qty, list = [];
    for (const t of cur.values()) {
      const p = prv.get(t.k), avg = p ? p.sg / base.ix.length : 0, avgQ = p ? p.sq / base.ix.length : 0;
      if (t.sq < min || t.sq < RISE.times * avgQ || t.sg <= avg) continue;
      list.push({ ...t, avg, avgQ, inc: t.sg - avg, x: avgQ > 0 ? t.sq / avgQ : null });
    }
    return { ok: true, days: base.ix.length, list: list.sort((a, b) => b.inc - a.inc) };
  }
  // 한 줄 펼쳐 보기 — 안에 든 상품(컬러) · 어디로 들어와 샀는지
  function detail(X, ix, o, ps) {
    const { f, prod, af } = X.sec, ok = filter(X, ix, o), P = new Map(), A = new Map(), first = new Map();
    const add = (M, k, i) => { let t = M.get(k); if (!t) M.set(k, t = { k, sg: 0, sq: 0, sl: 0, sp: 0, rg: 0, rq: 0 }); for (const m of METS) t[m] += f[m][i]; };
    for (let i = 0; i < f.d.length; i++) {
      if (!ps.has(f.p[i]) || !ok(i)) continue;
      const c = prod.p[f.p[i]]; if (!first.has(c)) first.set(c, f.p[i]);      // 정상 · 이월로 나뉜 같은 코드는 한 줄로
      add(P, first.get(c), i); add(A, f.a[i], i);
    }
    if (o.avg) for (const M of [P, A]) perDay(M, daysOf(X, ix));
    const out = (M, fn) => [...M.values()].map(t => ({ ...done(t), ...fn(t.k) })).sort((a, b) => b.g - a.g);
    return { prods: out(P, p => ({ code: prod.p[p][0] === REST ? '' : prod.p[p], name: prod.n[p] })), afs: out(A, a => ({ code: af.a[a], name: afName(af.n[a]) || af.g[a], md: X.md[a] })) };
  }

  // 저장된 판매 데이터(B)에 새 파일(A)을 날짜 단위로 합친다 — 같은 날짜는 A, 최근 keepDays 일만
  function merge(B, A, keepDays = KEEP_DAYS) {
    if (!A) return B || null;
    const S = B ? [B, A] : [A], last = Math.max(...S.flatMap(s => s.dates.map(C.dnum))), aD = new Set(A.dates);
    const keep = S.map((s, j) => s.dates.map(d => C.dnum(d) > last - keepDays && (j === S.length - 1 || !aD.has(d))));
    const dates = [...new Set(S.flatMap((s, j) => s.dates.filter((d, i) => keep[j][i])))].sort(), dIx = new Map(dates.map((d, i) => [d, i]));
    const out = { v: A.v, files: [...new Set([...((B && B.files) || []), ...(A.files || [])])].slice(-60), dates, prod: { p: [] }, af: { a: [], n: [], g: [] }, ch: [], f: { d: [], p: [], a: [], c: [] } };
    for (const k of MASTER) out.prod[k] = [];
    for (const m of METS) out.f[m] = [];
    const pI = new Map(), aI = new Map(), cI = new Map();
    // 상품명 · 분류는 마지막 날짜가 늦은 쪽 값을 쓴다 (같으면 새 파일)
    const newer = B && C.dnum(B.dates[B.dates.length - 1]) > C.dnum(A.dates[A.dates.length - 1]) ? B : A;
    for (let j = 0; j < S.length; j++) {
      const s = S[j], pm = new Map(), am = new Map(), over = s === newer && j > 0;
      for (let i = 0; i < s.f.d.length; i++) {
        if (!keep[j][s.f.d[i]]) continue;
        const p = s.f.p[i], a = s.f.a[i], c = s.ch[s.f.c[i]];
        if (!pm.has(p)) {
          const code = s.prod.p[p], pk = code + '\t' + s.prod.st[p]; let x = pI.get(pk);      // 상품 = 코드 × 판매 당시 구분
          const fresh = x == null;
          if (fresh) { x = out.prod.p.length; pI.set(pk, x); out.prod.p.push(code); }
          if (fresh || over) for (const k of MASTER) out.prod[k][x] = s.prod[k][p];
          pm.set(p, x);
        }
        if (!am.has(a)) {
          const code = s.af.a[a]; let x = aI.get(code);
          const fresh = x == null;
          if (fresh) { x = out.af.a.length; aI.set(code, x); out.af.a.push(code); }
          if (fresh || over) { out.af.n[x] = s.af.n[a]; out.af.g[x] = s.af.g[a]; }
          am.set(a, x);
        }
        if (!cI.has(c)) { cI.set(c, out.ch.length); out.ch.push(c); }
        out.f.d.push(dIx.get(s.dates[s.f.d[i]])); out.f.p.push(pm.get(p)); out.f.a.push(am.get(a)); out.f.c.push(cI.get(c));
        for (const m of METS) out.f[m].push(s.f[m][i]);
      }
    }
    return out;
  }

  // ── 누적(hist) = { da: DA 일별, cat: 카테고리 일별(몰 전체), mon: 월 × 상품 합계(dates = 그 달 1일, days = 받은 날짜 수) } ──
  const maker = (dates, files) => {
    const o = { v: 1, files: files || [], dates, prod: { p: [], n: [], b: [], c1: [], c2: [], c3: [], st: [] }, af: { a: [], n: [], g: [] }, ch: [], f: { d: [], p: [], a: [], c: [] } }, I = { p: new Map(), a: new Map(), c: new Map() };
    for (const m of METS) o.f[m] = [];
    const id = (M, k, add) => { let x = M.get(k); if (x == null) { M.set(k, x = M.size); add(); } return x; };
    return { o, prod: (code, v) => { const x = id(I.p, code + '\t' + v[5], () => o.prod.p.push(code)); MASTER.forEach((k, i) => { o.prod[k][x] = v[i]; }); return x; },      // 이름은 나중 것(최근 달)
      af: (a, n, g) => id(I.a, a, () => { o.af.a.push(a); o.af.n.push(n); o.af.g.push(g); }), ch: c => id(I.c, c, () => o.ch.push(c)),
      row: (d, p, a, c, t) => { o.f.d.push(d); o.f.p.push(p); o.f.a.push(a); o.f.c.push(c); for (const m of METS) o.f[m].push(t[m]); } };
  };
  // 일별 판매(sec) → DA 일별
  function daOf(sec) {
    const { f, prod, af, ch } = sec, md = af.n.map(media), M = maker(sec.dates, sec.files), t = {};
    for (let i = 0; i < f.d.length; i++) {
      if (!md[f.a[i]] || ch[f.c[i]] !== 'LF몰') continue;
      const p = f.p[i], a = f.a[i];
      for (const m of METS) t[m] = f[m][i];
      M.row(f.d[i], M.prod(prod.p[p], MASTER.map(k => prod[k][p])), M.af(af.a[a], af.n[a], af.g[a]), M.ch('LF몰'), t);
    }
    return M.o;
  }
  // 일별 판매(sec) → 월 × 상품 합계 (sales.py _month · fold 와 같은 규칙)
  function monOf(sec, top = MONTH_TOP) {
    const { f, prod, ch } = sec, yms = [...new Set(sec.dates.map(d => d.slice(0, 7)))], mi = sec.dates.map(d => yms.indexOf(d.slice(0, 7))), style = prod.p.map(styleKey), key = style.map((s, i) => s + '\t' + prod.st[i]);
    const T = yms.map(() => new Map());
    for (let i = 0; i < f.d.length; i++) {
      const p = f.p[i], S = T[mi[f.d[i]]], k = key[p]; let s = S.get(k);
      if (!s) S.set(k, s = { k, sg: 0, code: new Map(), c: new Map() });
      s.sg += f.sg[i]; s.code.set(p, (s.code.get(p) || 0) + f.sg[i]);
      let t = s.c.get(f.c[i]); if (!t) s.c.set(f.c[i], t = { sg: 0, sq: 0, sl: 0, sp: 0, rg: 0, rq: 0 });
      for (const m of METS) t[m] += f[m][i];
    }
    const M = maker(yms.map(y => y + '-01'), sec.files), a = M.af('', '', ''), lt = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
    T.forEach((S, d) => {
      const rest = new Map();
      [...S.values()].sort((x, y) => y.sg - x.sg || lt(x.k, y.k)).forEach((s, r) => {
        const p = [...s.code].sort((x, y) => y[1] - x[1] || lt(prod.p[x[0]], prod.p[y[0]]))[0][0], v = MASTER.map(k => prod[k][p]);
        if (r < top) { const x = M.prod(style[p], v); for (const [c, t] of s.c) M.row(d, x, a, M.ch(ch[c]), t); return; }
        const k = REST + v[1] + '|' + v[2] + '|' + v[5], x = M.prod(k, [REST_NAME, v[1], v[2], '', '', v[5]]);
        for (const [c, t] of s.c) { const kk = x + '|' + c; let u = rest.get(kk); if (!u) rest.set(kk, u = { x, c, t: { sg: 0, sq: 0, sl: 0, sp: 0, rg: 0, rq: 0 } }); for (const m of METS) u.t[m] += t[m]; }
      });
      for (const u of rest.values()) M.row(d, u.x, a, M.ch(ch[u.c]), u.t);
    });
    M.o.days = yms.map(y => sec.dates.filter(d => d.startsWith(y)).length);
    return M.o;
  }
  // 일별 판매(sec) → 일 × 대 · 중카테고리 × 구분 × (LF몰 / 그 밖) 합계 (sales.py _cat 과 같다)
  function catOf(sec) {
    const { f, prod, ch } = sec, M = maker(sec.dates, sec.files), T = new Map(), ck = prod.p.map((_, p) => REST + prod.c1[p] + '|' + prod.c2[p] + '\t' + prod.st[p]);
    for (let i = 0; i < f.d.length; i++) {
      const p = f.p[i], c = ch[f.c[i]] === 'LF몰' ? 'LF몰' : OTHER_CH, k = f.d[i] + '\t' + ck[p] + '\t' + c; let t = T.get(k);
      if (!t) T.set(k, t = { d: f.d[i], p, c, sg: 0, sq: 0, sl: 0, sp: 0, rg: 0, rq: 0 });
      for (const m of METS) t[m] += f[m][i];
    }
    const a = M.af('', '', '');
    for (const t of T.values()) M.row(t.d, M.prod(ck[t.p].split('\t')[0], ['', '', prod.c1[t.p], prod.c2[t.p], '', prod.st[t.p]]), a, M.ch(t.c), t);
    return M.o;
  }
  // 월 합계는 같은 달이면 받은 날짜 수가 많은(같으면 새) 쪽을 쓴다
  function mergeMon(B, A) {
    if (!B || !A) return A || B || null;
    const have = new Map(B.dates.map((d, i) => [d, B.days[i]])), on = A.dates.map((d, i) => A.days[i] >= (have.get(d) || 0));
    if (!on.some(Boolean)) return B;
    const at = new Map(); A.dates.forEach((d, i) => { if (on[i]) at.set(i, at.size); });
    const f = {}; for (const k of Object.keys(A.f)) f[k] = [];
    for (let i = 0; i < A.f.d.length; i++) if (at.has(A.f.d[i])) for (const k in f) f[k].push(k === 'd' ? at.get(A.f.d[i]) : A.f[k][i]);
    const M = merge(B, { ...A, dates: A.dates.filter((_, i) => on[i]), f }, MONTH_DAYS), got = new Map(A.dates.map((d, i) => [d, A.days[i]]));
    M.days = M.dates.map(d => Math.max(have.get(d) || 0, got.get(d) || 0));
    return M;
  }
  function mergeHist(H, A) { return !A ? H || null : { v: 1, da: merge(H && H.da, A.da, DA_DAYS), cat: merge(H && H.cat, A.cat, DA_DAYS), mon: mergeMon(H && H.mon, A.mon) }; }
  // 저장된 일별 판매로 누적을 이어 간다 — 매일 파일만 넣어도 DA 일별과 이번 달 합계가 쌓이고, 92일이 지나 일별에서 빠진 달도 남는다
  function roll(H, sec) { return sec && sec.dates.length ? mergeHist(H, { da: daOf(sec), cat: catOf(sec), mon: monOf(sec) }) : H || null; }

  const api = { FLAT, SMALL, perf, rate, verdict, trend, movers, pick, daysOf, catOf, DIVS, SEP, dims, split, divOrder, DA_DAYS, MONTH_TOP, REST, isDA, months, month, compareMonth, shiftMonth, daOf, monOf, mergeHist, roll, KEEP_DAYS, MEDIA, SCOPES, SORTS, RISE, RET_MIN, media, afName, styleKey, prepare, range, compare, aggregate, total, rank, info, rising, detail, merge };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.DaSales = api;
})(typeof window !== 'undefined' ? window : globalThis);
