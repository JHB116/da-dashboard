# -*- coding: utf-8 -*-
"""예산시트(구글 시트) 받아오기 — '링크가 있는 모든 사용자' 공유일 때만 된다.

- 시트 전체를 xlsx 로 내려받아 적용일이 든 주차 탭(예: '1221주차' = 12/21 시작)을 골라 탭 구분 글로 돌려준다.
  글은 화면의 붙여넣기와 똑같이 adjust.js parseSheet 가 읽는다.
- 주소는 저장소에 두지 않는다. 화면에서 한 번 넣은 링크를 브라우저가 기억하거나 Secrets 의 BUDGET_SHEET_URL 을 쓴다. 서버는 받은 내용을 저장하지 않는다.
- 시트를 고치지 않는다(읽기만).
"""
from __future__ import annotations

import datetime as dt
import io
import re
import urllib.error
import urllib.parse
import urllib.request

import openpyxl

MAX_BYTES = 40 * 1024 * 1024
WD = '월화수목금토일'


class SheetError(Exception):
    """화면에 그대로 보여 줄 안내"""


def sheet_id(link):
    m = re.search(r'docs\.google\.com/spreadsheets/(?:u/\d+/)?d/([A-Za-z0-9_-]{20,100})', str(link or ''))
    if not m:
        raise SheetError('구글 시트 링크가 아닙니다. 예산시트 주소창의 주소를 그대로 붙여넣어 주세요')
    return m.group(1)


def default_link(secrets):
    """Secrets 의 BUDGET_SHEET_URL (선택). 없으면 ''"""
    try:
        return str(secrets.get('BUDGET_SHEET_URL') or '').strip()
    except Exception:  # noqa: BLE001 - secrets.toml 이 아예 없을 때
        return ''


def _get(url, timeout):
    with urllib.request.urlopen(url, timeout=timeout) as r:
        return r.read(MAX_BYTES + 1)


def download(link, transport=_get, timeout=60, query=None):
    """엑셀 전체. query 를 주면 구글의 조회 주소(gviz)로 필요한 행만 CSV 로"""
    url = f'https://docs.google.com/spreadsheets/d/{sheet_id(link)}/' + ('export?format=xlsx' if query is None else 'gviz/tq?' + urllib.parse.urlencode(query))
    try:
        body = transport(url, timeout)
    except urllib.error.HTTPError as e:
        if e.code in (401, 403, 404):
            raise SheetError("시트를 열 수 없습니다. 공유가 '링크가 있는 모든 사용자'인지, 링크가 맞는지 확인해 주세요") from e
        raise SheetError(f'구글이 오류를 돌려줬습니다({e.code}). 잠시 뒤 다시 받아 주세요') from e
    except (OSError, ValueError) as e:
        raise SheetError('구글 시트에 연결하지 못했습니다. 잠시 뒤 다시 받아 주세요') from e
    if len(body) > MAX_BYTES:
        raise SheetError('시트가 너무 큽니다(40MB 초과). 지난 주차 탭을 다른 파일로 옮겨 주세요')
    if not body.startswith(b'PK') if query is None else re.match(rb'\s*<(!doctype|html)', body, re.I):                       # 비공개 시트는 로그인 화면(HTML)이 온다
        raise SheetError("시트를 열 수 없습니다. 공유가 '링크가 있는 모든 사용자'인지 확인해 주세요")
    return body


def pick_tab(names, day):
    """'1221주차' = 월요일이 12/21 인 주. day 가 든 주의 월요일과 이름이 같은 탭.

    한 파일에 여러 해의 탭이 섞여 있어(작년 '1222주차' = 25/12/22 월) '가장 가까운 날짜'로 고르면 작년 탭이 잡힌다.
    같은 이름이 둘이면 앞쪽(최근) 탭.
    """
    mon = day - dt.timedelta(days=day.weekday())
    return next((n for n in names if re.search(rf'(?<!\d){mon:%m%d}\s*주차', n)), None)


def _text(v):
    if v is None:
        return ''
    if isinstance(v, bool):
        return 'TRUE' if v else 'FALSE'
    if isinstance(v, (dt.datetime, dt.date)):
        return f'{v.month}/{v.day}/{WD[v.weekday()]}'
    if isinstance(v, float):
        return str(int(v)) if v.is_integer() else repr(round(v, 4))
    return re.sub(r'[\t\r\n"]+', ' ', str(v)).strip()


def read_tab(body, day):
    try:
        wb = openpyxl.load_workbook(io.BytesIO(body), read_only=True, data_only=True)
    except Exception as e:  # noqa: BLE001 - openpyxl 은 깨진 파일마다 다른 예외를 낸다
        raise SheetError('받은 시트를 읽지 못했습니다. 잠시 뒤 다시 받아 주세요') from e
    try:
        tab = pick_tab(wb.sheetnames, day)
        if not tab:
            mon = day - dt.timedelta(days=day.weekday())
            raise SheetError(f"{day.month}/{day.day}이 든 주의 탭 '{mon:%m%d}주차'를 찾지 못했습니다. 탭 이름이 그 주 월요일 날짜인지 확인해 주세요. 최근 탭: {', '.join(wb.sheetnames[:5])}")
        ws = wb[tab]
        ws.reset_dimensions()
        rows = [[_text(v) for v in r] for r in ws.iter_rows(values_only=True)]
    finally:
        wb.close()
    while rows and not any(x and x != 'FALSE' for x in rows[-1]):        # 아래쪽 빈 체크박스 행
        rows.pop()
    return tab, '\n'.join('\t'.join(r) for r in rows)


def fetch(link, apply, transport=_get):
    try:
        day = dt.date.fromisoformat(str(apply))
    except ValueError as e:
        raise SheetError('적용일이 올바르지 않습니다') from e
    return read_tab(download(link, transport), day)
