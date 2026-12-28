# -*- coding: utf-8 -*-
r"""태블로 당일 실적 CSV (★run_dashboard.bat 로 연 PC 에서만 — 태블로는 사내망에서만 열린다)

1) 개인용 액세스 토큰이 있으면(★make_tableau.bat) 태블로 REST API 로 바로 받는다.
   토큰은 함께 저장한 주소로만 보낸다(화면이 넘긴 주소는 쓰지 않는다).
   대시보드 폴더가 OneDrive 안이면 토큰까지 올라가므로 이 PC 의 AppData\Local\da-dashboard 에 따로 저장한다.
2) 토큰이 없으면 로그인된 브라우저가 방금 내려받은 파일을 다운로드 폴더에서 찾는다. 새로 생긴 AF코드 표만 읽고, 파일은 건드리지 않는다.
"""
import getpass
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from budget_sheet import SheetError

LOCAL = os.name == 'nt'      # 배포 서버(리눅스)에는 사용자의 다운로드 폴더가 없다
EVERY, RETRY = 3600, 600      # 당일 실적을 새로 받는 간격(초) · 실패했을 때
WAIT, MARGIN, MAX = 75, 10, 20_000_000      # 화면은 90초까지 기다린다


API = '3.23'      # 태블로 서버 2024.2 부터. 더 새 서버도 받아 준다
KEYS = ('TABLEAU_URL', 'TABLEAU_TOKEN_NAME', 'TABLEAU_TOKEN_SECRET')
SECRETS = Path(__file__).resolve().parent / '.streamlit' / 'secrets.toml'      # 첫 버전이 토큰을 적던 곳
STORE = Path(os.environ.get('LOCALAPPDATA') or Path.home() / '.config') / 'da-dashboard' / 'tableau.json'


def config(secrets=None, store=STORE, old=SECRETS):
    """저장한 태블로 화면 주소 · 토큰 이름 · 비밀값. 하나라도 없으면 None. secrets.toml 에 적힌 예전 값은 새 위치로 옮긴다"""
    for src in (lambda: json.loads(store.read_text(encoding='utf-8')), lambda: secrets):
        try:
            v = src()
            c = tuple(str(v.get(k) or '').strip() for k in KEYS)
        except Exception:  # noqa: BLE001 - 파일이나 secrets.toml 이 아예 없을 때
            continue
        if all(c):
            if v is secrets:
                save(c, store, old)
            return c
    return None


def parts(url):
    """화면 주소 → (서버, 사이트, 워크북, 시트)"""
    m = re.match(r'(https?://[^/\s?#]+)/(?:#/)?(?:(?:site|t)/([^/\s?#]+)/)?views/([^/\s?#]+)/([^/\s?#]+)', str(url or '').strip(), re.I)
    if not m:
        raise SheetError('태블로 화면 주소가 아닙니다. 당일실적 화면을 연 상태에서 주소창의 주소를 넣어 주세요')
    return m[1], m[2] or '', m[3], re.sub(r'\.csv$', '', m[4], flags=re.I)


def _call(method, url, headers, body=None, timeout=60):
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(MAX + 1)


