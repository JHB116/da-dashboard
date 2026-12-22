# -*- coding: utf-8 -*-
"""일일보고서 로우(광고 전체) → 전체 비교 화면용 백업 섹션(bench.ad)

- 원천: 광고 첫구매 대시보드에 넣는 일일보고서 xlsb(전체 파일이든 로우 시트만 뽑은 파일이든) · xlsx · csv.
  시트는 '로우'와 'YY년_로우'(예: 25년_로우 · 26년_로우)를 **모두** 읽는다 — 지난 연도 시트가 있어야 전년비가 나온다.
- 광고유형 나누기는 광고 첫구매 대시보드(ad-first-dashboard build_data.classify)와 같은 규칙. 7개 유형에 들지 않는 행은 빼고 금액을 로그에 남긴다.
- 날짜 × 광고유형 합계만 담는다(캠페인 · 매체는 버림). 같은 날짜가 여러 파일에 있으면 뒤(수정시각이 늦은) 파일 값을 쓴다.
- 섹션 형식은 bench.js 머리말과 같다: {v, dates, ad: {광고유형: {cost, uv, join, tpay, npay, trev, nrev, fp, fpr}}}
"""
from __future__ import annotations

import re
from pathlib import Path

import pandas as pd

import build_data as bd

VERSION = 1
ROW_SHEET_RE = re.compile(r'^\s*(?:(\d{2})년_)?로우\s*$')       # '로우' · '26년_로우'
DATE = '기간_일자'
DIMS = {'구분_광고유형': 'at', '구분_채널': 'ch', '구분_매체명': 'md'}
# bench.js METS 와 같은 순서 · 같은 정의(DA 로데이터 build_data.ROW_METRICS 의 같은 키와 같은 컬럼)
METRICS = {
    '지표_광고비': 'cost',
    '지표_UV(전체)': 'uv',
    '지표_가입회원': 'join',
    '지표_총결제고객수': 'tpay',
    '지표_순결제고객수': 'npay',
    '지표_총결제거래액': 'trev',
    '지표_순결제거래액': 'nrev',
    '지표_순결제고객수(첫구매)': 'fp',
    '지표_순결제거래액(첫구매)': 'fpr',
    # 광고유형별 실적(광고 첫구매 대시보드와 같은 지표)용
    '지표_UV(비회원)': 'uvn',               # 없으면 UV(전체) − UV(회원)
    '지표_총결제고객수(첫구매)': 'fpt',      # 첫구매객수 (광고 첫구매 대시보드의 첫구매 = 총결제)
    '지표_총결제거래액(첫구매)': 'fprt',     # 첫구매거래액
    '지표_당년신규순결제고객수': 'nb',       # 순결제신규고객수
    '지표_당년신규순결제거래액': 'nbr',      # 순결제신규거래액
}
METS = list(METRICS.values())
MEMBER_UV = '지표_UV(회원)'                 # 비회원UV 계산용 보조 컬럼(백업에는 넣지 않음)
# 원천마다 다른 이름 (광고 첫구매 대시보드 ROW_ALIASES 와 같다)
ALIASES = {
    '지표_UV(비회원)': ['지표_비회원UV', '지표_UV_비회원', '지표_비회원 UV'],
    MEMBER_UV: ['지표_회원UV', '지표_UV_회원', '지표_회원 UV'],
    '지표_당년신규순결제고객수': ['지표_순결제고객수(당년신규)'],
    '지표_당년신규순결제거래액': ['지표_순결제거래액(당년신규)'],
}
WANT = [DATE, *DIMS, *METRICS, MEMBER_UV]
TYPES = ['브랜드검색광고', '사이트검색광고', '쇼핑검색광고', 'DA', 'DA(페이먼츠)', '메시지', 'PA']
PAY_MEDIA = ['PAYCO', '토스']


def _key(c) -> str:
    """헤더 비교용 — 전각 괄호 · 공백 차이(예: '지표_UV （전체）')는 같은 컬럼으로 본다"""
    return str(c if c is not None else '').strip().replace('（', '(').replace('）', ')').replace(' ', '')


WANT_KEY = {_key(c): c for c in WANT}


def _pick(header: list) -> list:
    """원천 헤더 → WANT 순서의 열 번호(없으면 None)"""
    keys = [_key(h) for h in header]
    def one(c):
        for n in (c, *ALIASES.get(c, [])):
            if _key(n) in keys:
                return keys.index(_key(n))
        return None
    return [one(c) for c in WANT]


def _sheets(names: list) -> list:
    """읽을 로우 시트들 — '로우' · 'YY년_로우'. 없으면 첫 시트"""
    hit = [s for s in names if ROW_SHEET_RE.match(str(s))]
    return hit or names[:1]


