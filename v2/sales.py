# -*- coding: utf-8 -*-
"""판매 리스트(주문상세 엑셀 · csv) → 판매상품 화면용 백업 섹션

- 원천: 매일 받는 '전일자 판매 스타일 리스트'. 첫 행 헤더(정산일 · 상품코드 · AF코드 · 거래액 …), 한 행 = 주문상세 하나.
- 정산일 × 상품 × AF코드 × 매장유형그룹으로 합산한다. 주문번호 · 주문상세번호는 담지 않는다.
- 구매수량이 음수인 행 = 반품 · 취소. 판매와 반품을 따로 합산한다(순거래액 = 판매 − 반품).
- 몰 전체는 최근 92일을 일별로, 그보다 오래된 기간은 월별 상품 합계로 담는다. DA 판매는 800일을 일별 그대로 담는다.
- 같은 정산일이 여러 파일에 있으면 뒤(수정시각이 늦은) 파일의 그 날짜 전체를 쓴다.
"""
from __future__ import annotations

import gc
import re
from pathlib import Path

import pandas as pd

import build_data as bd

VERSION = 1
KEEP_DAYS = 92                   # 몰 전체 일별 보관. 아래 넷은 sales.js 와 같다
DA_DAYS = 800                    # DA 일별 보관 (전년 비교까지)
MONTH_TOP = 5000                 # 월별 상품 합계에서 이름을 남기는 상품 수
REST, REST_NAME = '~', '그 외 상품'
DA_CH = 'LF몰'                   # DA 로데이터와 같이 LF몰 매장만
OTHER_CH = '그 밖'                     # 카테고리 일별은 매장을 LF몰 / 그 밖 둘로만 나눈다
FULL_SHEET = 1_000_000           # 이보다 긴 시트는 다음 시트로 이어진 것으로 본다(엑셀 한 시트 한도 1,048,576행)
CACHE_MIN = 20_000_000           # 이보다 큰 파일은 합산 결과를 저장해 둔다
KEY_COL = '주문상세번호'          # DA 로데이터와 가려내는 컬럼
TEXT = {'정산일': None, '상품코드': 'p', '상품명': 'n', '브랜드명': 'b', '대카테고리': 'c1', '중카테고리': 'c2', '소카테고리': 'c3',
        '정상이월입점': 'st', 'AF코드': 'a', '하위제휴사': 'an', '상위제휴사': 'ag', '매장유형그룹명': 'c'}
NUMS = ['소비자가', '거래액', '판매액', '구매수량']
NEED = [*TEXT, *NUMS]
OPTIONAL = {'중카테고리', '소카테고리', '상위제휴사'}      # 없어도 되는 컬럼
MASTER = ['n', 'b', 'c1', 'c2', 'c3', 'st']
METS = ['sg', 'sq', 'sl', 'sp', 'rg', 'rq']      # 판매: 거래액 · 수량 · 소비자가 · 판매액 / 반품: 거래액 · 수량 (모두 양수)


def _cell(v):
    """엑셀 칸 값 — 정수는 정수로(7000.0 → 7000), 빈 칸은 None"""
    if v == '' or v is None:
        return None
    return int(v) if type(v) is float and v.is_integer() else v


def _sheets(path):
    """시트마다 (이름, 행 반복자). calamine 이 있으면 10배쯤 빠르고, 없으면 openpyxl 로 한 줄씩 읽는다"""
    try:
        from python_calamine import CalamineWorkbook
    except ImportError:
        import openpyxl
        wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
        for ws in wb.worksheets:
            ws.reset_dimensions()                      # 크기 정보가 틀린 파일도 끝까지 읽는다
            yield ws.title, ws.iter_rows(values_only=True)
        return
    wb = CalamineWorkbook.from_path(str(path))
    for name in wb.sheet_names:
        yield name, wb.get_sheet_by_name(name).iter_rows()


