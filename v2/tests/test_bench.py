# -*- coding: utf-8 -*-
"""일일보고서 로우(광고 전체) → 전체 비교 백업 (bench.py)"""
import gzip
import json

import pandas as pd
import pytest

import bench
import build_data as bd


def rows(date, extra=()):
    base = [
        # 광고유형, 채널, 매체, 광고비, 총결제거래액, 순결제거래액
        ('SA', '브랜드검색', '네이버', 100, 3000, 2500),
        ('SA', '사이트검색', '네이버', 200, 1600, 1300),
        ('SA', '쇼핑검색광고', '네이버', 50, 300, 250),
        ('DA', '포탈', '카카오', 400, 1000, 800),
        ('DA', 'SNS', 'FB/IG', 100, 200, 150),
        ('DA', '링크사', '기타링크', 10, 70, 60),
        ('DA', '페이', 'PAYCO', 20, 140, 120),
        ('Message', '알림톡', '카카오', 5, 150, 120),
        ('PA', '제휴', '쿠팡', 30, 150, 140),
        ('제휴', 'CPS', '어딘가', 999, 9999, 9999),       # 7개 유형 밖 → 뺀다
        *extra,
    ]
    return [{'기간_일자': date, '구분_광고유형': a, '구분_채널': c, '구분_매체명': m, '지표_광고비': f'{cost:,}',
             '지표_UV(전체)': 10, '지표_가입회원': 1, '지표_총결제고객수': 2, '지표_순결제고객수': 1,
             '지표_총결제거래액': tr, '지표_순결제거래액': nr, '지표_순결제고객수(첫구매)': 1, '지표_순결제거래액(첫구매)': 5,
             '구분_캠페인': '무시'} for a, c, m, cost, tr, nr in base]


def test_classify_and_sum(tmp_path):
    p = tmp_path / 'report.xlsx'
    with pd.ExcelWriter(p) as w:
        pd.DataFrame({'a': [1]}).to_excel(w, sheet_name='일보고서', index=False)
        pd.DataFrame(rows('2025-01-06')).to_excel(w, sheet_name='25년_로우', index=False)
        pd.DataFrame(rows('2026-01-05') + rows('2026-01-05')[:1]).rename(columns={'지표_UV(전체)': '지표_UV （전체）'}).to_excel(w, sheet_name='26년_로우', index=False)
    sec = bench.build([p])
    assert sec['dates'] == ['2025-01-06', '2026-01-05']              # 연도 시트 모두
    ad = sec['ad']
    assert set(ad) == set(bench.TYPES)
    assert ad['브랜드검색광고']['cost'] == [100, 200]                  # 26년은 같은 행 두 번 → 합산
    assert ad['DA']['cost'] == [500, 500]
    assert ad['DA(페이먼츠)']['cost'] == [30, 30]                     # PAYCO · 링크사
    assert ad['메시지']['trev'] == [150, 150] and ad['PA']['nrev'] == [140, 140]
    assert ad['사이트검색광고']['uv'] == [10, 10]
    assert ad['DA']['uv'] == [20, 20]                                 # 전각 괄호 헤더도 읽음
    assert sum(sum(ad[t]['cost']) for t in ad) == 2 * (100 + 200 + 50 + 400 + 100 + 10 + 20 + 5 + 30) + 100   # 제휴 빠짐


def test_later_file_wins_and_payload(tmp_path):
    a, b = tmp_path / 'a.csv', tmp_path / 'b.csv'
    pd.DataFrame(rows('2026-01-05') + rows('2026-01-06')).to_csv(a, index=False, encoding='cp949')
    r = rows('2026-01-06')
    for x in r:
        x['지표_광고비'] = '1'
    pd.DataFrame(r).to_csv(b, index=False)
    import os, time
    os.utime(a, (time.time() - 100, time.time() - 100))
    sec = bench.build([b, a])                                       # 수정시각 순 → b 가 뒤
    assert sec['dates'] == ['2026-01-05', '2026-01-06']
    assert sec['ad']['DA']['cost'] == [500, 2]
    pl = bd.bench_payload(sec)
    assert bd.backup_name(pl).startswith('DA대시보드_광고전체_20260106')
    back = json.loads(gzip.decompress(bd.backup_bytes(pl)))
    assert back['format'] == bd.FORMAT and back['bench']['ad']['DA']['cost'] == [500, 2]


def test_no_date_column(tmp_path):
    p = tmp_path / 'x.csv'
    pd.DataFrame({'구분_광고유형': ['DA'], '지표_광고비': [1]}).to_csv(p, index=False)
    with pytest.raises(ValueError, match='기간_일자'):
        bench.build([p])


def test_type_metrics_and_missing(tmp_path):
    p = tmp_path / 'r.xlsx'
    r25 = rows('2025-01-06')                                         # 25년 시트: 첫구매(총결제) · 신규 · 비회원UV 칸 없음
    r26 = rows('2026-01-05')
    for x in r26:
        x.update({'지표_UV(회원)': 4, '지표_총결제고객수(첫구매)': 3, '지표_총결제거래액(첫구매)': 30, '지표_순결제고객수(당년신규)': 2, '지표_당년신규순결제거래액': 20})
    with pd.ExcelWriter(p) as w:
        pd.DataFrame(r25).to_excel(w, sheet_name='25년_로우', index=False)
        pd.DataFrame(r26).to_excel(w, sheet_name='26년_로우', index=False)
    sec = bench.build([p])
    da = sec['ad']['DA']
    assert da['uvn'][1] == 2 * (10 - 4)                              # 비회원UV = UV − 회원UV
    assert da['fpt'][1] == 6 and da['fprt'][1] == 60 and da['nb'][1] == 4 and da['nbr'][1] == 40   # 별칭 '순결제고객수(당년신규)'
    for m in ('uvn', 'fpt', 'fprt', 'nb', 'nbr'):
        assert sec['na']['ad'][m] == [0], m                          # 25년 날짜는 데이터 없음
    assert 'cost' not in sec['na']['ad']
