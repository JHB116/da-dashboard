// node --test tests/test_calc.mjs — calc.js 단위 테스트 (가짜 데이터)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const C = createRequire(import.meta.url)('../calc.js');

// 2026-08-01 ~ 2026-10-11 매일 광고비 = 날짜 일(day)값 × 1,000원, 2025-08 ~ 2025-10 같은 형식
function make(from, to, extra = {}) {
  const dates = [];
  for (let n = C.dnum(from); n <= C.dnum(to); n++) dates.push(C.iso(n));
  const f = { d: dates.map((_, i) => i), md: dates.map(() => 0), src: dates.map(() => 0), cost: dates.map(d => +d.slice(8) * 1000), join: dates.map(() => 2) };
  return { dates, dims: { md: ['카카오'], src: ['거래액확대'] }, f, n: dates.length, ...extra };
}
const sec = (() => { const a = make('2025-08-01', '2025-10-31'), b = make('2026-08-01', '2026-10-11');
  return { dates: [...a.dates, ...b.dates], dims: a.dims, n: a.n + b.n,
    f: Object.fromEntries(Object.keys(a.f).map(k => [k, k === 'd' ? [...a.f.d, ...b.f.d.map(i => i + a.n)] : [...a.f[k], ...b.f[k]]])) }; })();
const R = C.prepare(sec), S = C.daily(R, { bucket: 'TOTAL' });

