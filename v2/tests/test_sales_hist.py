# -*- coding: utf-8 -*-
"""판매 리스트 누적 — 여러 달 파일 → 일별 · DA 일별 · 월별, 그리고 sales.js 와 같은 결과인지 (가짜 데이터)"""
import json
import os
import random
import shutil
import subprocess
import sys
from pathlib import Path

import pandas as pd
import pytest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
sys.path.insert(0, str(HERE))
import build_data as bd  # noqa: E402
import sales  # noqa: E402
from test_sales import row  # noqa: E402

NAMES = {'LGF': '[LGF] LF몰', 'DK1': '[DK1] M카카오비즈보드_가짜_1', 'DN1': '[DN1] M네이버GFA_가짜', 'PC1': '[PC1] M페이코_가짜'}
node = pytest.mark.skipif(not shutil.which('node'), reason='node 없음')


def month_rows(ym, n=300, days=None, seed=1, name='{ym} {code}'):
    rnd, out = random.Random(f'{ym}{seed}'), []
    end = pd.Period(ym).days_in_month
    for i in range(n):
        d = (i % (days or end)) + 1
        code = rnd.choice([f'AAAA6D{rnd.randint(0, 40):03d}{rnd.choice(["BK", "W2"])}', f'BBBBXX{rnd.randint(0, 30):05d}'])
        q = rnd.choice([1, 1, 1, 2, -1])
        af = rnd.choice(list(NAMES))
        out.append(row(int(f'{ym.replace("-", "")}{d:02d}'), i, code, q, q * 1100 * rnd.randint(1, 90), af=af, name=name.format(ym=ym, code=code),
                       하위제휴사=NAMES[af], 매장유형그룹명=rnd.choice(['LF몰', 'LF몰', 'LF몰스토어', '제휴몰']), 대카테고리='여성의류' if code[0] == 'A' else '잡화'))
    return out


def save(d, name, rows, t):
    p = d / name
    pd.DataFrame(rows).to_excel(p, index=False)
    os.utime(p, (t, t))
    return p


def net(rows, f=lambda r: True):
    return sum(r['거래액'] for r in rows if f(r))


def secnet(s, f=lambda i: True):
    return sum(s['f']['sg'][i] - s['f']['rg'][i] for i in range(len(s['f']['d'])) if f(i))


@pytest.fixture
def three(tmp_path, monkeypatch):
    monkeypatch.setattr(bd, 'CACHE_DIR', tmp_path / 'cache')
    monkeypatch.setattr(sales, 'CACHE_MIN', 0)
    d = tmp_path / '2026년'
    d.mkdir()
    R = {ym: month_rows(ym) for ym in ('2025-12', '2026-08', '2026-11')} | {'2026-12': month_rows('2026-12', days=20)}
    # 내려받은 순서(수정시각)는 달 순서와 상관없다
    for t, ym in enumerate(['2026-08', '2026-12', '2025-12', '2026-11'], 1000):
        save(d, f'판매스타일_제휴구분추가_{ym[2:4]}{ym[5:]}월누적.xlsx', R[ym], t)
    return d, R


def test_folder_to_sections(three, capsys):
    d, R = three
    every = sum(R.values(), [])
    o = sales.build_all([d])
    s, da, mon = o['sales'], o['salesHist']['da'], o['salesHist']['mon']
    assert (s['dates'][0], s['dates'][-1], len(s['dates'])) == ('2026-11-01', '2026-12-20', 50)      # 92일 안의 것만 일별
    assert secnet(s) == net(R['2026-11'] + R['2026-12'])
    assert (mon['dates'], mon['days']) == (['2025-12-01', '2026-08-01', '2026-11-01', '2026-12-01'], [31, 31, 30, 20])
    for i, ym in enumerate(sorted(R)):
        assert secnet(mon, lambda j: mon['f']['d'][j] == i) == net(R[ym])
    cat = o['salesHist']['cat']
    assert secnet(cat) == net(every) and len(cat['dates']) == 112 and set(cat['ch']) == {'LF몰', '그 밖'}
    is_da = lambda r: r['AF코드'] in ('DK1', 'DN1') and r['매장유형그룹명'] == 'LF몰'
    assert secnet(da) == net(every, is_da) and da['dates'][0] == '2025-12-01' and len(da['dates']) == 112
    assert bd.backup_name(bd.sales_payload(s, o['salesHist'])) == 'DA대시보드_판매누적_20261220.json.gz'
    assert '없는 날짜' in capsys.readouterr().out
    # 다시 돌리면 저장해 둔 결과로 같은 값
    assert sales.build_all([d]) == o
    assert capsys.readouterr().out.count('지난번에 읽어 둔 결과') == 4


def test_overlap_and_cache_window(three):
    d, R = three
    a = sales.build_all([d])
    # 12/20 하루를 새 파일로 고침 → 그 날짜만 바뀐다(누적 파일의 12/20 은 빠짐)
    fix = [r for r in month_rows('2026-12', 40, seed=2) if r['정산일'] == 20261220] + [row(20261220, 999, 'AAAA6D001BK', 1, 5500)]
    p = save(d.parent, '전일자_1220.xlsx', fix, 5000)
    b = sales.build_all([d, p])
    want = net([r for r in R['2026-12'] if r['정산일'] != 20261220] + fix)
    assert secnet(b['salesHist']['mon'], lambda j: b['salesHist']['mon']['f']['d'][j] == 3) == want
    assert secnet(b['sales']) == want + net(R['2026-11'])
    # 최근 파일 없이 옛 달만 다시 만들면, 저장해 둔 결과에 없는 일별 상세를 다시 읽는다
    old = d / '판매스타일_제휴구분추가_2608월누적.xlsx'
    assert secnet(sales.build_all([old])['sales']) == net(R['2026-08'])
    assert a['sales']['dates'][0] == '2026-11-01'


