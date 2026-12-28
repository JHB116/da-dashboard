# -*- coding: utf-8 -*-
"""today_file — 버튼을 누른 뒤 새로 받은 태블로 CSV 만 고른다"""
import json
import os
import sys
import threading
import time
import tomllib
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import today_file as tf  # noqa: E402

HEAD = 'AF코드,AF코드명,측정값 이름,측정값\n'


def test_newest_only_new_af_csv(tmp_path):
    now = time.time()
    for name, body, age in (('Sheet1.csv', HEAD + '옛것', 3600), ('Sheet1 (1).csv', HEAD + '새것', 2), ('다른표.csv', '이름,값\n', 1), ('Sheet1 (2).csv.crdownload', HEAD, 0)):
        (tmp_path / name).write_text(body, encoding='utf-8-sig')
        os.utime(tmp_path / name, (now - age, now - age))
    assert tf.newest(tmp_path, now - 10) == HEAD + '새것'
    assert tf.newest(tmp_path, now + 5) is None


@pytest.mark.parametrize('enc', ['utf-8', 'utf-8-sig', 'cp949', 'utf-16'])
def test_decode(enc):
    assert tf.decode(HEAD.encode(enc)) == HEAD


def test_fetch_waits_then_explains(tmp_path):
    t = threading.Timer(0.3, lambda: (tmp_path / 'Sheet1.csv').write_text(HEAD, encoding='utf-8'))
    t.start()
    assert tf.fetch(tmp_path, wait=5, step=0.05) == HEAD
    (tmp_path / 'Sheet1.csv').unlink()
    with pytest.raises(tf.SheetError, match='로그인'):
        tf.fetch(tmp_path, wait=0.1, step=0.05)


CFG = ('http://tableau.example.com/#/views/DA__1/Sheet1?:iid=1', 'dash', 'fake')


def server(log, view='DA__1/sheets/Sheet1', fail=None):
    def call(method, url, headers, body=None, timeout=60):
        log.append((method, url, headers.get('X-Tableau-Auth')))
        if fail and fail in url:
            raise tf.urllib.error.HTTPError(url, 401, 'no', {}, None)
        for key, out in (('/auth/signin', {'credentials': {'token': 'T', 'site': {'id': 'S'}}}), ('/auth/signout', {}),
                         ('/views/V/data', None), ('/workbooks/W/views', {'views': {'view': [{'id': 'V', 'contentUrl': view}]}}), ('/workbooks?', {'workbooks': {'workbook': [{'id': 'W'}]}})):
            if key in url:
                return HEAD.encode('utf-8-sig') if out is None else json.dumps(out).encode()
        raise AssertionError(url)
    return call


def test_rest():
    log = []
    assert tf.rest(CFG, server(log)) == HEAD
    assert all(u.startswith('http://tableau.example.com/api/') for _, u, _ in log)
    assert log[-1][1].endswith('/auth/signout') and log[-2][2] == 'T'
    log = []
    with pytest.raises(tf.SheetError, match='찾지 못했습니다'):
        tf.rest(CFG, server(log, view='DA__1/sheets/Other'))
    assert log[-1][1].endswith('/auth/signout')
    with pytest.raises(tf.SheetError, match='만료'):
        tf.rest(CFG, server([], fail='signin'))


def test_config_moves_old_secrets(tmp_path):
    store, old = tmp_path / 'local' / 'tableau.json', tmp_path / 'secrets.toml'
    assert tf.config({}, store, old) is None
    old.write_text('TABLEAU_URL = "u"\nTABLEAU_TOKEN_NAME = "n"\nTABLEAU_TOKEN_SECRET = "s"\nGEMINI_API_KEY = "g"\n[x]\na = 1\n', encoding='utf-8')
    assert tf.config(tomllib.loads(old.read_text(encoding='utf-8')), store, old) == ('u', 'n', 's')
    assert tomllib.loads(old.read_text(encoding='utf-8')) == {'GEMINI_API_KEY': 'g', 'x': {'a': 1}}
    assert tf.config({}, store, old) == ('u', 'n', 's')
    tf.save((CFG[0], '새 "이름"', 'b\\c'), store, old)
    assert tf.config(None, store, old) == (CFG[0], '새 "이름"', 'b\\c')


def test_today_saves_csv(tmp_path, capsys):
    row = 'DK1,이름,거래액,"1,000"\n'
    assert tf.today(tmp_path, CFG, lambda c: HEAD + row + 'DK1,이름,주문고객수,1\n', show=False) == 0
    assert tf.decode((tmp_path / '당일실적.csv').read_bytes()).startswith(HEAD + row) and 'AF코드 1개' in capsys.readouterr().out
    assert tf.today(tmp_path, CFG, lambda c: HEAD, show=False) == 1
    assert 'DK1' in (tmp_path / '당일실적.csv').read_text(encoding='utf-8-sig')      # 빈 결과로 덮지 않는다


def test_watch_hourly_and_retry():
    now, calls = [0.0], []

    def run(show):
        calls.append((now[0], show))
        return 1 if len(calls) == 2 else 0

    def sleep(s):
        now[0] += s
    assert tf.watch(run, sleep, lambda: now[0], rounds=3) == 0
    assert calls == [(0, True), (3600, False), (4200, False)]      # 두 번째 실패 → 10분 뒤
    assert tf.watch(lambda show: 1, sleep, lambda: now[0]) == 1