test('월 · 전월비는 진행 중인 달이면 같은 일자까지', () => {
  const ps = C.periods(R, 'month'), oct = ps.find(p => p.key === '2026-10');
  assert.equal(oct.partial, true);
  const cur = C.curIdx(oct, S), prev = C.compareIdx(R, oct, 'month', 'pop', cur);
  assert.deepEqual(prev.map(i => R.dates[i]), Array.from({ length: 11 }, (_, k) => `2026-09-${String(k + 1).padStart(2, '0')}`));
});
test('전년비는 364일 전 같은 요일', () => {
  const p = C.periods(R, 'day').find(p => p.key === '2026-10-11');
  const idx = C.compareIdx(R, p, 'day', 'yoy', C.curIdx(p, S));
  assert.equal(R.dates[idx[0]], '2025-10-12');
  assert.equal(C.dow(C.dnum('2025-10-12')), C.dow(C.dnum('2026-10-11')));
});
test('주 · 전주 = 7일 전, 주차 라벨은 목요일 기준', () => {
  const p = C.periods(R, 'week').find(p => p.key === '2026-09-28');   // 9/28(월)~10/4, 목요일 10/1
  assert.equal(p.label, '26년 10월 1주차');
  const idx = C.compareIdx(R, p, 'week', 'pop', C.curIdx(p, S));
  assert.equal(R.dates[idx[0]], '2026-09-21');
});
test('일평균 = 합계 ÷ 집행일수, 비율은 합계 ÷ 합계', () => {
  const p = C.periods(R, 'month').find(p => p.key === '2026-09');
  const s = C.sumIdx(S, C.curIdx(p, S));
  assert.equal(s.days, 30);
  assert.equal(C.value(C.METRIC.cost, s, 'avg'), 465 * 1000 / 30);
  assert.equal(C.value(C.METRIC.jcpa, s, 'avg'), 465 * 1000 / 60);
});
test('비용출처 묶음은 공백 · 대소문자 · 전각 슬래시를 무시', () => {
  assert.deepEqual(C.bucketValues(['서비스비용-e영업', 'E영업／정산제외', '기타'], 'TOTAL'), ['서비스비용-e영업', 'E영업／정산제외']);
  const none = C.daily(R, { bucket: '신규고객확대' });
  assert.equal(none.has.reduce((a, b) => a + b, 0), 0);
});
test('이름 검색: 포함 · 제외', () => {
  const m = C.nameMatcher('단호박, 앵커, -0107');
  assert.equal(m('단호박_0101'), true); assert.equal(m('앵커_0107'), false); assert.equal(m('기타'), false);
});
test('병합: 24년 고정 구간은 매일 파일로 바뀌지 않는다', () => {
  const y24 = { format: 'da-dashboard-backup', source: { lock: '2024-12-31', files24: ['24.csv'] }, row: make('2024-12-25', '2024-12-31') };
  const daily = { format: 'da-dashboard-backup', source: { files: ['d.csv'] }, row: make('2024-12-30', '2025-01-03') };
  daily.row.f.cost = daily.row.f.cost.map(v => v * 10);
  const m1 = C.mergeBackup(y24, daily);
  const R1 = C.prepare(m1.row), s1 = C.daily(R1);
  const at = d => s1.cost[R1.byNum.get(C.dnum(d))];
  assert.equal(at('2024-12-30'), 30000);          // 24년 값 유지
  assert.equal(at('2025-01-02'), 20000);          // 매일 파일 값
  assert.equal(m1.source.lock, '2024-12-31');
  assert.equal(m1.merged.ignored, 2);
  // 순서 반대(매일 먼저 → 24년 나중)도 같은 결과
  const m2 = C.mergeBackup(daily, y24), R2 = C.prepare(m2.row), s2 = C.daily(R2);
  assert.deepEqual([...s2.cost], [...s1.cost]);
  assert.deepEqual(m2.row.dates, m1.row.dates);
});
test('드릴다운 트리: 단계 합 = 전체 합', () => {
  const t = C.tree(R, { bucket: 'TOTAL' }, ['md', 'src'], [R.dates.map((_, i) => i), []]);
  const kids = C.children(t, '', 0);
  assert.equal(kids.reduce((a, n) => a + n.s[0].cost, 0), t.total[0].cost);
  const sub = C.children(t, kids[0].key, 1);
  assert.equal(sub.reduce((a, n) => a + n.s[0].cost, 0), kids[0].s[0].cost);
  assert.deepEqual(C.keyWhere(R, ['md', 'src'], sub[0].key), { md: ['카카오'], src: ['거래액확대'] });
});
test('목표: 진행 중인 주 = 주 목표 × 경과일/7 · 묶음 밖은 없음', () => {
  const T = { weekly: { '2026-10-05': { spend: 700, rev: 1400 } }, monthly: {} };
  const p = { key: '2026-10-05', start: C.dnum('2026-10-05'), end: C.dnum('2026-10-11') };
  assert.deepEqual(C.periodTarget(T, 'TOTAL', 'week', p, '2026-10-07'), { spend: 300, rev: 600, roas: 2 });
  assert.equal(C.periodTarget(T, '신규고객확대', 'week', p, '2026-10-07'), null);
});
test('병합: 목표 · 메모 유지', () => {
  const a = { format: 'da-dashboard-backup', source: {}, row: make('2026-10-01', '2026-10-02'), memos: { k: { text: 'a', ts: 1 } } };
  const t = { format: 'da-dashboard-backup', source: {}, targets: { monthly: {} } };
  const m = C.mergeBackup(a, t);
  assert.ok(m.row && m.targets && m.memos.k.text === 'a');
  const m2 = C.mergeBackup(m, { format: 'da-dashboard-backup', source: {}, row: make('2026-10-03', '2026-10-03'), memos: { k: { text: 'b', ts: 2 } } });
  assert.equal(m2.memos.k.text, 'b'); assert.ok(m2.targets);
});
test('병합: 목표만 먼저 넣고 데이터를 넣어도 목표 유지', () => {
  const t = { format: 'da-dashboard-backup', source: {}, targets: { monthly: { TOTAL: {} } } };
  const d = { format: 'da-dashboard-backup', source: {}, row: make('2026-10-01', '2026-10-02') };
  const m = C.mergeBackup(C.mergeBackup(null, t), d);
  assert.ok(m.row && m.targets && m.targets.monthly);
});

