# -*- coding: utf-8 -*-
"""af_codes — AF코드 시트에서 물어본 코드만 읽기 (가짜 시트)"""
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import af_codes as ac  # noqa: E402
import budget_sheet as bs  # noqa: E402

LINK = 'https://docs.google.com/spreadsheets/d/' + 'x' * 44 + '/edit?gid=123#gid=123'
HEAD = '"","","비용출처","기획전 번호","AF코드","AF코드명","키워드/소재","캠페인","하위캠페인","채널","매체명","상품명","브랜드/기획전"\n'
ROWS = '''"ZZ001","M카카오비즈보드_가짜(ADID)_1","거래액확대","900001","가짜행사","가짜하위","포탈","카카오","비즈보드"
"ZZ001","고친 행","신규고객확대","900002","가짜행사2","","포탈","카카오","디스플레이"
'''


def google(top=1):
    """제목 줄이 top+1 번째 행인 시트. 숫자 행과 함께 물으면 기획전번호 제목이 비어서 온다"""
    seen = []

    def get(url, timeout):
        assert '/gviz/tq?' in url
        q = {k: v[0] for k, v in parse_qs(urlparse(url).query).items()}
        seen.append(q)
        if 'tq' in q:
            return ROWS.encode()
        a, b = (int(x.lstrip('AZ')) for x in q['range'].split(':'))
        body = ['""\n'] * top + [HEAD if b <= top + 1 else HEAD.replace('기획전 번호', '', 1), '"","x"\n']
        return ''.join(body[a - 1:b]).encode()
    get.seen = seen
    return get


@pytest.mark.parametrize('top', [0, 1, 5])
def test_only_asked_codes_from_linked_tab(top):
    g = google(top)
    got = ac.fetch(LINK, ['ZZ001', '없음', "x' or 1=1"], transport=g)
    assert g.seen[-1]['gid'] == '123' and g.seen[-1]['tq'].endswith("where E matches 'ZZ001'")
    assert got == {'ZZ001': {'afn': '고친 행', 'src': '신규고객확대', 'pno': '900002', 'camp': '가짜행사2', 'ch': '포탈', 'md': '카카오', 'pr': '디스플레이'}}


def test_many_codes_are_split():
    g = google()
    ac.fetch(LINK, [f'ZZ{i:04d}' for i in range(600)], transport=g)
    assert sum('tq' in q for q in g.seen) == 3


def test_errors_and_link():
    with pytest.raises(bs.SheetError, match='사용_DA'):
        ac.fetch(LINK, ['a'], transport=lambda u, t: b'"a","b"\n"1","2"\n')
    with pytest.raises(bs.SheetError, match='공유'):
        ac.fetch(LINK, ['a'], transport=lambda u, t: b'<!DOCTYPE html><html>')
    with pytest.raises(bs.SheetError, match='링크'):
        ac.fetch('https://example.com/', ['a'], transport=lambda u, t: pytest.fail('요청하면 안 됨'))
    with pytest.raises(bs.SheetError, match='AF코드가 없습니다'):
        ac.fetch(LINK, [], transport=google())
    assert ac.default_link({'AF_CODE_URL': ' a '}) == 'a' and ac.default_link({}) == ''
