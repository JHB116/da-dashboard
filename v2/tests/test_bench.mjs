// node --test tests/test_bench.mjs — 전체 비교(DA vs 광고 전체 vs LF몰 전체) 계산 테스트
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const B = createRequire(import.meta.url)('../bench.js');
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);
const met = (v, n) => Object.fromEntries(B.METS.map(m => [m, new Array(n).fill(v[m] || 0)]));
const dates = ['2026-01-01', '2026-01-02'];
const sec = { v: 1, dates, ad: { DA: met({ trev: 10, nrev: 8, cost: 5 }, 2), PA: met({ trev: 30, nrev: 20, cost: 3 }, 2), 'DA(페이먼츠)': met({ trev: 5, nrev: 4 }, 2) },
  mall: met({ trev: 200, nrev: 150, uv: 1000, tpay: 4, npay: 3 }, 2) };

test('DA 외 광고 = 광고 전체 − DA · DA(페이먼츠), 광고 외 = 몰 − 광고 전체', () => {
  const X = B.prepare(sec), dns = dates.map(B.dnum);
  const g = B.groups(X, X, dns, null);
  assert.equal(g.adAll.trev, 90); assert.equal(g.adEx.trev, 60); assert.equal(g.mall.trev, 400); assert.equal(g.org.trev, 310);
  assert.equal(B.value('rev', g.adAll, 'n'), 64); assert.equal(B.value('rev', g.adAll, 't'), 90);
  near(B.value('roas', g.adAll, 't'), 90 / 16);
});
test('비교 데이터에 없는 날짜가 섞이면 합하지 않는다', () => {
  const X = B.prepare(sec);
  assert.equal(B.sumPart(X, 'ad', [B.dnum('2026-01-01'), B.dnum('2026-01-03')]), null);
});
test('판정 — ±3%p 안이면 같은 흐름, 모두 위면 DA만 좋음', () => {
  assert.equal(B.verdict(-10, [{ p: -9 }, { p: -11 }]).cls, 'zero');
  assert.equal(B.verdict(5, [{ p: -10 }, { p: -8 }]).cls, 'pos');
  assert.equal(B.verdict(-15, [{ p: -5 }, { p: 2 }]).cls, 'neg');
  assert.match(B.verdict(-2, [{ p: -10 }, { p: -8 }]).text, /선방/);
});
test('요인 분해 — 몫 합 = 1', () => {
  const cur = { uv: 1100, tpay: 30, trev: 3000000 }, prev = { uv: 1000, tpay: 25, trev: 2800000 };
  const d = B.decompose(cur, prev, 't');
  near(d.factors.reduce((a, f) => a + f.share, 0), 1, 1e-9);
  near(d.rev, (3000000 / 2800000 - 1) * 100);
});
test('가짜 데이터 — DA 는 입력 그대로, 몰 ≥ 광고 전체', () => {
  const ds = ['2025-01-01', '2025-01-02', '2025-01-03'], da = met({ trev: 1e6, nrev: 9e5, cost: 4e5, uv: 2000, tpay: 10, npay: 9 }, 3);
  const f = B.fake(ds, da), X = B.prepare(f), dns = ds.map(B.dnum);
  assert.equal(f.fake, true); assert.deepEqual(f.ad.DA.trev, da.trev);
  const g = B.groups(X, X, dns, null);
  for (const m of B.METS) if (m !== 'cost') assert.ok(g.mall[m] >= g.adAll[m], m);
  assert.deepEqual(B.fake(ds, da), f);   // 같은 시드면 같은 값
});
test('합치기 — 새 섹션 날짜 교체, 없는 쪽(몰)은 유지', () => {
  const A = { v: 1, dates: ['2026-01-02', '2026-01-03'], ad: { DA: met({ trev: 99 }, 2) } };
  const M = B.merge(sec, A);
  assert.deepEqual(M.dates, ['2026-01-01', '2026-01-02', '2026-01-03']);
  assert.deepEqual(M.ad.DA.trev, [10, 99, 99]); assert.deepEqual(M.ad.PA.trev, [30, 30, 0]); assert.deepEqual(M.mall.trev, [200, 200, 0]);
});
test('광고유형별 지표 — 광고 첫구매 대시보드 산식, 데이터 없음은 null', () => {
  const s = { cost: 100, join: 4, uvn: 200, fpt: 2, fprt: 300, nrev: 500, nb: 1, nbr: 9, uv: 400 };
  near(B.tvalue('jcpa', s), 25); near(B.tvalue('jr', s), 0.02); near(B.tvalue('fpv', s), 0.01); near(B.tvalue('fpj', s), 0.5);
  near(B.tvalue('roas', s), 5); near(B.tvalue('fpa', s), 150); near(B.tvalue('fcpa', s), 50);
  assert.equal(B.tvalue('jr', { ...s, uvn: NaN }), null);
  assert.equal(B.TYPE_METRICS.length, 16);
  // 배열이 없는 지표 · na 날짜 → 합이 NaN
  const X = B.prepare({ dates: ['2026-01-01', '2026-01-02'], ad: { DA: { cost: [1, 2], uvn: [5, 6] } }, na: { ad: { uvn: [1] } } });
  const g1 = B.sumPart(X, 'ad', [B.dnum('2026-01-01')]), g2 = B.sumPart(X, 'ad', [B.dnum('2026-01-01'), B.dnum('2026-01-02')]);
  assert.equal(g1.uvn, 5); assert.ok(Number.isNaN(g2.uvn)); assert.ok(Number.isNaN(g1.fpt)); assert.equal(g2.cost, 3);
});
test('합치기 — 데이터 없음 날짜 유지 · 옛 백업(지표 없음)은 데이터 없음', () => {
  const old = { v: 1, dates: ['2026-01-01'], ad: { DA: { cost: [1] } } };
  const neu = { v: 1, dates: ['2026-01-02'], ad: { DA: Object.fromEntries(B.METS.map(m => [m, [7]])) }, na: { ad: { nb: [0] } } };
  const M = B.merge(old, neu);
  assert.deepEqual(M.na.ad.uvn, [0]); assert.deepEqual(M.na.ad.nb, [0, 1]); assert.equal(M.na.ad.cost, undefined);
});