def _frame(rows: list, name: str, idx: list) -> pd.DataFrame:
    if idx[0] is None:
        raise ValueError(f'{name}: 첫 행에 "{DATE}" 컬럼이 없습니다 (일일보고서 로우 시트인지 확인)')
    if idx[1] is None:
        raise ValueError(f'{name}: 첫 행에 "구분_광고유형" 컬럼이 없습니다 (일일보고서 로우 시트인지 확인)')
    return pd.DataFrame(rows, columns=WANT)


def iter_file(path: Path):
    """(시트 이름, 원천 덩어리, 원천에 없던 지표) — WANT 컬럼만"""
    path = Path(path)
    kind = bd.sniff_kind(path) if path.suffix.lower() != '.pkl' else 'pkl'
    if kind == 'unknown' and path.suffix.lower() == '.csv':        # 헤더에 기간_일자가 없는 csv 도 읽어 보고 아래에서 알린다
        kind = 'csv'
    if kind == 'pkl':                                   # 테스트용
        df = pd.read_pickle(path)
        idx = _pick(list(df.columns))
        yield path.name, _frame([tuple(r[i] if i is not None else None for i in idx) for r in df.itertuples(index=False)], path.name, idx), [c for c, i in zip(WANT, idx) if i is None]
        return
    if kind == 'xlsb':
        from pyxlsb import open_workbook
        with open_workbook(str(path)) as wb:
            for sh_name in _sheets(wb.sheets):
                bd.log(f'  · {path.name} [{sh_name}] 읽는 중…')
                rows, idx = [], None
                with wb.get_sheet(sh_name) as sh:
                    for n, r in enumerate(sh.rows()):
                        vals = [c.v for c in r]
                        if idx is None:
                            idx = _pick(vals)
                            if idx[0] is None:
                                break
                            continue
                        rows.append(tuple(vals[i] if i is not None and i < len(vals) else None for i in idx))
                        if n and n % 200_000 == 0:
                            bd.log(f'    … {n:,}행')
                if idx is None or idx[0] is None:
                    bd.log(f'  ! {path.name} [{sh_name}]: 첫 행에 "{DATE}" 가 없어 건너뜀')
                    continue
                yield sh_name, _frame(rows, f'{path.name} [{sh_name}]', idx), [c for c, i in zip(WANT, idx) if i is None]
    elif kind == 'xlsx':
        xl = pd.ExcelFile(path, engine='openpyxl')
        for sh_name in _sheets(xl.sheet_names):
            bd.log(f'  · {path.name} [{sh_name}] 읽는 중…')
            raw = xl.parse(sh_name, dtype=object)
            idx = _pick(list(raw.columns))
            yield sh_name, _frame([tuple(r[i] if i is not None else None for i in idx) for r in raw.itertuples(index=False)], path.name, idx), [c for c, i in zip(WANT, idx) if i is None]
    elif kind == 'csv':
        enc, sep, header, errors = bd.sniff_csv(path)
        idx = _pick(header)
        use = [header[i] for i in idx if i is not None]
        raw = pd.read_csv(path, encoding=enc, sep=sep, usecols=use, dtype=str, keep_default_na=False, na_values=[''], encoding_errors=errors)
        df = pd.DataFrame({c: (raw[header[i]] if i is not None else None) for c, i in zip(WANT, idx)})
        _frame([], path.name, idx)
        yield 'csv', df, [c for c, i in zip(WANT, idx) if i is None]
    else:
        raise ValueError(f'{path.name}: 엑셀 · csv 형식으로 읽을 수 없는 파일입니다'
                         + (' (암호 · 보안(DRM)이 걸렸거나 옛 .xls 형식)' if kind == 'ole' else ' (보안(DRM)이 걸렸거나 OneDrive 에서 아직 내려받지 않은 파일일 수 있음)')
                         + ' — 엑셀에서 열어 .xlsb 로 새로 저장한 파일을 쓰세요')


def classify(at: pd.Series, ch: pd.Series, md: pd.Series) -> pd.Series:
    """광고유형 — 광고 첫구매 대시보드와 같은 규칙 (일보고서 시트와 일치 확인된 규칙)"""
    pay = (at == 'DA') & (md.isin(PAY_MEDIA) | (ch == '링크사'))
    out = pd.Series(None, index=at.index, dtype=object)
    out[(at == 'SA') & (ch == '브랜드검색')] = '브랜드검색광고'
    out[(at == 'SA') & ch.isin(['사이트검색광고', '사이트검색'])] = '사이트검색광고'
    out[(at == 'SA') & (ch == '쇼핑검색광고')] = '쇼핑검색광고'
    out[(at == 'DA') & ~pay] = 'DA'
    out[pay] = 'DA(페이먼츠)'
    out[at == 'Message'] = '메시지'
    out[at == 'PA'] = 'PA'
    return out