def _read_excel(path) -> tuple:
    """필요한 열만 읽은 표, 모든 칸이 같은 행 수. 한 시트가 꽉 차 다음 시트로 이어진 파일은 이어 읽는다"""
    rows, dup, first, memo, seen = [], 0, None, {}, set()
    for name, it in _sheets(path):
        it = iter(it)
        head = [str(c).strip() if c is not None else '' for c in next(it, [])]
        if KEY_COL not in head:
            first = first if first is not None else head
            continue
        if rows:
            if len(rows) < FULL_SHEET:
                bd.log(f'  ! {path.name}: 판매 리스트 시트가 여러 개입니다. 첫 시트만 쓰고 "{name}" 부터는 넣지 않았습니다')
                break
            bd.log(f'  · {path.name}: "{name}" 시트를 이어서 읽습니다')
        _need(head, path.name)
        ix = [head.index(c) if c in head else None for c in NEED]
        for r in it:
            if all(v is None or v == '' for v in r):
                continue
            h = hash(tuple(r))
            if h in seen:
                dup += 1
            seen.add(h)
            n = len(r)
            rows.append(tuple(memo.setdefault(v, v) for v in (_cell(r[i]) if i is not None and i < n else None for i in ix)))
    if not rows:
        _need(first or [], path.name)
    return pd.DataFrame(rows, columns=NEED), dup


def _need(cols, name):
    miss = [c for c in NEED if c not in cols and c not in OPTIONAL]
    if miss:
        raise ValueError(f'{name}: 판매 리스트 형식이 아닙니다. 첫 행에 없는 컬럼: {", ".join(miss)}\n    파일에 있는 컬럼: {", ".join(c for c in cols if c) or "없음"}')
    lack = [c for c in NEED if c not in cols]
    if lack:
        bd.log(f'  ! {name}: {", ".join(lack)} 컬럼이 없어 빈 값으로 둡니다')


def read(path) -> pd.DataFrame:
    path = Path(path)
    with open(path, 'rb') as fh:
        head = fh.read(8)
    if head == b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1':
        raise ValueError(f'{path.name}: 암호 · 보안(DRM)이 걸렸거나 옛 .xls 형식입니다. 엑셀에서 열어 .xlsx 로 새로 저장한 파일을 쓰세요')
    if head[:4] == b'PK\x03\x04' and bd.sniff_kind(path) != 'xlsb':
        df, dup = _read_excel(path)
    else:
        if head[:4] == b'PK\x03\x04':
            with pd.ExcelFile(path, engine='pyxlsb') as xl:
                names = [sh for sh in xl.sheet_names if KEY_COL in [str(c).strip() for c in xl.parse(sh, nrows=0).columns]]
                df = xl.parse((names or xl.sheet_names)[0])
        else:
            enc, sep, _, errors = bd.sniff_csv(path)
            df = pd.read_csv(path, encoding=enc, sep=sep, dtype=str, keep_default_na=False, na_values=[''], encoding_errors=errors)
        df.columns = [str(c).strip() for c in df.columns]
        _need(list(df.columns), path.name)
        dup = int(df.duplicated().sum()) if KEY_COL in df.columns else 0
        df = df.reindex(columns=NEED)
    if dup:
        bd.log(f'  ! {path.name}: 모든 칸이 같은 행 {dup:,}개가 있습니다. 실적이 부풀려졌을 수 있으니 원천을 확인하세요(합산에는 포함)')
    return df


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


# ── AF코드 이름 → DA 여부, 스타일 코드 (sales.js media · styleKey 와 같은 규칙 — tests/test_sales_hist.py 가 대조한다) ──
def is_da(name: str) -> bool:
    raw = re.sub(r'[\s_]+', '', re.sub(r'^\[[^\]]*\]\s*', '', str(name or '')))
    n = re.sub(r'^[MW](?=[가-힣])', '', raw)
    return bool(re.match(r'카카오(톡?비즈보드|모먼트|채널검색광고)|인스타그램|페이스북|버즈빌|당근마켓|유튜브|캐시슬라이드', n)
                or re.match(r'[MW]다음', raw) or re.match(r'네이버GFA', n, re.I))


def style_key(code: str) -> str:
    return code[:9] if len(code) == 11 and 'XX' not in code else code


