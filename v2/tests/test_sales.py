# -*- coding: utf-8 -*-
"""판매 리스트 → 백업 섹션 (가짜 데이터)"""
import os
import sys
from pathlib import Path

import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import build_data as bd  # noqa: E402
import sales  # noqa: E402


def row(day, no, code, qty, amt, af='LGF', name='가짜 코트', **kw):
    s = 1 if qty >= 0 else -1
    return {'정산일': day, '주문번호': 90000 + no, '주문상세번호': 77700000 + no, '매장유형그룹명': 'LF몰', 'AF코드': af, '상위제휴사': '[LS99] 기타',
            '하위제휴사': f'[{af}] 이름', '정상이월입점': '정상', '상품코드': code, '상품명': name, '소비자가': s * 1000, '거래액': amt, '판매액': amt,
            '구매수량': qty, '대카테고리': '여성의류', '중카테고리': '코트', '소카테고리': None, '브랜드명': '가짜', **kw}


ROWS = [row(20261218, 1, 'AAAA6D001BK', 1, 800), row(20261218, 2, 'AAAA6D001BK', 2, 1600), row(20261218, 3, 'AAAA6D001BK', -1, -800),
        row(20261219, 4, 'AAAA6D001BK', 1, 700, name='[시즌오프] 가짜 코트'), row(20261219, 5, 'BBBBXX00001', 1, 500, af=7000)]


def build(tmp_path, rows, name='s.xlsx', t=None):
    p = tmp_path / name
    pd.DataFrame(rows).to_csv(p, index=False, encoding='cp949') if name.endswith('.csv') else pd.DataFrame(rows).to_excel(p, index=False)
    if t:
        os.utime(p, (t, t))
    return p


@pytest.mark.parametrize('name', ['s.xlsx', 's.csv'])
def test_sums(tmp_path, name):
    s = sales.build([build(tmp_path, ROWS, name)])
    assert s['dates'] == ['2026-12-18', '2026-12-19']
    f = s['f']
    assert (f['sg'][0], f['sq'][0], f['rg'][0], f['rq'][0]) == (2400, 3, 800, 1)
    assert sum(f['sg']) - sum(f['rg']) == sum(r['거래액'] for r in ROWS)
    assert s['prod']['n'][0] == '[시즌오프] 가짜 코트'                      # 상품명은 최근 값
    assert s['af']['a'] == ['7000', 'LGF'] and s['prod']['c3'] == ['', '']
    txt = bd.to_json(bd.sales_payload(s))
    assert '77700001' not in txt and '90001' not in txt                       # 주문번호는 담지 않는다


def test_later_file_wins_whole_day(tmp_path):
    a = build(tmp_path, ROWS, 'a.xlsx', 2_000_000_000)
    b = build(tmp_path, [row(20261219, 9, 'CCCCXX00001', 1, 100)], 'b.xlsx', 2_000_000_100)
    s = sales.build([b, a])
    assert sum(g for g, d in zip(s['f']['sg'], s['f']['d']) if d == 1) == 100


def test_wrong_files(tmp_path):
    p = tmp_path / 'x.xlsx'
    pd.DataFrame({'기간_일자': [1], '지표_광고비': [1]}).to_excel(p, index=False)
    with pytest.raises(ValueError, match='판매 리스트 형식이 아닙니다'):
        sales.build([p])
    with pytest.raises(ValueError, match='make_sales'):
        bd.build([build(tmp_path, ROWS)], use_cache=False)