test('AF코드 섹션 합치기: 새 쪽 날짜 우선 · 이달 · 전월과 전년의 같은 두 달만', () => {
  const sec = (from, to, v) => { const dates = []; for (let n = C.dnum(from); n <= C.dnum(to); n++) dates.push(C.iso(n)); return { dates, dims: { af: ['A'] }, f: { d: dates.map((_, i) => i), af: dates.map(() => 0), cost: dates.map(() => v) }, n: dates.length }; };
  const m = C.mergeAf(sec('2024-12-01', '2026-01-05', 1), sec('2026-01-01', '2026-01-10', 2), '2026-01-10');
  assert.deepEqual([...new Set(m.dates.map(d => d.slice(0, 7)))], ['2024-12', '2025-01', '2025-12', '2026-01']);
  assert.equal(m.dates.length, 31 * 3 + 10);
  assert.equal(m.f.cost[m.f.d.indexOf(m.dates.indexOf('2026-01-05'))], 2);
  const r = C.afRecent(m, '2026-01-10'); assert.equal(r.dates[0], '2025-12-01'); assert.equal(r.n, 41);      // 캠페인 조정은 작년을 보지 않는다
  assert.equal(C.mergeAf(sec('2025-06-01', '2026-01-10', 1), null, '2026-01-10').dates.length, 41);
  assert.equal(C.mergeAf(null, null, '2026-09-10'), null);
});
test('목표: 직접 지정 기간 = 주차 목표 일할 + 주차 없는 날은 월 목표 일할', () => {
  const T = { weekly_rows: { '2026-10': [['2026-10-01', 400, 800], ['2026-10-05', 700, 1400]] }, monthly: { TOTAL: { '2026-09': { spend: 3000, rev: 6000 } } } };
  // 9/29~9/30 = 월 목표 100/일, 10/1~10/4 = 4일 400, 10/5~10/6 = 2/7 × 700
  assert.deepEqual(C.rangeTarget(T, 'TOTAL', '2026-09-29', '2026-10-06', '2026-12-31'), { spend: 800, rev: 1600, roas: 2 });
  // 데이터 마지막 날 이후는 빼고 계산
  assert.deepEqual(C.rangeTarget(T, 'TOTAL', '2026-10-01', '2026-10-31', '2026-10-02'), { spend: 200, rev: 400, roas: 2 });
  assert.equal(C.rangeTarget(T, '신규고객확대', '2026-10-01', '2026-10-06', '2026-12-31'), null);
});
test('병합: 원천 점검(중복 행 · 행 밀림 · 점검 날짜)을 잃지 않는다', () => {
  const bk = (from, to, q) => ({ format: 'da-dashboard-backup', source: {}, row: make(from, to), quality: q });
  const a = bk('2026-12-01', '2026-12-02', { dups: [['2026-12-01', 'A', '', 1, 10]], shift: [['2026-12-02', 'B', '', 1, 5, '지표 칸에 글자']], checked: ['2026-12-01', '2026-12-02'], checkedShift: ['2026-12-01', '2026-12-02'] });
  const b = bk('2026-12-02', '2026-12-03', { dups: [], shift: [['2026-12-03', 'C', '', 2, 7, '클릭수 > 노출수']], checked: ['2026-12-02', '2026-12-03'], checkedShift: ['2026-12-02', '2026-12-03'] });
  const q = C.mergeBackup(a, b).quality;
  assert.deepEqual(q.checkedShift, ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.deepEqual(q.shift.map(r => r[0]), ['2026-12-03']);          // 12/2 는 새 백업이 다뤄 새 결과(없음)로
  assert.deepEqual(q.dups.map(r => r[0]), ['2026-12-01']);
});

test('매일 백업에 딸려 온 지난 목표가 새 목표를 덮지 않는다', () => {
  const row = { dates: ['2026-12-21'], dims: {}, f: { d: [0] }, n: 1 }, tg = (m, at, mm = true) => ({ file: m, at, monthly: { TOTAL: { '2026-10': { spend: 1, rev: 1 }, [m]: { spend: 2, rev: 2 } } }, ...(mm ? { monthly_media: { 포탈: { [m]: { spend: 2, rev: 2 } } } } : {}) });
  const only = t => ({ format: 'da-dashboard-backup', source: {}, targets: t }), day = t => ({ format: 'da-dashboard-backup', source: { from: '2026-12-21', to: '2026-12-21' }, row, targets: t });
  let m = C.mergeBackup(C.mergeBackup(null, day(tg('2026-11'))), only(tg('2026-12', '2026-12-22')));
  assert.equal(m.targets.file, '2026-12'); assert.ok(m.targets.monthly_media.포탈['2026-11'] && m.targets.monthly_media.포탈['2026-12']);
  m = C.mergeBackup(m, day(tg('2026-11'))); assert.equal(m.targets.file, '2026-12'); assert.ok(m.targets.monthly.TOTAL['2026-12']);
  m = C.mergeBackup(m, day(tg('2026-12', undefined, false))); assert.ok(m.targets.monthly_media.포탈['2026-12']);          // 옛 배치로 만든 같은 달 목표
  assert.equal(C.mergeBackup(m, day(tg('2027-01'))).targets.file, '2027-01'); assert.equal(C.mergeBackup(m, only(tg('2026-11'))).targets.file, '2026-11');
});

test('연간 KPI: 연간 목표 = 월 목표 합, 진행 중인 달은 오늘까지 목표, 예상 = 남은 날 전년 같은 요일 × 전년비', () => {
  const ds = [], f = { d: [], cost: [], nrev: [] };
  for (let n = C.dnum('2025-01-01'); n <= C.dnum('2026-12-20'); n++) { const y26 = C.iso(n) >= '2026'; f.d.push(ds.length); ds.push(C.iso(n)); f.cost.push(y26 ? 120 : 100); f.nrev.push(y26 ? 450 : 500); }
  const r = C.prepare({ dates: ds, dims: {}, n: ds.length, f }), s = { cost: f.cost, nrev: f.nrev }, mon = {};
  for (let m = 1; m <= 12; m++) mon[`2026-${String(m).padStart(2, '0')}`] = { spend: 3000, rev: 15000 };
  const T = { monthly: { TOTAL: mon }, weekly: { '2026-12-14': { spend: 700, rev: 3500 } }, weekly_rows: { '2026-12': [['2026-12-01', 600, 3000], ['2026-12-07', 700, 3500], ['2026-12-14', 700, 3500], ['2026-12-21', 1000, 5000]] } };
  const G = C.goalYear(r, s, T, 'TOTAL', 2026);
  assert.deepEqual([G.el, G.days, G.left, G.year.t.nrev, G.year.x.nrev, G.year.x.cost], [354, 365, 11, 180000, 354 * 450, 354 * 120]);
  assert.deepEqual([G.month.state, G.month.t.nrev, G.month.full.nrev, G.year.td.nrev], ['진행 중', 10000, 15000, 175000]);
  assert.equal(G.year.p.nrev, 354 * 500);                                                         // 전년 = 25.1.2 ~ 25.12.21 (364일 전)
  // 남은 11일(12/21~31)의 364일 전 = 25.12.22~26.1.1 → 25년 10일 × 500 + 26년 1일 × 450, 이달 전년비 0.9 를 곱한다
  assert.ok(Math.abs(G.year.fc.nrev - (354 * 450 + (10 * 500 + 450) * 0.9)) < 1e-6); assert.equal(G.months[11].x.days, 20);
  const p = C.goalYear(r, s, T, 'TOTAL', 2025); assert.equal(p, null);                              // 목표가 없는 해
  T.monthly.TOTAL['2025-03'] = { spend: 1, rev: 1 }; const q = C.goalYear(r, s, T, 'TOTAL', 2025); assert.deepEqual([q.live, q.el, q.year.p, q.month, q.missing.length], [false, 365, null, undefined, 11]);
});

test('연간 KPI: 고정한 연간 목표가 월 목표 합보다 앞서고, 월 목표를 새로 넣어도 남는다', () => {
  const ds = [], cost = [], nrev = [], d = [];
  for (let n = C.dnum('2026-01-01'); n <= C.dnum('2026-06-30'); n++) { d.push(ds.length); ds.push(C.iso(n)); cost.push(100); nrev.push(400); }
  const r = C.prepare({ dates: ds, dims: {}, n: ds.length, f: { d, cost, nrev } }), mon = {};
  for (let m = 1; m <= 12; m++) mon[`2026-${String(m).padStart(2, '0')}`] = { spend: 3000, rev: m <= 6 ? 10000 : 30000 };
  const old = { file: 'a', at: 1, monthly: { TOTAL: mon } }, yr = { yearly: { 2026: { rev: 120000, roas: 500, ts: 1 } }, monthly: {} };
  const T = C.mergeTargets(C.mergeTargets(old, yr, true), { file: 'b', at: 2, monthly: { TOTAL: mon } }, true);
  assert.deepEqual([T.file, T.yearly[2026].rev], ['b', 120000]);
  const G = C.goalYear(r, { cost, nrev }, T, 'TOTAL', 2026), Y = G.year;
  assert.deepEqual([Y.t.nrev, Y.t.cost, Y.t.roas, Y.td.nrev, G.plan.nrev], [120000, 36000, 500, 30000, 240000]);   // 상반기 비중 25%
  assert.ok(Math.abs(G.need.nrev - (120000 - 181 * 400) / 184) < 1e-9);
  const G2 = C.goalYear(r, { cost, nrev }, { ...T, yearly: { 2026: { rev: 120000, spend: 24000 } } }, 'TOTAL', 2026).year;
  assert.deepEqual([G2.t.cost, G2.td.cost, G2.t.nrev, G2.td.nrev, G2.t.roas], [24000, 12000, 120000, 30000, undefined]);           // 광고비는 광고비 비중(50%)으로
  assert.equal(C.goalYear(r, { cost, nrev }, { yearly: T.yearly }, 'TOTAL', 2026).year.t.nrev, 120000);                          // 월 목표가 없어도
});
