# -*- coding: utf-8 -*-
"""미디어믹스(구글 시트)에서 타겟팅 내역만 읽기 — 받기 · 링크 검사 · 오류 안내는 budget_sheet.py 와 같다

- 숨긴 탭(지난 달 보관본)은 건너뛰고, 제목 줄에 '운영 주차'와 '타겟팅(1차제안)'이 있는 탭만 읽는다. 적용일 앞뒤의 행만 돌려준다.
- 드릴다운용(wide)은 숨긴 탭까지 모든 기간의 행을 돌려준다. 보이는 탭에 같은 행이 있으면 보관본은 버린다.
- 타겟팅은 '타겟팅 (최종)' → '피드백 반영' → '타겟팅(1차제안)' 순서로 본다. 이 칸들에는 '기존 그룹 사용' 같은 메모도 적혀 있어 타겟 설명처럼 보이는 글만 쓴다.
- '타겟네임리스트' 탭(그룹명 → 타겟)도 함께 돌려준다. 어느 예산시트 행에 붙일지는 adjust.js targeting 이 정한다.
"""
from __future__ import annotations

import datetime as dt
import io
import re

import openpyxl

import budget_sheet as bs

BACK, AHEAD = 60, 14          # 적용일 며칠 전에 끝난 행부터 며칠 뒤에 시작하는 행까지
IS_TARGET = re.compile(r'구매|장바구니|관심사|관심을|방문|연령|픽셀|리타겟|유사|\d+\s*세')
COLS = {'src': ('비용출처',), 'year': ('년도',), 'media': ('매체',), 'product': ('상품', '구분'), 'pno': ('기획전번호',), 'term': ('기간',),
        'opt': ('최적화',), 'camp': ('캠페인명(수정)', '캠페인명'), 'grp': ('그룹명(수정)', '그룹명'),
        'final': ('타겟팅(최종)',), 'fed': ('피드백반영',), 'first': ('타겟팅(1차제안)',)}


def default_link(secrets):
    """Secrets 의 MEDIA_MIX_URL (선택). 없으면 ''"""
    try:
        return str(secrets.get('MEDIA_MIX_URL') or '').strip()
    except Exception:  # noqa: BLE001 - secrets.toml 이 아예 없을 때
        return ''


def _sq(v):
    return re.sub(r'\s+', '', str(v if v is not None else ''))


def _one(v):
    return re.sub(r'\s+', ' ', str(v if v is not None else '')).strip()


def term(text, year):
    """'12/28(월)~1/3(일)' + 26년 → (시작, 끝). 못 읽으면 None"""
    m = re.findall(r'(\d{1,2})\s*/\s*(\d{1,2})', str(text or ''))
    if not m:
        return None
    try:
        a = dt.date(year, int(m[0][0]), int(m[0][1]))
        b = dt.date(year, int(m[-1][0]), int(m[-1][1]))
        return a, (b if b >= a else b.replace(year=year + 1))
    except ValueError:
        return None


def _target(v):
    """한 줄로 · 앞의 '-'와 뒤에 붙은 요일별 만원 메모('목: 7 금: 6')는 뗀다"""
    return re.sub(r'(\s*[월화수목금토일]\s*:\s*\d+(\.\d+)?만?)+\s*$', '', re.sub(r'^-\s*', '', _one(v)))[:600]


def _rows(rows, day):
    """day = None 이면 모든 기간"""
    head = next((i for i, r in enumerate(rows[:40]) if {'운영주차', '타겟팅(1차제안)'} <= {_sq(c) for c in r}), None)
    if head is None:
        return []
    names = [_sq(c) for c in rows[head]]
    ix = {k: next((names.index(n) for n in c if n in names), None) for k, c in COLS.items()}
    out = []
    for r in rows[head + 1:]:
        def g(k, r=r):
            i = ix[k]
            return r[i] if i is not None and i < len(r) else None
        y = re.search(r'\d{2,4}', str(g('year') or ''))
        if not y or not g('media'):
            continue
        t = term(g('term'), 2000 + int(y.group()) % 100)
        if not t or (day and (t[1] < day - dt.timedelta(days=BACK) or t[0] > day + dt.timedelta(days=AHEAD))):
            continue
        text = next((_target(g(k)) for k in ('final', 'fed', 'first') if IS_TARGET.search(str(g(k) or ''))), '')
        out.append({'src': _one(g('src')), 'media': _one(g('media')), 'product': _one(g('product')), 'pno': re.sub(r'\.0+$', '', _one(g('pno'))),
                    'camp': _one(g('camp')), 'grp': _one(g('grp')), 'text': text, 'opt': _one(g('opt'))[:40],
                    'from': t[0].isoformat(), 'to': t[1].isoformat()})
    return out


def _names(rows):
    head = next((i for i, r in enumerate(rows[:10]) if {'그룹명', '타겟'} <= {_sq(c) for c in r}), None)
    if head is None:
        return []
    h = [_sq(c) for c in rows[head]]
    a, b = h.index('그룹명'), h.index('타겟')
    out = []
    for r in rows[head + 1:]:
        grp = _one(r[a]) if a < len(r) else ''
        text = next((_target(c) for c in r[b:b + 1] + r[a + 1:b] if IS_TARGET.search(str(c or ''))), '')      # 한 칸 왼쪽에 적힌 행도 있다
        if grp and text:
            out.append({'grp': grp, 'text': text})
    return out


def _key(r):
    return tuple(r[k] for k in ('src', 'media', 'product', 'pno', 'camp', 'grp', 'from', 'to'))


def read(body, day, wide=False):
    try:
        wb = openpyxl.load_workbook(io.BytesIO(body), read_only=True, data_only=True)
    except Exception as e:  # noqa: BLE001 - openpyxl 은 깨진 파일마다 다른 예외를 낸다
        raise bs.SheetError('받은 미디어믹스를 읽지 못했습니다. 잠시 뒤 다시 받아 주세요') from e
    rows, old, names, found = [], [], [], False
    try:
        for ws in wb.worksheets:
            hidden = ws.sheet_state != 'visible'
            if hidden and not wide:
                continue
            ws.reset_dimensions()
            cells = [list(r) for r in ws.iter_rows(values_only=True, max_col=40)]
            if '타겟네임리스트' in _sq(ws.title):
                if not hidden:
                    names, found = _names(cells), True
            else:
                got = _rows(cells, None if wide else day)
                found = found or bool(got)
                if hidden:
                    old += got
                else:
                    rows += got
    finally:
        wb.close()
    if not found:
        raise bs.SheetError("미디어믹스에서 이 시기의 타겟팅을 찾지 못했습니다. 제목 줄에 '운영 주차'와 '타겟팅(1차제안)' 열이 있는 시트인지 확인해 주세요")
    seen = {_key(r) for r in rows}
    return {'rows': rows + [r for r in old if _key(r) not in seen], 'names': names}


def fetch(link, apply, wide=False, transport=bs._get):
    try:
        day = dt.date.fromisoformat(str(apply))
    except ValueError as e:
        raise bs.SheetError('적용일이 올바르지 않습니다') from e
    return read(bs.download(link, transport), day, wide)
