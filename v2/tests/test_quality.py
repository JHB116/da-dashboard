# -*- coding: utf-8 -*-
"""원천 점검 — 완전히 같은 행을 백업의 quality.dups 에 남기는지 · 이어 붙일 때 같은 날짜는 새 결과로"""
import sys
import warnings
from pathlib import Path

import pandas as pd

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
warnings.filterwarnings('ignore')
import build_data as bd  # noqa: E402
import make_sample  # noqa: E402


def test_dups_found_and_replaced(tmp_path):
    df = make_sample.make('2026-10-01', '2026-10-07', seed=3)
    md = df['구분_매체명'].iloc[0]
    extra = df[(df['구분_매체명'] == md) & (df['기간_일자'].astype(str).str.contains('2026-10-03|20261003'))]
    assert len(extra)
    f1 = tmp_path / 'dup.pkl'
    pd.concat([df, extra]).to_pickle(f1)
    p = bd.build([f1], use_cache=False)
    dups = p['quality']['dups']
    assert dups and all(r[0] == '2026-10-03' and r[1] == md for r in dups)
    assert sum(r[3] for r in dups) == len(extra[(extra['지표_광고비'].astype(float) != 0) | (extra['지표_노출수'].astype(float) > 0)])
    # 같은 날짜를 깨끗한 파일로 다시 넣으면 중복 기록이 사라진다
    f2 = tmp_path / 'clean.pkl'
    df.to_pickle(f2)
    p2 = bd.build([f2], base=p, use_cache=False)
    assert p2['quality']['dups'] == []


def test_shift_rows_found(tmp_path):
    """칸이 밀린 행 — 지표가 한 칸씩 당겨짐(클릭수 > 노출수) · 구분이 한 칸 밀려 지표 칸에 글자 · 날짜 칸이 날짜가 아님"""
    df = make_sample.make('2026-10-01', '2026-10-07', seed=3).astype(object)
    mets = [c for c in df.columns if c.startswith('지표_')]
    i, j, k = df.index[:3]
    df.loc[i, mets[:-1]] = df.loc[i, mets[1:]].to_numpy()
    cols = list(df.columns)
    c = cols.index('구분_채널')
    df.loc[j, cols[c + 1:]] = df.loc[j, cols[c:-1]].to_numpy()
    df.loc[k, '기간_일자'] = 'DA'
    f = tmp_path / 'shift.pkl'
    df.to_pickle(f)
    q = bd.build([f], use_cache=False)['quality']
    kinds = {r[5] for r in q['shift']}
    assert {'클릭수 > 노출수', '지표 칸에 글자', '날짜 칸이 날짜가 아님'} <= kinds
    assert q['dups'] == [] and q['checkedShift']
    # 깨끗한 파일로 같은 날짜를 다시 넣으면 사라진다
    f2 = tmp_path / 'clean.pkl'
    make_sample.make('2026-10-01', '2026-10-07', seed=3).to_pickle(f2)
    assert bd.build([f2], use_cache=False)['quality']['shift'] == []


def test_af_keeps_two_months_and_same_months_last_year(tmp_path):
    """작년 파일과 올해 파일이 따로여도 전년의 같은 두 달이 담긴다"""
    f1, f2 = tmp_path / 'y25.pkl', tmp_path / 'y26.pkl'
    make_sample.make('2025-08-20', '2025-12-31', seed=3).to_pickle(f1)
    make_sample.make('2026-08-20', '2026-10-05', seed=4).to_pickle(f2)
    p = bd.build([f1, f2], use_cache=False)
    assert sorted({d[:7] for d in p['af']['dates']}) == ['2025-09', '2025-10', '2026-09', '2026-10']
    assert p['row']['dates'][0] == '2025-08-20'