def rest(cfg, call=_call):
    """토큰으로 로그인해 그 시트의 CSV 를 받는다"""
    server, site, book, sheet = parts(cfg[0])
    api, head = f'{server}/api/{API}', {'Accept': 'application/json', 'Content-Type': 'application/json'}
    step = '로그인'
    try:
        cred = {'personalAccessTokenName': cfg[1], 'personalAccessTokenSecret': cfg[2], 'site': {'contentUrl': site}}
        c = json.loads(call('POST', f'{api}/auth/signin', head, json.dumps({'credentials': cred}).encode()))['credentials']
        head = {**head, 'X-Tableau-Auth': c['token']}
        try:
            step, base = '시트 찾기', f"{api}/sites/{c['site']['id']}"
            books = json.loads(call('GET', f"{base}/workbooks?filter=contentUrl:eq:{urllib.parse.quote(urllib.parse.unquote(book))}", head)).get('workbooks', {}).get('workbook', [])
            views = json.loads(call('GET', f"{base}/workbooks/{books[0]['id']}/views", head))['views']['view'] if books else []
            want = urllib.parse.unquote(f'{book}/sheets/{sheet}')
            vid = next((v['id'] for v in views if v['contentUrl'] == want), None)
            if not vid:
                raise SheetError('태블로에서 이 시트를 찾지 못했습니다. 주소와 권한을 확인해 주세요')
            step = '내려받기'
            return decode(call('GET', f'{base}/views/{vid}/data?maxAge=1', head))      # 1분 넘은 저장본은 쓰지 않고 새로 조회
        finally:
            try:
                call('POST', f'{api}/auth/signout', head, b'')
            except Exception:  # noqa: BLE001 - 로그아웃 실패는 결과와 상관없다
                pass
    except urllib.error.HTTPError as e:
        if e.code == 401:
            raise SheetError('태블로 토큰이 만료됐거나 틀립니다. 토큰을 새로 만들어 ★make_tableau.bat를 다시 실행해 주세요') from e
        raise SheetError(f'태블로 {step} 중 오류가 났습니다 (HTTP {e.code})') from e
    except OSError as e:
        raise SheetError('태블로에 접속하지 못했습니다. 사내망(VPN)에 연결돼 있는지 확인해 주세요') from e
    except (KeyError, ValueError) as e:
        raise SheetError(f'태블로 {step} 응답을 읽지 못했습니다') from e


def save(cfg, store=STORE, old=SECRETS):
    """이 PC 에만 저장하고, secrets.toml 에 예전 토큰이 남아 있으면 그 줄만 지운다"""
    store.parent.mkdir(parents=True, exist_ok=True)
    store.write_text(json.dumps(dict(zip(KEYS, cfg)), ensure_ascii=False), encoding='utf-8')
    if old.exists():
        lines = old.read_text(encoding='utf-8-sig').splitlines()
        keep = [x for x in lines if not re.match(r'\s*(' + '|'.join(KEYS) + r')\s*=', x)]
        if keep != lines:
            old.write_text('\n'.join(keep) + '\n', encoding='utf-8')


def setup():
    """★make_tableau.bat — 물어보고, 실제로 받아 본 뒤에만 저장한다"""
    print(f'태블로 당일 실적 연결 (토큰은 이 PC 의 {STORE} 에만 저장됩니다)\n')
    cfg = (input('1) 태블로 당일실적 화면 주소: ').strip(), input('2) 토큰 이름: ').strip(), getpass.getpass('3) 토큰 비밀값 (붙여넣어도 화면에 안 보입니다): ').strip())
    try:
        text = rest(cfg)
    except SheetError as e:
        print(f'\n[실패] {e}\n저장하지 않았습니다.')
        return 1
    save(cfg)
    print(f"\n[성공] {max(0, len(text.splitlines()) - 1)}줄을 받았습니다. 열: {text.splitlines()[0] if text else ''}\n저장했습니다. 대시보드가 열려 있으면 닫고 ★run_dashboard.bat 로 다시 열어 주세요.")
    return 0


def today(folder=None, cfg=None, get=None, show=True):
    """★make_today.bat — 토큰으로 받아 backup/당일실적.csv 로 저장하고 그 파일을 탐색기에서 보여 준다 (배포된 대시보드에 끌어다 놓는 용도)"""
    cfg = cfg or config()
    if not cfg:
        try:      # 첫 버전(set_tableau.bat)이 secrets.toml 에 적은 토큰
            import tomllib
            cfg = config(tomllib.loads(SECRETS.read_text(encoding='utf-8-sig')))
        except (ImportError, OSError, ValueError):
            pass
    if not cfg:
        print('[실패] 저장된 태블로 토큰이 없습니다. ★make_tableau.bat 를 먼저 한 번 실행해 주세요.')
        return 1
    print('태블로에서 당일 실적을 받는 중...')
    try:
        text = (get or rest)(cfg)
    except SheetError as e:
        print(f'\n[실패] {e}')
        return 1
    rows = [x for x in text.splitlines()[1:] if x.strip()]
    if not rows:
        print('\n[실패] 태블로에 오늘 실적이 아직 없습니다. 잠시 뒤 다시 받아 주세요.')
        return 1
    path = Path(folder or Path(__file__).resolve().parent / 'backup') / '당일실적.csv'
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix('.tmp')      # 대시보드가 쓰다 만 파일을 읽지 않게 다 쓴 뒤 바꾼다
        tmp.write_text('\n'.join([text.splitlines()[0], *rows]) + '\n', encoding='utf-8-sig')
        tmp.replace(path)
    except OSError:
        print(f'\n[실패] {path} 를 저장하지 못했습니다. 엑셀에서 열려 있으면 닫고 다시 해 주세요.')
        return 1
    print(f"\n[성공] {time.strftime('%m/%d %H:%M')} 기준 AF코드 {len({x.split(',', 1)[0] for x in rows})}개를 받았습니다.\n{path}\n대시보드의 캠페인 조정 화면에 이 파일을 끌어다 놓거나, 한 번 연결해 두면 알아서 읽습니다.")
    if show and LOCAL:
        subprocess.Popen(f'explorer /select,"{path}"')
    return 0


