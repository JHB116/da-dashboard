// node --test tests/test_sales.mjs — 판매상품 계산 테스트 (가짜 데이터)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const S = createRequire(import.meta.url)('../sales.js');

// 금액은 부가세 제외로 적고, 데이터에는 판매 리스트처럼 부가세 포함(×1.1)으로 넣는다
const vat = v => Math.round(v * 11) / 10, near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);
// rows: [날짜, 상품코드, AF이름, 판매금액, 판매수량, 반품금액, 반품수량, 매장]
function sec(rows, name = c => c) {
  const u = i => [...new Set(rows.map(r => r[i]))].sort(), D = u(0), P = u(1), A = u(2), H = [...new Set(rows.map(r => r[7] || 'LF몰'))];
  return { v: 1, files: ['x'], dates: D, prod: { p: P, n: P.map(name), b: P.map(p => p.slice(0, 2)), c1: P.map(() => '여성의류'), c2: P.map(() => ''), c3: P.map(() => ''), st: P.map(p => (p.includes('XX') ? '입점' : '정상')) },
    af: { a: A.map((_, i) => 'A' + i + A[i].length), n: A, g: A.map(() => '') }, ch: H,
    f: { d: rows.map(r => D.indexOf(r[0])), p: rows.map(r => P.indexOf(r[1])), a: rows.map(r => A.indexOf(r[2])), c: rows.map(r => H.indexOf(r[7] || 'LF몰')),
      sg: rows.map(r => vat(r[3])), sq: rows.map(r => r[4]), sl: rows.map(r => vat(r[3] * 2)), sp: rows.map(r => vat(r[3])), rg: rows.map(r => vat(r[5] || 0)), rq: rows.map(r => r[6] || 0) } };
}
const BK = 'AAAA6D001BK', W2 = 'AAAA6D001W2', X1 = 'BBBBXX00001', X2 = 'BBBBXX00002', KB = '[D] M카카오비즈보드_가짜_1', LF = '[LGF] LF몰';
const o = { scope: 'all', by: 'prod', merge: true };

