// node --test tests/test_adjust.mjs — 캠페인 조정 계산 테스트 (가짜 데이터)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const req = createRequire(import.meta.url);
const C = req('../calc.js'), A = req('../adjust.js'), F = req('./adjust_fixture.js');

const X = () => A.indexRaw(C.prepare(F.raw()));
const build = (o = {}, text = F.sheet()) => A.build(A.parseSheet(text, '2026-12-22'), o.X || X(), { apply: '2026-12-22', budget: { 카카오: 2500000, 네이버: 1050000, 인스타그램: 2000000 }, ...o });
const ans = (T, o) => A.parseAnswer(T, '오늘은 …\n```json\n' + JSON.stringify(o) + '\n```\n끝');
const row = (T, id) => T.scope.find(r => r.id === id);
const okAll = a => Object.fromEntries([...a.rows.keys(), ...a.ideas.map(x => 'i' + x.i)].map(k => [k, { s: 'ok' }]));

test('시트 읽기: 제목 줄 위 행 · 빈 줄 · 담당자 열 · 연도', () => {
  const s = A.parseSheet(F.sheet(), '2026-12-22');
  assert.equal(s.rows.length, 12); assert.equal(s.lines, 13); assert.equal(s.days.length, 7);
  assert.equal(C.iso(s.days[0]), '2026-12-21');
  assert.deepEqual(s.rows.map(r => r.id), ['3행', '4행', '5행', '6행', '7행', '8행', '9행', '11행', '12행', '13행', '14행', '15행']);
  assert.ok(!s.text.includes('담당자A') && !s.text.includes('체크'));
  assert.deepEqual(A.parseSheet(s.text, '2026-12-22').rows, s.rows);      // 저장한 글을 다시 읽어도 같다
  assert.equal(C.iso(A.parseSheet(F.sheet().replaceAll('12/21/월', '1/2/토'), '2026-12-30').days[0]), '2027-01-02');
  assert.throws(() => A.parseSheet('a\tb', '2026-12-22'), /제목 줄/);
});
test('시트 읽기: 병합 칸(첫 행에만 값)은 아래로 채우고 총액은 채우지 않는다', () => {
  const t = F.sheet().split('\r\n'); const c = t[8].split('\t'); c[0] = c[1] = c[2] = c[3] = ''; t[8] = c.join('\t');
  const r = A.parseSheet(t.join('\n'), '2026-12-22').rows[6];
  assert.deepEqual([r.src, r.media, r.product, r.total], ['e영업', '카카오', '디스플레이', null]);
});
test('로우 연결: 디스플레이 = 모먼트, 같은 기획전 행은 하위캠페인으로 구분, 무상캐시 제외', () => {
  const T = build();
  assert.equal(T.linked.rate, 100);
  assert.equal(row(T, '3행').t1.cost, 48000); assert.equal(row(T, '8행').t1.cost, 90000); assert.equal(row(T, '9행').t1.cost, 60000);
  assert.equal(row(T, '5행').t1.cost, 95000);
  assert.equal(row(T, '5행').shared, false);
});
test('로우 연결 안 된 행은 이유를 알려 준다', () => {
  const T = build({}, F.sheet().replace('골프(ADID)\t1004\t900002\t집행중', '스키(ADID)\t1004\t900077\t집행중'));
  assert.equal(T.linked.bad.length, 1); assert.match(T.linked.bad[0].hint, /없습니다/); assert.ok(T.scope.find(r => r.pno === '900077').hint);
  assert.ok(T.linked.extra.some(x => x.pno === '900002'));
});
test('쓸 수 있는 금액 = (주예산 − 쓴 돈 − 예정분) ÷ 남은 일수', () => {
  const T = build(), p = T.pools.카카오;
  assert.equal(T.remain, 6); assert.equal(p.spent, 48000 + 49000 + 95000 + 98000); assert.equal(p.wait, 50000);      // 예정 행은 시트에 적힌 12/24 하루만
  assert.equal(p.avail, Math.floor((2500000 - 290000 - 50000) / 6)); assert.equal(p.cur, 300000);
});
test('로우가 하루 늦으면 세팅 금액을 쓴 것으로 본다', () => {
  const T = build({ X: A.indexRaw(C.prepare(F.raw('2026-12-01', '2026-12-20'))) });
  assert.equal(T.gap.length, 1); assert.equal(T.pools.카카오.spent, 300000); assert.ok(T.alerts.some(a => /최신/.test(a.title)));
});
test('참고안: 합계가 쓸 수 있는 금액과 1만원 이내, 최소 일예산 이상', () => {
  const T = build();
  for (const m of A.MEDIA) { const s = T.scope.filter(r => r.media === m && !r.fixed && r.state === 'run').reduce((a, r) => a + r.ref, 0); assert.ok(Math.abs(s - T.pools[m].avail) <= 10000, m); }
  for (const r of T.scope) if (!r.fixed && r.ref > 0) assert.ok(r.ref >= 30000 && r.ref % 10000 === 0);
});
test('합계 맞추기: 최소 금액 고정 · 끝수 흡수 · 불가능하면 알림', () => {
  const f = A.fit([500000, 40000, 30000], 200400, A.DEF);
  assert.equal(f.v.reduce((a, b) => a + b), 200000); assert.ok(f.v.every(v => v >= 30000 && v % 10000 === 0));
  assert.equal(A.fit([50000, 50000], 50000, A.DEF).ok, false);
});
test('e영업: 기획전별 총액(A열 합)이 한도이고 안에서는 옮길 수 있다', () => {
  const T = build(), c = T.caps.find(x => x.key === 'e영업|900003');
  assert.equal(c.total, 970000); assert.equal(c.spent, 180000); assert.equal(c.rest, 790000);
  const ok = ans(T, { rows: [{ id: '9행', budget: 50000 }, { id: '13행', budget: 150000 }] });
  assert.deepEqual(A.check(T, ok, okAll(ok)).errors, []);
  const bad = ans(T, { rows: [{ id: '13행', budget: 400000 }] }), over = { '13행': { s: 'ok', v: 400000 } }, ck = A.check(T, bad, over);
  assert.match(ck.errors.join(), /900003/); assert.ok(ck.soft.has(0));      // 총액 초과는 경고만
  const fit = A.rebalance(T, bad, over, c.key), st = { ...over }; for (const k in fit) st[k] = { s: 'ok', v: fit[k] };
  assert.deepEqual(A.check(T, bad, st).errors, []);
});
test('e영업: 총액이 없는 기획전으로 새 지면을 켤 수 없다', () => {
  const T = build(), a = ans(T, { ideas: [{ title: 't', src: 'e영업', pno: '900001', product: '홈피드', budget: 50000 }] });
  assert.match(A.check(T, a, okAll(a)).errors.join(), /총예산이 시트에 없습니다/);
});
test('매체 예산 · 최소 일예산을 넘거나 모자라면 막고, 맞추기로 해결된다', () => {
  const T = build(), a = ans(T, { rows: [{ id: '5행', budget: 400000 }], ideas: [{ title: '홈피드', src: '거래액확대', pno: '900001', product: '홈피드', budget: 50000 }] });
  const c0 = A.check(T, a, {}); assert.equal(c0.val.get('5행'), 400000); assert.equal(c0.pools.네이버.done, 150000);      // 행 제안은 바로 조정 금액이 되고, 새로 해볼 것은 승인해야 들어간다
  let ck = A.check(T, a, okAll(a)); assert.match(ck.errors.join(), /카카오/); assert.equal(ck.pools.네이버.done, 200000);
  const st = okAll(a); for (const m of A.MEDIA) { const f = A.rebalance(T, a, st, m); for (const k in f) st[k] = { s: 'ok', v: f[k] }; }
  ck = A.check(T, a, st); assert.deepEqual(ck.errors, []); assert.ok(Math.abs(ck.pools.카카오.done - T.pools.카카오.avail) <= 1000);
  assert.match(A.check(T, null, { '3행': { s: 'ok', v: 10000 } }).errors.join(), /최소/);
});
test('근거 숫자를 표와 맞춰 본다', () => {
  const T = build(), a = ans(T, { rows: [{ id: 5, budget: 120000, evidence: [{ metric: '총결제ROAS7일', value: '705%' }, { id: '5행', metric: '총결제ROAS7일', value: 900 }, { metric: '없는값', value: 1 }] }] });
  assert.deepEqual(a.rows.get('5행').ev.map(e => e.ok), [true, false, false]);
});
test('답 읽기: 코드블록 없이도 · 끝 쉼표 · 모르는 행 · 깨진 답', () => {
  const T = build(), a = A.parseAnswer(T, '설명 {참고} {"rows":[{"id":"3행","budget":"70,000",},{"id":"Z9","budget":1},{"id":"6행","budget":"OFF"},{"id":"7행","budget":90000}],"ideas":[]}');
  assert.equal(a.rows.get('3행').budget, 70000); assert.equal(a.rows.get('6행').budget, 0); assert.equal(a.rows.size, 2); assert.equal(a.warn.length, 3); assert.match(a.warn[2], /빠진 그룹/);
  assert.throws(() => A.parseAnswer(T, '{"rows":[{"id":'), /JSON/);
});
test('내보내기: 시트 줄 순서 · 빈 줄 · 대상 아닌 행 유지', () => {
  const T = build(), a = ans(T, { rows: [{ id: '5행', budget: 130000 }, { id: '6행', budget: 0 }, { id: '9행', budget: 50000 }] }), st = okAll(a), ck = A.check(T, a, st);
  const col = A.sheetColumn(T, ck, false).split('\n');
  assert.deepEqual(col, ['50000', '50000', '130000', 'OFF', '', '93333', '50000', '', '100000', '50000', 'OFF', '210000', '50000']);
  const all = A.sheetColumn(T, ck, true).split('\n').map(l => l.split('\t'));
  assert.deepEqual(all[6], ['50000', '50000', '', '', '', '']); assert.deepEqual(all[4], ['', '', '50000', '', '', '']); assert.equal(all[2][5], '130000');
  assert.equal(A.logItems(T, a, { ...st, '6행': { s: 'hold' } }, A.check(T, a, { ...st, '6행': { s: 'hold' } })).find(x => /골프/.test(x.name)).status, 'hold');
});
test('요약: 한도 · 지면 운영 · 원칙이 들어가고 체크용 열은 빠진다', () => {
  const T = build(), p = A.prompt(T, { memo: '골프는 재고 부족', similar: A.similarFinder(C.prepare(F.raw())) });
  assert.match(p, /e영업\|900003\|.*970,000/); assert.match(p, /미운영/); assert.match(p, /골프는 재고 부족/); assert.ok(!/집행 3일 미만|숫자로 단정하지|3일은 그대로|규칙이 부딪힐|목표 ROAS|45만원/.test(p)); assert.ok(!p.includes('담당자A') && !/NaN|undefined|Infinity/.test(p));
});
test('지난 조정의 전후 실적 · 기록 합치기', () => {
  const T0 = build(), T = build({ logs: [{ date: '2026-12-15', items: [{ key: row(T0, '5행').key, name: 'x', what: '50,000 → 100,000', status: 'ok' }] }] }), h = A.history(T)[0];
  assert.equal(h.now, '5행'); assert.ok(h.before > 0 && h.afterDays === 3);
  const m = A.mergeStore({ days: { d1: { ts: 1, memo: 'a' } }, weeks: { w: { ts: 5, 카카오: 1 } } }, { days: { d1: { ts: 2, memo: 'b' } }, weeks: { w: { ts: 1, 카카오: 2 } }, principles: { ts: 1, text: 'p' } });
  assert.equal(m.days.d1.memo, 'b'); assert.equal(m.weeks.w.카카오, 1); assert.equal(m.principles.text, 'p');
});
test('인스타그램: 카탈로그는 이름으로, 나머지는 기획전번호로 잇고 못 이은 로우는 알려 준다', () => {
  const T = build();
  assert.equal(row(T, '14행').t1.cost, 230000); assert.equal(row(T, '15행').t1.cost, 40000);
  assert.deepEqual(T.linked.extra.filter(x => x.media === '인스타그램').map(x => [x.pno, x.cost]), [['900088', 30000]]);
  assert.ok(T.linked.other.some(x => /유튜브/.test(x.name)));
  const T2 = build({}, F.sheet().replaceAll('브랜드가_카탈로그', '없는브랜드_카탈로그'));
  assert.equal(row(T2, '14행').idx.length, 0); assert.match(T2.linked.bad[0].hint, /브랜드가/);
});
test('인스타그램: 예산은 포탈 + SNS 합계로, 효율 목표는 DA 전체로 본다', () => {
  const o = { budget: {}, target: { spend: 14000000 }, targetSns: { spend: 9000000 } }, T = build(o), S = T.months.SNS, P = build({ ...o, targetSns: null });
  assert.equal(S.spent, 320000 * 21); assert.equal(S.day, (9000000 - 320000 * 21) / 10);        // 유튜브 등 다른 SNS 가 쓴 돈도 뺀다
  const L = T.limits; assert.equal(L.length, 1); assert.deepEqual(L[0].media, ['카카오', '네이버', '인스타그램']); assert.equal(L[0].avail, Math.floor(T.months.포탈.day + S.day));
  assert.deepEqual(P.limits.map(x => [x.media.length, x.avail == null]), [[2, false], [1, true]]);
  // 인스타를 늘려도 카카오를 그만큼 줄이면 막지 않는다 · 합계가 넘으면 막고 맞추기로 풀린다
  const room = L[0].avail - L[0].cur, st = { '15행': { s: 'ok', v: 50000 + Math.max(0, room) + 60000 } }; assert.match(A.check(T, null, st).errors.join(), /포탈 \+ SNS 합계/);
  assert.deepEqual(A.check(T, null, { ...st, '5행': { s: 'ok', v: 40000 } }).errors, []);
  const v = A.rebalance(T, null, st, '전체'); for (const [id, n] of Object.entries(v)) st[id] = { s: 'ok', v: n }; assert.deepEqual(A.check(T, null, st).errors, []);
  assert.match(A.prompt(T), /합계만 지키면 된다/);
  const E = build({ mode: 'eff', goal: { nroas: 900 } }); assert.equal(A.project(E, r => r.cur).find(x => x.k === 'roas').ok, false); assert.ok(row(E, '15행').ref < row(E, '15행').cur);
  const p = A.prompt(T); assert.match(p, /12월 SNS 목표/); assert.match(p, /\n14행\|인스타그램 카탈로그/); assert.ok(!/NaN|undefined|Infinity/.test(p));
  const a = ans(T, { ideas: [{ title: 'x', src: '거래액확대', pno: '900002', product: '이미지', budget: 500000 }] });
  assert.match(A.check(T, a, okAll(a)).errors.join(), /포탈 \+ SNS 합계/);
});
test('예산 우선: 월 목표 − 쓴 돈 − 예정분을 남은 날에 고르게', () => {
  const o = { budget: {}, target: { spend: 14000000, rev: 70000000 } }, T = build(o), M = T.month;
  const day = 48000 + 49000 + 95000 + 98000 + 100000 + 50000;
  assert.equal(M.remain, 10); assert.equal(M.spent, day * 21); assert.equal(Math.round(M.day), (14000000 - day * 21 - 50000) / 10);
  assert.equal(Math.round(M.gap), Math.round(14000000 * 21 / 31 - day * 21));
  assert.equal(T.limitOf('카카오').avail, Math.floor(M.day)); assert.equal(T.limitOf('네이버'), T.limitOf('카카오'));
  // 한 매체에 이번 주 예산을 직접 넣으면 나머지 매체가 월 목표의 남은 몫을 가진다
  const T2 = build({ ...o, budget: { 네이버: 1050000 } }); assert.ok(Math.abs(T2.limitOf('카카오').avail + T2.limitOf('네이버').avail - M.day) <= 2);
  assert.ok(build({ ...o, withE: true }).month.day < M.day);
  const over = build({ ...o, target: { spend: 1000000 } }); assert.equal(over.limitOf('카카오').avail, 0); assert.ok(over.alerts.some(a => a.title === '월 목표 초과'));
});
test('효율 우선: 참고안이 월말 예상 효율을 목표에 맞추고 예산 상한을 지킨다', () => {
  const now = A.project(build({ mode: 'eff' }), r => r.cur)[0].proj;
  const T = build({ mode: 'eff', goal: { nroas: now + 5, jcpa: 60000 } }), g = v => A.project(T, v)[0];
  assert.equal(g(r => r.cur).ok, false); assert.equal(g(r => r.ref).ok, true);
  assert.ok(row(T, '6행').ref < row(T, '6행').cur);                       // 효율이 가장 낮은 그룹부터
  for (const m of A.MEDIA) assert.ok(T.scope.filter(r => r.media === m && !r.fixed && r.state === 'run').reduce((a, r) => a + r.ref, 0) <= T.pools[m].avail);
  const easy = build({ mode: 'eff', goal: { nroas: now - 100 } }); assert.ok(row(easy, '5행').ref > row(easy, '5행').cur); assert.equal(A.project(easy, r => r.ref)[0].ok, true);
  assert.match(A.check(T, null, {}).warns.join(), /못 미칩니다/);
  assert.match(A.prompt(T), /효율 우선/); assert.ok(!/NaN|undefined|Infinity/.test(A.prompt(T)));
});
// 당일 실적 — 태블로 표
const MONTH = { budget: {}, target: { spend: 14000000, rev: 70000000 }, targetSns: { spend: 9000000, rev: 30000000 } };
const NOW = [['매체명', '상품명', '비용출처', '기획전 번호', '하위캠페인', 'AF코드이름', '광고비', '순결제거래액', '가입회원'],
  ['총합계', '', '', '', '', '', '999,999', '9,999,999', '9'],
  ['카카오', '모먼트', '거래액확대', '900001', '가을여성페스타', '가을여성_이미지A(ADID)', '20,000', '₩100,000', '1'],
  ['', '', '신규고객확대', '900001', '가을여성페스타', '가을여성_이미지A(관심사)', '60,000', '0', '2'],
  ['', '비즈보드', '거래액확대', '900077', '없는행사', '없는행사(ADID)', '5,000', '40,000', '0'],
  ['네이버', '스마트채널', '거래액확대', '900001', '가을여성페스타', '가을여성_200(ADID)', '50,000', '300,000', '0'],
  ['페이코', '', '거래액확대', '', '', '', '1,000', '7,000', '0']];
