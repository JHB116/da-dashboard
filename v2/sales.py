# -*- coding: utf-8 -*-
"""판매 리스트(주문상세 엑셀 · csv) → 판매상품 화면용 백업 섹션

- 원천: 매일 받는 '전일자 판매 스타일 리스트'. 첫 행 헤더(정산일 · 상품코드 · AF코드 · 거래액 …), 한 행 = 주문상세 하나.
- 정산일 × 상품 × AF코드 × 매장유형그룹으로 합산한다. 주문번호 · 주문상세번호는 담지 않는다.
- 구매수량이 음수인 행 = 반품 · 취소. 판매와 반품을 따로 합산한다(순거래액 = 판매 − 반품).
- 같은 정산일이 여러 파일에 있으면 뒤(수정시각이 늦은) 파일의 그 날짜 전체를 쓴다.
"""
from __future__ import annotations

from pathlib import Path

import pandas as pd

import build_data as bd

VERSION = 1
KEEP_DAYS = 92                   # sales.js KEEP_DAYS 와 같다
KEY_COL = '주문상세번호'          # DA 로데이터와 가려내는 컬럼
TEXT = {'정산일': None, '상품코드': 'p', '상품명': 'n', '브랜드명': 'b', '대카테고리': 'c1', '중카테고리': 'c2', '소카테고리': 'c3',
        '정상이월입점': 'st', 'AF코드': 'a', '하위제휴사': 'an', '상위제휴사': 'ag', '매장유형그룹명': 'c'}
NUMS = ['소비자가', '거래액', '판매액', '구매수량']
NEED = [*TEXT, *NUMS]
MASTER = ['n', 'b', 'c1', 'c2', 'c3', 'st']
METS = ['sg', 'sq', 'sl', 'sp', 'rg', 'rq']      # 판매: 거래액 · 수량 · 소비자가 · 판매액 / 반품: 거래액 · 수량 (모두 양수)


def read(path) -> pd.DataFrame:
    path = Path(path)
    with open(path, 'rb') as fh:
        head = fh.read(8)
    if head == b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1':
        raise ValueError(f'{path.name}: 암호 · 보안(DRM)이 걸렸거나 옛 .xls 형식입니다. 엑셀에서 열어 .xlsx 로 새로 저장한 파일을 쓰세요')
    if head[:4] == b'PK\x03\x04':
        eng = 'pyxlsb' if bd.sniff_kind(path) == 'xlsb' else 'openpyxl'
        with pd.ExcelFile(path, engine=eng) as xl:
            for sh in xl.sheet_names:                    # 헤더가 맞는 첫 시트
                cols = [str(c).strip() for c in xl.parse(sh, nrows=0).columns]
                if KEY_COL in cols:
                    df = xl.parse(sh)
                    break
            else:
                df = xl.parse(xl.sheet_names[0], nrows=0)
    else:
        enc, sep, _, errors = bd.sniff_csv(path)
        df = pd.read_csv(path, encoding=enc, sep=sep, dtype=str, keep_default_na=False, na_values=[''], encoding_errors=errors)
    df.columns = [str(c).strip() for c in df.columns]
    miss = [c for c in NEED if c not in df.columns]
    if miss:
        raise ValueError(f'{path.name}: 판매 리스트 형식이 아닙니다. 첫 행에 없는 컬럼: {", ".join(miss)}')
    dup = int(df.duplicated().sum()) if KEY_COL in df.columns else 0
    if dup:
        bd.log(f'  ! {path.name}: 모든 칸이 같은 행 {dup:,}개가 있습니다. 실적이 부풀려졌을 수 있으니 원천을 확인하세요(합산에는 포함)')
    return df[NEED]


def prep(raw: pd.DataFrame, name: str = '') -> pd.DataFrame:
    df = pd.DataFrame({'date': bd.parse_dates(raw['정산일'])})
    for src, k in TEXT.items():
        if k:
            df[k] = bd.clean_dim(raw[src], '')
    num = {c: bd.to_num(raw[c]).abs() for c in NUMS}
    qty = bd.to_num(raw['구매수량'])
    ret = (qty < 0) | ((qty == 0) & (bd.to_num(raw['거래액']) < 0))
    for k, c in (('sg', '거래액'), ('sq', '구매수량'), ('sl', '소비자가'), ('sp', '판매액')):
        df[k] = num[c].where(~ret, 0.0)
    for k, c in (('rg', '거래액'), ('rq', '구매수량')):
        df[k] = num[c].where(ret, 0.0)
    ok = df['date'].notna() & (df['p'] != '')
    if (~ok).any():
        bd.log(f'  ! {name}: 정산일이나 상품코드를 읽지 못한 행 {int((~ok).sum()):,}개 제외')
    return df[ok]


def encode(df: pd.DataFrame, files: list) -> dict:
    df = df.sort_values('date', kind='stable')
    # 상품명 앞 문구([시즌오프] 등)는 날마다 바뀐다 → 가장 최근 값
    prod = df.groupby('p', sort=True)[MASTER].last()
    af = df.groupby('a', sort=True)[['an', 'ag']].last()
    g = df.groupby(['date', 'p', 'a', 'c'], sort=True)[METS].sum().reset_index()
    dates = sorted(g['date'].unique())
    chs = sorted(g['c'].unique())
    ix = lambda vals: {v: i for i, v in enumerate(vals)}
    ints = lambda s: [int(round(x)) for x in s]
    return {
        'v': VERSION, 'files': files, 'dates': [pd.Timestamp(d).strftime('%Y-%m-%d') for d in dates],
        'prod': {'p': list(prod.index), **{k: list(prod[k]) for k in MASTER}},
        'af': {'a': list(af.index), 'n': list(af['an']), 'g': list(af['ag'])},
        'ch': chs,
        'f': {'d': ints(g['date'].map(ix(dates))), 'p': ints(g['p'].map(ix(prod.index))), 'a': ints(g['a'].map(ix(af.index))),
              'c': ints(g['c'].map(ix(chs))), **{k: ints(g[k]) for k in METS}},
    }


def build(paths) -> dict:
    paths = bd.by_mtime(paths)
    frames = []
    for p in paths:
        bd.log(f'[판매] {Path(p).name} 읽는 중…')
        f = prep(read(p), Path(p).name)
        new = set(f['date'].unique())
        frames = [x[~x['date'].isin(new)] for x in frames] + [f]
    df = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    if not len(df):
        raise ValueError('판매 리스트에서 읽은 데이터가 없습니다')
    df = df[df['date'] > df['date'].max() - pd.Timedelta(days=KEEP_DAYS)]
    sec = encode(df, [Path(p).name for p in paths])
    for d, x in df.groupby('date'):
        bd.log(f'  · {d:%Y-%m-%d}: {len(x):,}행 · 판매 {x["sg"].sum():,.0f}원 · 반품·취소 {x["rg"].sum():,.0f}원 · 순 {x["sg"].sum() - x["rg"].sum():,.0f}원')
    return sec