test('DA 매체 판정', () => {
  assert.deepEqual(['[D] M카카오비즈보드_a', '[D] M카카오모먼트_a', '[D] M네이버GFA_a', '[D] M인스타그램_a'].map(S.media), ['카카오', '카카오', '네이버', '인스타그램']);
  assert.deepEqual(['[D] M카카오채널검색광고_첫구매', '[D] W다음_몰명', '[D] M_네이버_GFA_a', '[D] M버즈빌_a'].map(S.media), ['카카오', '카카오', '네이버', '버즈빌']);
  for (const n of ['[D] 다음(상품)', '[D] M페이코_a', '[D] M토스페이_a', '[7000] 네이버M(상품)', '[B] M네이버브랜드검색_a', '[D] DD인스타테스트', '[K] M카카오톡채널_a']) assert.equal(S.media(n), '');
});
test('컬러 합치기 · 순거래액 · 범위', () => {
  const X = S.prepare(sec([['2026-12-20', BK, LF, 100, 1, 0, 0], ['2026-12-20', W2, KB, 200, 2, 50, 1], ['2026-12-20', X1, LF, 120, 1, 0, 0, '제휴몰'], ['2026-12-20', X2, LF, 30, 1]])), R = S.range(X, '1');
  const L = S.rank(S.aggregate(X, R.ix, o), null, 'g');
  assert.deepEqual(L.map(r => [r.k, Math.round(r.g), r.q]), [['AAAA6D001', 250, 2], [X1, 120, 1], [X2, 30, 1]]);
  assert.equal(S.info(X, L[0]).code, W2);
  assert.equal(S.aggregate(X, R.ix, { ...o, merge: false }).size, 4);
  assert.equal(S.total(S.aggregate(X, R.ix, { ...o, scope: 'DA' })).g.toFixed(6), '150.000000');
  assert.equal(S.total(S.aggregate(X, R.ix, { ...o, scope: 'mall' })).g.toFixed(6), '280.000000');
  assert.equal(S.total(S.aggregate(X, R.ix, { ...o, st: '입점' })).g.toFixed(6), '150.000000');
  assert.deepEqual(S.detail(X, R.ix, { ...o, scope: 'DA' }, L[0].ps).prods.map(p => p.code), [W2]);
});
test('비교: 짝 날짜가 모두 있을 때만 · 순위 변동 · 신규', () => {
  const X = S.prepare(sec([['2026-12-19', X1, LF, 100, 1], ['2026-12-19', BK, LF, 90, 1], ['2026-12-20', BK, LF, 200, 1], ['2026-12-20', X1, LF, 50, 1], ['2026-12-20', X2, LF, 10, 1]]));
  const R = S.range(X, '1'), P = S.compare(X, R, 'prev');
  assert.ok(P.ok); assert.ok(!S.compare(X, R, 'week').ok); assert.ok(!S.compare(X, S.range(X, '7'), 'prev').ok);
  assert.deepEqual(S.rank(S.aggregate(X, R.ix, o), S.aggregate(X, P.ix, o), 'g').map(r => [r.rank, r.pr, Math.round(r.up)]), [[1, 2, 110], [2, 1, -50], [3, null, 10]]);
});
test('급상승: 직전 평균의 2배 · 최소 수량 · 날짜 부족', () => {
  const day = n => `2026-12-${n}`, base = [14, 15, 16, 17, 18, 19].flatMap(n => [[day(n), BK, LF, 100, 2], [day(n), X1, LF, 100, 2]]);
  const X = S.prepare(sec([...base, [day(20), BK, LF, 300, 4], [day(20), X1, LF, 150, 3], [day(20), X2, LF, 500, 2]])), U = S.rising(X, X.last, o);
  assert.equal(U.days, 6); assert.deepEqual(U.list.map(t => [t.k, t.x]), [['AAAA6D001', 2]]);
  assert.equal(S.rising(X, X.first + 2, o).ok, false);
});
test('합치기: 같은 날짜는 새 파일 · 92일 · 이름은 최근 것', () => {
  const B = sec([['2026-09-01', X2, LF, 7, 1], ['2026-12-18', BK, LF, 1, 1], ['2026-12-19', BK, KB, 2, 1]], () => '옛 이름'), A = sec([['2026-12-19', BK, LF, 5, 1], ['2026-12-20', X1, LF, 6, 1]], () => '새 이름');
  const M = S.merge(B, A), X = S.prepare(M);
  assert.deepEqual(M.dates, ['2026-12-18', '2026-12-19', '2026-12-20']);
  assert.equal(S.total(S.aggregate(X, [0, 1, 2], o)).g.toFixed(6), '12.000000');
  assert.deepEqual(M.prod.n, ['새 이름', '새 이름']); assert.deepEqual(M.prod.p, [BK, X1]);
  assert.deepEqual(S.merge(M, M).f, M.f);
  assert.equal(S.merge(A, sec([['2026-12-10', BK, LF, 1, 1]], () => '옛 이름')).prod.n[0], '새 이름');      // 과거 파일을 나중에 넣어도 이름은 최근 것
});
test('부가세 제외 · DA 는 LF몰 매장만 (DA 로데이터와 같은 기준) · 저장 데이터는 그대로', () => {
  const D = sec([['2026-12-20', BK, KB, 1000, 1, 300, 1], ['2026-12-20', W2, KB, 500, 1, 0, 0, 'LF몰스토어']]), X = S.prepare(D), t = c => S.total(S.aggregate(X, [0], { ...o, scope: c }));
  assert.deepEqual(D.f.sg, [1100, 550]);
  for (const c of ['DA', '카카오', 'mall']) { near(t(c).sg, 1000); near(t(c).g, 700); }
  near(t('all').g, 1200); near(t('all').dc, 0.5);
  assert.deepEqual(S.detail(X, [0], { ...o, scope: '카카오' }, new Set([0, 1])).prods.map(p => p.code), [BK]);
});

