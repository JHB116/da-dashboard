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
  // 비교 기간: prev = 바로 앞 같은 길이, week = 같은 요일(7일 단위로 당김). 실적이 있는 날짜의 짝이 모두 있어야 비교한다
  function compare(X, R, kind) {
    const off = kind === 'week' ? 7 * Math.ceil(R.len / 7) : R.len, p = pick(X, R.a - off, R.b - off), want = R.ix.map(i => X.dn[i] - off);
    return { ...p, ix: want.filter(n => X.byNum.has(n)).map(n => X.byNum.get(n)), ok: want.length > 0 && want.every(n => X.byNum.has(n)) };
  }
  // o = {scope, by: 'prod'|'b'|'c1', merge, st, cat} → Map(이름 → 합계)
  function aggregate(X, ix, o) {
    const { f, prod, ch } = X.sec, on = new Set(ix), out = new Map(), n = f.d.length;
    const chOk = ch.map(c => inCh(o.scope, c));
    const afOk = X.md.map(m => inAf(o.scope, m));
    const key = o.by === 'b' || o.by === 'c1' ? prod[o.by] : o.merge ? prod.p.map(styleKey) : prod.p;
    const pOk = prod.p.map((_, i) => (!o.st || prod.st[i] === o.st) && (!o.cat || prod.c1[i] === o.cat));
    for (let i = 0; i < n; i++) {
      const p = f.p[i];
      if (!on.has(f.d[i]) || !pOk[p] || !afOk[f.a[i]] || !chOk[f.c[i]]) continue;
      const k = key[p]; let t = out.get(k);
      if (!t) out.set(k, t = { k, ps: new Set(), sg: 0, sq: 0, sl: 0, sp: 0, rg: 0, rq: 0 });
      t.ps.add(p); for (const m of METS) t[m] += f[m][i];
    }
    return out;
  }
  const done = t => ({ ...t, g: t.sg - t.rg, q: t.sq - t.rq, rr: t.sg > 0 ? t.rg / t.sg : null, dc: t.sl > 0 ? 1 - t.sp / t.sl : null });
  function total(map) { const t = { sg: 0, sq: 0, sl: 0, sp: 0, rg: 0, rq: 0, n: 0 }; for (const x of map.values()) { for (const m of METS) t[m] += x[m]; if (x.sg > 0) t.n++; } return done(t); }
  const SORTS = { g: '순거래액', sg: '판매 거래액', q: '순수량', up: '순거래액 증가액', rr: '반품률', dc: '할인율' };
  // 순위표 — 순위 · 비교 기간 순위(pr) · 증감
  function rank(cur, prev, sort) {
    const rows = [...cur.values()].map(done), pv = prev && new Map([...prev.values()].map(t => [t.k, done(t)]));
    for (const r of rows) { r.p = pv ? pv.get(r.k) || null : null; r.up = pv ? r.g - (r.p ? r.p.g : 0) : null; }
    const s = sort === 'up' && !pv ? 'g' : sort, cmp = (a, b) => (b[s] == null ? -Infinity : b[s]) - (a[s] == null ? -Infinity : a[s]) || b.sg - a.sg || (a.k < b.k ? -1 : 1);
    const list = (s === 'rr' ? rows.filter(r => r.sq >= RET_MIN) : s === 'dc' ? rows.filter(r => r.dc != null) : rows).sort(cmp);
    list.forEach((r, i) => { r.rank = i + 1; });
    // 순위 변동은 금액 · 수량 정렬에서만 (비율 · 증가액은 비교 순위가 뜻이 없다)
    if (pv && ['g', 'sg', 'q'].includes(s)) {
      const pr = new Map([...pv.values()].filter(x => x.sg > 0 || x.rg > 0).sort(cmp).map((x, i) => [x.k, i + 1]));
      for (const r of list) r.pr = pr.get(r.k) || null;
    }
    return list;
  }
  // 이름 — 묶인 코드 중 판매가 가장 많은 코드의 상품명
  function info(X, r) {
    const { prod } = X.sec, ps = [...r.ps];
    let best = ps[0];
    if (ps.length > 1) { if (!X.sold) { X.sold = new Float64Array(prod.p.length); const { f } = X.sec; for (let i = 0; i < f.p.length; i++) X.sold[f.p[i]] += f.sg[i]; } for (const p of ps) if (X.sold[p] > X.sold[best]) best = p; }
    return { code: prod.p[best], name: prod.n[best], b: prod.b[best], c1: prod.c1[best], c2: prod.c2[best], st: prod.st[best], n: ps.length };
  }
  // 급상승 — 기준 기간의 마지막 날 판매가 그 앞 7일 하루 평균의 2배 이상 (반품은 빼지 않은 판매 기준: 늦게 정산된 반품에 흔들리지 않게)
  function rising(X, end, o) {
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
    const { f, prod, af, ch } = X.sec, on = new Set(ix), P = new Map(), A = new Map();
    const add = (M, k, i) => { let t = M.get(k); if (!t) M.set(k, t = { k, sg: 0, sq: 0, sl: 0, sp: 0, rg: 0, rq: 0 }); for (const m of METS) t[m] += f[m][i]; };
    for (let i = 0; i < f.d.length; i++) {
      if (!ps.has(f.p[i]) || !on.has(f.d[i])) continue;
      if (!inAf(o.scope, X.md[f.a[i]]) || !inCh(o.scope, ch[f.c[i]])) continue;
      add(P, f.p[i], i); add(A, f.a[i], i);
    }
    const out = (M, fn) => [...M.values()].map(t => ({ ...done(t), ...fn(t.k) })).sort((a, b) => b.g - a.g);
    return { prods: out(P, p => ({ code: prod.p[p], name: prod.n[p] })), afs: out(A, a => ({ code: af.a[a], name: afName(af.n[a]) || af.g[a], md: X.md[a] })) };
  }

  // 저장된 판매 데이터(B)에 새 파일(A)을 날짜 단위로 합친다 — 같은 날짜는 A, 최근 KEEP_DAYS 일만
  function merge(B, A) {
    if (!A) return B || null;
    const S = B ? [B, A] : [A], last = Math.max(...S.flatMap(s => s.dates.map(C.dnum))), aD = new Set(A.dates);
    const keep = S.map((s, j) => s.dates.map(d => C.dnum(d) > last - KEEP_DAYS && (j === S.length - 1 || !aD.has(d))));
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
          const code = s.prod.p[p]; let x = pI.get(code);
          const fresh = x == null;
          if (fresh) { x = out.prod.p.length; pI.set(code, x); out.prod.p.push(code); }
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

  const api = { KEEP_DAYS, MEDIA, SCOPES, SORTS, RISE, RET_MIN, media, afName, styleKey, prepare, range, compare, aggregate, total, rank, info, rising, detail, merge };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.DaSales = api;
})(typeof window !== 'undefined' ? window : globalThis);
