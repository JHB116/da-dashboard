# -*- coding: utf-8 -*-
"""media_mix — 미디어믹스에서 적용일 근처의 타겟팅만 읽기 (가짜 시트)"""
import datetime as dt
import io
import sys
from pathlib import Path

import openpyxl
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import budget_sheet as bs  # noqa: E402
import media_mix as mm  # noqa: E402

LINK = 'https://docs.google.com/spreadsheets/d/' + 'x' * 44 + '/edit'
HEAD = [None, '비용출처', '년도', '운영 주차', '미디어믹스', '매체', '구분', '기기', '기획전 번호', '기간', '최적화', '비용', '캠페인명(수정)', '그룹명(수정)',
        '타겟팅(1차제안)', '1차 피드백', '피드백 반영', '타겟팅 (최종)']


def book():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = '거래액확대'
    ws.append(['안내'])
    ws.append(HEAD)

    def row(year, term, pno, grp, *t):
        ws.append([None, '거래액확대', year, '12/4주차', '가짜행사', '카카오', '비즈보드', 'Mobile', pno, term, '전환_구매', 50000, '골프', grp, *t])
    row('26년', '12/21(월)~12/27(일)', 900001.0, '골프(ADID)', '- 1년 골프 구매\n+ 3개월 장바구니', '예산 5만', '1년 골프 구매 40세 이상 목: 7 금: 6', '80000')
    row('26년', '12/28(월)~1/3(일)', 900002, '여성(ADID)', '1년 여성 구매', None, '기존 그룹 사용')
    row('26년', '12/14(월)~12/20(일)', 900003, '잡화', '운영 그룹에 분할하여 세팅 유지')
    row('25년', '12/21(월)~12/27(일)', 900004, '작년', '1년 구매')
    row('26년', '3/2(월)~3/8(일)', 900005, '봄', '1년 구매')
    old = wb.create_sheet('거래액확대 지난달')
    old.append(HEAD)
    old.append([None, '거래액확대', '26년', 'x', 'x', '카카오', '비즈보드', '', 1, '12/21(월)~12/27(일)', '', 1, '', '', '1년 구매'])
    old.sheet_state = 'hidden'
    names = wb.create_sheet('타겟네임리스트')
    names.append([None, '캠페인명', '그룹명', '타겟 변경 일자', '타겟'])
    names.append([None, '골프', '골프(ADID)', '-', '1년 골프 구매'])
    names.append([None, '자사', '자사(ADID)', '6개월 전체 구매자'])
    b = io.BytesIO()
    wb.save(b)
    return b.getvalue()


def test_reads_rows_near_apply_day():
    got = mm.fetch(LINK, '2026-12-22', transport=lambda u, t: book())
    assert [r['pno'] for r in got['rows']] == ['900001', '900002', '900003']
    a, b, c = got['rows']
    assert a['text'] == '1년 골프 구매 40세 이상' and a['opt'] == '전환_구매' and a['grp'] == '골프(ADID)' and a['product'] == '비즈보드'
    assert b['text'] == '1년 여성 구매' and (b['from'], b['to']) == ('2026-12-28', '2027-01-03')
    assert c['text'] == ''
    assert got['names'] == [{'grp': '골프(ADID)', 'text': '1년 골프 구매'}, {'grp': '자사(ADID)', 'text': '6개월 전체 구매자'}]


def test_wide_reads_every_period_and_hidden_tabs():
    got = mm.fetch(LINK, '2026-12-22', wide=True, transport=lambda u, t: book())
    assert [r['pno'] for r in got['rows']] == ['900001', '900002', '900003', '900004', '900005', '1']
    assert got['rows'][3]['from'] == '2025-12-21'
    a = dict(got['rows'][0], text='고치기 전')
    assert mm._key(a) == mm._key(got['rows'][0])      # 보관본과 견줄 때 타겟 글은 보지 않는다


def test_errors_and_link():
    wb = openpyxl.Workbook()
    b = io.BytesIO()
    wb.save(b)
    with pytest.raises(bs.SheetError, match='미디어믹스'):
        mm.read(b.getvalue(), dt.date(2026, 12, 22))
    with pytest.raises(bs.SheetError, match='링크'):
        mm.fetch('https://example.com/', '2026-12-22', transport=lambda u, t: pytest.fail('요청하면 안 됨'))
    assert mm.default_link({'MEDIA_MIX_URL': ' a '}) == 'a' and mm.default_link({}) == ''
    assert mm.term('11/2(월)~11/8일)', 2026) == (dt.date(2026, 11, 2), dt.date(2026, 11, 8)) and mm.term('미정', 2026) is None