test('누적: 월별 · 전년 비교 · 매일 이어 가기', () => {
  const pad = n => String(n).padStart(2, '0'), full = (ym, n, amt) => Array.from({ length: n }, (_, i) => [`${ym}-${pad(i + 1)}`, BK, i % 2 ? KB : LF, amt, 1]);
  let H = S.roll(null, sec(full('2025-12', 31, 100))); H = S.roll(H, sec(full('2026-11', 30, 200))); H = S.roll(H, sec(full('2026-12', 20, 300)));
  assert.deepEqual([H.mon.dates, H.mon.days], [['2025-12-01', '2026-11-01', '2026-12-01'], [31, 30, 20]]);
  const M = S.prepare(H.mon), D = S.prepare(H.da), g = (X, ix, scope) => Math.round(S.total(S.aggregate(X, ix, { ...o, scope })).g);
  assert.equal(g(M, S.month(M, '2026-11').ix, 'all'), 6000);
  assert.equal(S.compareMonth(M, '2026-12', 'yoy').ok, false);                      // 몰 전체: 20일치와 한 달치는 비교하지 않는다
  const c = S.compareMonth(D, '2026-12', 'yoy'); assert.ok(c.ok);                    // DA: 같은 1~20일끼리
  assert.deepEqual([c.ix.length, g(D, c.ix, 'DA'), g(D, S.month(D, '2026-12').ix, 'DA')], [20, 1000, 3000]);
  assert.ok(S.compare(D, S.range(D, 'cu', '2026-12-01', '2026-12-07'), 'yoy').ok);
  // 하루만 다시 들어와도 이미 있는 20일치 월 합계를 덮지 않는다. DA 일별은 그 날짜만 바뀐다
  const H2 = S.roll(H, sec([['2026-12-20', BK, KB, 900, 1]])), M2 = S.prepare(H2.mon), D2 = S.prepare(H2.da);
  assert.equal(g(M2, S.month(M2, '2026-12').ix, 'all'), 6000); assert.equal(g(D2, S.month(D2, '2026-12').ix, 'DA'), 3600);
  // 일별 21일이 다 있으면 새 합계로 바뀐다
  const H3 = S.roll(H, sec(full('2026-12', 21, 300))); assert.equal(H3.mon.days[2], 21);
});

test('나눠 보기: 정상 · 이월은 판매 당시 구분, 카테고리는 대 → 중까지', () => {
  const s = sec([['2026-12-01', BK, KB, 100, 1], ['2026-12-01', BK, LF, 50, 1]]), t = sec([['2026-12-02', BK, KB, 70, 1]]);
  s.prod.st = s.prod.st.map(() => '정상'); t.prod.st = t.prod.st.map(() => '이월');
  for (const k of ['c1', 'c2']) for (const x of [s, t]) x.prod[k] = x.prod[k].map(() => (k === 'c1' ? '여성의류' : '코트'));
  const X = S.prepare(S.merge(s, t)), oo = { ...o, scope: 'all' }, g = m => Math.round(S.total(m).g);
  const G = S.split(X, [0, 1], oo, ['st']);
  assert.deepEqual(S.divOrder('st', new Map([...G].map(([k, v]) => [k, v.all]))).map(k => [k, g(G.get(k).all)]), [['정상', 150], ['이월', 70]]);      // 이월이 됐어도 앞서 정상으로 판 금액은 정상
  const R = S.rank(S.aggregate(X, [0, 1], oo), null, 'g'); assert.equal(R.length, 1); assert.equal(S.info(X, R[0]).n, 1);                       // 순위표에서는 한 상품
  assert.equal(S.detail(X, [0, 1], oo, R[0].ps).prods.length, 1);
  const Z = S.split(X, [0, 1], oo, ['c2', 'st']); assert.deepEqual([...Z.keys()], ['여성의류 › 코트']); assert.equal(g(Z.get('여성의류 › 코트').sub.get('이월')), 70);
  assert.equal(g(S.aggregate(X, [0, 1], { ...oo, cat: '여성의류', c2: '코트', st: '이월' })), 70);
  assert.deepEqual([S.dims({}, 'c1', 'st'), S.dims({ cat: 'a' }, 'c1', 'st'), S.dims({ cat: 'a', c2: 'b' }, 'c1', 'st'), S.dims({}, 'st', 'c2'), S.dims({}, 'c1', 'c2')], [['c1', 'st'], ['c2', 'st'], ['st'], ['st', 'c2'], ['c1']]);
});