def encode(df: pd.DataFrame, files: list, dates=None) -> dict:
    """dates: 실적이 없는 날도 '받은 날짜'로 남길 때 준다"""
    # 상품 = 코드 × 구분(정상 · 이월 · 입점). 정상으로 팔리다 이월이 된 상품도 판매 당시 구분으로 남긴다
    df = df.assign(k=df['p'].astype(str) + '\t' + df['st'].astype(str)).sort_values('date', kind='stable')
    # 상품명 앞 문구([시즌오프] 등)는 날마다 바뀐다 → 가장 최근 값
    prod = df.groupby('k', sort=True)[['p', *MASTER]].last()
    af = df.groupby('a', sort=True)[['an', 'ag']].last()
    g = df.groupby(['date', 'k', 'a', 'c'], sort=True)[METS].sum().reset_index()
    dates = sorted(dates if dates is not None else g['date'].unique())
    chs = sorted(g['c'].unique())
    ix = lambda vals: {v: i for i, v in enumerate(vals)}
    ints = lambda s: [int(round(x)) for x in s]
    return {
        'v': VERSION, 'files': files, 'dates': [pd.Timestamp(d).strftime('%Y-%m-%d') for d in dates],
        'prod': {'p': list(prod['p']), **{k: list(prod[k]) for k in MASTER}},
        'af': {'a': list(af.index), 'n': list(af['an']), 'g': list(af['ag'])},
        'ch': chs,
        'f': {'d': ints(g['date'].map(ix(dates))), 'p': ints(g['k'].map(ix(prod.index))), 'a': ints(g['a'].map(ix(af.index))),
              'c': ints(g['c'].map(ix(chs))), **{k: ints(g[k]) for k in METS}},
    }


# ── 파일 하나 → 일별 합산 · DA 일별 · 월별 상품 합산 ──
def _month(df: pd.DataFrame) -> pd.DataFrame:
    """월 × 스타일(컬러 합침) × 구분 × 매장유형그룹. 이름 · 분류는 그달 가장 많이 팔린 코드의 값"""
    m = df.assign(m=df['date'].dt.to_period('M').dt.start_time, s=df['p'].map({p: style_key(p) for p in df['p'].unique()}))
    best = m.groupby(['m', 's', 'st', 'p'])['sg'].sum().reset_index().sort_values(['sg', 'p'], ascending=[False, True], kind='stable').drop_duplicates(['m', 's', 'st'])
    name = df.sort_values('date', kind='stable').groupby(['p', 'st'])[[k for k in MASTER if k != 'st']].last()
    best = best.join(name, on=['p', 'st'])[['m', 's', *MASTER]]
    return m.groupby(['m', 's', 'st', 'c'])[METS].sum().reset_index().merge(best, on=['m', 's', 'st'])


def _cat(df: pd.DataFrame) -> pd.DataFrame:
    """일 × 대카테고리 × 중카테고리 × 구분 × (LF몰 / 그 밖의 매장) — 상품 이름 없이 합계만. 몰 전체도 2년치를 날짜로 비교할 수 있게"""
    c = df.assign(c=df['c'].where(df['c'] == DA_CH, OTHER_CH)).groupby(['date', 'c1', 'c2', 'st', 'c'])[METS].sum().reset_index()
    return c.assign(p=REST + c['c1'] + '|' + c['c2'], n='', b='', c3='', a='', an='', ag='')


def _part(path: Path, drop=()) -> dict:
    df = prep(read(path), path.name)
    if len(drop):
        df = df[~df['date'].isin(drop)]
    for d, x in df.groupby('date')[['sg', 'rg']].sum().iterrows() if df['date'].nunique() <= 7 else ():
        bd.log(f'  · {d:%Y-%m-%d}: 판매 {x["sg"]:,.0f}원 · 반품·취소 {x["rg"]:,.0f}원 · 순 {x["sg"] - x["rg"]:,.0f}원')
    if df['date'].nunique() > 7:
        bd.log(f'  · {df["date"].min():%Y-%m-%d} ~ {df["date"].max():%Y-%m-%d} {df["date"].nunique()}일 · {len(df):,}행 · 순 {df["sg"].sum() - df["rg"].sum():,.0f}원')
    keys = ['date', 'p', 'st', 'a', 'c']
    day = df.groupby(keys, sort=True).agg({**{k: 'sum' for k in METS}, **{k: 'last' for k in [*MASTER, 'an', 'ag'] if k != 'st'}}).reset_index()
    da = day['a'].map(day.drop_duplicates('a').set_index('a')['an'].map(is_da))
    return {'dates': sorted(df['date'].unique()), 'da': day[da.astype(bool) & (day['c'] == DA_CH)], 'mon': _month(df), 'cat': _cat(day), 'day': day}