def prep(raw: pd.DataFrame, name: str) -> pd.DataFrame:
    """원천 덩어리 → date · type · 지표 (7개 유형 밖 · 날짜 못 읽은 행은 빼고 로그)"""
    df = pd.DataFrame({'date': bd.parse_dates(raw[DATE])})
    dim = {k: bd.clean_dim(raw[c], '') for c, k in DIMS.items()}
    df['type'] = classify(dim['at'], dim['ch'], dim['md'])
    for c, k in METRICS.items():
        df[k] = bd.to_num(raw[c])
    # 비회원UV 칸이 비어 있고 회원UV 가 있으면 UV(전체) − UV(회원)
    calc = (raw['지표_UV(비회원)'].isna() & raw[MEMBER_UV].notna()).to_numpy()
    if calc.any():
        df.loc[calc, 'uvn'] = (df['uv'] - bd.to_num(raw[MEMBER_UV]))[calc]
    bad = df['date'].isna()
    if bad.any():
        bd.log(f'  ! {name}: 날짜를 읽지 못한 행 {int(bad.sum()):,}개 제외')
    out = df['type'].isna() & ~bad
    if out.any():
        x = df[out].assign(at=dim['at'][out], ch=dim['ch'][out]).groupby(['at', 'ch'])[['cost', 'trev']].sum()
        x = x[(x['cost'] != 0) | (x['trev'] != 0)]
        for (a, c), r in x.iterrows():
            bd.log(f'  · {name}: 7개 광고유형 밖이라 뺌 — 광고유형 {a or "(빈칸)"} · 채널 {c or "(빈칸)"} · 광고비 {r["cost"]:,.0f} · 총결제거래액 {r["trev"]:,.0f}')
    return df[~bad & ~df['type'].isna()]


def build(paths) -> dict:
    paths = bd.by_mtime(paths)
    frames = []
    for p in paths:
        bd.log(f'[광고 전체] {Path(p).name}')
        file_parts = []
        for sh, raw, miss in iter_file(p):
            # 원천에 없는 지표 = 그 시트 날짜는 '데이터 없음'(0 이 아님). 비회원UV 는 회원UV 가 있으면 계산
            na = [METRICS[c] for c in miss if c in METRICS and not (c == '지표_UV(비회원)' and MEMBER_UV not in miss)]
            if na:
                bd.log(f'  ! {Path(p).name} [{sh}]: 원천에 없는 지표(이 시트 날짜는 데이터 없음) — {", ".join(c for c in miss if c in METRICS)}')
            f = prep(raw, f'{Path(p).name} [{sh}]')
            for m in na:
                f[m] = float('nan')
            file_parts.append(f.groupby(['date', 'type'], sort=False)[METS].sum(min_count=1).reset_index())
        if not file_parts:
            continue
        f = pd.concat(file_parts, ignore_index=True).groupby(['date', 'type'])[METS].sum(min_count=1).reset_index()
        new = set(f['date'].unique())
        frames = [x[~x['date'].isin(new)] for x in frames] + [f]      # 같은 날짜는 뒤 파일
    df = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    if not len(df):
        raise ValueError('일일보고서 로우에서 읽은 데이터가 없습니다 (로우 · YY년_로우 시트 확인)')
    dates = sorted(df['date'].unique())
    full = pd.MultiIndex.from_product([dates, TYPES], names=['date', 'type'])
    # 날짜별 '데이터 없음' 지표 — 그날 어떤 행에도 값이 없으면(원천에 컬럼이 없던 시트) 날짜 번호를 na 에
    nad = df.groupby('date')[METS].apply(lambda x: x.isna().all())
    na = {m: [i for i, d in enumerate(dates) if nad.loc[d, m]] for m in METS}
    na = {m: v for m, v in na.items() if v}
    g = df.groupby(['date', 'type'])[METS].sum().reindex(full, fill_value=0)
    ad = {t: {m: [int(round(v)) for v in g.xs(t, level='type')[m]] for m in METS} for t in TYPES}
    ds = [pd.Timestamp(d).strftime('%Y-%m-%d') for d in dates]
    by_year = df.assign(y=df['date'].dt.year).groupby('y')[['cost', 'trev']].sum()
    for y, r in by_year.iterrows():
        bd.log(f'  · {y}년: 광고비 {r["cost"]:,.0f} · 총결제거래액 {r["trev"]:,.0f}')
    bd.log(f'  · 날짜 {ds[0]} ~ {ds[-1]} ({len(ds)}일)')
    for m, ix in na.items():
        bd.log(f'  · {m}: 데이터 없는 날짜 {len(ix)}일 ({ds[ix[0]]} ~ {ds[ix[-1]]})')
    return {'v': VERSION, 'files': [Path(p).name for p in paths], 'dates': ds, 'ad': ad, **({'na': {'ad': na}} if na else {})}
