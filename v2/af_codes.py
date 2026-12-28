# -*- coding: utf-8 -*-
"""AF코드 시트(구글 시트)에서 물어본 코드의 비용출처 · 기획전 · 매체 · 상품 · 캠페인만 읽기

- 당일 실적 표에는 AF코드와 이름만 있어, 로우에 아직 없는 새 코드는 이 시트로 어느 캠페인인지 안다.
- 파일이 커서 링크에 적힌 탭(gid) 하나만 CSV 로 받는다. 물어본 코드의 행만 돌려주고 저장하지 않는다.
- 받기 · 링크 검사 · 오류 안내는 budget_sheet.py 와 같다.
"""
from __future__ import annotations

import csv
import io
import re

import budget_sheet as bs

MAX_CODES = 5000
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


def find(body, codes):
    try:
        text = body.decode('utf-8-sig')
    except UnicodeDecodeError as e:
        raise bs.SheetError('받은 AF코드 시트를 읽지 못했습니다. 잠시 뒤 다시 받아 주세요') from e
    want, ix, got = {str(c).strip() for c in codes[:MAX_CODES]}, None, {}
    for n, row in enumerate(csv.reader(io.StringIO(text, newline=''))):
        if ix is None:
            ix = _head(row) if n < 60 else None
            if ix is None and n >= 60:
                break
            continue
        code = row[ix['af']].strip() if ix['af'] < len(row) else ''
        if code in want:      # 같은 코드가 여러 번 적혀 있으면 아래(최근) 행
            got[code] = {k: row[i].strip()[:200] for k, i in ix.items() if k != 'af' and i is not None and i < len(row) and row[i].strip()}
    if ix is None:
        raise bs.SheetError("이 탭에서 AF코드 · 비용출처 · 매체명 열을 찾지 못했습니다. AF코드 시트의 '사용_DA' 탭을 연 상태의 주소를 넣어 주세요")
    return got


def fetch(link, codes, transport=bs._get):
    if not isinstance(codes, list) or not codes:
        raise bs.SheetError('찾을 AF코드가 없습니다')
    gid = re.search(r'[?#&]gid=(\d+)', str(link or ''))
    return find(bs.download(link, transport, tab=gid.group(1) if gid else '0'), codes)