def _cache_file(path: Path) -> Path:
    st = path.stat()
    return bd.CACHE_DIR / f'sales_{path.stem}.{st.st_size}.{st.st_mtime_ns}.v{VERSION}.pkl'


def _load(path: Path, use_cache: bool, cut) -> dict:
    """큰 파일은 합산 결과를 저장해 두고 다시 쓴다 — 중간에 멈춰도 읽은 파일은 다시 읽지 않는다"""
    big = use_cache and path.stat().st_size >= CACHE_MIN
    c = _cache_file(path) if big else None
    if c is not None and c.exists():
        try:
            x = pd.read_pickle(c)
            if x['cut'] is None or (cut is not None and x['cut'] <= cut) or not any(d <= x['cut'] and (cut is None or d > cut) for d in x['dates']):
                bd.log('  · 지난번에 읽어 둔 결과를 씁니다')
                return x
        except Exception:                               # 저장하다 끊긴 파일 → 다시 읽는다
            pass
    x = _part(path)
    x['cut'] = cut
    if cut is not None:
        x['day'] = x['day'][x['day']['date'] > cut]
    if c is not None:
        c.parent.mkdir(parents=True, exist_ok=True)
        for k in ('day', 'da', 'mon', 'cat'):
            x[k] = x[k].astype({t: 'category' for t in [*MASTER, 'an', 'ag', 'a', 'p', 's', 'c'] if t in x[k]})
        tmp = c.with_suffix('.tmp')
        pd.to_pickle(x, tmp)
        tmp.replace(c)
    return x


def _plain(frames) -> pd.DataFrame:
    fs = [x.astype({k: object for k in x.columns if isinstance(x[k].dtype, pd.CategoricalDtype)}) for x in frames]
    return pd.concat(fs, ignore_index=True)


def fold(m: pd.DataFrame) -> pd.DataFrame:
    """한 달치 월별 합산 → 판매 거래액 상위 MONTH_TOP 스타일만 남기고, 나머지는 브랜드 × 카테고리 × 구분의 '그 외 상품'으로 묶는다(합계는 그대로)"""
    m = m.assign(k=m['s'] + '\t' + m['st'])
    t = m.groupby('k')['sg'].sum().reset_index().sort_values(['sg', 'k'], ascending=[False, True], kind='stable')
    rest = ~m['k'].isin(set(t['k'].head(MONTH_TOP)))
    m.loc[rest, 's'] = REST + m['b'] + '|' + m['c1'] + '|' + m['st']
    m.loc[rest, 'n'] = REST_NAME
    m.loc[rest, ['c2', 'c3']] = ''
    return m


def _history(parts: list, files: list) -> dict:
    dates = sorted(set().union(*(x['dates'] for x in parts)))
    old = dates[-1] - pd.Timedelta(days=DA_DAYS)
    dates = [d for d in dates if d > old]
    da = _plain([x['da'] for x in parts])
    mon = _plain([x['mon'] for x in parts])
    cat = _plain([x['cat'] for x in parts])
    days = pd.Series(dates).dt.to_period('M').value_counts()
    months = [p for p in sorted(days.index)]
    out = []
    for p in months:
        m = mon[mon['m'] == p.start_time]
        # 한 달이 여러 파일에 나뉜 때: 이름은 더 많이 팔린 파일의 것
        nm = m.sort_values('sg', ascending=False, kind='stable').drop_duplicates(['s', 'st']).set_index(['s', 'st'])[[k for k in MASTER if k != 'st']]
        g = m.groupby(['s', 'st', 'c'])[METS].sum().reset_index().join(nm, on=['s', 'st'])
        out.append(fold(g).assign(date=p.start_time, a='', an='', ag=''))
    sec = encode(pd.concat(out, ignore_index=True).rename(columns={'s': 'p'}), files, [p.start_time for p in months])
    sec['days'] = [int(days[p]) for p in months]
    return {'v': VERSION, 'da': encode(da[da['date'] > old], files, dates), 'cat': encode(cat[cat['date'] > old], files, dates), 'mon': sec}