test('카테고리 실적: 전년 · 전월 비교, 판정, 월별 추이, 늘고 준 상품', () => {
  const pad = n => String(n).padStart(2, '0'), mk = (ym, n, amt) => sec(Array.from({ length: n }, (_, i) => [`${ym}-${pad(i + 1)}`, BK, i % 2 ? KB : LF, amt, 1]));
  const tag = (s, c1) => { s.prod.c1 = s.prod.c1.map(() => c1); s.prod.c2 = s.prod.c2.map(() => '코트'); s.prod.st = s.prod.st.map(() => '정상'); return s; };
  let H = null; for (const [ym, n, a] of [['2025-12', 31, 100], ['2026-11', 30, 200], ['2026-12', 20, 150]]) H = S.roll(H, tag(mk(ym, n, a), '여성의류'));
  const X = S.prepare(H.cat), R = S.month(X, '2026-12'), Y = S.compareMonth(X, '2026-12', 'yoy'), M = S.compareMonth(X, '2026-12', 'prev');
  assert.deepEqual([Y.ok, M.ok, Y.ix.length, M.ix.length], [true, true, 20, 20]);                 // 몰 전체도 진행 중인 달을 같은 날짜까지 비교
  const P = S.perf(X, { scope: 'all' }, 'c1', { cur: R.ix, yoy: Y.ix, mom: M.ix, wow: null }), r = P.rows[0];
  assert.deepEqual([r.k, r.cur.g, r.yoy.g, r.mom.g].map(v => (typeof v === 'number' ? Math.round(v) : v)), ['여성의류', 3000, 2000, 4000]);
  assert.deepEqual([S.rate(r.cur.g, r.yoy.g), S.rate(r.cur.g, r.mom.g)].map(Math.round), [50, -25]); assert.equal(r.wow, undefined);
  assert.deepEqual([[50, 1], [-10, 1], [1, 1], [50, 0.001], [null, 1]].map(a => S.verdict(...a)), ['상승', '하락', '보합', '', '']); assert.equal(S.rate(5, -3), null);
  const per = ['2025-12', '2026-11', '2026-12'].map(ym => { const r = S.month(X, ym), y = S.compare(X, r, 'yoy'); return { ix: r.ix, y: y.ok ? y.ix : null }; });
  const T = S.trend(X, { scope: 'all' }, 'c1', per); assert.deepEqual([T.all.p[0], T.all.p[1], Math.round(T.all.p[2].g), Math.round(T.all.c[2].g)], [null, null, 2000, 3000]);      // 전년 = 364일 전 같은 요일
  // 일평균은 날짜 수로 나눈다 (비율은 그대로)
  const v = S.perf(X, { scope: 'all', avg: true }, 'c1', { cur: R.ix, yoy: Y.ix, mom: M.ix }).rows[0]; assert.deepEqual([v.cur.g, v.yoy.g, v.mom.g, v.cur.rr].map(Math.round), [150, 100, 200, 0]);
  assert.equal(Math.round(S.trend(X, { scope: 'all', avg: true }, 'c1', per).all.c[1].g), 200);
  assert.equal(Math.round(S.total(S.aggregate(X, R.ix, { scope: 'all', by: 'c1', avg: true })).g), 150); assert.equal(Math.round(S.total(S.aggregate(S.prepare(H.mon), S.month(S.prepare(H.mon), '2026-12').ix, { scope: 'all', by: 'c1', avg: true })).g), 150);
  const row = (k, g) => [k, { k, ps: new Set([0]), sg: g, sq: 1, sl: 0, sp: 0, rg: 0, rq: 0 }], a = new Map([row('A', 10), row('B', 5)]), b = new Map([row('A', 4), row('C', 9)]);
  assert.deepEqual(S.movers(a, b, 'g').map(x => [x.k, x.up]), [['A', 6], ['B', 5], ['C', -9]]); assert.deepEqual(S.movers(a, b, 'g', true).map(x => x.k), ['A']);
});