def test_bad_file_is_reported_not_fatal(three, capsys):
    d, R = three
    pd.DataFrame([{'다른': 1}]).to_excel(d / '엉뚱한_2510.xlsx', index=False)
    o = sales.build_all([d])
    out = capsys.readouterr().out
    assert secnet(o['salesHist']['mon']) == net(sum(R.values(), []))
    assert '읽지 못해 빠진 파일 1개' in out and '파일에 있는 컬럼: 다른' in out


def test_fold_keeps_totals(monkeypatch, tmp_path):
    rows = month_rows('2026-10', 400)
    p = save(tmp_path, 'x.xlsx', rows, 1)
    monkeypatch.setattr(sales, 'MONTH_TOP', 5)
    m = sales.build_all([p])['salesHist']['mon']
    assert secnet(m) == net(rows)
    assert sum(1 for c in m['prod']['p'] if c[0] != '~') == 5
    assert {n for c, n in zip(m['prod']['p'], m['prod']['n']) if c[0] == '~'} == {'그 외 상품'}


def test_openpyxl_reader_gives_same(three, monkeypatch):
    p = sorted(three[0].glob('*.xlsx'))[0]
    a = sales.read(p)
    monkeypatch.setitem(sys.modules, 'python_calamine', None)      # 설치가 안 된 PC
    pd.testing.assert_frame_equal(a, sales.read(p), check_dtype=False)


def test_status_is_kept_as_sold(tmp_path):
    """정상으로 팔리다 이월이 된 상품 — 판매 당시 구분으로 남는다"""
    rows = [row(20261101, 1, 'AAAA6D001BK', 1, 1100, 정상이월입점='정상'), row(20261102, 2, 'AAAA6D001BK', 1, 700, 정상이월입점='이월')]
    o = sales.build_all([save(tmp_path, 'x.xlsx', rows, 1)])
    for s in (o['sales'], o['salesHist']['mon']):
        assert {s['prod']['st'][p]: g for p, g in zip(s['f']['p'], s['f']['sg'])} == {'정상': 1100, '이월': 700}
        assert len(set(s['prod']['p'])) == 1


def js(code, data):
    r = subprocess.run(['node', '-e', f"const S=require({json.dumps(str(HERE.parent / 'sales.js'))});const D=JSON.parse(require('fs').readFileSync(0));{code}"],
                       input=json.dumps(data), capture_output=True, text=True, encoding='utf-8')
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def table(s):
    f, P = s['f'], s['prod']
    return sorted([s['dates'][f['d'][i]], P['p'][f['p'][i]], P['n'][f['p'][i]], P['b'][f['p'][i]], s['af']['a'][f['a'][i]], s['ch'][f['c'][i]],
                   *(f[k][i] for k in sales.METS)] for i in range(len(f['d'])))


@node
@pytest.mark.parametrize('top', [5, 5000])
def test_js_rolls_same_history(tmp_path, monkeypatch, top):
    """매일 파일로 화면이 이어 가는 누적 = PC 가 만든 누적"""
    p = save(tmp_path, 'x.xlsx', month_rows('2026-10', 400, name='{code}') + month_rows('2026-11', 200, name='{code}'), 1)
    monkeypatch.setattr(sales, 'MONTH_TOP', top)
    o = sales.build_all([p])
    j = js(f'process.stdout.write(JSON.stringify({{da:S.daOf(D),cat:S.catOf(D),mon:S.monOf(D,{top})}}))', o['sales'])
    h = o['salesHist']
    assert table(j['mon']) == table(h['mon']) and j['mon']['days'] == h['mon']['days']
    assert table(j['cat']) == table(h['cat'])
    assert table(j['da']) == table(h['da']) and j['da']['dates'] == h['da']['dates']


@node
def test_media_rule_same_in_js():
    names = ['[D] M카카오비즈보드_a', '[D] M카카오톡 비즈보드_a', '[D] M카카오모먼트_a', '[D] M카카오채널검색광고_첫구매', '[D] M카카오톡채널_a', '[D] W다음_몰명', '[D] 다음(상품)',
             '[D] M네이버GFA_a', '[D] M_네이버_GFA', '[D] M네이버gfa_a', '[7000] 네이버M(상품)', '[B] M네이버브랜드검색_a', '[D] M인스타그램_a', 'M페이스북_x', '[D] M버즈빌_a', '[D] M당근마켓', '[D] M페이코_a', '[D] M토스페이_a', '', '[LGF] LF몰']
    codes = ['AAAA6D001BK', 'BBBBXX00001', 'SHORT', 'AAAA6D001BK1']
    j = js('process.stdout.write(JSON.stringify([D[0].map(n=>!!S.media(n)),D[1].map(S.styleKey)]))', [names, codes])
    assert j == [[sales.is_da(n) for n in names], [sales.style_key(c) for c in codes]]