def _yymm(path: Path) -> str:
    m = re.search(r'(?<!\d)(2\d(?:0[1-9]|1[0-2]))(?!\d)', path.stem)
    return m.group(1) if m else '9999'


def expand(paths) -> list:
    """폴더를 놓으면 그 안(하위 폴더 포함)의 엑셀 · csv 모두"""
    out = []
    for p in map(Path, paths):
        out += sorted(q for q in p.rglob('*') if q.suffix.lower() in ('.xlsx', '.xlsb', '.csv') and not q.name.startswith(('~$', '.'))) if p.is_dir() else [p]
    return list(dict.fromkeys(out))


def build_all(paths, use_cache: bool = True) -> dict:
    """판매 리스트 파일들 → {'sales': 최근 KEEP_DAYS 일 일별, 'salesHist': {'da': DA 일별, 'mon': 월별 상품}}"""
    paths = expand(paths)
    if not paths:
        raise ValueError('판매 리스트 파일(.xlsx · .csv)이 없습니다')
    parts, bad, last = {}, [], None
    for i, p in enumerate(sorted(paths, key=_yymm, reverse=True), 1):       # 최근 달부터 — 오래된 달은 일별 상세를 들고 있지 않아도 된다
        bd.log(f'[판매 {i}/{len(paths)}] {p.name} 읽는 중…')
        try:
            x = _load(p, use_cache, last - pd.Timedelta(days=KEEP_DAYS) if last is not None else None)
        except Exception as e:                           # 한 파일이 안 읽혀도 나머지는 계속
            if len(paths) == 1:
                raise
            bad.append(str(e) if isinstance(e, ValueError) else f'{p.name}: {type(e).__name__} {e}')
            bd.log(f'  ! 읽지 못했습니다 — {bad[-1]}')
            continue
        if not x['dates']:
            continue
        parts[p] = x
        last = max(last, x['dates'][-1]) if last is not None else x['dates'][-1]
        cut = last - pd.Timedelta(days=KEEP_DAYS)
        for y in parts.values():
            y['day'] = y['day'][y['day']['date'] > cut]
        gc.collect()
    if not parts:
        raise ValueError('판매 리스트에서 읽은 데이터가 없습니다' + ''.join(f'\n  - {b}' for b in bad))
    # 같은 정산일이 여러 파일에 있으면 수정시각이 늦은 파일의 것 — 밀려난 날짜가 있는 파일은 그 날짜를 빼고 다시 합산한다
    owner = {d: p for p in bd.by_mtime(parts) for d in parts[p]['dates']}
    for p in list(parts):
        lost = [d for d in parts[p]['dates'] if owner[d] != p]
        if len(lost) == len(parts[p]['dates']):
            bd.log(f'  · {p.name}: 모든 날짜가 더 새 파일에 있어 쓰지 않습니다')
            del parts[p]
        elif lost:
            bd.log(f'  · {p.name}: 날짜 {len(lost)}일이 더 새 파일에 있어 빼고 다시 합산합니다')
            parts[p] = _part(p, lost)
            parts[p]['day'] = parts[p]['day'][parts[p]['day']['date'] > cut]
    P = [parts[p] for p in bd.by_mtime(parts)]
    files = [p.name for p in bd.by_mtime(parts)]
    dates = sorted(owner)
    out = {'sales': encode(_plain([x['day'] for x in P]), files, [d for d in dates if d > cut]), 'salesHist': _history(P, files)}
    gap = sorted(set(pd.date_range(dates[0], dates[-1])) - set(map(pd.Timestamp, dates)))
    if gap:
        bd.log(f'  ! {dates[0]:%Y-%m-%d} ~ {dates[-1]:%Y-%m-%d} 사이에 없는 날짜 {len(gap)}일: ' + ', '.join(f'{d:%y.%m.%d}' for d in gap[:15]) + (' …' if len(gap) > 15 else ''))
    if bad:
        bd.log(f'\n[확인 필요] 읽지 못해 빠진 파일 {len(bad)}개' + ''.join(f'\n  - {b}' for b in bad))
    return out


def build(paths) -> dict:
    return build_all(paths)['sales']
