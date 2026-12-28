# -*- coding: utf-8 -*-
"""AF코드 시트(구글 시트)에서 물어본 코드의 비용출처 · 기획전 · 매체 · 상품 · 캠페인만 읽기

- 당일 실적 표에는 AF코드와 이름만 있어, 로우에 아직 없는 새 코드는 이 시트로 어느 캠페인인지 안다.
- 파일이 커서 통째로 받으면 1분 반을 넘긴다. 링크에 적힌 탭(gid)에 구글 조회(gviz)로 물어본 코드의 행만 받는다. 저장하지 않는다.
- 받기 · 링크 검사 · 오류 안내는 budget_sheet.py 와 같다.
"""
from __future__ import annotations

import csv
import io
import re
from concurrent.futures import ThreadPoolExecutor
from functools import partial

import budget_sheet as bs

MAX_CODES, STEP = 2000, 250      # 한 번에 묻는 코드 수(주소 길이 제한)
# 화면(adjust.js readToday)의 구분 이름 → 제목 줄에서 찾을 열
COLS = {'af': r'AF_?코드$', 'afn': r'AF_?코드_?(이름|명)', 'src': r'비용_?출처', 'pno': r'기획전', 'camp': r'캠페인', 'sub': r'하위_?캠페인',
        'ch': r'채널', 'md': r'매체', 'pr': r'상품'}
NEED = {'af', 'src', 'md'}


def default_link(secrets):
    """Secrets 의 AF_CODE_URL (선택). 없으면 ''"""
    try:
        return str(secrets.get('AF_CODE_URL') or '').strip()
    except Exception:  # noqa: BLE001 - secrets.toml 이 아예 없을 때
        return ''


def _head(row):
    """제목 줄이면 {구분: 열 번호}. '매체명(한글)' 처럼 괄호가 붙은 제목도 읽는다"""
    names = [re.sub(r'[(（\[].*$', '', re.sub(r'\s+', '', c)) for c in row]
    ix = {k: next((i for i, n in enumerate(names) if re.match(p, n, re.I)), None) for k, p in COLS.items()}
    return ix if all(ix[k] is not None for k in NEED) else None


def _rows(link, gid, transport, **q):
    body = bs.download(link, transport, query={'tqx': 'out:csv', 'gid': gid, 'headers': 0, **q})
    try:
        return list(csv.reader(io.StringIO(body.decode('utf-8-sig'), newline='')))
    except (UnicodeDecodeError, csv.Error) as e:
        raise bs.SheetError('받은 AF코드 시트를 읽지 못했습니다. 잠시 뒤 다시 받아 주세요') from e


def _find_head(ask):
    """제목 줄의 열 번호. 숫자 행과 함께 물으면 숫자 열(기획전번호)의 제목이 빈칸으로 와서, 제목 줄까지만 묻는다"""
    ix = None
    for last in (2, 30):
        rows = ask(range=f'A1:AZ{last}')
        n = next((i for i, r in enumerate(rows, 1) if _head(r)), None)
        if n:
            ix = _head(rows[n - 1]) if n == last else next(filter(None, map(_head, ask(range=f'A{n}:AZ{n}'))), None)
            break
    if not ix:
        raise bs.SheetError("이 탭에서 AF코드 · 비용출처 · 매체명 열을 찾지 못했습니다. AF코드 시트의 '사용_DA' 탭을 연 상태의 주소를 넣어 주세요")
    return ix


def _col(i):
    return chr(65 + i) if i < 26 else 'A' + chr(39 + i)


def fetch(link, codes, transport=bs._get):
    want = sorted({c for c in map(str, codes if isinstance(codes, list) else []) if re.fullmatch(r'[A-Za-z0-9_-]{1,40}', c)})[:MAX_CODES]
    if not want:
        raise bs.SheetError('찾을 AF코드가 없습니다')
    gid = re.search(r'[?#&]gid=(\d+)', str(link or ''))
    ask = partial(_rows, link, gid.group(1) if gid else '0', transport)
    ix = {k: i for k, i in _find_head(ask).items() if i is not None}
    keys, af = list(ix), _col(ix['af'])
    sel = ', '.join(dict.fromkeys(_col(i) for i in ix.values()))
    pos = {c: n for n, c in enumerate(sel.split(', '))}
    tqs = [f"select {sel} where {af} matches '{'|'.join(want[i:i + STEP])}'" for i in range(0, len(want), STEP)]
    with ThreadPoolExecutor(4) as ex:
        parts = list(ex.map(lambda tq: ask(tq=tq), tqs))
    got, asked = {}, set(want)
    for row in (r for p in parts for r in p):
        v = {k: row[pos[_col(ix[k])]].strip()[:200] for k in keys if pos[_col(ix[k])] < len(row)}
        code = v.pop('af', '')
        if code in asked:      # 같은 코드가 여러 번 적혀 있으면 아래(최근) 행
            got[code] = {k: x for k, x in v.items() if x}
    return got
