# -*- coding: utf-8 -*-
"""budget_sheet — 주차 탭 고르기 · 셀 글자 · 비공개/오류 안내 (실제 구글 접속 없이 가짜 transport, 가짜 시트)"""
import datetime as dt
import io
import sys
import urllib.error
from pathlib import Path

import openpyxl
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import budget_sheet as bs  # noqa: E402

LINK = 'https://docs.google.com/spreadsheets/d/' + 'x' * 44 + '/edit?gid=1#gid=1'


def book():
    wb = openpyxl.Workbook()
    wb.active.title = '안내'
    for name, first in (('1214주차', dt.datetime(2026, 12, 14)), ('1221주차', dt.datetime(2026, 12, 21))):
        ws = wb.create_sheet(name)
        ws.append([None, '세팅 일예산'])
        ws.append(['주예산', '비용출처', '매체', '상품명', '광고그룹명', '광고그룹ID', '기획전 번호', '상태', first, '12/22/화'])
        ws.append([280000, 'e영업', '카카오', '디스플레이', '그룹\n가', 1001, 900001.0, '집행중', 93333.33333, 'OFF'])
        ws.append([None, None, None, None, None, None, None, None, False, None])
    b = io.BytesIO()
    wb.save(b)
    return b.getvalue()


def test_fetch_picks_week_tab_and_reads_cells():
    seen = []
    tab, text = bs.fetch(LINK, '2026-12-25', transport=lambda u, t: seen.append(u) or book())
    assert tab == '1221주차' and seen == ['https://docs.google.com/spreadsheets/d/' + 'x' * 44 + '/export?format=xlsx']
    rows = [r.split('\t') for r in text.split('\n')]
    assert len(rows) == 3 and rows[1][8:] == ['12/21/월', '12/22/화']
    assert rows[2] == ['280000', 'e영업', '카카오', '디스플레이', '그룹 가', '1001', '900001', '집행중', '93333.3333', 'OFF']


def test_tab_over_new_year_and_missing():
    assert bs.pick_tab(['1221주차', '1228주차', '0104주차'], dt.date(2027, 1, 2)) == '1228주차'
    assert bs.pick_tab(['1221주차'], dt.date(2026, 12, 28)) is None
    with pytest.raises(bs.SheetError, match='1228주차'):
        bs.fetch(LINK, '2026-12-30', transport=lambda u, t: book())


def test_errors_are_explained():
    def deny(u, t):
        raise urllib.error.HTTPError(u, 401, 'no', {}, None)
    with pytest.raises(bs.SheetError, match='공유'):
        bs.fetch(LINK, '2026-12-22', transport=deny)
    with pytest.raises(bs.SheetError, match='공유'):
        bs.fetch(LINK, '2026-12-22', transport=lambda u, t: b'<html>login')
    for bad in ('https://example.com/spreadsheets/d/' + 'x' * 44, 'file:///etc/passwd', ''):
        with pytest.raises(bs.SheetError, match='링크'):
            bs.fetch(bad, '2026-12-22', transport=lambda u, t: pytest.fail('요청하면 안 됨'))


def test_default_link():
    class Missing:
        def get(self, k):
            raise FileNotFoundError
    assert bs.default_link({'BUDGET_SHEET_URL': f' {LINK} '}) == LINK and bs.default_link({}) == '' and bs.default_link(Missing()) == ''


def test_tab_ignores_last_year():
    names = ['1221주차', '1214주차', '시트54', '0601주차(수정)', '0601주차', '1229주차', '1222주차']      # 뒤의 둘은 작년
    assert [bs.pick_tab(names, dt.date(2026, 12, d)) for d in (21, 22, 27, 29)] == ['1221주차'] * 3 + [None]
    assert bs.pick_tab(names, dt.date(2026, 6, 3)) == '0601주차(수정)'
