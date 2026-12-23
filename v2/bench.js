/* DA 광고 실적 대시보드 v2 — 전체 비교(DA vs 광고 전체 vs LF몰 전체) 계산
 * 브라우저: window.DaBench / Node: require('./bench.js')
 *
 * 비교 데이터(백업의 bench 섹션) — 날짜별 합계만 담는다
 *   { v: 1, fake?: true, dates: ['2026-01-01', …],
 *     ad:   { '브랜드검색광고': { cost: [..], uv: [..], … }, 'DA': {…}, … },   ← 일일보고서 로우를 광고유형별 일자 합계로
 *     mall: { uv: [..], join: [..], tpay: [..], npay: [..], trev: [..], nrev: [..], fp: [..], fpr: [..] },   ← LF몰 전체(추출 형식 미정)
 *     na: { ad: { 지표: [날짜 번호, …] } } }   ← 원천에 그 지표 칸이 없던 날짜(0 이 아니라 '데이터 없음'). 배열 자체가 없는 지표도 데이터 없음
 *   배열 칸 = dates 의 같은 자리. ad · mall 은 둘 중 하나만 있어도 된다(없는 쪽은 화면이 가짜로 채우고 표시).
 *
 * 비교선: DA 자체도 광고 전체 · 몰 전체에 들어 있으므로 기본은 DA 를 뺀 값끼리 비교한다
 *   DA 외 광고 = 광고 전체 − 광고유형 DA · DA(페이먼츠)   /   광고 외 = 몰 전체 − 광고 전체
 * DA 선은 화면의 DA 로데이터(비용출처 · 필터 적용)를 그대로 쓴다.
 */