def watch(run=today, sleep=time.sleep, clock=time.time, rounds=None):
    """창을 켜 둔 동안 한 시간마다 새로 받는다. 실패하면 10분 뒤 다시. PC 가 잠들었다 깨면 바로 받는다"""
    first = True
    while rounds is None or rounds > 0:
        bad = run(show=first)
        if first and bad:
            return bad      # 처음부터 안 되면 이유를 보여 주고 끝낸다
        first, gap = False, RETRY if bad else EVERY
        end = clock() + gap
        print(f"\n다음 받기: {time.strftime('%H:%M', time.localtime(end))} · 이 창을 켜 두면 한 시간마다 새로 받습니다. 그만하려면 창을 닫으세요.\n", flush=True)
        while clock() < end:
            sleep(min(30, max(0.01, end - clock())))
        rounds = None if rounds is None else rounds - 1
    return 0


def downloads():
    """다운로드 폴더 — 다른 드라이브나 OneDrive 로 옮겼으면 윈도우 설정에 적힌 곳"""
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders') as k:
            return Path(os.path.expandvars(winreg.QueryValueEx(k, '{374DE290-123F-4565-9164-39C4925E467B}')[0]))
    except (ImportError, OSError):
        return Path.home() / 'Downloads'


def decode(b):
    if b[:2] == b'\xff\xfe':
        return b.decode('utf-16')
    try:
        return b.decode('utf-8-sig')
    except UnicodeDecodeError:
        return b.decode('cp949')


def newest(folder, since):
    """since 뒤에 생긴 CSV 중 제목 줄에 AF코드가 있는 가장 새 파일의 글자. 없으면 None"""
    found = []
    for p in Path(folder).glob('*.csv'):
        try:
            s = p.stat()
        except OSError:
            continue
        if s.st_mtime >= since and 0 < s.st_size <= MAX:
            found.append((s.st_mtime, p))
    for _, p in sorted(found, reverse=True):
        try:
            text = decode(p.read_bytes())
        except (OSError, UnicodeError):      # 아직 받는 중이거나 다른 파일
            continue
        if 'AF코드' in text.split('\n', 1)[0]:
            return text
    return None


def fetch(folder=None, wait=WAIT, step=0.5):
    if folder is None:
        if not LOCAL:
            raise SheetError('★run_dashboard.bat로 연 대시보드에서만 자동으로 읽습니다. 받은 CSV 파일을 이 화면에 끌어다 놓아 주세요')
        folder = downloads()
    since, end = time.time() - MARGIN, time.monotonic() + wait
    while True:
        text = newest(folder, since)
        if text is not None:
            return text
        if time.monotonic() >= end:
            raise SheetError(f'다운로드 폴더({folder})에 새 태블로 CSV가 없습니다. 태블로 로그인 화면이 떴으면 로그인한 뒤 다시 눌러 주세요. 다른 폴더에 받았으면 그 파일을 이 화면에 끌어다 놓아 주세요')
        time.sleep(step)


if __name__ == '__main__':
    sys.exit(watch() if sys.argv[1:] == ['today'] else setup())