const today = (rows = NOW, o = {}) => ({ date: '2026-12-22', hour: 12, text: rows.map(r => r.join('\t')).join('\n'), ...o });
test('당일 실적: 합계 행 제외 · 묶음 칸 채우기 · 행 연결 · 못 이은 실적도 합계에 포함', () => {
  const T = build({ ...MONTH, today: today() });
  assert.equal(T.nowErr, ''); assert.equal(T.now.n, 5); assert.equal(T.now.none.n, 1); assert.equal(T.now.none.trev, 7000);
  assert.equal(row(T, '3행').now.trev, 100000); assert.equal(row(T, '4행').now.join, 2); assert.equal(row(T, '5행').now, null);
  assert.equal(T.now.sofar.카카오.cost, 85000);
  assert.match(A.prompt(T), /당일 실적 \(12\/22\(화\) 12시까지\)/); assert.ok(!/NaN|undefined|Infinity/.test(A.prompt(T)));
});
test('당일 실적: AF코드만 있어도 로우의 같은 코드로 매체 · 비용출처를 채운다 (CSV)', () => {
  const s = F.raw(), codes = F.RAW.map((_, i) => 'AF' + i); s.dims.af = codes; s.f.af = s.f.d.map((_, i) => i % codes.length);
  const T = build({ ...MONTH, X: A.indexRaw(C.prepare(s)), today: { date: '2026-12-22', hour: 10, text: 'AF코드,합계(지표_광고비),지표_순결제거래액\nAF0,"10,000","55,000"\nAF99,1,2\n' } });
  assert.equal(row(T, '3행').now.trev, 55000); assert.equal(row(T, '3행').now.cost, 10000); assert.equal(T.now.none.n, 1);
});
test('당일 실적: 측정값 이름 · 측정값 두 열로 긴 태블로 CSV 도 읽는다', () => {
  const s = F.raw(), codes = F.RAW.map((_, i) => 'AF' + i); s.dims.af = codes; s.f.af = s.f.d.map((_, i) => i % codes.length);
  const one = (af, n, rev, fp) => [`${af},이름,주문고객수,${n}`, `${af},이름,거래액,"${rev}"`, `${af},이름,신규거래액,`, `${af},이름,첫구매고객수,${fp}`];
  const T = build({ ...MONTH, X: A.indexRaw(C.prepare(s)), today: { date: '2026-12-22', hour: 10, text: '\ufeff' + ['AF코드,AF코드명,측정값 이름,측정값', ...one('AF0', 2, '268,363.636363636', 1), ...one('AF99', 1, '64,000', 0)].join('\r\n') + '\r\n' } });
  assert.equal(T.nowErr, ''); assert.equal(T.now.n, 2); assert.equal(T.now.miss, ''); const k = row(T, '3행').now;
  assert.ok(Math.abs(k.trev - 268363.636363636) < 1e-6); assert.equal(k.tpay, 2); assert.equal(k.fp, 1);
});
test('태블로 화면 주소를 CSV 주소로 바꾼다', () => {
  const want = 'http://tableau.example.com/views/DA__1/Sheet1.csv?:refresh=yes';
  for (const u of ['http://tableau.example.com/#/views/DA__1/Sheet1?:iid=1', want]) assert.equal(A.tableauCsv(u), want);
  assert.equal(A.tableauCsv('https://t.example.com/#/site/mkt/views/A/B'), 'https://t.example.com/t/mkt/views/A/B.csv?:refresh=yes');
  assert.equal(A.tableauCsv('https://docs.google.com/spreadsheets/d/x'), '');
});
test('당일 실적: 날짜 열이 있으면 오늘 행만, 읽을 수 없으면 이유를 알려 준다', () => {
  const add = d => NOW.map((r, i) => [i ? d(i) : '일자', ...r]);
  assert.equal(build({ ...MONTH, today: today(add(i => (i === 2 ? '2026-12-22' : '2026. 12. 21'))) }).now.n, 1);
  assert.match(build({ ...MONTH, today: today(add(() => '2026-12-21')) }).nowErr, /행이 없습니다/);
  assert.match(build({ ...MONTH, today: { date: '2026-12-22', hour: 9, text: 'a\tb\n1\t2' } }).nowErr, /제목 줄/);
  assert.equal(build({ ...MONTH, today: today(NOW, { date: '2026-12-21' }) }).now, null);      // 로우가 들어온 날의 당일 실적은 쓰지 않는다
});
test('예상 실적: 오늘 마감 = 지금까지 + 남은 돈 × 7일 ROAS, 이달 = 쓴 돈 + 앞으로 쓸 돈', () => {
  const T = build({ ...MONTH, today: today() }), L = A.forecast(T, r => r.cur), g = n => L.find(x => x.name === n), k = row(T, '3행');
  const e = (r, w) => { const b = r.cur * T.F.burnF[r.media], so = w ? w.cost : 0, c = Math.max(so, b); return [c, (w ? w.trev : 0) + (c - so) * r.rev]; };
  const want = ['3행', '4행', '5행', '6행'].map(id => e(row(T, id), row(T, id).now)).reduce((a, b) => [a[0] + b[0], a[1] + b[1]]);
  assert.ok(Math.abs(g('카카오').today.cost - want[0] - 5000) < 1); assert.ok(Math.abs(g('카카오').today.trev - want[1] - 40000) < 1);
  assert.ok(e(row(T, '4행'), row(T, '4행').now)[0] === 60000);             // 이미 세팅보다 더 쓴 그룹은 쓴 만큼
  const N = g('네이버'), day = 150000 * T.F.burnF.네이버; assert.ok(Math.abs(N.month.cost - (150000 * 21 + day * 10)) < 1); assert.ok(Math.abs(N.week.cost - (150000 + day * 6)) < 1);
  assert.equal(g('포탈 합계').target.trev, 70000000); assert.ok(g('SNS 합계').month.cost > g('인스타그램').month.cost);
  const up = A.forecast(T, r => (r === k ? 80000 : r.cur)).find(x => x.name === '카카오'); assert.ok(up.month.cost > g('카카오').month.cost);
});
test('당일 광고비 열이 없으면 시각에 비례해 쓴 것으로 본다', () => {
  const T = build({ ...MONTH, today: today(NOW.map(r => r.filter((_, i) => i !== 6))) }), L = A.forecast(T, r => r.cur);
  assert.equal(T.now.hasCost, false); assert.equal(L[0].sofar.cost, null);
  assert.ok(Math.abs(L[0].today.cost - 300000 * T.F.burnF.카카오) < 1); assert.ok(!/NaN|undefined|Infinity/.test(A.prompt(T)));
});
test('내일을 조정할 때 오늘 쓴 돈은 당일 실적의 마감 예상을 쓴다', () => {
  const T0 = build({ ...MONTH, apply: '2026-12-23' }), T = build({ ...MONTH, apply: '2026-12-23', today: today() });
  assert.equal(T0.pools.카카오.spent, 290000 + 300000); assert.ok(T.pools.카카오.spent < T0.pools.카카오.spent); assert.ok(!T.alerts.some(a => /최신/.test(a.title)));
});
test('여러 날 적용: 금~일 열만 채우고 요약에 기간이 들어간다', () => {
  const T = build({ ...MONTH, apply: '2026-12-25', to: '2026-12-27' }), a = ans(T, { rows: [{ id: '6행', budget: 40000 }], ideas: [{ title: '홈피드', src: '거래액확대', pno: '900001', product: '홈피드', budget: 30000 }] }), ck = A.check(T, a, okAll(a));
  assert.equal(T.span, 3); assert.equal(A.sheetColumn(T, ck, false).split('\n')[3], '40000\t40000\t40000');
  assert.deepEqual(A.newRows(T, ck).split('\t').slice(-7), ['', '', '', '', '30000', '30000', '30000']);
  assert.match(A.prompt(T), /3일치를 한 번에/);
  assert.equal(build({ ...MONTH, to: '2026-12-31' }).to, T.end); assert.equal(build(MONTH).span, 1);
});
test('월 목표를 넘겨도 지금 세팅에서 늘리지 않으면 복사를 막지 않는다', () => {
  const T = build({ ...MONTH, target: { spend: 1000000 }, targetSns: { spend: 1000000 } });
  assert.equal(T.limitOf('인스타그램').avail, 0); let ck = A.check(T, null, {}); assert.deepEqual(ck.errors, []); assert.ok(ck.warns.some(x => /포탈 \+ SNS/.test(x)));
  ck = A.check(T, null, { '15행': { s: 'ok', v: 90000 } }); assert.match(ck.errors.join(), /포탈 \+ SNS/); assert.match(A.prompt(T), /남은 금액이 없다/);
});
test('대행사 코멘트: 요약에 들어가고 답변을 읽는다 (없으면 요약에 안 나온다)', () => {
  const T = build(MONTH), p = A.prompt(T, { agency: '골프 증액 필요합니다' });
  assert.match(p, /## 대행사 코멘트[\s\S]*골프 증액 필요합니다/); assert.match(p, /"agency":\[/); assert.ok(!/대행사 코멘트|"agency"/.test(A.prompt(T)));
  const a = ans(T, { rows: [], ideas: [], agency: [{ comment: '골프 증액', verdict: '보류', reply: 'ROAS가 낮아 보류합니다.' }, {}] });
  assert.deepEqual(a.agency, [{ i: 0, comment: '골프 증액', verdict: '보류', reply: 'ROAS가 낮아 보류합니다.', lines: [], ids: [] }]); assert.deepEqual(ans(T, { rows: [] }).agency, []);
});

test('로우 연결: 인스타 매체명 FB/IG, 비어 있는 기획전번호 칸, 기획전이 바뀐 같은 이름 그룹', () => {
  const one = (T, no, md) => T.scope.find(r => r.pno === no && r.media === md);
  // 로우의 인스타그램 매체명은 'FB/IG' 로 온다
  const ig = F.raw(); ig.dims.md = ig.dims.md.map(v => (v === '페이스북' ? 'FB/IG' : v)); ig.dims.pr = ig.dims.pr.map(v => (v === '전환' ? '컬렉션' : v));
  const T1 = build({ X: A.indexRaw(C.prepare(ig)) }); assert.equal(T1.linked.bad.length, 0); assert.ok(T1.scope.filter(r => r.media === '인스타그램').every(r => r.t1.cost > 0));
  // 번호 칸이 비고 이름에만 적힌 경우. 날짜(260922)는 번호로 읽지 않는다
  const nm = F.raw(); nm.dims.pno = nm.dims.pno.map(v => (v === '900002' ? '' : v)); nm.dims.afn = nm.dims.afn.map(v => (v === '골프_배너(ADID)' ? 'BZ_260922_LF_112445_골프_배너(ADID)' : v));
  const T2 = build({ X: A.indexRaw(C.prepare(nm)) }, F.sheet().replace('골프(ADID)\t1004\t900002', '골프(ADID)\t1004\t112445')); assert.equal(one(T2, '112445', '카카오').t1.cost, 98000);
  // 이번 주에 기획전번호만 바뀐 그룹 → 같은 이름 그룹의 실적. 쓴 총액에는 넣지 않는다
  const T3 = build({}, F.sheet().replace('골프(ADID)\t1004\t900002', '골프(ADID)\t1004\t900055')), r = one(T3, '900055', '카카오');
  assert.equal(r.via, 'name'); assert.equal(r.t1.cost, 98000); assert.equal(T3.linked.bad.length, 0); assert.ok(!T3.linked.extra.some(x => x.product === '비즈보드' && x.pno === '900002')); assert.match(A.prompt(T3), /같은 이름 그룹/);
  // 이름이 일부만 같으면 잇지 않는다 (여성골프 ≠ 골프), 타겟이 다르면 잇지 않는다
  for (const g of ['성(ADID)', '골프(관심사)']) assert.equal(one(build({}, F.sheet().replace('골프(ADID)\t1004\t900002', `${g}\t1004\t900055`)), '900055', '카카오').idx.length, 0);
  // 비용출처만 다르게 적힌 경우
  const sr = F.raw(); const k = sr.dims.src.push('신규고객확대-실적구분') - 1; sr.f.pno.forEach((p, i) => { if (sr.dims.pno[p] === '900002' && sr.dims.pr[sr.f.pr[i]] === '비즈보드') sr.f.src[i] = k; });
  assert.equal(one(build({ X: A.indexRaw(C.prepare(sr)) }), '900002', '카카오').via, 'pno');
});
test('타겟팅: 같은 기획전 · 그룹 → 같은 이름 그룹 → 네임리스트 순서로 붙이고 요약에도 넣는다', () => {
  const w = { from: '2026-12-21', to: '2026-12-27' }, x = o => ({ src: '거래액확대', media: '카카오', product: '비즈보드', pno: '900001', camp: '', grp: '', text: '', opt: '전환_구매', ...w, ...o });
  const mix = { rows: [x({ grp: '가을여성(ADID)', text: '지난주', from: '2026-12-14', to: '2026-12-20' }), x({ grp: '가을여성(ADID)', text: '이번주' }), x({ media: '인스타', product: '이미지', text: '연령 25-54' }), x({ src: 'E영업', pno: '900003', product: '디스플레이', text: '여성' }), x({ src: 'E영업', pno: '900003', product: '디스플레이', text: '잡화' }), x({ pno: '900070', grp: '골프(ADID)_2', text: '골프 구매' })], names: [{ grp: '브랜드ACC(ADID)', text: '잡화 1년' }] };
  const T = build({ mix }), g = (p, n) => (T.scope.find(r => r.product === p && r.pno === n[0] && r.grp.startsWith(n[1])) || {}).tgt;
  assert.equal(g('비즈보드', ['900001', '가을']).text, '이번주'); assert.equal(g('이미지', ['900001', '가을']).text, '연령 25-54'); assert.equal(g('비즈보드', ['900002', '골프']).text, '골프 구매');
  assert.equal(g('디스플레이', ['900003', '브랜드ACC']).text, '잡화 1년'); assert.equal(g('디스플레이', ['900003', '브랜드여성']).text, '여성 또는 잡화');
  assert.match(A.prompt(T), /그룹별 타겟팅[^#]*5행[^|]*\|이번주\|전환_구매/); assert.ok(!A.prompt(build()).includes('그룹별 타겟팅'));
  assert.equal(A.mergeStore({ mix: { ts: 1 } }, { mix: { ts: 2 } }).mix.ts, 2);
});
test('드릴다운 최적화 · 타겟팅: 로우 행에 기획전 · 타겟 표기 · 기간으로 잇고 합계는 그대로다', () => {
  const x = o => ({ src: '거래액확대', media: '카카오', product: '비즈보드', pno: '900001', camp: '', grp: '가을여성(ADID)', text: '', opt: '전환_구매', from: '2026-12-14', to: '2026-12-20', ...o });
  const ds = C.prepare(F.raw()), mix = { rows: [x({ text: '지난주' }), x({ text: '이번주', opt: '클릭', from: '2026-12-21', to: '2026-12-27' }), x({ grp: '가을여성(관심사)', text: '관심사 타겟' }),
    x({ product: '디스플레이', src: '신규고객확대', grp: '가을여성(관심사)', text: '연령 30' }), x({ product: '디스플레이', src: 'E영업', pno: '900003', camp: '패밀리세일(여성)', grp: '브랜드여성(ADID)', text: '여성 구매' }), x({ product: '디스플레이', src: 'E영업', pno: '900003', camp: '패밀리세일(ACC)', grp: '브랜드ACC(ADID)', text: '' }),
    x({ media: '네이버', product: '홈피드', pno: '900002', grp: 'A', text: '나' }), x({ media: '네이버', product: '홈피드', pno: '900002', grp: 'B', text: '가' }), x({ media: '인스타', product: '카탈로그', pno: '-', camp: '브랜드가_카탈로그', grp: '브랜드가_카탈로그', text: '방문자' })] };
  const r = A.mixDims(ds, mix), nm = (k, i) => ds.dims[k][ds.f[k][i]];
  const at = (day, f) => { for (let i = 0; i < ds.n; i++) if (ds.dates[ds.f.d[i]] === day && f(i)) return [r.opt.vals[r.opt.f[i]], r.tgt.vals[r.tgt.f[i]]]; };
  const by = (pr, sub, src = '거래액확대', afn = '') => i => nm('pr', i) === pr && nm('sub', i) === sub && nm('src', i) === src && nm('afn', i).includes(afn);
  assert.deepEqual(at('2026-12-20', by('비즈보드', '가을여성페스타')), ['전환_구매', '지난주']); assert.deepEqual(at('2026-12-21', by('비즈보드', '가을여성페스타')), ['클릭', '이번주']);
  assert.equal(at('2026-12-10', by('비즈보드', '가을여성페스타'))[1], '지난주');                    // 기간 밖은 가장 가까운 기간
  assert.equal(at('2026-12-20', by('모먼트', '가을여성페스타', '신규고객확대'))[1], '연령 30'); assert.equal(at('2026-12-20', by('모먼트', '가을여성페스타'))[1], '(미디어믹스에 없음)');      // 비용출처가 다른 행은 붙이지 않는다
  assert.equal(at('2026-12-20', by('모먼트', '패밀리세일(여성)', 'E영업/광고주직접정산'))[1], '여성 구매');
  assert.equal(at('2026-12-20', by('홈피드', '골프연합전'))[1], '가 또는 나'); assert.equal(at('2026-12-20', by('전환', '브랜드가_카탈로그'))[1], '방문자');
  assert.equal(at('2026-12-20', by('비즈보드', '골프연합전'))[1], '(미디어믹스에 없음)');
  const d2 = { ...ds, dims: { ...ds.dims, mtgt: r.tgt.vals }, f: { ...ds.f, mtgt: r.tgt.f } }, t = C.tree(d2, {}, ['mtgt'], [ds.dates.map((_, i) => i)]);
  assert.equal(C.children(t, '', 0).reduce((s, n) => s + n.s[0].cost, 0), t.total[0].cost);
  assert.deepEqual(A.mixDims(ds, null).tgt.vals, ['(미디어믹스에 없음)']);
  // 같은 기획전에서 타겟이 안 적힌 그룹(ACC)에 옆 그룹(여성)의 타겟을 붙이지 않는다
  assert.equal(at('2026-12-20', by('모먼트', '패밀리세일(ACC)', 'E영업/광고주직접정산'))[1], '(미디어믹스에 안 적힘)');
});
test('전체 지표 합계는 기간별 광고비와 맞는다', () => {
  const T = build(), r = T.scope.find(x => x.id === '5행');
  assert.equal(A.sums(T, r.idx, 'd1').cost, r.t1.cost); assert.equal(A.sums(T, r.idx, 'd7').cost, r.t7.cost); assert.equal(A.sums(T, r.idx, 'p7').cost, r.p7.cost); assert.equal(A.sums(T, r.idx, 'all').imp, r.all.imp);
});
test('인스타그램: 시트는 e영업인데 로우 비용출처가 거래액확대여도 기획전번호로 잇고, (ACC)는 로우의 잡화와 맞춘다', () => {
  // 하루 광고비: 여성 70,000 · 잡화 40,000 · 남성 20,000(시트에 따로 없는 구분)
  const X = (() => { const w = F.raw(), add = (k, v) => { let i = w.dims[k].indexOf(v); if (i < 0) i = w.dims[k].push(v) - 1; return i; };
    const base = w.dims.sub.indexOf('다른행사'), n = w.n;
    for (let i = 0; i < n; i++) if (w.f.sub[i] === base) for (const [t, c] of [['여성', 70000], ['잡화', 40000], ['남성', 20000]]) {
      for (const k in w.f) w.f[k].push(w.f[k][i]); const j = w.f.d.length - 1;
      w.f.md[j] = add('md', 'FB/IG'); w.f.pr[j] = add('pr', '이미지'); w.f.pno[j] = add('pno', '900003'); w.f.sub[j] = add('sub', `세일시즌_이미지_${t}`); w.f.afn[j] = add('afn', `세일시즌_이미지_${t}`); w.f.cost[j] = c; }
    w.n = w.f.d.length; return A.indexRaw(C.prepare(w)); })();
  const row = (t, sum) => [sum, 'e영업', '인스타그램', '이미지', `패밀리세일(${t})`, `패밀리세일(${t})`, '', '900003', '집행중', ['50,000']];
  const T = build({ X }, F.sheet([...F.ROWS, row('여성', '350,000'), row('ACC', '350,000')])), g = t => T.scope.find(r => r.media === '인스타그램' && r.grp === `패밀리세일(${t})`);
  assert.equal(g('여성').via, 'pno'); assert.equal(g('여성').t1.cost, 70000); assert.equal(g('ACC').t1.cost, 40000);        // 시트에 없는 남성은 어느 행에도 넣지 않고 따로 알린다
  assert.ok(!g('여성').shared); assert.deepEqual(T.linked.extra.filter(x => x.pno === '900003').map(x => [x.name, x.src, x.cost]), [['세일시즌_이미지_남성', 'e영업', 20000]]); assert.ok(T.linked.extra.some(x => x.pno === '900088'));
  // 시트대로 e영업으로 본다: 거래액확대에서 쓴 돈(SNS 월 목표 · 인스타그램)에서 빠지고 e영업 총액에는 한 번만 들어간다
  const T0 = build({}, F.sheet()), sp = (t, k) => t.months.SNS.bySrc[k].cost;
  assert.equal(sp(T, '거래액확대'), sp(T0, '거래액확대')); assert.equal(T.months.SNS.spent, T0.months.SNS.spent); assert.equal(T.pools.인스타그램.spent, T0.pools.인스타그램.spent);
  assert.ok(T.caps.find(c => c.src === 'e영업' && c.pno === '900003').spent - T0.caps.find(c => c.src === 'e영업' && c.pno === '900003').spent === 130000);
  // 시트에 같은 번호의 거래액확대 행이 있으면 그쪽이 먼저다
  const T2 = build({ X }, F.sheet([...F.ROWS, row('여성', '350,000'), ['', '거래액확대', '인스타그램', '이미지', '세일시즌', '세일시즌', '', '900003', '집행중', ['50,000']]]));
  assert.equal(T2.scope.find(r => r.grp === '세일시즌').t1.cost, 130000); assert.equal(T2.scope.find(r => r.media === '인스타그램' && r.src === 'e영업').idx.length, 0);
});

test('이번 주 시트에 없는 집행: 지난주부터 돌던 것과 새로 잡힌 것을 나누고, 아직 소진 중이면 알린다', () => {
  const x = build().linked.extra.find(e => e.pno === '900088'); assert.ok(x.old); assert.equal(x.avg, 30000);
  assert.ok(build().alerts.some(a => a.title === '지난주 기획전이 이번 주에 소진' && a.list.join() === '다른행사 (인스타그램 이미지 · 거래액확대 · 900088): 12/21(월) 30,000원'));
  assert.ok(!build().alerts.some(a => a.title === '종료 임박'));
  const w = F.raw(), last = w.dates.length - 1, k = w.dims.pno.indexOf('900088'); w.f.cost = w.f.cost.map((c, i) => (w.f.pno[i] === k && w.f.d[i] !== last ? 0 : c));
  const T = build({ X: A.indexRaw(C.prepare(w)) }); assert.equal(T.linked.extra.find(e => e.pno === '900088').old, false); assert.ok(!T.alerts.some(a => a.title === '지난주 기획전이 이번 주에 소진'));
  // 로우가 지난주 일요일까지면 지난주 집행이 보이는 것이 당연하므로 알리지 않는다
  assert.ok(!build({ X: A.indexRaw(C.prepare(F.raw('2026-12-01', '2026-12-20'))) }).alerts.some(a => a.title === '지난주 기획전이 이번 주에 소진'));
});

test('같은 기획전의 여성 · ACC: 로우 이름으로 가르고, 못 가르면 합친 세팅과 견줘 과소진으로 잘못 알리지 않는다', () => {
  const T = (women, acc, src) => { const w = F.raw(); w.dims.afn = w.dims.afn.map(v => ({ '브랜드여성(ADID)': women, '브랜드ACC(ADID)': acc }[v] || v)); w.dims.sub = w.dims.sub.map(v => (/^패밀리세일/.test(v) ? '브랜드시즌' : v)); if (src) w.dims.src = w.dims.src.map(v => (/^E영업/.test(v) ? src : v)); return build({ X: A.indexRaw(C.prepare(w)) }); };
  const two = t => ['8행', '9행'].map(id => t.scope.find(r => r.id === id));
  // 로우 이름이 달라도 (여성) · (ACC = 잡화)로 가른다. 비용출처가 거래액확대로 적혀 있어도 같다
  for (const [a, b, s] of [['시즌_여성(ADID)_1', '시즌_잡화(ADID)_1'], ['시즌_여성(ADID)_1', '시즌_ACC(ADID)_1', '거래액확대-실적구분'], ['M카카오모먼트_시즌_브랜드여성(ADID)_1', 'M카카오모먼트_시즌_브랜드ACC(ADID)_1', '거래액확대-실적구분']]) {
    const t = T(a, b, s), [w, c] = two(t); assert.deepEqual([w.t1.cost, c.t1.cost], [90000, 60000], a); assert.equal(w.mates, null);
  }
  // 이름에 구분이 없으면 두 행 모두 합친 150,000원으로 보이지만 소진율은 합친 세팅 189,999원 기준
  const t = T('시즌_A(ADID)', '시즌_B(ADID)'), [w, c] = two(t);
  assert.deepEqual([w.t1.cost, c.t1.cost], [150000, 150000]); assert.deepEqual(w.mates.map(r => r.id), ['8행', '9행']); assert.equal(Math.round(w.burn), 79); assert.equal(Math.round(c.burn), 79);
  assert.ok(!w.sig.includes('과소진') && !t.alerts.some(a => a.title === '과소진')); assert.deepEqual(w.mixY.names.sort(), ['시즌_A(ADID)', '시즌_B(ADID)']); assert.match(A.prompt(t), /8행\+9행와 섞여 있음/);
  assert.equal(t.caps.find(x => x.pno === '900003').spent, T('시즌_여성', '시즌_ACC').caps.find(x => x.pno === '900003').spent);
});

test('시트는 여성 · ACC뿐인데 로우에 통합 · 골프 · 키즈 그룹이 더 있으면 옆 행에 더하지 않고 따로 보여 준다', () => {
  for (const [src, sub] of [['E영업/광고주직접정산', '패밀리세일'], ['거래액확대-실적구분', '패밀리세일'], ['E영업/광고주직접정산', '']]) {      // sub 가 비면 하위캠페인명은 (여성) 그대로
    const w = F.raw(), add = (k, v) => { let i = w.dims[k].indexOf(v); if (i < 0) i = w.dims[k].push(v) - 1; return i; }, nm = t => `M카카오모먼트_패밀리세일(${t})_1`;
    const a = w.dims.afn.indexOf('브랜드여성(ADID)'), pr = w.dims.pr.indexOf('모먼트'), n = w.n; w.dims.afn = w.dims.afn.map(v => ({ '브랜드여성(ADID)': nm('여성/ADID'), '브랜드ACC(ADID)': nm('ACC/ADID') }[v] || v)); if (sub) w.dims.sub = w.dims.sub.map(v => (/^패밀리세일/.test(v) ? sub : v)); w.dims.src = w.dims.src.map(v => (/^E영업/.test(v) ? src : v));
    for (let i = 0; i < n; i++) if (w.f.afn[i] === a && w.f.pr[i] === pr) for (const [t, c, s] of [['통합/관심사', 40000, '신규고객확대'], ['골프/ADID', 25000, src], ['키즈/ADID', 15000, src]]) { for (const k in w.f) w.f[k].push(w.f[k][i]); const j = w.f.d.length - 1; w.f.afn[j] = add('afn', nm(t)); w.f.src[j] = add('src', s); w.f.cost[j] = c; }
    w.n = w.f.d.length; const T = build({ X: A.indexRaw(C.prepare(w)) }), g = id => T.scope.find(r => r.id === id), ex = T.linked.extra.filter(x => x.sib && x.product === '디스플레이');
    assert.deepEqual([g('8행').t1.cost, g('9행').t1.cost, g('8행').mates], [90000, 60000, null], src); assert.ok(!T.alerts.some(x => x.title === '과소진'));
    assert.ok(['골프', '키즈'].every(t => ex.some(x => x.name.includes(t) && x.src === 'e영업' && x.sib.join() === '8행,9행')), src); assert.ok(T.alerts.some(x => x.title === '시트에 없는 그룹이 소진 중' && x.list.join().includes('골프')));
    assert.ok(T.caps.find(c => c.pno === '900003').spent - build().caps.find(c => c.pno === '900003').spent >= 40000);
  }
});

test('로우에 시트와 똑같은 하위캠페인명이 있으면 구분이 안 적힌 같은 기획전 캠페인은 그 행에 넣지 않는다', () => {
  // 소재 이름에 '여성'이 들어 있어도 하위캠페인명이 '패밀리세일'이면 '패밀리세일(여성)'이 아니다
  for (const src of ['E영업/광고주직접정산', '거래액확대-실적구분']) for (const f0 of ['sub', 'camp']) {
    const w = F.raw(), add = (k, v) => { let i = w.dims[k].indexOf(v); if (i < 0) i = w.dims[k].push(v) - 1; return i; }, a = w.dims.afn.indexOf('브랜드여성(ADID)'), pr = w.dims.pr.indexOf('모먼트'), n = w.n;
    w.dims.src = w.dims.src.map(v => (/^E영업/.test(v) ? src : v));
    for (let i = 0; i < n; i++) if (w.f.afn[i] === a && w.f.pr[i] === pr) { for (const k in w.f) w.f[k].push(w.f[k][i]); const j = w.f.d.length - 1; w.f.sub[j] = add('sub', '패밀리세일'); w.f.cost[j] = 84000; }
    if (f0 === 'camp') { w.dims.camp = w.dims.sub.slice(); w.f.camp = w.f.sub.slice(); w.dims.sub = ['']; w.f.sub = w.f.sub.map(() => 0); }
    w.n = w.f.d.length; const T = build({ X: A.indexRaw(C.prepare(w)) }), k = ['8행', '9행'].map(id => T.scope.find(r => r.id === id));
    assert.deepEqual(k.map(r => r.t1.cost), [90000, 60000], src + f0); assert.ok(k.every(r => !r.mates && !r.sig.includes('과소진')));
    const x = T.linked.extra.find(e => e.sib && e.product === '디스플레이'); assert.equal(x.cost, 84000); assert.equal(x.src, 'e영업'); assert.equal(x.name, '패밀리세일');
  }
});

test('행마다 오늘 예상 ROAS = 당일 거래액 ÷ (오늘 세팅 × 조회 시각까지의 소진 비중)', () => {
  const text = '매체명\t상품명\t비용출처\t기획전 번호\tAF코드이름\t총결제거래액\n카카오\t모먼트\t거래액확대\t900001\t가을여성(ADID)\t200,000', g = (T, id) => A.todayOf(T, T.scope.find(r => r.id === id));
  assert.equal(g(build(), '3행'), null);                                             // 당일 실적이 없으면 비운다
  const d = { date: '2026-12-22', hour: 12, text }, T = build({ today: d }), x = g(T, '3행');
  assert.deepEqual([x.cost, x.trev, Math.round(x.roas), x.live, x.how], [16895, 200000, 1184, true, 'hour']); assert.deepEqual([g(T, '5행').cost, g(T, '5행').roas, g(T, '5행').live], [33790, 0, false]);
  assert.equal(g(T, '13행'), null); assert.equal(g(T, '7행'), null);                  // 꺼진 그룹 · 아직 시작하지 않은 그룹
  assert.equal(g(build({ today: { ...d, hour: 6 } }), '3행').cost, 8447.5);
  const R = build({ today: { ...d, text: text.replace('총결제거래액', '총결제거래액\t광고비') + '\t40,000' } }); assert.deepEqual([g(R, '3행').cost, g(R, '3행').roas, g(R, '3행').how], [40000, 500, 'real']);
});

test('대행사 코멘트를 줄마다 행에 붙인다', () => {
  const T = build(), m = (t, map) => A.matchAgency(T, t, map), one = t => { const l = m(t); return l[l.length - 1].ids.join(); };
  assert.equal(one('5행 소재 교체 필요합니다'), '5행'); assert.equal(one('1004 그룹'.replace('1004', '900002') + ' 비즈보드 증액 요청'), '6행');
  assert.equal(one('비즈보드 가을여성(ADID) CTR 하락으로 소재 교체 제안'), '5행'); assert.equal(one('가을여성(관심사)는 가입 단가가 높아 감액 제안드립니다'), '4행');
  const gf = m('골프는 효율이 낮아 OFF 제안')[0]; assert.deepEqual([gf.ids, gf.cand, gf.broad], [[], ['6행', '12행'], ['지면']]); assert.equal(one('카카오 골프 5만원으로 감액 요청'), '6행');
  assert.equal(one('패밀리세일(ACC) 소진이 느립니다'), '9행'); assert.equal(one('패밀리세일 잡화 소진이 느립니다'), '9행'); assert.equal(one('카카오 패밀리세일 증액 요청'), '8행,9행'); assert.equal(one('패밀리세일(여성) 홈피드 재개 요청'), '13행');
  // 제목 줄 아래 · 이어지는 줄
  const l = m('안녕하세요 대행사입니다.\n[카카오 비즈보드]\n- 가을여성 소재 추가 요청\nㄴ 기존 소재 3주차\n- 골프 감액 요청\n\n■ 네이버\n1) 골프연합전\n - 입찰가 상향 제안\n감사합니다.');
  assert.deepEqual(l.map(x => x.ids.join()), ['5행', '5행', '6행', '12행']); assert.equal(l[0].text, '가을여성 소재 추가 요청');
  // '관심사'의 '심사'에 걸리지 않는다 · 제목 줄과 다른 매체의 이름이 나와도 찾는다
  assert.equal(one('연휴 심사 일정 공유드립니다'), ''); const x = m('[비즈보드]\n패밀리세일(ACC)\t증액\t96,666원→120,000원')[0]; assert.deepEqual([x.ids, x.cand, x.why], [[], ['9행'], ['지면']]);
  // 번호를 적었는데 시트에 없으면 후보로만 보여 준다 · 금액은 번호로 보지 않는다
  const z = m('카카오 199999 골프 감액')[0]; assert.deepEqual([z.ids, z.cand, z.miss], [[], ['6행'], ['기획전 199999']]); assert.equal(one('카카오 골프 100000→150000 증액'), '6행');
  // 매체 전체 · 못 찾은 줄 · 사람이 고친 것
  const w = m('비즈보드 전체적으로 CPC가 올랐습니다\n다음 주 일정 공유 부탁드립니다'); assert.deepEqual([w[0].ids, w[0].wide.product, w[1].ids, w[1].wide], [[], ['비즈보드'], [], null]);
  assert.deepEqual(m('다음 주 일정 공유 부탁드립니다', { '다음 주 일정 공유 부탁드립니다': '11행' })[0].ids, ['11행']); assert.deepEqual(m('5행 교체', { '5행 교체': '-' })[0].ids, []); assert.deepEqual(m(''), []);
  // 요약에 찾은 행을 알려 주고, 답의 ids 를 읽는다 (없는 행은 버림)
  assert.match(A.prompt(T, { agency: '카카오 골프 감액 요청' }), /C1\|6행\|-\|카카오 골프 감액 요청/); assert.deepEqual(ans(T, { rows: [], agency: [{ ids: ['k04', '99행'], comment: 'a', reply: 'b' }] }).agency[0].ids, ['6행']);
});

test('조정안 행은 예산시트 순서 그대로 · 막은 이유마다 맞출 대상을 알려 준다', () => {
  const T = build(), ln = T.scope.map(r => r.line); assert.deepEqual(ln, [...ln].sort((a, b) => a - b));
  // e영업 총액을 넘기면 막고, 그 묶음에 맞추면 풀린다
  const c = T.caps.find(x => x.total > 0 && x.rows.some(r => r.state === 'run')), r = c.rows.find(x => x.state === 'run'), st = { [r.id]: { s: 'ok', v: c.total * 2 } }, ck = A.check(T, null, st);
  const i = ck.errFit.indexOf(c.key); assert.ok(i >= 0); assert.match(ck.errors[i], /남은 총예산보다/);
  const v = A.rebalance(T, null, st, c.key); for (const [id, n] of Object.entries(v)) st[id] = { s: 'ok', v: n }; assert.ok(!A.check(T, null, st).errFit.includes(c.key));
});

test('대행사 코멘트: 묶어 쓴 이름은 여러 행에 붙는다', () => {
  const rows = [['네이버', '스마트채널', '봄잡화위크', 'ACC(ADID)'], ['네이버', '스마트채널', '봄잡화위크', 'ACC(관심사)'], ['네이버', '스마트채널', '골프연합전', '브랜드골프(ADID)'], ['네이버', '스마트채널', '가을여성페스타', '여성의류(ADID)_2'], ['네이버', '스마트채널', '봄ACC봉봉', '컨템(ADID)'],
    ['네이버', '홈피드', '골프연합전', '브랜드골프(ADID)'], ['카카오', '비즈보드', '봄잡화위크', 'ACC(ADID)'], ['카카오', '비즈보드', '패밀리세일(여성)', '브랜드여성(ADID)'], ['카카오', '비즈보드', '패밀리세일(ACC)', '브랜드ACC(ADID)'], ['카카오', '비즈보드', '닥터세일', '닥터(ADID)']];
  const T = { scope: rows.map(([media, product, sub, grp], i) => ({ id: 'R' + i, media, product, src: '거래액확대', sub, name: sub, grp, pno: String(900001 + rows.findIndex(r => r[2].replace(/\(.*/, '') === sub.replace(/\(.*/, ''))), gid: '' })) }, one = (t, m) => A.matchAgency(T, t, m).at(-1), ids = t => one(t).ids.join();
  const s = 'ㄴ 스마트채널_ACC/골프/여성(ADID) - 단가 부담 및 결제 연결 약세. 인접 카테고리 브랜드 ADID 추가> 닥터 추가';
  assert.equal(ids(s), 'R0,R2,R3'); assert.equal(ids('■ 카카오 비즈보드\n' + s), 'R0,R2,R3'); assert.deepEqual(one(s).miss, []);
  const a = one('스마트채널 ACC, 골프 증액 제안'); assert.deepEqual([a.ids, a.cand, a.broad], [['R2'], ['R0', 'R1'], ['ADID/관심사']]); assert.equal(ids('스마트채널_ACC(관심사)/골프(ADID): 유지'), 'R1,R2'); assert.equal(ids('비즈보드_ACC/스마트채널_골프 - 소재 교체'), 'R2,R6');
  assert.equal(ids('비즈보드 패밀리세일 여성/ACC 증액'), 'R7,R8'); assert.equal(ids('스마트채널/홈피드 골프 증액'), 'R2,R5');
  const k = one('스마트채널_골프/여성/키즈(ADID) - 증액'); assert.deepEqual([k.ids, k.miss], [['R2', 'R3'], ['키즈(ADID)']]);
  assert.deepEqual([one('골프 효율 우수 - 닥터 추가').ids, one('골프 효율 우수 - 닥터 추가').cand], [[], ['R2', 'R5']]); assert.equal(ids('비즈보드 - 닥터 감액'), 'R9');
  assert.equal(ids('스마트채널_여성(ADID) - 닥터 추가'), 'R3'); assert.equal(ids('비즈보드 여성 그룹 감액'), 'R7'); assert.equal(ids('연휴 심사 일정 공유'), '');
  // 제목으로 묶어 쓰면 아래 줄도 모두에 붙는다 · 직접 여러 행
  assert.equal(ids('스마트채널_ACC/골프(ADID)\nㄴ 소재 교체 예정'), 'R0,R2'); assert.equal(one('소재 교체', { '소재 교체': 'R5,R2' }).ids.join(), 'R2,R5');
});

test('대행사 코멘트: Claude가 고른 행으로 바꾼다', () => {
  const T = build(), t = '비즈보드 골프 감액 요청\n골프는 효율이 낮아 OFF 제안\n심사 일정 공유', cm = A.matchAgency(T, t), list = [{ comment: 'x', reply: 'r', lines: [2], ids: ['12행'] }, { comment: '심사 일정', reply: 'q', lines: [3], ids: [] }];
  const o = A.answerAgency(cm, list, true); assert.deepEqual(o.list.map(x => [x.ids.join(), x.cand.length, !!x.claude]), [['6행', 0, false], ['12행', 0, true], ['', 0, true]]); assert.equal(o.rest.length, 0);
  assert.equal(A.answerAgency(cm, list, false).list[1].claude, undefined);      // 코멘트가 바뀌었으면 줄 번호를 믿지 않는다
  assert.equal(A.answerAgency(A.matchAgency(T, t, { '골프는 효율이 낮아 OFF 제안': '6행' }), list, true).list[1].ids.join(), '6행');
  assert.deepEqual(A.answerAgency(cm, [{ comment: '골프 효율이 낮아 OFF', reply: '', ids: ['6행'] }], false).list[1].ids, ['6행']);      // 줄 번호가 없던 예전 답
});

test('e영업 정산 차감 행은 쓴 돈에서 빼지 않는다', () => {
  const base = build(), w = F.raw(), i = w.f.d.findIndex((d, j) => d === w.dates.indexOf('2026-12-18') && /e영업/i.test(w.dims.src[w.f.src[j]]) && w.f.cost[j] > 0), add = (cost, rest) => { for (const k in w.f) w.f[k].push(k in { imp: 1, clk: 1, uv: 1, join: 1, npay: 1, tpay: 1, nrev: 1, trev: 1, fp: 1 } ? rest : k === 'cost' ? cost : w.f[k][i]); w.n++; };
  assert.ok(i >= 0); add(-500000, 0); const T = build({ X: A.indexRaw(C.prepare(w)) });
  assert.deepEqual(T.scope.map(r => r.t7.cost), base.scope.map(r => r.t7.cost)); assert.deepEqual([T.X.back.n, T.X.back.cost], [1, 500000]); assert.ok(!T.alerts.some(a => /정산 차감/.test(a.title))); assert.equal(w.f.cost.at(-1), -500000);
  assert.match(A.prompt(T), /정산 차감/); assert.ok(!/정산 차감/.test(A.prompt(base)));
});

test('요약: ROAS 기준 · 규칙 순서 · 소재별 가입', () => {
  const p = A.prompt(build()); assert.match(p, /총결제ROAS7일/); assert.match(p, /## 판단 원칙\n- 실적은 금주 누적/); assert.match(p, /id\|소재\|광고비\|총결제ROAS\|CTR\|가입\|가입CPA\|첫구매\|집행일수/);
});

test('당일 표에 광고비 열이 없으면 추정만 하고, 예전에 적어 둔 매체 광고비는 쓰지 않는다', () => {
  const text = 'AF코드\t지표_순결제거래액\nAF0\t55,000', d = { date: '2026-12-22', hour: 14, text }, a = build({ ...MONTH, today: d }), b = build({ ...MONTH, today: { ...d, spend: { 카카오: 200000 } } });
  assert.match(A.prompt(a), /카카오: 당일 광고비를 받지 못했다/); assert.equal(A.prompt(b), A.prompt(a));
  assert.equal(A.forecast(b, r => r.cur).find(x => x.name === '카카오').sofar.cost, null);
});

test('ROAS는 총결제 기준: 로우 · 월 목표 · 당일 순결제 거래액을 같은 기준으로 맞춘다', () => {
  const w = F.raw(); w.f.trev = w.f.nrev.map(v => v * 1.5); const X = () => A.indexRaw(C.prepare(w)), base = build(MONTH), T = build({ ...MONTH, X: X() }), k = t => row(t, '3행');
  assert.ok(Math.abs(k(T).k7.roas - k(base).k7.roas * 1.5) < 1e-6 && Math.abs(k(T).k7.nroas - k(base).k7.roas) < 1e-6); assert.ok(Math.abs(k(T).rev - k(base).rev * 1.5) < 1e-6);
  assert.ok(Math.abs(T.goal.roas - 15000 / 23) < 1e-6 && Math.abs(T.months.포탈.targetRev - 105000000) < 1);      // 파일 목표 (7천만 + 3천만) ÷ (1,400만 + 900만) × 1.5
  assert.deepEqual(T.scope.map(r => r.ref), base.scope.map(r => r.ref));      // 기준만 바뀌고 참고안의 판단은 그대로
  const N = build({ ...MONTH, X: X(), today: today() }); assert.equal(N.now.est, true); assert.ok(Math.abs(k(N).now.trev - 150000) < 1);
  const G = build({ ...MONTH, X: X(), today: today(NOW.map((r, i) => (i ? r : r.map(c => (c === '순결제거래액' ? '총결제거래액' : c))))) }); assert.equal(G.now.est, false); assert.ok(Math.abs(k(G).now.trev - 100000) < 1);
  assert.ok(!/목표 ROAS/.test(A.prompt(T))); assert.ok(!/NaN|undefined/.test(A.prompt(N)));
});

test('꺼진 그룹에서 소진: 끈 날은 넘어가고 다음 날에도 쓰면 알린다', () => {
  const X2 = A.indexRaw(C.prepare(F.raw('2026-12-01', '2026-12-22'))), al = (set, st = 'OFF', x = X2, apply = '2026-12-23') => A.build(A.parseSheet(F.sheet(F.ROWS.map(r => (r && r[6] === '2002' ? [...r.slice(0, 8), st, set] : r))), apply), x, { apply, budget: {} }).alerts.filter(a => a.title === '꺼진 그룹에서 소진' && a.text.startsWith('12행')).map(a => a.text);
  assert.deepEqual(al(['50,000', 'OFF']), []); assert.deepEqual(al(['50,000', '50,000', 'OFF']), []);
  assert.match(al(['OFF']).join(), /12\/21\(월\)부터 OFF인데 12\/22\(화\) 50,000원/);
  assert.deepEqual(al(['OFF'], 'OFF', X(), '2026-12-22'), []);                       // 월요일 실적만 있으면 언제 껐는지 몰라 하루 기다린다
  assert.match(al(['50,000']).join(), /끈 날은 모름/); assert.deepEqual(al(['OFF', '50,000'], '집행중'), []);
});
test('시트에 없는 집행: 매체 · 캠페인 · 하위캠페인 · AF코드별로 나눠 보여 준다', () => {
  const w = F.raw(); w.dims.af = w.dims.afn.map((_, i) => 'AF' + i); w.f.af = w.f.afn.slice();
  const T = build({ X: A.indexRaw(C.prepare(w)) }), x = T.linked.extra.find(e => e.pno === '900088');
  assert.deepEqual(x.list, [{ md: '페이스북', pr: '전환', camp: '캠페인', sub: '다른행사', af: 'AF' + w.dims.afn.indexOf('다른행사_이미지'), afn: '다른행사_이미지', cost: 30000, last: C.dnum('2026-12-21') }]);
  const o = T.linked.other.find(e => /유튜브/.test(e.name)); assert.equal(o.cost, 20000 * 21); assert.deepEqual(o.list.map(z => [z.md, z.sub, z.cost, z.last]), [['유튜브', '브랜딩', 420000, C.dnum('2026-12-21')]]);
  for (const e of T.linked.extra) assert.equal(e.list.reduce((a, o) => a + o.cost, 0), e.cost);
  assert.equal(build().linked.extra.find(e => e.pno === '900088').list[0].af, '');      // AF코드가 없는 백업
});

test('Claude 답: 모든 그룹을 받고 유지 · 어긋난 금액 · 빠진 그룹을 가려낸다', () => {
  const T = build(), p = A.prompt(T); assert.match(p, /그룹별 현황의 모든 그룹\(11개\)/); assert.match(p, /"action":"유지"/); assert.ok(!/바꾸는 그룹만/.test(p));
  const g = T.scope.filter(r => r.state === 'run' || r.state === 'off'), all = g.map(r => ({ id: r.id, action: '유지', budget: r.cur, reason: '유지' }));
  const a = ans(T, { rows: all.map(x => (x.id === '5행' ? { ...x, action: '증액', budget: 130000 } : x.id === '8행' ? { ...x, budget: 93000 } : x.id === '6행' ? { ...x, action: 'OFF', budget: 0 } : x)) });
  assert.deepEqual(a.warn, []); assert.equal(a.rows.size, g.length); assert.equal(a.rows.get('8행').budget, 93333); assert.equal(a.rows.get('13행').action, '유지');
  assert.deepEqual([...a.rows.values()].filter(x => x.action !== '유지').map(x => [x.id, x.action]), [['5행', '증액'], ['6행', 'OFF']]);
  assert.deepEqual(A.check(T, ans(T, { rows: all }), okAll(ans(T, { rows: all }))).val, A.check(T, null, {}).val);
  const b = ans(T, { rows: [{ id: '5행', action: '유지', budget: 150000 }] }); assert.match(b.warn[0], /5행: 답에는 '유지'/); assert.match(b.warn[1], /빠진 그룹 10개/); assert.equal(b.rows.get('5행').budget, 150000);
  { const w = ans(T, { rows: [{ id: '5행', budget: 150000 }] }).warn; assert.equal(w.length, 1); assert.match(w[0], /빠진 그룹 10개.*예전 형식/); }      // 바꾸는 그룹만 적은 답도 빈 행의 이유를 알린다
});

test('날짜별 조정 금액: 그날만 다르게 정하면 시트 열 · 합계 · 총예산에 그대로 들어간다', () => {
  const o = { ...MONTH, to: '2026-12-27' }, T = build(o), one = (t, id, i) => A.sheetColumn(T, t, false).split('\n')[i].split('\t');
  const ck = A.check(T, null, { '5행': { s: 'ok', d: { '2026-12-26': 40000 } } }); assert.deepEqual(one(ck, '5행', 2), ['100000', '100000', '100000', '100000', '40000', '100000']);
  assert.equal(ck.val.get('5행'), 90000); assert.deepEqual([...ck.chg], ['5행']);
  const b = A.check(T, null, { '5행': { s: 'ok', v: 120000, d: { '2026-12-27': 0 } } }); assert.deepEqual(one(b, '5행', 2), ['120000', '120000', '120000', '120000', '120000', 'OFF']); assert.equal(A.logItems(T, null, { '5행': { s: 'ok', v: 120000 } }, b)[0].what, '12/22(화)~12/26(토) 100,000 → 120,000, 12/27(일) 100,000 → OFF');
  const cap = t => t.caps.find(x => x.c.pno === '900003').done, z = A.check(T, null, {}); assert.equal(cap(A.check(T, null, { '8행': { s: 'ok', d: { '2026-12-23': 50000 } } })), cap(z) - 93333 + 50000);
  assert.match(A.check(T, null, { '5행': { s: 'ok', d: { '2026-12-26': 1000 } } }).errors.join(), /최소/);
  const a = ans(T, { rows: [{ id: '5행', action: '증액', budget: 100000, days: { '2026-12-26': 150000, 일: 150000, '2026-12-30': 1 }, reason: 'r' }] }); assert.deepEqual(a.rows.get('5행').days, { '2026-12-26': 150000, '2026-12-27': 150000 }); assert.equal(a.rows.get('5행').action, '증액');
  assert.deepEqual(one(A.check(T, a, {}), '5행', 2).slice(3), ['100000', '150000', '150000']); assert.equal(A.check(T, a, { '5행': { s: 'ok', v: 100000 } }).chg.size, 0);
  assert.match(A.prompt(T), /"days":\{"2026-12-27"/); assert.ok(!/"days"/.test(A.prompt(build(MONTH))));
});
test('이번 주 예상 ROAS = (이번 주 로우 + 당일 실적) ÷ 광고비, 순결제는 65%', () => {
  const text = '매체명\t상품명\t비용출처\t기획전 번호\tAF코드이름\t총결제거래액\t총결제고객수\n카카오\t모먼트\t거래액확대\t900001\t가을여성(ADID)\t200,000\t3', T = build({ today: { date: '2026-12-22', hour: 12, text } }), k = T.scope.find(r => r.id === '3행'), w = A.weekRoas(T, [k]);
  assert.equal(k.now.tpay, 3); assert.equal(w.cost, 48000 + 16895); assert.equal(w.trev, 288000 + 200000); assert.ok(Math.abs(w.net - w.roas * 0.65) < 1e-9);
  assert.equal(A.weekRoas(build(), [build().scope.find(r => r.id === '3행')]).roas, 600);
});

test('당일 파일: 주문고객수 = 총결제고객수, 거래액 = 총결제, 가입은 -, 못 찾은 열은 파일의 열 이름과 함께 알린다', () => {
  const s = F.raw(), codes = F.RAW.map((_, i) => 'AF' + i); s.dims.af = codes; s.f.af = s.f.d.map((_, i) => i % codes.length); const X = A.indexRaw(C.prepare(s));
  const go = (h, l = 'AF0,이름,"1,234","5,055,000",3,"1,000","1,002","2,000"') => build({ ...MONTH, X, today: { date: '2026-12-22', hour: 10, text: h + '\n' + l } });
  const T = go(' AF코드 ,AF코드명, 주문고객수 ,거래액 ,신규고객수,신규거래액, 첫구매고객수,첫구매거래액'), n = row(T, '3행').now;
  assert.deepEqual([T.nowErr, T.now.miss, T.now.est, n.tpay, n.trev, n.fp], ['', '', false, 1234, 5055000, 1002]);
  assert.match(A.prompt(T), /id\|총결제거래액\|총결제고객수\|가입\|첫구매\n3행\|5,055,000\|1,234\|-\|1,002/);
  const m = go('AF코드,AF코드명,고객,거래액,신규고객수,신규거래액,첫구매고객수,첫구매거래액').now.miss; assert.match(m, /총결제고객수\(주문고객수\) 열을 찾지 못했습니다.*AF코드, AF코드명, 고객, 거래액/); assert.ok(!/가입/.test(m));
  assert.match(go('AF코드,AF코드명,주문고객수,금액합').nowErr, /거래액 열이 없습니다.*주문고객수, 금액합/); assert.match(go('코드,이름,고객').nowErr, /제목 줄.*코드, 이름, 고객|제목 줄.*AF0/);
});
test('일자별 실적: 기간 합과 같고 이른 날부터', () => {
  const T = build(), r = row(T, '5행'), l = A.daily(T, r.idx, 'd7'), z = A.sums(T, r.idx, 'd7');
  assert.ok(l.length > 1 && l[0].n < l[1].n); for (const k of ['cost', 'trev', 'imp']) assert.equal(l.reduce((a, x) => a + x.o[k], 0), z[k]);
});

test('답 읽기: 나뉜 JSON을 합치고, id · 금액 표기가 달라도 읽고, 빠진 그룹을 알려 준다', () => {
  const T = build(), j = o => '```json\n' + JSON.stringify(o) + '\n```', p = t => A.parseAnswer(T, t);
  const a = p(j({ summary: 's', rows: [{ id: '3행', action: '유지', budget: '현재 금액' }, { id: 'K2', action: 'OFF' }], ideas: [{ title: 'x' }] }) + '이어서' + j({ rows: [{ id: '5행 가을여성', action: '증액', budget: 130000 }], ideas: [{ title: 'y' }] }));
  assert.deepEqual([...a.rows.values()].map(x => [x.id, x.action, x.budget]), [['3행', '유지', 50000], ['4행', 'OFF', 0], ['5행', '증액', 130000]]); assert.equal(a.summary, 's'); assert.equal(a.ideas.length, 2);
  assert.ok(a.lost.includes('6행') && !a.lost.includes('7행')); assert.match(a.warn.join(), /답에 빠진 그룹/); assert.match(A.askLost(T, a.lost), /6행\|카카오 비즈보드/);
  const b = p(j({ rows: [{ id: '3행', budget: 60000 }, { id: '5행', budget: 1 }], ideas: [{ title: 'x' }] }) + j({ rows: [{ id: '5행', budget: 120000 }], ideas: [{ title: 'x2' }] })); assert.equal(b.rows.get('3행').budget, 60000); assert.equal(b.rows.get('5행').budget, 120000); assert.equal(b.ideas.length, 1);
});

test('시간대 소진 비중: 적힌 시각은 그대로, 사이와 바깥은 이어서', () => {
  assert.deepEqual([12, 13, 14, 15, 16, 17, 18].map(h => +(A.shareAt(h) * 100).toFixed(2)), [33.79, 39.97, 45.89, 51.9, 57.95, 63.87, 69.17]);
  assert.equal(A.shareAt(0), 0); assert.equal(A.shareAt(24), 1); assert.ok(Math.abs(A.shareAt(6) - 0.16895) < 1e-9); assert.ok(A.shareAt(21) > 0.6917 && A.shareAt(21) < 1);
});
test('그룹별 현황: 금주 지표와 판정ROAS, 근거로도 쓸 수 있다', () => {
  const text = '매체명\t상품명\t비용출처\t기획전 번호\tAF코드이름\t총결제거래액\n카카오\t모먼트\t거래액확대\t900001\t가을여성(ADID)\t200,000', T = build({ today: { date: '2026-12-22', hour: 12, text } }), k = row(T, '3행');
  assert.ok(Math.abs(k.judge - (288000 + 200000) / (48000 + 50000 * 0.3379) * 100) < 1e-6); assert.equal(row(build(), '3행').judge, 600);
  const p = A.prompt(T), h = p.split('\n').find(l => l.startsWith('id|매체상품|비용출처|기획전|이름|그룹|상태')).split('|'), v = p.split('\n').find(l => l.startsWith('3행|카카오 디스플레이|') && l.split('|').length === h.length).split('|'), at = n => v[h.indexOf(n)];
  assert.deepEqual(['금주광고비', '금주총결제ROAS', '금주총결제고객수', '금주가입', '금주첫구매', '판정ROAS'].map(at), ['48000', '600', '6', '1', '1', '752']);
  assert.equal(ans(T, { rows: [{ id: '3행', budget: 50000, evidence: [{ metric: '금주 광고비', value: 48000 }, { metric: '판정ROAS', value: 752 }] }] }).rows.get('3행').ev.every(e => e.ok), true);
  assert.match(p, /\n전체 합산\|/); assert.match(p, /12시 33\.79%/);
});
test('설정을 바꾼 날은 소진율을 계산하지 않는다', () => {
  const X2 = A.indexRaw(C.prepare(F.raw('2026-12-01', '2026-12-22'))), sheet = F.sheet(F.ROWS.map(r => (r && r[6] === '1001' ? [...r.slice(0, 9), ['50,000', '80,000']] : r))), T = A.build(A.parseSheet(sheet, '2026-12-23'), X2, { apply: '2026-12-23', budget: {} });
  const k = row(T, '3행'); assert.equal(k.burn, null); assert.ok(k.burnX && !k.sig.includes('소진 부족')); assert.ok(row(T, '5행').burn > 0);
  assert.match(A.prompt(T), /\n3행\|카카오 디스플레이\|.*\|판단 제외\|/);
  const L = build({ logs: [{ date: '2026-12-21', items: [{ key: row(build(), '5행').key, status: 'ok' }] }] }); assert.ok(row(L, '5행').burnX); assert.ok(!row(L, '6행').burnX);
});
test('총예산: 예전에 저장한 보상 청구액과 여러 주 합산 한도는 쓰지 않는다', () => {
  const key = 'e영업|900003', cap = capx => build({ capx }).caps.find(c => c.key === key);
  const a = cap({ claim: { [`2026-12-21|${key}`]: 50000, [`2026-12-14|${key}`]: 7000 } }); assert.deepEqual([a.total, a.spent, a.rest], [970000, 180000, 790000]);
  const per = { [key]: { from: '2026-12-14', to: '2026-12-27', total: 3000000 } }; assert.equal(cap({ per }).total, 970000);
  const p = A.prompt(build({ capx: { per } })); assert.doesNotMatch(p, /주별 한도는 없다/); assert.match(p, /쓴 돈\|남은 돈/);
});
test('톡채널검색 첫구매: 이달 쓴 돈과 하루 한도에 넣는다', () => {
  const o = { budget: {}, target: { spend: 14000000, rev: 70000000 } }, base = build(o), w = F.raw(); w.dims.pr.push('톡채널검색'); const pr = w.dims.pr.length - 1, md = w.dims.md.indexOf('카카오'), src = w.dims.src.indexOf('신규고객확대');
  w.dates.forEach((_, d) => { const i = w.f.d.indexOf(d); for (const k in w.f) w.f[k].push(k === 'd' ? d : k === 'pr' ? pr : k === 'md' ? md : k === 'src' ? src : k === 'cost' ? 20000 : w.f[k][i]); w.n++; });
  const T = build({ ...o, X: A.indexRaw(C.prepare(w)) });
  assert.equal(T.month.spent, base.month.spent + 20000 * 21); assert.equal(T.chs.day, 20000); assert.ok(!T.linked.other.some(x => /톡채널/.test(x.name)));
  assert.ok(Math.abs(T.limitOf('카카오').avail - (base.limitOf('카카오').avail - 20000 * 21 / 10 - 20000)) <= 1);
  assert.match(A.prompt(T), /톡채널검색 첫구매 지출은 이번 달 쓴 돈\(420,000원\)/); assert.ok(!/NaN|undefined|Infinity/.test(A.prompt(T)));
});
test('브랜드비용도 답의 금액으로 조정하고, 시트에 없는 지출은 요약에 적는다', () => {
  const s = F.sheet(F.ROWS.map(r => (r && r[6] === '1007' ? [r[0], '브랜드비용', ...r.slice(2)] : r))), T = build({}, s), a = ans(T, { rows: [{ id: '9행', action: '감액', budget: 50000 }] });
  assert.equal(a.rows.get('9행').budget, 50000); assert.equal(a.rows.get('9행').action, '감액'); assert.doesNotMatch(A.prompt(T), /설정 유지|조정하지 않는다/);
  assert.match(A.prompt(T), /시트에 행이 없거나 OFF인데 지출이 있는 집행/); assert.match(A.prompt(T), /다른행사\|12\/21\(월\) 30,000원\|시트에 행이 없음/);
});

test('대행사 의견: 기획전 · 지면 · ADID/관심사가 모두 맞는 행에만 붙인다', () => {
  const T = build(), m = t => A.matchAgency(T, t), last = t => { const x = m(t).at(-1); return [x.ids.join(), x.cand.join(), x.broad.join()]; };
  assert.deepEqual(last('900001 모먼트 ADID 증액 요청'), ['3행', '', '']); assert.deepEqual(last('900001 디스플레이 관심사 감액 요청'), ['4행', '', '']);
  assert.deepEqual(last('900001 모먼트 증액 요청'), ['', '3행,4행', 'ADID/관심사/E']); assert.deepEqual(last('900001 ADID 증액 요청')[0], '');
  assert.equal(last('900001 비즈보드 관심사 증액 요청')[0], '');      // 관심사 그룹이 없는 지면
  assert.deepEqual(last('900001 가을여성\nㄴ 모먼트 관심사 감액 요청'), ['4행', '', '']);      // 제목에서 못 좁힌 것을 아래 줄에서 좁힌다
  // Claude 가 어긋나는 행을 고르면 붙이지 않고 후보로 둔다
  const cm = m('900001 비즈보드 ADID 증액 요청'), go = ids => A.answerAgency(cm, [{ comment: 'x', reply: 'r', lines: [1], ids }], true).list[0];
  assert.deepEqual([go(['5행']).ids, go(['5행']).claude], [['5행'], true]); assert.deepEqual([go(['6행']).ids, go(['6행']).cand], [['5행'], ['6행']]);
  assert.match(A.prompt(T, { agency: '900001 모먼트 증액' }), /모두 맞는 행에만 연결한다/);
});
test('시트에 행이 없는 지출은 날짜마다 금액을 적는다', () => {
  const T = A.build(A.parseSheet(F.sheet(), '2026-12-23'), A.indexRaw(C.prepare(F.raw('2026-12-01', '2026-12-22'))), { apply: '2026-12-23', budget: {} });
  assert.match(T.alerts.flatMap(a => a.list).join(), /다른행사 .*: 12\/21\(월\) 30,000원, 12\/22\(화\) 30,000원/); assert.match(T.alerts.find(a => a.title === '꺼진 그룹에서 소진').text, /^13행 .*12\/22\(화\) 30,000원 소진/);
});

test('예산시트 양식 표와 하루치 열: 적용 기간의 세팅 칸만 바뀐다', () => {
  const T = build({ apply: '2026-12-23', to: '2026-12-27' }), ck = A.check(T, null, { '5행': { s: 'ok', v: 130000, d: { '2026-12-26': 90000 } }, '6행': { s: 'ok', v: 0 } }), t = A.sheetTable(T, ck), src = [T.sheet.head, ...T.sheet.body];
  assert.equal(t.length, src.length); const set = new Set(T.sheet.setCols.slice(2)), all = A.sheetColumn(T, ck, false).split('\n').map(l => l.split('\t'));
  t.forEach((r, i) => r.forEach((v, j) => { if (!i || !set.has(j)) assert.equal(v, (src[i][j] || '').replace(/(\d),(?=\d{3})/g, '$1')); else assert.equal(v, all[i - 1][[...set].indexOf(j)]); }));
  T.sheet.days.slice(2).forEach((n, j) => assert.deepEqual(A.dayColumn(T, ck, n).split('\n'), all.map(l => l[j])));
  assert.equal(A.dayColumn(T, ck, C.dnum('2026-12-26')).split('\n')[2], '90000'); assert.equal(A.dayColumn(T, ck, C.dnum('2026-12-24')).split('\n')[3], 'OFF'); assert.ok(!t.flat().includes('담당자A'));
});

test('총예산을 이미 다 쓴 기획전도 모두 끄면 더는 막지 않는다', () => {
  const T = build({}, F.sheet(F.ROWS.map(r => (r && r[7] === '900003' && r[6] !== '2003' ? ['50,000', ...r.slice(1)] : r && r[7] === '900003' ? ['', ...r.slice(1)] : r)))), c = T.caps.find(x => x.key === 'e영업|900003'); assert.ok(c.rest < 0);
  const v = A.rebalance(T, null, {}, c.key), st = {}; for (const k in v) st[k] = { s: 'ok', v: v[k] }; assert.ok(Object.values(v).every(n => n === 0));
  assert.match(A.check(T, null, {}).errors.join(), /900003/); assert.deepEqual(A.check(T, null, st).errors, []);
});

// ── 요일별 배분 ─────────────────────────────────────────────────────
const WEEK = { apply: '2026-12-22', to: '2026-12-27' }, wk = o => { const T = build({ ...WEEK, ...o }); T.W.w = A.WEIGHTS; return T; }, on = (ck, id) => ck.days.get(id).slice(1);
const pad7 = v => Array(7).fill(v), swap = f => F.sheet(F.ROWS.map(r => (r ? f([...r]) : r)));
test('요일별 배분: 하루 평균 × 일수를 지키고 1만원 단위 · 최소 금액을 지킨다', () => {
  const w = m => A.WEIGHTS[m].slice(1);
  assert.deepEqual(A.splitAvg(150000, w('카카오')), [140000, 160000, 150000, 140000, 140000, 170000]);
  assert.deepEqual(A.splitAvg(40000, w('네이버')), [40000, 40000, 30000, 40000, 40000, 50000]);
  assert.deepEqual(A.splitAvg(50000, w('인스타그램')), [40000, 40000, 50000, 60000, 50000, 60000]);
  assert.deepEqual(A.splitTotal(500500, w('네이버')), [80000, 80000, 70000, 80000, 90000, 100000]); assert.deepEqual(A.splitTotal(45000, w('네이버')), [7000, 7000, 7000, 7000, 8000, 9000]);
  assert.deepEqual(A.splitTotal(500, w('네이버')), [0, 0, 0, 0, 0, 0]); assert.deepEqual(A.splitAvg(30000, w('네이버')), Array(6).fill(30000));
  assert.equal(A.splitEvent(100000, { a: 1 }, 150000), null); assert.deepEqual(A.splitEvent(350000, { a: 10, b: 30 }, 150000), { a: 50000, b: 150000 });
  assert.equal(A.expectToday(100000, 200000, 0.25), 175000);
});
test('요일 가중치: 다 찬 주만 쓰고 빈 요일이 있으면 기본값', () => {
  const S = C.dnum('2026-12-23'), l = Array.from({ length: 30 }, (_, i) => ({ n: S - 1 - i, media: '카카오', cost: 100, rev: C.dow(S - 1 - i) === 0 ? 400 : 100 })), z = A.weightsOf(l, S, S - 1, S - 30);
  assert.deepEqual([C.iso(z.from), C.iso(z.to)], ['2026-11-23', '2026-12-20']); assert.ok(Math.abs(z.w.카카오[6] - 25) < 1e-9 && Math.abs(z.w.카카오[0] - 12.5) < 1e-9); assert.equal(z.w.네이버, A.WEIGHTS.네이버);
  assert.equal(A.weightsOf(l.filter(r => C.dow(r.n) !== 3), S).w.카카오, A.WEIGHTS.카카오);
});
test('Claude 답: 거래액확대만 요일별로 나누고 신규 · 최소 금액 · 실적 없는 행 · days 는 그대로 둔다', () => {
  const T = wk({}), a = ans(T, { rows: [{ id: '5행', budget: 150000 }, { id: '6행', budget: 30000 }, { id: '4행', budget: 80000 }, { id: '11행', budget: 100000, days: { '2026-12-24': 40000 } }, { id: '12행', budget: 0 }] }), ck = A.check(T, a, {});
  assert.deepEqual(on(ck, '5행'), [140000, 160000, 150000, 140000, 140000, 170000]); assert.deepEqual(on(ck, '6행'), Array(6).fill(30000)); assert.deepEqual(on(ck, '4행'), Array(6).fill(80000));
  assert.deepEqual(on(ck, '11행'), [100000, 100000, 40000, 100000, 100000, 100000]); assert.deepEqual(on(ck, '12행'), Array(6).fill(0)); assert.equal(ck.mean.get('5행'), 150000);
  assert.deepEqual(on(ck, '3행'), Array(6).fill(50000));      // 답에 없는 행은 시트 그대로
  row(T, '5행').hasData = false; assert.deepEqual(on(A.check(T, a, {}), '5행'), Array(6).fill(150000));
  // 날짜 칸을 고치면 나머지는 굳고, 하루 평균을 고치면 다시 나눈다
  const d = { ...A.freeze(T, ck, '5행'), '2026-12-25': 90000 }; assert.deepEqual(on(A.check(T, a, { '5행': { s: 'ok', d } }), '5행'), [140000, 160000, 150000, 90000, 140000, 170000]);
});
test('총액 고정: 새 지면 몫을 먼저 빼고 남은 돈을 Claude 금액 비율 · 요일별로 나눈다', () => {
  const T = wk({ X: X() }), text = swap(r => (r[7] === '900003' ? [...r.slice(0, 8), '집행중', pad7('60,000')] : r)), T2 = build(WEEK, text); T2.W.w = A.WEIGHTS;
  const c = T2.caps.find(x => x.pno === '900003'), a = ans(T2, { rows: [{ id: '8행', budget: 60000 }, { id: '9행', budget: 30000 }, { id: '13행', budget: 0 }], ideas: [{ title: 't', src: 'e영업', pno: '900003', product: '비즈보드', budget: 30000 }] }), ck = A.check(T2, a, { i0: { s: 'ok' } }), s = id => on(ck, id).reduce((x, y) => x + y, 0);
  assert.equal(c.rest, 790000); assert.ok(s('8행') + s('9행') + 180000 <= 790000 && s('8행') + s('9행') + 180000 > 770000); assert.ok(Math.abs(s('8행') - 2 * s('9행')) <= 20000); assert.ok(on(ck, '8행')[5] > on(ck, '8행')[4]); assert.deepEqual(ck.errors, []);
  assert.equal(row(T, '8행').dated, true);      // 종료일이 정해진 행은 적힌 금액 그대로
  assert.deepEqual(on(A.check(T, ans(T, { rows: [{ id: '8행', budget: 93333 }] }), {}), '8행'), [93333, 93333, 0, 0, 0, 0]);
});
test('한도는 기간 합계로 보고, 넘어도 복사를 막지 않는다', () => {
  const T = wk({}), p = T.limits.find(x => x.key === '카카오'), a = ans(T, { rows: [{ id: '5행', budget: Math.floor(p.avail / 1000) * 1000 - 200000 }] }), ck = A.check(T, a, {}), q = A.periodSum(T, ck, p, 14);
  assert.ok(q.days.some(x => x.v > p.avail)); assert.equal(ck.pools.카카오.over, false); assert.equal(q.limit, p.avail * 6); assert.ok(q.used <= q.limit); assert.equal(q.days.length, 6);
  assert.equal(Math.round(q.first), Math.round(300000 * 0.4589 + q.days[0].v * 0.5411));
  const b = A.check(T, a, { '6행': { s: 'ok', v: 900000 } }); assert.equal(b.pools.카카오.over, true); assert.match(b.errors[0], /기간 합계/); assert.ok(b.soft.has(0));
});
test('원칙 경고: 증액 누락 · OFF 누락 · 행 누락', () => {
  const T = wk({}); row(T, '5행').judge = 1200; row(T, '6행').judge = 150; row(T, '11행').judge = 120; row(T, '11행').lday = true;
  const w = A.check(T, ans(T, { rows: [{ id: '5행', budget: 100000 }, { id: '6행', budget: 50000 }, { id: '12행', budget: 120000 }] }), {}).warns.join('\n');
  assert.match(w, /증액 누락.*5행\(1200%\)/); assert.match(w, /OFF 누락.*6행\(150%\)/); assert.doesNotMatch(w, /OFF 누락.*11행/); assert.doesNotMatch(w, /증액 폭/); assert.match(w, /행 누락.*3행/);
  assert.doesNotMatch(A.check(T, null, {}).warns.join(), /누락/);
});
test('새로 시작한 그룹: 이틀째까지 누적 10만원 미만이면 OFF 누락으로 알리지 않는다', () => {
  const w = (days, cost) => { const T = wk({}), r = row(T, '6행'); r.judge = 0; r.all = { ...r.all, days, cost }; return A.check(T, ans(T, { rows: [{ id: '6행', budget: 50000 }] }), {}).warns.join('\n'); }, off = /OFF 누락.*6행/;
  assert.doesNotMatch(w(1, 99999), off); assert.match(w(1, 100000), off); assert.match(w(2, 50000), off);
  assert.match(A.prompt(build()), /이틀째까지는 OFF하지 않고 유지한다\.\n- 사흘째\(월요일 시작이면 수요일\)/);
});
test('나눠 붙여넣은 시트를 다시 읽으면 하루 평균으로 보고, 바뀐 설정이나 날짜별 금액으로 오해하지 않는다', () => {
  const r0 = F.raw(); r0.f.d.forEach((d, i) => { const k = A.WEIGHTS.카카오[(C.dow(C.dnum(r0.dates[d])) + 6) % 7]; r0.f.cost[i] *= k / 14; r0.f.trev[i] *= k * k / 196; });
  const x = () => A.indexRaw(C.prepare(r0)), T = build({ ...WEEK, X: x() }), ck = A.check(T, ans(T, { rows: [{ id: '5행', budget: 150000 }] }), {}), t = '\n' + A.sheetTable(T, ck).map(r => r.join('\t')).join('\n');      // 제목 줄을 원래 줄에 맞춘다
  assert.ok(new Set(on(ck, '5행')).size > 3); const T2 = build({ ...WEEK, X: x() }, t), r = row(T2, '5행');
  assert.deepEqual([r.shaped, r.dated, r.cur], [true, false, 150000]); assert.deepEqual(on(A.check(T2, ans(T2, { rows: [{ id: '5행', budget: 150000 }] }), {}), '5행'), on(ck, '5행')); assert.equal(build({ ...WEEK, apply: '2026-12-24', X: x() }, t).scope.find(q => q.id === '5행').chg.n, C.dnum('2026-12-22'));      // 실제로 바꾼 22일만 변경, 요일 배분으로 달라진 날은 아니다
});
test('날마다 금액을 적는 시트에서 빈 칸은 집행하지 않는 날', () => {
  const T = build({ apply: '2026-12-23', to: '2026-12-27' }, swap(r => (r[7] === '900009' ? r : r[0] ? r : [...r.slice(0, 9), pad7('50,000')]))), k = row(T, '7행'); assert.deepEqual(k.plan, [0, 0, 0, 50000, 0, 0, 0]);
  assert.match(T.alerts.find(a => a.title === '시트에 금액이 빈 날').list.join(), /7행 .*12\/25\(금\), 12\/26\(토\), 12\/27\(일\)/); assert.deepEqual(row(build(), '7행').plan.slice(3), [50000, 0, 0, 0]);
});
test('톡채널검색 첫구매는 매체 · 채널이 SNS로 적혀 있어도 한 번만 센다', () => {
  const r0 = F.raw(), n = r0.f.d.length, add = (k, v) => { r0.dims[k].push(v); return r0.dims[k].length - 1; }, md = add('md', '톡채널'), pr = add('pr', '톡채널검색'), afn = add('afn', '톡채널검색_첫구매');
  for (const k of Object.keys(r0.f)) r0.f[k].push(r0.f[k][0]); Object.assign(r0.f, {}); r0.f.md[n] = md; r0.f.pr[n] = pr; r0.f.afn[n] = afn; r0.f.ch[n] = 1; r0.f.cost[n] = 70000; r0.f.d[n] = r0.dates.length - 1; r0.n++;
  const x = A.indexRaw(C.prepare(r0)); assert.equal(x.chs.length, 1); assert.ok(![...x.sns.values()].flat().includes(n)); assert.ok(![...x.other.values()].flat().includes(n));
});
test('양식: 하루 평균 · 기간 합계 문구와 새 원칙', () => {
  const p = A.prompt(wk({})); for (const q of [/\*\*하루 평균 금액\*\*이다\. 요일별 배분은 프로그램이 계산한다/, /budget 합계는 하루 평균/, /증액 폭에 상한은 없다/, /합계를 한도에 맞추는 것이 먼저다/, /판정ROAS 200% 이상이면서 효율이 낮은 행은 감액한다/, /요일 효율 때문에 나누지는 않는다/, /ideas의 src에는 원래 비용출처/, /## 날짜별 금액이나 종료일이 정해진 행/]) assert.match(p, q);
  for (const q of [/매일 쓸 하루 금액/, /매출이 있는 행은 우선 감액/, /날짜마다 금액이 다를 때만/, /브랜드비용은 설정을 유지/]) assert.doesNotMatch(p, q);
});

// ── 적용 기간 기본값 · 월이 바뀌는 주 ─────────────────────────────
test('적용 마지막 날 기본값: 그날 하루, 그 주의 마지막 출근일이면 일요일까지(월이 바뀌어도)', () => {
  const f = d => C.iso(A.defaultTo(C.dnum(d)));
  for (const d of ['2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-17']) assert.equal(f(d), d);      // 월~목 · 일
  assert.equal(f('2027-01-15'), '2027-01-17'); assert.equal(f('2027-01-16'), '2027-01-17');
  assert.equal(f('2026-12-24'), '2026-12-27');      // 금요일이 공휴일 → 목~일
  assert.equal(f('2028-01-25'), '2028-01-30');      // 수~금이 연휴 → 화~일
  assert.equal(f('2026-09-23'), '2026-09-27');      // 목 · 금이 공휴일 → 수~일
  assert.equal(f('2030-09-10'), '2030-09-15'); assert.equal(f('2026-12-31'), '2027-01-03'); assert.equal(f('2027-01-01'), '2027-01-03');
  assert.equal(f('2027-05-04'), '2027-05-04');      // 주중 하루 휴일은 그날만
});
test('월이 바뀌는 주: 기간은 월말에서 끊고, 다음 달 날짜는 다음 달 목표로 계산한다', () => {
  const days = Array.from({ length: 7 }, (_, i) => { const n = C.dnum('2026-12-28') + i, [, m, d] = C.iso(n).split('-'); return `${+m}/${+d}`; });
  const text = F.sheet().split('\r\n').map((l, i) => { if (i !== 1) return l; const c = l.split('\t'); let k = 0; return c.map(v => (/12\/2[1-7]/.test(v) ? v.replace(/12\/2[1-7]/, () => days[k++ % 7]) : v)).join('\t'); }).join('\r\n');
  const x = A.indexRaw(C.prepare(F.raw('2026-12-01', '2026-12-27'))), mk = (apply, to, t, s) => A.build(A.parseSheet(text, apply), x, { apply, to, target: { spend: t }, targetSns: { spend: s } });
  const T = mk('2026-12-28', '2027-01-03', 31000000, 15500000), J = mk('2027-01-01', '2027-01-03', 62000000, 31000000), pot = q => q.limits.find(l => l.groups);
  assert.deepEqual([C.iso(T.to), T.span, C.iso(T.nextM)], ['2026-12-31', 4, '2027-01-01']); assert.deepEqual([C.iso(J.to), J.span, J.nextM], ['2027-01-03', 3, null]);
  assert.equal(T.months.포탈.even, 1000000); assert.equal(J.months.포탈.remain, 31); assert.equal(J.months.포탈.spent, 0); assert.equal(J.months.포탈.m, 1);
  // 5행(새행사)은 목요일부터 예정: 12월에는 12/31 하루치만, 1월에는 1/1~1/3 치만 뺀다
  const w = row(T, '7행'); assert.equal(w.state, 'wait'); assert.equal(T.months.포탈.hold, w.plan[3]); assert.equal(w.plan[4], 0);
  assert.equal(pot(T).avail, Math.floor((T.months.포탈.rest + T.months.SNS.rest) / 4 - T.months.포탈.chsDay));
  assert.match(A.prompt(T), /1\/1\(금\)부터는 다음 달 예산으로 따로 조정하므로 이번 답은 12\/31\(목\)까지만/); assert.doesNotMatch(A.prompt(J), /다음 달 예산으로/);
});
test('월이 바뀌는 기간을 한 번에: 한도 · Claude 금액 · 맞추기를 달마다 따로 본다', () => {
  const days = Array.from({ length: 7 }, (_, i) => { const [, m, d] = C.iso(C.dnum('2026-12-28') + i).split('-'); return `${+m}/${+d}`; });
  const text = F.sheet().split('\r\n').map((l, i) => { if (i !== 1) return l; let k = 0; return l.split('\t').map(v => (/12\/2[1-7]/.test(v) ? v.replace(/12\/2[1-7]/, () => days[k++ % 7]) : v)).join('\t'); }).join('\r\n');
  const x = A.indexRaw(C.prepare(F.raw('2026-12-01', '2026-12-27'))), mk = (apply, to, t, s, more) => A.build(A.parseSheet(text, '2026-12-30'), x, { apply, to, target: { spend: t }, targetSns: { spend: s }, ...more });
  const N = mk('2027-01-01', '2027-01-03', 12400000, 3100000, { from: '2026-12-30' }), T = mk('2026-12-30', '2027-01-03', 31000000, 15500000, { next: N }), D = mk('2026-12-30', '2026-12-31', 31000000, 15500000);
  const pot = q => q.limits.find(l => l.groups), [a, b] = T.segs, ka = a.key(pot(T)), kb = b.key(pot(N));
  assert.deepEqual([T.span, T.nextM, a.span, b.span, a.m, b.m], [5, null, 2, 3, 12, 1]); assert.equal(pot(T).avail, pot(D).avail); assert.notEqual(ka, kb); assert.ok(D.nextM);
  // 바꾸지 않으면 두 달 모두 지금 세팅 그대로
  const c0 = A.check(T, null, {}); assert.equal(c0.pools[ka].done, A.check(D, null, {}).pools[pot(D).key].done); assert.equal(c0.chg.size, 0);
  const r = T.scope.find(q => q.src === '거래액확대' && q.state === 'run' && !q.fixed && !q.dated && q.hasData), at = (ck, d) => ck.days.get(r.id)[T.sheet.days.indexOf(C.dnum(d))];
  const say = o => A.parseAnswer(T, '```json\n' + JSON.stringify({ summary: 's', rows: [{ id: r.id, reason: 'x', ...o }], ideas: [] }) + '\n```'), up = r.cur + 40000, dn = r.cur - 10000;
  const ans = say({ action: '증액', budget: up, budget2: dn }), ck = A.check(T, ans, {});
  assert.equal(at(ck, '2026-12-30') + at(ck, '2026-12-31'), up * 2); assert.equal(at(ck, '2027-01-01') + at(ck, '2027-01-02') + at(ck, '2027-01-03'), dn * 3);
  assert.equal(ans.rows.get(r.id).action, '12월 증액 · 1월 감액'); assert.ok(Math.abs(ck.pools[ka].done - c0.pools[ka].done - 40000) < 1); assert.ok(Math.abs(ck.pools[kb].done - c0.pools[kb].done + 10000) < 1);
  assert.equal(say({ action: '유지', budget: r.cur, budget2: r.cur }).rows.get(r.id).action, '유지');
  const miss = say({ action: '증액', budget: up }); assert.ok(miss.warn.some(w => /1월 금액\(budget2\)이 없는 그룹 1개/.test(w))); assert.equal(A.check(T, miss, {}).chg.size, 1);
  // 1월만 넘기면 1월 한도로만 걸리고, 맞추면 12월 금액은 그대로다
  const big = say({ action: '유지', budget: r.cur, budget2: 3000000 }), k1 = A.check(T, big, {}); assert.ok(k1.pools[kb].over && !k1.pools[ka].over); assert.ok(k1.errors.some(e => /합계 1\/1\(금\)~1\/3\(일\): 기간 합계/.test(e)));
  const fix = A.rebalance(T, big, {}, kb), st = Object.fromEntries(Object.entries(fix).map(([id, d]) => { assert.ok(Object.keys(d).every(k => k >= '2027-01-01')); return [id, { s: 'ok', d: { ...A.freeze(T, k1, id), ...d } }]; })), k2 = A.check(T, big, st);
  assert.ok(!k2.pools[kb].over); assert.equal(k2.pools[ka].done, k1.pools[ka].done);
  const q = A.prompt(T); assert.match(q, /\[12월 12\/30\(수\)~12\/31\(목\)\].*budget 합계는/); assert.match(q, /\[1월 1\/1\(금\)~1\/3\(일\)\].*budget2 합계는/); assert.match(q, /"budget2":60000/); assert.doesNotMatch(q, /이번 답은/); assert.doesNotMatch(A.prompt(D), /budget2/);
  assert.equal(A.sheetColumn(T, ck).split('\n')[0].split('\t').length, 5); assert.equal(A.periodSum(T, ck, pot(N), null, b).days.length, 3);
});
test('그 주 목표의 하루 평균: 포탈 + SNS만, 월말에서 끊긴 주는 그 일수로 나눈다', () => {
  const tg = { weekly_media: { 포탈: { '2026-12': [['2026-12-21', 700000, 1], ['2026-12-28', 400000, 1]], '2027-01': [['2027-01-01', 300000, 1], ['2027-01-04', 700000, 1]] }, SNS: { '2026-12': [['2026-12-28', 100000, 1]] }, 버즈빌: { '2026-12': [['2026-12-28', 900000, 1]] } } };
  const w = A.weekTarget(tg, '2026-12-30'); assert.deepEqual([C.iso(w.from), C.iso(w.to), w.days, w.spend, w.day], ['2026-12-28', '2026-12-31', 4, 500000, 125000]);
  assert.equal(A.weekTarget(tg, '2026-12-27').day, 100000); assert.equal(A.weekTarget(tg, '2027-01-02').day, 100000); assert.equal(A.weekTarget(tg, '2027-01-12'), null); assert.equal(A.weekTarget({}, '2026-12-30'), null);
  const m = C.mergeTargets({ monthly: { TOTAL: { '2026-12': { spend: 1, rev: 1 } } } }, { monthly: { TOTAL: { '2026-12': { spend: 1, rev: 1 } } }, ...tg }, true); assert.equal(A.weekTarget(m, '2026-12-30').day, 125000);
});
test('당일 실적: 로우에 없는 새 AF코드는 이름으로 시트 행이나 같은 소재를 찾고, 하나로 정해지지 않으면 뺀다', () => {
  const s = F.raw(), codes = F.RAW.map((_, i) => 'AF' + i); s.dims.af = codes; s.f.af = s.f.d.map((_, i) => i % codes.length); s.dims.afn = s.dims.afn.map(v => (v === '골프_배너(ADID)' ? 'M카카오비즈보드_겨울행사(ADID)_1' : v));
  const sh = F.sheet(F.ROWS.map(r => (r && r[6] === '1001' ? [...r.slice(0, 2), r[2], '비즈보드', r[4], '새겨울(ADID)', ...r.slice(6)] : r)));
  const go = (l, text) => build({ ...MONTH, X: A.indexRaw(C.prepare(s)), today: { date: '2026-12-22', hour: 10, text: 'AF코드\tAF코드이름\t주문고객수\t거래액\t첫구매고객수\n' + l.map(x => x.join('\t')).join('\n') } }, text);
  const T = go([['NEW1', 'M카카오비즈보드_새겨울(ADID)_5', 1, '45,000', 0], ['NEW2', 'M카카오비즈보드_겨울행사(ADID)_7', 1, '10,000', 0], ['NEW3', 'M카카오비즈보드_모르는행사(ADID)_1', 1, '3,000', 0], ['AF14', '브랜딩', 1, '2,000', 0]], sh);
  assert.equal(T.nowErr, ''); assert.equal(T.scope.find(r => r.grp === '새겨울(ADID)').now.trev, 45000); assert.equal(T.now.named.length, 2); assert.equal(T.now.all.카카오.trev, 55000);
  assert.deepEqual([T.now.none.n, T.now.none.fresh, T.now.none.freshTrev], [2, 1, 3000]);
  const a = T.alerts.find(x => x.title === '당일 실적 중 읽지 못한 행'); assert.match(a.text, /^1행\(거래액 3,000원\)/); assert.match(a.list.join(), /NEW3 · M카카오비즈보드_모르는행사\(ADID\)_1/);
  assert.ok(!go([['AF14', '브랜딩', 1, '2,000', 0]], sh).alerts.some(x => /읽지 못한/.test(x.title)));      // 조정 대상이 아닌 매체만 남으면 알리지 않는다
});
test('당일 실적: 로우에 없는 코드는 AF코드 시트의 값을 이름보다 먼저 쓴다', () => {
  const s = F.raw(), codes = F.RAW.map((_, i) => 'AF' + i); s.dims.af = codes; s.f.af = s.f.d.map((_, i) => i % codes.length); const X = A.indexRaw(C.prepare(s));
  const text = 'AF코드\tAF코드이름\t거래액\nNEW1\t알 수 없는 이름\t45,000\nNEW2\t다른 매체\t7,000\nNEW3\t없는 코드\t1,000\nAF0\t기존\t10,000', go = codes => build({ ...MONTH, X, today: { date: '2026-12-22', hour: 10, text, codes } });
  assert.deepEqual([...go().now.need], ['NEW1', 'NEW2', 'NEW3']); assert.equal(go().now.none.fresh, 3);
  const T = go({ NEW1: { md: '카카오', pr: '비즈보드', src: '거래액확대', pno: '900002', camp: '골프', sub: '골프', afn: '골프_배너C(ADID)' }, NEW2: { md: '토스', src: '거래액확대' } });
  assert.equal(row(T, '6행').now.trev, 45000); assert.equal(T.now.booked, 2); assert.deepEqual([T.now.none.n, T.now.none.fresh], [2, 1]);      // 조정 대상이 아닌 매체는 알리지 않는다
});
test('로우와 연결 안 됨: 못 이은 광고는 이번 주에 돈이 나간 것만 보여 준다', () => {
  const sh = F.sheet().replaceAll('브랜드가_카탈로그', '없는브랜드_카탈로그'), s = F.raw(), mon = '2026-12-21';
  assert.match(build({}, sh).linked.bad[0].hint, /이번 주에 돈이 나갔는데.*브랜드가/);
  const ds = C.prepare(s), old = ds.dims.sub.findIndex(v => /브랜드가/.test(v)); assert.ok(old >= 0);
  for (let i = 0; i < ds.n; i++) if (ds.f.sub[i] === old && ds.dn[ds.f.d[i]] >= C.dnum(mon)) ds.f.cost[i] = 0;
  assert.ok(!/브랜드가/.test(build({ X: A.indexRaw(ds) }, sh).linked.bad[0].hint));
  for (let i = 0; i < ds.n; i++) if (ds.dn[ds.f.d[i]] >= C.dnum(mon)) ds.f.cost[i] = 0;
  assert.match(build({ X: A.indexRaw(ds) }, sh).linked.bad.find(x => x.r.media === '인스타그램').hint, /이번 주 실적이 없습니다/);
});
test('행 번호는 예산시트의 줄 번호: 제목 줄부터 붙여넣어도 같고, 예전 번호로 저장한 것도 이어 읽는다', () => {
  const body = F.sheet().split(/\r?\n/).slice(1).join('\n'), s = A.parseSheet(A.padSheet(body), '2026-12-22'), full = '\n\n\n\n' + body;      // 예산시트 제목 줄 = 5행
  assert.equal(s.rows[0].id, '6행'); assert.deepEqual(A.parseSheet(A.padSheet(full), '2026-12-22').rows, s.rows); assert.equal(A.padSheet(s.text), s.text);
  const d = { st: { K01: { s: 'ok', v: 1 }, i0: { s: 'ok' } }, agMap: { '코멘트': 'K01,N01', '다른 말': '-' } };
  assert.equal(A.renumber(s, d), true); assert.deepEqual(d, { st: { '6행': { s: 'ok', v: 1 }, i0: { s: 'ok' } }, agMap: { '코멘트': '6행,14행', '다른 말': '-' } }); assert.equal(A.renumber(s, d), false);
  const T = build(); for (const id of ['K03', 'k3', '5행', '5', 5, '5행 가을여성', '5 행']) assert.equal(ans(T, { rows: [{ id, budget: 120000 }] }).rows.get('5행').budget, 120000);
  assert.deepEqual(A.matchAgency(T, '5행 소재 교체')[0].ids, ['5행']); assert.deepEqual(A.matchAgency(T, '5행사 일정 공유')[0].ids, []);
  assert.doesNotMatch(A.prompt(T), /[KNI]0\d/);
});
test('실제 목표예산: 예산 우선일 때 넣은 금액이 월 목표로 계산한 금액을 대신한다', () => {
  const T0 = build(MONTH), T = build({ ...MONTH, own: 500000 }), p = T.limits[0], E = build({ ...MONTH, own: 500000, mode: 'eff' });
  assert.deepEqual([p.own, p.avail, p.calc], [true, 500000, T0.limits[0].avail]); assert.equal(E.limits[0].avail, T0.limits[0].avail); assert.equal(T0.limits[0].own, false);
  assert.match(A.prompt(T), /담당자가 500,000원으로 정했다/); assert.match(A.prompt(T), /하루 평균 500,000원 이내, 되도록 이 금액에 맞춤/); assert.doesNotMatch(A.prompt(T0), /담당자가 .*정했다/);
  assert.doesNotMatch(A.prompt(T) + A.prompt(E), /2배/); assert.doesNotMatch(A.prompt(E), /합계를 한도에 맞추는 것이 먼저다/);
  const v = A.rebalance(T, null, {}, '전체'), st = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, { s: 'ok', v: x }])); assert.ok(Math.abs(A.check(T, null, st).pools.전체.done - 500000) <= 1000);
});
test('효율 목표는 DA 전체 하나: 순결제로 넣고 최근 28일 비율로 총결제로 바꿔 비교한다', () => {
  const w = F.raw(); w.f.trev = w.f.nrev.map(v => v * 1.5); const mk = goal => build({ ...MONTH, mode: 'eff', X: A.indexRaw(C.prepare(w)), goal }), T = mk({ nroas: 600, jcpa: 50000 }), g = A.project(T, r => r.cur);
  assert.deepEqual(g.map(x => x.name), ['DA 전체 ROAS', 'DA 전체 가입CPA']); assert.ok(Math.abs(T.goal.roas - 900) < 1e-6 && Math.abs(g[0].goal - 900) < 1e-6);
  const M = Object.values(T.months), S = k => M.reduce((a, m) => a + m.bySrc.거래액확대[k] + m.bySrc.신규고객확대[k], 0); assert.ok(Math.abs(g[0].now - S('trev') / S('cost') * 100) < 1e-6);      // 포탈 + SNS, 두 비용출처 모두
  assert.match(A.prompt(T), /담당자가 정한 목표: DA 전체.*순결제 ROAS 600%.*총결제 900%/);
  const N = mk({}); assert.ok(Math.abs(N.goal.nroas - 10000 / 23) < 1e-6 && !N.goal.set); assert.doesNotMatch(A.prompt(N), /담당자가 정한 목표/);      // (7천만 + 3천만) ÷ (1,400만 + 900만)
});
test('시트에 행이 끼어들거나 빠져도 Claude 답과 고친 금액이 같은 광고를 따라간다', () => {
  const rows = F.sheet().split(/\r?\n/), T = build(), at = rows.findIndex(x => /가을여성\(ADID\)\t1001/.test(x)); assert.ok(at > 0);
  const extra = rows[at].replace('1001', '7777').replace('가을여성(ADID)', '새그룹(ADID)'), S2 = A.parseSheet([...rows.slice(0, at), extra, ...rows.slice(at)].join('\n'), '2026-12-22'), old = A.rowIds(T.sheet), k = A.linkIds(old, A.rowIds(S2));
  assert.equal(k.same, false); assert.equal(k.to.get('5행'), '6행');
  const T2 = A.build(S2, X(), { apply: '2026-12-22', budget: {} }), txt = JSON.stringify({ rows: [{ id: '5행', budget: 120000, reason: '5행은 좋다. 5행사', evidence: [{ id: '5행', metric: '현재', value: 1 }] }, { id: 'K04', budget: 0 }], ideas: [], agency: [{ ids: ['5행'], comment: 'a', reply: 'b' }] });
  const a = A.parseAnswer(T2, A.moveAnswer(txt, old, k)); assert.deepEqual([...a.rows.keys()], ['6행', '7행']); assert.equal(a.rows.get('6행').reason, '6행은 좋다. 5행사'); assert.equal(a.rows.get('6행').ev[0].id, '6행'); assert.deepEqual(a.agency[0].ids, ['6행']);
  assert.deepEqual(A.moveSt({ '5행': 1, i0: 2 }, k), { '6행': 1, i0: 2 }); assert.equal(A.moveAnswer(txt, old, A.linkIds(old, old)), txt);
  const cut = A.linkIds(old, A.rowIds(A.parseSheet(rows.filter((_, i) => i !== at).join('\n'), '2026-12-22'))); assert.equal(cut.to.has('3행'), false); assert.equal(cut.to.get('5행'), '4행');
});
test('Claude 답: 이유에 둥근 따옴표가 있어도 읽는다', () => {
  assert.equal(A.parseAnswer(build(), '{"rows":[{"id":"5행","budget":120000,"reason":"“광고반응” 제외"}]}').rows.get('5행').budget, 120000);
});
test('기획전번호를 아는 의견: 지면마다 적힌 타겟(ADID · 관심사 · E)이 맞는 행에만 붙인다', () => {
  const T = build(), m = t => A.matchAgency(T, t), ids = t => m(t).map(x => x.ids.join());
  assert.deepEqual(ids('900001_가을여성페스타\nㄴ 모먼트/비즈보드(ADID) - 소재 교체'), ['3행,5행']);      // 하위캠페인명이 같은 스마트채널 행으로 좁혀지지 않는다
  assert.deepEqual(ids('900001_시트에없는이름\nㄴ 모먼트(관심사), 비즈보드(ADID) : 유지\n골프보다 낮음'), ['4행,5행', '4행,5행']);
  assert.deepEqual(ids('900003_패밀리세일\nㄴ 모먼트(E) - 유지\nㄴ 비즈보드(E) - 추가'), ['8행,9행', '']); assert.deepEqual(m('900003_패밀리세일\nㄴ 비즈보드(E) - 추가')[0].allow, []);
  assert.deepEqual(ids('900001 모먼트(E) 증액'), ['']); assert.deepEqual(m('199999_없는행사\nㄴ 비즈보드(ADID) - 추가').map(x => [x.ids, x.miss, x.allow]), [[[], ['기획전 199999'], []]]);
  assert.deepEqual(ids('900001_가을여성페스타\nㄴ 모먼트(ADID) - 교체\n골프연합전 비즈보드 감액'), ['3행', '6행']);
});
test('대행사 회신 복사: 원문 그대로 · 기획전명 한 번 · 고친 회신 · 겹치는 요청 제외', () => {
  const long = '가'.repeat(120), text = `안녕하세요\n900001_가을여성페스타\nㄴ 모먼트(ADID)  -  CTR 하락 ${long}\n   다음 줄 설명\nㄴ 비즈보드(ADID) - 유지\n900002 비즈보드 ADID 감액 제안`, T = build();
  const a = ans(T, { rows: [], agency: [{ lines: ['C1'], ids: ['3행'], comment: '', verdict: '반영', reply: '소재 교체\n연령대 공유 부탁드립니다' }, { lines: ['C3'], ids: ['5행'], comment: '', verdict: '반영', reply: '진행' }, { lines: ['C4'], ids: ['6행'], comment: '', verdict: '보류', reply: '유지' }],
    ideas: [{ type: '소재', id: '9행', title: 't', todo: '신규 소재 2종 제안 요청' }, { type: '타겟', id: '3행', title: 't', todo: '연령대 공유 부탁드립니다' }, { type: '소재', id: '5행', title: 't', todo: '배너 문구 교체 제안 요청' }, { type: '기타', id: '6행', title: 't', todo: '' }] });
  const cm = A.answerAgency(A.matchAgency(T, text), a.agency, true).list, o = A.agencyReply(T, text, cm, a, { a1: { reply: '진행\n내일 확인' } });
  assert.equal(o.text, `[코멘트 회신]\n\n900001_가을여성페스타\nㄴ 모먼트(ADID)  -  CTR 하락 ${long}\n   다음 줄 설명\n> 소재 교체\n> 연령대 공유 부탁드립니다\nㄴ 비즈보드(ADID) - 유지\n> 진행\n> 내일 확인\n\n900002_골프연합전\n900002 비즈보드 ADID 감액 제안\n> 유지\n\n[추가 요청]\n\n900001_가을여성페스타\nㄴ 비즈보드(ADID)\n> 배너 문구 교체 제안 요청\n\n900003_패밀리세일(여성)\nㄴ 모먼트(E)\n> 신규 소재 2종 제안 요청`);
  assert.equal(o.empty, 0); assert.doesNotMatch(A.agencyReply(T, text, cm, a, { i0: { s: 'hold' } }).text, /신규 소재 2종/);
});
test('월 한도: 총액 고정 행도 이번 달 날짜에 적힌 금액만 뺀다', () => {
  const days = ['12/28/월', '12/29/화', '12/30/수', '12/31/목', '1/1/금', '1/2/토', '1/3/일'], cap = ['150,000', '거래액확대', '카카오', '디스플레이', '', '주말행사(ADID)', '1009', '900008', '집행중', ['', '', '', '30,000', '40,000', '20,000', '60,000']];
  const text = F.sheet([...F.ROWS, cap]).replace(/12\/2[1-7]\/./g, (v => () => days[v++ % 7])(0)), T = A.build(A.parseSheet(text, '2026-12-29'), A.indexRaw(C.prepare(F.raw('2026-12-01', '2026-12-28'))), { apply: '2026-12-29', target: { spend: 40000000 } });
  assert.equal(T.pools.카카오.holdM, 30000 + 50000);      // 고정 행의 12/31 몫 + 예정 행의 12/31
});
test('당일 실적을 못 받은 매체는 0으로 보지 않는다', () => {
  const td = { date: '2026-12-22', hour: 14, text: '매체\t상품\t비용출처\t기획전번호\t하위캠페인\tAF코드명\t총결제거래액\n카카오\t비즈보드\t거래액확대\t900001\t가을여성페스타\t가을여성_배너A(ADID)\t500000' }, T = build({ today: td }), P = build(), r = row(T, '14행');
  assert.equal(r.noNow, true); assert.equal(A.todayOf(T, r), null); assert.equal(r.judge, row(P, '14행').judge); assert.notEqual(row(T, '5행').judge, row(P, '5행').judge); assert.match(A.prompt(T), /당일 실적 없음: .*14행 15행/);
});
test('CSV: 금액은 쉼표 없는 숫자, 합계 행은 고친 금액으로 다시 더한다', () => {
  const S = (n, v) => ['', n, '', '', '', '', '', '', '', Array(7).fill(v)], T = build({}, F.sheet([...F.ROWS, null, S('TOTAL', '1'), S('EMKT(무상캐시제외,E영업제외)', '1'), S('E영업', '1'), S('카카오', '1'), S('무상캐시', '7')])), t = A.sheetTable(T, A.check(T, null, { '5행': { s: 'ok', v: 150000 } })), c = T.sheet.setCols[1];
  const v = k => t.find(r => r[1].startsWith(k) && !r[2])[c], e = 93333 + 96666; assert.equal(t[3][c], '150000'); assert.ok(!t.slice(1).flat().some(x => /\d,\d{3}/.test(x)));
  assert.deepEqual(['TOTAL', 'EMKT', 'E영업', '카카오', '무상캐시'].map(v), [String(50000 * 2 + 150000 + 100000 + 150000 + 260000 + e), '760000', String(e), '350000', '7']);
});
test('판단 원칙: 새 문장은 한 번씩만, 지운 문장은 없다', () => {
  const o = { agency: '900001 비즈보드(ADID) 소재 교체' }, B = A.prompt(build(), o), E = A.prompt(build({ mode: 'eff' }), o), n = (p, s) => p.split(s).length - 1;
  for (const s of ['증액 폭에 상한은 없다', '집행 이틀째까지는 OFF하지 않고', '사흘째(월요일 시작이면 수요일)', '이틀째라도 위 기준으로 OFF', '이상이면서 효율이 낮은 행은 감액', '하루 실적이 안 좋다고 바로 끄지 말고', '스크립트 문제로 전환 최적화', '배너 소재는 비즈보드 · 스마트채널이 같이', '효율이 가장 안 좋은 것 위주로 2~3개만', '새 지면은 소재가 준비돼야', 'reply는 짧은 명사형으로']) assert.deepEqual([n(B, s), n(E, s)], [1, 1], s);
  for (const s of ['2배까지로', '일괄 2배', '매출이 있어도 OFF', '집행 2일이 지나고', '존댓말', '의견 요지']) assert.equal(n(B, s) + n(E, s), 0, s);
  const b = '합계를 한도에 맞추는 것이 먼저다. 효율이 떨어질 것을 걱정해 한도를 남기지 않는다.', e = '한도를 다 채우지 않아도 된다. 전체 합산 ROAS 900%에 가까워지도록 정한다.'; assert.deepEqual([n(B, b), n(B, e), n(E, b), n(E, e)], [1, 0, 0, 1]);
});
// ── 타겟 · 소재 변경 이력 ──
const hx = (o, i = 0) => ({ id: 'h' + i, n: i, req: '2026-12-21', app: '', gid: '', pno: '', name: '', media: '', product: '', tg: '', kind: '소재', text: '소재 교체', st: '요청', ...o });
const hmap = l => Object.fromEntries(l.map((x, i) => ['h' + i, hx(x, i)]));
test('변경 이력 붙여넣기: 8칸 · 제목 줄 · 탭, 못 읽는 줄과 겹치는 줄', () => {
  const t = '모두 요청일은 2026-12-20\n열: 광고그룹ID | 기획전번호 | 매체 | 지면 | 타겟구분 | 구분 | 변경 내용 | 상태\n\n1003 | 900001 | 카카오 | 비즈보드 | ADID | 타겟 | 30~49세 → 45세 이상 | 요청\n- | 900001 | 인스타그램 | 이미지 | - | 소재 | 소재 교체 | 대기\n1004 | 900002 | 카카오 | 비즈보드 | ADID | 입찰 | 단가 인상 | 요청';
  const z = A.parseHist(t, { req: '2026-12-22' }); assert.equal(z.items.length, 2); assert.match(z.bad[0].why, /구분 '입찰'/);
  assert.deepEqual([z.items[0].req, z.items[0].app, z.items[0].gid, z.items[0].tg, z.items[1].gid, z.items[1].tg], ['2026-12-20', '', '1003', 'ADID', '', '']);
  assert.deepEqual([A.parseHist(t, { req: '2026-12-22', have: z.items }).items.length, A.parseHist(t, { req: '2026-12-22', have: z.items }).dup], [0, 2]);
  const h = A.parseHist('상태\t변경 내용\t구분\t지면\t매체\t기획전 번호\t적용일\n적용\t소재 교체\t소재\t모먼트\t카카오\t900001\t12/19', { req: '2026-12-22' }).items[0]; assert.deepEqual([h.app, h.product, h.st], ['2026-12-19', '디스플레이', '적용']);
});
test('변경 이력 연결: 광고그룹ID → 기획전 · 매체 · 지면 · 타겟, 여러 행이면 고르게 한다', () => {
  const at = o => { const q = build({ hist: hmap([o]) }).hist[0]; return [q.row ? q.row.gid || q.row.product : null, q.cand.length]; };
  const p = { pno: '900001', media: '카카오', product: '디스플레이' };
  assert.deepEqual(at({ gid: '1003' }), ['1003', 0]); assert.deepEqual(at({ ...p, gid: '777', tg: '관심사' }), ['1002', 0]); assert.deepEqual(at({ ...p, tg: 'ADID' }), ['1001', 0]);
  assert.deepEqual(at(p), [null, 2]); assert.deepEqual(at({ ...p, tg: 'E' }), [null, 2]); assert.deepEqual(at({ ...p, tg: 'E', kind: '신규' }), [null, 0]); assert.deepEqual(at({ pno: '900003', media: '카카오', product: '디스플레이', tg: 'E' }), [null, 2]);
  assert.deepEqual(at({ pno: '900001', media: '인스타그램', product: '이미지' }), ['이미지', 0]); assert.deepEqual(at({ ...p, pin: { gid: '1002', key: '' } }), ['1002', 0]);
  const m = A.mergeStore({ hist: hmap([{ ts: 1, text: '옛것' }, { ts: 5, del: true }]) }, { hist: hmap([{ ts: 3, text: '새것' }, { ts: 2 }]) }); assert.equal(m.hist.h0.text, '새것'); assert.ok(m.hist.h1.del);
});
test('변경 이력: 전후 실적은 적용일 당일을 빼고, 오늘 적용한 행은 OFF 누락에서 뺀다', () => {
  const T = build({ hist: hmap([{ gid: '1003', app: '2026-12-18', st: '적용' }, { gid: '1002', app: '2026-12-21', st: '적용' }, { gid: '1004', kind: '타겟' }, { gid: '2002', st: '대기', text: '타겟 추가' }, { gid: '1001', st: '취소' }]) }), by = g => T.scope.find(r => r.gid === g), r = by('1003');
  const s = A.histStat(T, r, r.hist[0]), d = (a, b) => A.daily(T, r.idx, 'all').filter(x => x.n >= C.dnum(a) && x.n <= C.dnum(b)).reduce((z, x) => z + x.o.cost, 0);
  assert.equal(s.before.days, 7); assert.equal(s.before.cost, d('2026-12-11', '2026-12-17')); assert.equal(s.after.cost, d('2026-12-19', '2026-12-21')); assert.equal(s.after.days, 3);
  assert.equal(A.histStat(T, by('1002'), by('1002').hist[0]).after, null); assert.match(A.histText(by('1002'), A.histStat(T, by('1002'), by('1002').hist[0]).before), /^7일 · 광고비 .* · ROAS .* · CTR .* · CPUV .* · 가입CPA /);
  const p = A.prompt(T), sec = (a, b) => p.slice(p.indexOf(a), p.indexOf(b, p.indexOf(a) + 5));
  const h = sec('## 타겟 · 소재 변경 이력', '\n\n'); assert.match(h, new RegExp(`${r.id}\\|12/18\\(금\\)\\|소재\\|소재 교체\\|7일 · `)); assert.match(h, new RegExp(`${by('1002').id}\\|.*\\|아직 없음`)); assert.match(h, new RegExp(`${by('1004').id}\\|적용일 미확인\\(12/21\\(월\\) 요청\\)\\|타겟\\|소재 교체\\|-\\|-`)); assert.ok(!h.includes('타겟 추가') && !h.includes(by('1001').id + '|'));
  assert.match(sec('## 결정할 변경', '\n\n'), new RegExp(`${by('2002').id}\\|900002`)); assert.match(p, /\|상태\|변경\|/); assert.match(p, new RegExp(`\\n${r.id}\\|.*\\|집행중\\|12/18 소재\\|`)); assert.match(p, new RegExp(`\\n${by('2002').id}\\|.*\\|집행중\\|-\\|`));
  assert.doesNotMatch(A.prompt(build({ hist: hmap([{ gid: '1003', req: '2026-12-01' }]) })), /## 타겟 · 소재 변경 이력/);
  // 같은 행 · 같은 실적에서 적용일만 다르게
  const w = (o, st = { z: { s: 'ok' } }) => { const q = build({ ...(o ? { hist: hmap([{ gid: '1004', ...o }]) } : {}), params: { low: 9999 } }); return A.check(q, null, st).warns; }, off = l => (l.find(x => /^OFF 누락/.test(x)) || '').includes(by('1004').id + '(');
  assert.ok(off(w())); assert.ok(!off(w({ app: '2026-12-22', st: '적용' }))); assert.ok(off(w({ app: '2026-12-21', st: '적용' }))); assert.ok(off(w({ app: '' }))); assert.ok(off(w({ app: '2026-12-22', st: '취소' })));
  assert.ok(w({ app: '2026-12-22', st: '적용' }, { [by('1004').id]: { s: 'ok', v: 0 } }).some(x => /바꾼 행인데 OFF/.test(x)));
});
test('대행사 회신 글에서 변경 이력 나누기: 지면 · 구분 · 상태, 겹치는 요청, 바꾸지 않는 줄', () => {
  const text = ['[코멘트 회신]', '900001_가을여성페스타', 'ㄴ 모먼트(ADID)/비즈보드(ADID) - 전환이 약해, 1년 여성의류 구매 + 2개월 장바구니(가브랜드/나브랜드)로 수정 모수 중화 제안', '> 비즈보드, 스마트채널은 제안 타겟으로 변경', '> 모먼트는 CTR 낮아 타겟 유지하고 소재 교체 제안 요청', '> UV/클릭 비율은 다른 비즈보드와 비슷해 특이사항 없음', '',
    '900002_골프연합전', 'ㄴ비즈보드(ADID) - 소재 반응은 양호하나 유입 모수가 부족 판단 > 1개월 장바구니 → 3개월로 확장 제안. 명일까지 모니터링 후 인접 브랜드(다브랜드/라브랜드) ADID 추가 제안.', '> 다브랜드/라브랜드 추가는 내일 실적 확인 후 결정', '> 3번 소재 중심으로 운영', '',
    '[추가 요청]', '900002_골프연합전', '> 비즈보드(ADID) 3번 소재 중심으로 운영, 5번 비중 축소', '> 홈피드(E) 신규 소재 준비 요청', 'ㄴ 내일부터 일예산 3만원으로 추가, 타겟 45~69세', '', '900001_가을여성페스타', 'ㄴ 인스타그램 이미지', '> 저조해 소재 교체', '비즈보드 4번 소재 메시지 활용'].join('\n');
  assert.ok(A.isReply(text)); assert.ok(!A.isReply('1003 | 900001 | 카카오 | 비즈보드 | ADID | 타겟 | 30세 → 45세 | 요청'));
  const T = build(), z = A.parseReply(T.scope, text, { req: '2026-12-22' });
  assert.deepEqual(z.items.map(x => [x.row ? x.row.id : '-', x.product, x.tg, x.kind, x.st].join(' ')), ['5행 비즈보드 ADID 타겟 요청', '11행 스마트채널 ADID 타겟 요청', '3행 디스플레이 ADID 소재 대기', '6행 비즈보드 ADID 타겟 대기', '6행 비즈보드 ADID 소재 요청', '- 홈피드 E 신규 요청', '15행 이미지  소재 요청']);
  assert.equal(z.items[0].text, '1년 여성의류 구매 + 2개월 장바구니(가브랜드/나브랜드)'); assert.match(z.items[3].text, /다브랜드\/라브랜드\) ADID 추가/); assert.match(z.items[4].text, /5번 비중 축소/); assert.match(z.items[6].text, /저조해 소재 교체 · 비즈보드 4번/);
  assert.deepEqual(z.skip.map(x => x.why), ['바꾸는 내용이 없음']);
  const again = A.parseReply(T.scope, text, { req: '2026-12-23', have: z.items }); assert.ok(again.items.every(x => x.same)); assert.ok(!A.parseReply(T.scope, text, { req: '2026-12-23', have: z.items.map(x => ({ ...x, app: '2026-12-22' })) }).items.some(x => x.same));
  const go = A.parseReply(T.scope, '900002_골프연합전\nㄴ 비즈보드(ADID) - 단가 급등, 모수 전체 > 35세 이상으로 수정 제안.\n> 진행', { req: '2026-12-22' }).items; assert.deepEqual([go.length, go[0].kind, go[0].text], [1, '타겟', '모수 전체 → 35세 이상']);
});
test('만원 단위: 요일별로 나눠 붙여넣은 금액을 다음 날에도 요일 배분으로 알아본다', () => {
  for (const m of A.MEDIA) for (let v = 40000; v <= 600000; v += 10000) { const w = A.WEIGHTS[m].slice(1), l = A.splitAvg(v, w); assert.equal(l.reduce((a, b) => a + b), v * 6); assert.ok(l.every(x => x >= 30000 && x % 10000 === 0)); for (let k = 0; k < 5; k++) { const q = l.slice(k); assert.ok(q.every(x => x === q[0]) || A.weekShaped(q, w.slice(k), 30000), `${m} ${v} ${q}`); } }
  assert.equal(A.weekShaped([100000, 100000, 100000, 150000, 150000, 150000], A.WEIGHTS.카카오.slice(1), 30000), false);
  const sun = X(), { ds } = sun; for (let i = 0; i < ds.n; i++) if (C.dow(ds.dn[ds.f.d[i]]) === 0) ds.f.trev[i] *= 3;      // 일요일이 잘 팔리는 자료
  const l = A.splitAvg(150000, build({ X: sun }).W.w.카카오.slice(1)), T = build({ X: sun, apply: '2026-12-24', to: '2026-12-27' }, swap(r => (r[7] === '900001' && r[3] === '비즈보드' ? [...r.slice(0, -1), ['140,000', ...l.map(x => x.toLocaleString('en-US'))]] : r)));
  assert.ok(new Set(l).size > 1); assert.equal(row(T, '5행').dated, false); assert.equal(row(T, '5행').shaped, true); assert.equal(row(T, '5행').chg, null);
});
test('만원 단위: Claude 가 바꾼 금액만 맞추고, 그대로 둔 행의 끝수와 한도 검사는 그대로', () => {
  const T = build(), a = ans(T, { rows: [{ id: '5행', action: '증액', budget: 123000 }, { id: '8행', action: '유지', budget: 93333 }, { id: '6행', action: 'OFF', budget: 0 }, { id: '3행', action: '감액', budget: 30000 }] });
  assert.deepEqual(['5행', '8행', '6행', '3행'].map(i => a.rows.get(i).budget), [120000, 93333, 0, 30000]); assert.ok(a.warn.some(x => /만원 단위로 맞춘 행 1개: 5행/.test(x)));
  const p = T.limitOf('카카오'), st = d => A.check(T, null, { '5행': { s: 'ok', v: p.avail - p.cur + 100000 + d } }).pools; const k = T.segs[0].key(p); assert.equal(st(0)[k].over, false); assert.equal(st(5000)[k].over, true);      // 단위가 커져도 한도는 느슨해지지 않는다
  assert.match(A.prompt(T), /바꾸는 금액은 1만원 단위/); assert.match(A.RULES, /노출 비중은 조절할 수 없다/); assert.match(A.prompt(T), /남길 소재와 OFF할 소재를 번호로/);
});
test('회신 글: 소재를 번호로 끄는 말도 소재 변경으로 읽는다', () => {
  const T = build(), f = v => A.parseReply(T.scope, `900001_가을여성페스타\nㄴ 비즈보드(ADID) - 의견\n> ${v}`, { req: '2026-12-22' }).items.map(x => [x.kind, x.text]);
  assert.deepEqual(f('3번 유지, 5번 OFF'), [['소재', '3번 유지, 5번 OFF']]); assert.deepEqual(f('3번 · 4번 소재 유지 / 1번 소재 중단'), [['소재', '3번 · 4번 소재 유지 / 1번 소재 중단']]); assert.deepEqual(f('3번 소재 유지'), []); assert.deepEqual(f('그룹 OFF'), []);
});
test('OFF 보류: e영업 · 브랜드비용은 판정ROAS 200% 미만이어도 총액 고정으로 끄지 않는다', () => {
  const T = build(), r = row(T, '8행'), h = (o, q = r) => A.offHold(T, { ...q, ...o });
  assert.equal(r.src, 'e영업'); assert.equal(h({ judge: 150, hasData: true }), 'e영업 총액 고정'); assert.equal(h({ judge: 0, hasData: true, src: '브랜드비용' }), '브랜드비용 총액 고정');
  assert.equal(h({ judge: 200, hasData: true }), ''); assert.equal(h({ judge: null }), ''); assert.equal(h({ judge: 100, state: 'off' }), ''); assert.equal(h({ judge: 100 }, row(T, '5행')), '');
});
test('일예산 열 복사: 마지막 광고 행까지만. 아래 빈 줄과 TOTAL 합계표는 넣지 않는다', () => {
  const S = n => ['', n, '', '', '', '', '', '', '', Array(7).fill('999,999')], T = build({ to: '2026-12-27' }, F.sheet([...F.ROWS, null, null, S('TOTAL'), S('거래액확대'), null, S('카카오')])), ck = A.check(T, null, {}), p = A.pasteSpan(T);
  assert.deepEqual(p, { n: 13, from: 3, to: 15 }); assert.ok(T.sheet.lines > p.n);
  for (const t of [A.sheetColumn(T, ck), A.sheetColumn(T, ck, true), A.dayColumn(T, ck, T.apply)]) { assert.equal(t.split('\n').length, 13); assert.doesNotMatch(t, /999/); }
  assert.equal(A.sheetColumn(T, ck, true), A.sheetColumn(build({ to: '2026-12-27' }), A.check(build({ to: '2026-12-27' }), null, {}), true));
});
test('복사 전 행 확인: 중간에 행이 끼면 다르다고 하고 새 행을 알려 준다', () => {
  const P = r => A.parseSheet(F.sheet(r), '2026-12-22'), at = F.ROWS.findIndex(r => r && r[2] === '인스타그램'), one = ['', 'e영업', '네이버', '홈피드', '새것', '새것(ADID)', '2999', '900003', '집행중', ['30,000']], more = [...F.ROWS.slice(0, at), one, ...F.ROWS.slice(at)];
  assert.deepEqual(A.rowDiff(P(F.ROWS), P(F.ROWS)), { same: true, added: [], gone: 0 }); assert.deepEqual(A.rowDiff(P(F.ROWS), P(more)), { same: false, added: ['14행'], gone: 0 }); assert.equal(A.rowDiff(P(more), P(F.ROWS)).gone, 1);
  assert.equal(A.rowDiff(P(F.ROWS), P(F.ROWS.map(r => r && [...r.slice(0, -1), ['OFF']]))).same, true);      // 금액만 바뀐 것은 행이 같다
});