(function (root) {
  'use strict';
  const DAY = 864e5;
  const dnum = s => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY);
  const iso = n => new Date(n * DAY).toISOString().slice(0, 10);

  // fp · fpr = 순결제 첫구매(DA 로데이터와 같은 정의), fpt · fprt = 총결제 첫구매(광고 첫구매 대시보드의 '첫구매'), uvn = 비회원UV, nb · nbr = 순결제신규
  const METS = ['cost', 'uv', 'join', 'tpay', 'npay', 'trev', 'nrev', 'fp', 'fpr', 'uvn', 'fpt', 'fprt', 'nb', 'nbr'];
  const AD_TYPES = ['브랜드검색광고', '사이트검색광고', '쇼핑검색광고', 'DA', 'DA(페이먼츠)', '메시지', 'PA'];
  const DA_TYPES = ['DA', 'DA(페이먼츠)'];         // 'DA 외 광고'에서 빼는 광고유형 (DA 로데이터가 페이먼츠를 포함하는지 실데이터로 확인할 것)
  const YOY = 364;

  // 비교 지표 — 거래액 = UV × CR × 객단가 (basis: 't' 총결제 · 'n' 순결제)
  const div = (a, b) => (b ? a / b : null);
  const rev = (s, b) => (b === 't' ? s.trev : s.nrev), pay = (s, b) => (b === 't' ? s.tpay : s.npay);
  const MET = {
    rev: { n: '거래액', kind: 'money', add: true, f: (s, b) => rev(s, b) },
    uv: { n: 'UV', kind: 'count', add: true, f: s => s.uv },
    cr: { n: 'CR', kind: 'ratio', dp: 2, f: (s, b) => div(pay(s, b), s.uv) },
    aov: { n: '객단가', kind: 'won', f: (s, b) => div(rev(s, b), pay(s, b)) },
    pay: { n: '결제고객수', kind: 'count', add: true, f: (s, b) => pay(s, b) },
    join: { n: '가입수', kind: 'count', add: true, f: s => s.join },
    fp: { n: '첫구매수', kind: 'count', add: true, f: s => s.fp },
    cost: { n: '광고비', kind: 'money', add: true, ad: true, f: s => s.cost },
    roas: { n: 'ROAS', kind: 'roas', ad: true, f: (s, b) => div(rev(s, b), s.cost) },
  };
  const MET_KEYS = Object.keys(MET);
  // 광고유형별 실적 — 광고 첫구매 대시보드(ad-first-dashboard calc.js METRICS)와 같은 16개 · 같은 순서 · 같은 산식
  const TM = (k, n, kind, base, f, o = {}) => ({ k, n, kind, base, f, ...o });
  const TYPE_METRICS = [
    TM('cost', '광고비', 'money', ['cost'], s => s.cost, { add: true }),
    TM('join', '가입', 'count', ['join'], s => s.join, { add: true }),
    TM('jcpa', '가입CPA', 'won', ['cost', 'join'], s => div(s.cost, s.join), { d: '광고비 ÷ 가입', lowerBetter: true }),
    TM('jr', '가입률', 'ratio', ['join', 'uvn'], s => div(s.join, s.uvn), { d: '가입 ÷ 비회원UV', dp: 2 }),
    TM('fpt', '첫구매객수', 'count', ['fpt'], s => s.fpt, { add: true }),
    TM('fprt', '첫구매거래액', 'money', ['fprt'], s => s.fprt, { add: true, hi: true }),
    TM('fcpa', '첫구매CPA', 'won', ['cost', 'fpt'], s => div(s.cost, s.fpt), { d: '광고비 ÷ 첫구매객수', lowerBetter: true }),
    TM('fpv', '첫구매전환율', 'ratio', ['fpt', 'uvn'], s => div(s.fpt, s.uvn), { d: '첫구매객수 ÷ 비회원UV', dp: 2 }),
    TM('fpj', '가입첫구매전환율', 'ratio', ['fpt', 'join'], s => div(s.fpt, s.join), { d: '첫구매객수 ÷ 가입', dp: 1 }),
    TM('nb', '순결제신규고객수', 'count', ['nb'], s => s.nb, { add: true }),
    TM('nbr', '순결제신규거래액', 'money', ['nbr'], s => s.nbr, { add: true, hi: true }),
    TM('uv', 'UV', 'count', ['uv'], s => s.uv, { add: true }),
    TM('uvn', '비회원UV', 'count', ['uvn'], s => s.uvn, { add: true }),
    TM('nrev', '순결제거래액', 'money', ['nrev'], s => s.nrev, { add: true }),
    TM('roas', '순결제ROAS', 'roas', ['nrev', 'cost'], s => div(s.nrev, s.cost), { d: '순결제거래액 ÷ 광고비' }),
    TM('fpa', '첫구매객단가', 'won', ['fprt', 'fpt'], s => div(s.fprt, s.fpt), { d: '첫구매거래액 ÷ 첫구매객수' }),
  ];
  const TYPE_MET = Object.fromEntries(TYPE_METRICS.map(m => [m.k, m]));
  // 데이터 없음(NaN)이 섞인 지표를 쓰면 null
  const tvalue = (k, s) => { if (!s) return null; const m = TYPE_MET[k]; if (m.base.some(b => !isFinite(s[b]))) return null; const v = m.f(s); return v == null || !isFinite(v) ? null : v; };
  const value = (k, s, basis) => { if (!s) return null; const v = MET[k].f(s, basis); return v == null || !isFinite(v) ? null : v; };   // NaN(데이터 없음)도 null

  // 선 — base 'ex'(DA 뺀 값 · 기본) / 'all'(전체 값)
  const LINES = {
    ex: [['da', 'DA'], ['adEx', 'DA 외 광고'], ['org', '광고 외(몰 − 광고)']],
    all: [['da', 'DA'], ['adAll', '광고 전체'], ['mall', 'LF몰 전체']],
  };
  const NAMES = { da: 'DA', adEx: 'DA 외 광고', org: '광고 외(몰 − 광고)', adAll: '광고 전체', mall: 'LF몰 전체' };

  const zero = () => Object.fromEntries(METS.map(m => [m, 0]));
  const add = (a, b, k = 1) => { const o = { ...a }; for (const m of METS) o[m] = (a[m] || 0) + k * ((b && b[m]) || 0); return o; };

  function prepare(sec) {
    if (!sec || !sec.dates) return null;
    const n = sec.dates.length, dn = sec.dates.map(dnum), at = new Map(dn.map((d, i) => [d, i]));
    // 배열이 없는 지표 · na 날짜는 NaN(데이터 없음) — 합이 NaN 이 되어 '–'로 보인다
    const na = (sec.na || {});
    const num = (a, part, m) => { const o = a ? Float64Array.from(a, v => +v || 0) : new Float64Array(n).fill(NaN); for (const i of ((na[part] || {})[m] || [])) o[i] = NaN; return o; };
    const ad = sec.ad ? Object.fromEntries(Object.entries(sec.ad).map(([t, o]) => [t, Object.fromEntries(METS.map(m => [m, num(o[m], 'ad', m)]))])) : null;
    const mall = sec.mall ? Object.fromEntries(METS.map(m => [m, num(sec.mall[m], 'mall', m)])) : null;
    return { dates: sec.dates, dn, at, ad, mall, fake: !!sec.fake, types: ad ? Object.keys(ad) : [] };
  }
  // 날짜(일 번호) 목록의 합. 하나라도 데이터에 없으면 null (비교가 어긋나지 않게)
  function sumPart(X, part, dns, types) {
    if (!X || !dns.length) return null;
    const ix = [];
    for (const d of dns) { const i = X.at.get(d); if (i == null) return null; ix.push(i); }
    const out = zero();
    const one = o => { for (const m of METS) { const a = o[m]; let v = 0; for (const i of ix) v += a[i]; out[m] += v; } };
    if (part === 'mall') { if (!X.mall) return null; one(X.mall); }
    else { if (!X.ad) return null; for (const t of types || X.types) if (X.ad[t]) one(X.ad[t]); }
    out.days = dns.length;
    return out;
  }
  // 한 기간의 선별 합계. da = DA 로데이터 합(화면 계산), adX · mallX = 비교 데이터(가짜일 수 있음)
  function groups(adX, mallX, dns, da) {
    const adAll = sumPart(adX, 'ad', dns), adDa = sumPart(adX, 'ad', dns, DA_TYPES), mall = sumPart(mallX, 'mall', dns);
    return {
      da: da || null, adAll, mall,
      adEx: adAll && adDa ? add(adAll, adDa, -1) : null,
      org: mall && adAll ? add(mall, adAll, -1) : null,
    };
  }
  const pct = (a, b) => (a == null || b == null || !b ? null : (a - b) / Math.abs(b) * 100);
  const share = (a, b) => (a == null || b == null || !b ? null : a / b);

  // 판정 — DA 증감률이 비교선과 몇 %p 다른가. ±TH%p 안이면 같은 흐름
  const TH = 3;
  function verdict(daP, refs) {
    if (daP == null) return { cls: 'zero', text: 'DA 비교 기간 데이터가 없습니다' };
    const ok = refs.filter(r => r.p != null);
    if (!ok.length) return { cls: 'zero', text: '비교선의 비교 기간 데이터가 없습니다' };
    const gaps = ok.map(r => ({ ...r, gap: daP - r.p }));
    const all = gaps.every(g => Math.abs(g.gap) < TH), up = gaps.every(g => g.gap >= TH), dn = gaps.every(g => g.gap <= -TH);
    const same = gaps.every(g => Math.sign(g.p) === Math.sign(daP) || Math.abs(g.p) < 1);
    let text, cls;
    if (all) { text = `전체와 같은 흐름 — DA만의 차이는 ±${TH}%p 안`; cls = 'zero'; }
    else if (up) { text = same && daP < 0 ? 'DA가 전체보다 덜 빠짐 — 전체 하락 속 DA 선방' : 'DA만 더 좋음 — DA 고유 요인'; cls = 'pos'; }
    else if (dn) { text = same && daP > 0 ? 'DA가 전체보다 덜 오름 — 전체 상승을 못 따라감' : 'DA만 더 나쁨 — DA 고유 요인'; cls = 'neg'; }
    else { text = '비교선마다 다름 — 광고 안 · 밖 흐름이 갈림'; cls = 'zero'; }
    return { cls, text, gaps };
  }
  // 거래액 = UV × CR × 객단가 — 요인별 증감률과 로그 비율 몫(합 = 거래액 증감)
  function decompose(cur, prev, basis) {
    const f = ['uv', 'cr', 'aov'].map(k => ({ k, n: MET[k].n, c: value(k, cur, basis), p: value(k, prev, basis) }));
    const r0 = value('rev', cur, basis), r1 = value('rev', prev, basis);
    const ok = f.every(x => x.c > 0 && x.p > 0) && r0 > 0 && r1 > 0;
    const tot = ok ? Math.log(r0 / r1) : 0;
    for (const x of f) { x.pct = pct(x.c, x.p); x.share = ok && Math.abs(tot) > 1e-9 ? Math.log(x.c / x.p) / tot : null; }
    return { rev: pct(r0, r1), factors: f };
  }

  // ── 가짜 데이터 — 화면 구성 확인용. DA 는 실제 DA 로데이터를 그대로 넣고, 나머지를 그 규모에 맞춰 만든다 ──
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const FAKE_AD = {   // 몰 거래액 중 몫 · ROAS(총결제) · CR · 위상
    '브랜드검색광고': [0.06, 25, 0.05, 0.3], '사이트검색광고': [0.05, 8, 0.03, 1.7], '쇼핑검색광고': [0.03, 6, 0.025, 2.9],
    'DA(페이먼츠)': [0.02, 7, 0.02, 4.1], '메시지': [0.04, 30, 0.04, 5.3], 'PA': [0.03, 5, 0.02, 0.9],
  };
  const WD = [1.05, 1.08, 1.02, 1.0, 0.97, 0.92, 0.95];   // 일~토
  function fake(dates, da, seed = 20261222) {
    const r = rng(seed), n = dates.length, dn = dates.map(dnum);
    const daT = Array.from({ length: n }, (_, i) => (da && da.trev ? +da.trev[i] || 0 : 0));
    const pos = daT.filter(v => v > 0), K = (pos.length ? pos.reduce((a, b) => a + b, 0) / pos.length : 1e7) * 28;
    const arr = () => new Array(n).fill(0);
    const mall = Object.fromEntries(METS.map(m => [m, arr()])), ad = {};
    for (const t of AD_TYPES) ad[t] = Object.fromEntries(METS.map(m => [m, arr()]));
    const fill = (o, i, trev, aov, cr, roas) => {
      const tpay = trev / aov, uv = tpay / cr;
      o.trev[i] = Math.round(trev); o.nrev[i] = Math.round(trev * 0.83); o.tpay[i] = Math.round(tpay); o.npay[i] = Math.round(tpay * 0.86);
      o.uv[i] = Math.round(uv); o.join[i] = Math.round(uv * 0.005); o.fp[i] = Math.round(tpay * 0.11); o.fpr[i] = Math.round(tpay * 0.11 * aov * 0.85);
      o.cost[i] = roas ? Math.round(trev / roas) : 0;
      o.uvn[i] = Math.round(uv * 0.55); o.fpt[i] = Math.round(tpay * 0.13); o.fprt[i] = Math.round(tpay * 0.13 * aov * 0.9);
      o.nb[i] = Math.round(tpay * 0.08); o.nbr[i] = Math.round(tpay * 0.08 * aov * 0.95);
    };
    for (let i = 0; i < n; i++) {
      const d = dn[i], s = iso(d), y = +s.slice(0, 4), mo = +s.slice(5, 7), dd = +s.slice(8, 10);
      const doy = (d - dnum(`${y}-01-01`)) / 365;
      const season = (1 + 0.14 * Math.sin(2 * Math.PI * (doy - 0.22))) * (mo === 11 ? 1.25 : mo === 12 ? 1.1 : 1);
      const promo = dd <= 3 ? 1.22 : 1, grow = y <= 2024 ? 1 : y === 2025 ? 1.04 : 0.97;
      // 몰 전체 흐름: 26년 하반기에 한 번 크게 빠지는 구간을 넣어 '전체가 같이 빠짐' 화면을 볼 수 있게
      const dip = y === 2026 && mo >= 9 && mo <= 10 ? 0.86 : 1;
      const mT = K * season * WD[new Date(d * DAY).getUTCDay()] * promo * grow * dip * (1 + (r() - 0.5) * 0.12);
      let adT = 0;
      for (const [t, [sh, roas, cr, ph]] of Object.entries(FAKE_AD)) {
        const tv = mT * sh * (1 + 0.08 * Math.sin(d / 40 + ph)) * (1 + (r() - 0.5) * 0.16);
        fill(ad[t], i, tv, 95000 + r() * 30000, cr, roas); adT += tv;
      }
      // DA 는 실제 값
      for (const m of METS) ad.DA[m][i] = da && da[m] ? +da[m][i] || 0 : 0;
      if (da && da.uv && da.uvm) ad.DA.uvn[i] = Math.max(0, (+da.uv[i] || 0) - (+da.uvm[i] || 0));   // DA 로데이터엔 비회원UV 가 없어 UV − 회원UV
      adT += ad.DA.trev[i];
      fill(mall, i, Math.max(mT, adT * 2.2), 100000 + r() * 12000, 0.034, 0);
    }
    for (const m of METS) mall[m] = mall[m].map((v, i) => Math.max(v, AD_TYPES.reduce((a, t) => a + ad[t][m][i], 0)));   // 몰 ≥ 광고 전체
    mall.cost = mall.cost.map(() => 0);
    return { v: 1, fake: true, dates: dates.slice(), ad, mall };
  }

  // 백업 합치기 — 새 섹션에 있는 날짜는 교체, ad · mall 은 각각 (새 섹션에 있는 쪽만)
  function merge(B, A) {
    if (!A) return B || null;
    if (!B) return A;
    const dates = [...new Set([...B.dates, ...A.dates])].sort(), bi = new Map(B.dates.map((d, i) => [d, i])), ai = new Map(A.dates.map((d, i) => [d, i]));
    const pick = (b, a) => {          // b · a = {met: []} 또는 undefined
      if (!a && !b) return undefined;
      const o = {};
      for (const m of METS) o[m] = dates.map(d => (a && ai.has(d) ? +(a[m] || [])[ai.get(d)] || 0 : b && bi.has(d) ? +(b[m] || [])[bi.get(d)] || 0 : 0));
      return o;
    };
    const out = { v: 1, dates };
    // 데이터 없음 날짜: 새 섹션에 있는 날짜는 새 섹션 것, 나머지는 기존 것
    const naOf = (S, part, m, map) => new Set(((((S.na || {})[part]) || {})[m] || []).map(i => S.dates[i]).filter(d => map === null || !map.has(d)));
    for (const part of ['ad', 'mall']) {
      if (!A[part] && !B[part]) continue;
      for (const m of METS) {
        const miss = new Set([...naOf(A, part, m, null), ...naOf(B, part, m, A[part] ? ai : null)]);
        // 배열이 아예 없던 쪽(옛 백업)의 날짜도 데이터 없음
        const noArr = (S, map) => S[part] && (part === 'mall' ? !S.mall[m] : Object.values(S.ad).some(o => !o[m])) ? S.dates.filter(d => map === null || !map.has(d)) : [];
        for (const d of [...noArr(A, null), ...noArr(B, A[part] ? ai : null)]) miss.add(d);
        if (miss.size) ((out.na = out.na || {})[part] = out.na[part] || {})[m] = dates.map((d, i) => (miss.has(d) ? i : -1)).filter(i => i >= 0);
      }
    }
    if (A.ad || B.ad) { out.ad = {}; for (const t of new Set([...Object.keys(B.ad || {}), ...Object.keys(A.ad || {})])) out.ad[t] = pick((B.ad || {})[t], (A.ad || {})[t]); }
    if (A.mall || B.mall) out.mall = pick(B.mall, A.mall);
    return out;
  }

  const api = { METS, AD_TYPES, DA_TYPES, YOY, MET, MET_KEYS, TYPE_METRICS, TYPE_MET, tvalue, LINES, NAMES, TH, value, prepare, sumPart, groups, pct, share, verdict, decompose, fake, merge, dnum, iso };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.DaBench = api;
})(typeof window !== 'undefined' ? window : globalThis);
