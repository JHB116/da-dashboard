# -*- coding: utf-8 -*-
"""DA 광고 실적 대시보드 v2 — Streamlit 배포용 (Main file path: v2/app.py)

dashboard.html 을 화면 가득 띄운다. 실적 데이터는 저장소에도 서버에도 없다.
- 원천은 PC 에서 ★make_backup.bat(매일) · ★make_backup_24.bat(24년, 처음 한 번) · ★make_targets.bat(목표 파일)로 백업(.json.gz)을 만들어
  화면에 끌어다 놓는다 → 이 브라우저(IndexedDB)에 날짜 단위로 합쳐 저장. 서버는 원천을 받지 않아 메모리가 거의 들지 않는다.
- 리뷰 메모: 처음엔 화면의 규칙 기반 초안. Gemini 키(Streamlit Secrets 의 GEMINI_API_KEY)가 있으면 '초안 다시 쓰기'를 눌렀을 때만 서버가 Gemini 로 쓴다.
  Gemini 에는 화면이 계산한 요약 숫자만 보낸다.
- 예산시트 · 미디어믹스: 화면(캠페인 조정)이 넘긴 구글 시트 링크를 서버가 대신 내려받아 그 주차 탭(budget_sheet.py) · 타겟팅 내역(media_mix.py)만 돌려준다. 저장하지 않는다.
- 태블로 당일 실적: PC 에서 열었을 때만, 토큰으로 바로 받거나(★make_tableau.bat) 브라우저가 방금 내려받은 CSV 를 다운로드 폴더에서 읽어 돌려준다(today_file.py).
- 목표 파일: 화면에 끌어다 놓은 엑셀을 서버가 읽어 목표 숫자만 돌려준다(targets.py). 저장하지 않는다.
기존 대시보드(저장소 루트 dashboard.py)와는 따로 배포한다.
"""
import base64
import datetime as dt
import importlib
from pathlib import Path

import streamlit as st
import streamlit.components.v1 as components

import budget_sheet as bs
import af_codes as ac
import gemini_memo as gm
import media_mix as mm
import targets as tgm
import today_file as tf

# 새 버전을 올려도 켜져 있는 서버는 이 모듈들을 옛 코드로 계속 쓴다(화면만 새것이 된다). 파일이 바뀌었으면 다시 읽는다
for _m in (bs, ac, gm, mm, tgm, tf):      # ac · mm · tf 가 bs 를 쓰므로 bs 가 먼저
    _src = Path(_m.__file__).read_bytes()
    if getattr(_m, 'LOADED', None) != _src:
        importlib.reload(_m)
        _m.LOADED = _src

ROOT = Path(__file__).resolve().parent
SCRIPTS = ('calc.js', 'adjust.js', 'sales.js', 'bench.js')      # dashboard.html 이 <script src="…"></script> 로 부르는 파일들
DASHBOARD = components.declare_component('da_dashboard_v2', path=str(ROOT / 'streamlit_component'))

st.set_page_config(page_title='DA 광고 실적 대시보드', page_icon='📊', layout='wide', initial_sidebar_state='collapsed')
st.markdown(
    """<style>
    header[data-testid="stHeader"], [data-testid="stToolbar"], [data-testid="stDecoration"], footer {display: none !important;}
    .block-container, [data-testid="stMainBlockContainer"] {padding: 0 !important; max-width: 100% !important;}
    html, body, .stApp, [data-testid="stAppViewContainer"], [data-testid="stMain"] {overflow: hidden !important;}
    [data-testid="stVerticalBlock"] {gap: 0 !important;}
    [data-testid="stMainBlockContainer"], [data-testid="stVerticalBlock"], [data-testid="stElementContainer"]:has(iframe) {height: 100vh !important; height: 100dvh !important;}
    iframe {display: block; width: 100% !important; height: 100vh !important; height: 100dvh !important; border: 0;}
    </style>""",
    unsafe_allow_html=True,
)


@st.cache_data(show_spinner=False)
def page(stamp):
    """dashboard.html + 스크립트를 한 장으로 — stamp(수정시각)가 바뀌면 다시 읽는다"""
    html = (ROOT / 'dashboard.html').read_text(encoding='utf-8')
    for name in SCRIPTS:
        marker = f'<script src="{name}"></script>'
        if marker not in html:
            raise RuntimeError(f'dashboard.html 에서 {name} 를 넣을 자리를 찾지 못했습니다')
        html = html.replace(marker, f"<script>\n{(ROOT / name).read_text(encoding='utf-8')}\n</script>", 1)
    # 화면 버전(배포된 파일이 바뀐 때) — 새 버전이 떴는지 화면에서 알 수 있게
    built = dt.datetime.fromtimestamp(max(stamp), dt.timezone(dt.timedelta(hours=9))).strftime('%m/%d %H:%M')
    return html.replace('<script>', f"<script>window.DA_BUILD = '{built}';</script>\n<script>", 1)


api_key, model = gm.load_config(st.secrets)
sheet_link, mix_link, af_link = bs.default_link(st.secrets), mm.default_link(st.secrets), ac.default_link(st.secrets)
tableau = tf.config(st.secrets)
stamp = tuple((ROOT / f).stat().st_mtime for f in ('dashboard.html', *SCRIPTS))
request = DASHBOARD(
    html=page(stamp), pageStamp='|'.join(map(str, stamp)),
    gemini={'configured': bool(api_key), 'model': st.session_state.get('gemini_model', model)},
    memoResponse=st.session_state.get('memo_response'), sheetResponse=st.session_state.get('sheet_response'),
    sheetDefault=bool(sheet_link), mixDefault=bool(mix_link), afDefault=bool(af_link), localFiles=tf.LOCAL, tableauToken=bool(tableau),      # 링크 자체는 화면에 보내지 않는다
    key='da-dashboard-v2', default=None,
)
if isinstance(request, dict) and request.get('type') == 'gemini_memo' and request.get('id'):
    rid = str(request['id'])[:100]
    if rid != st.session_state.get('memo_last_id'):
        try:
            # 설정한 모델이 없으면(404) 쓸 수 있는 모델로 바꿔 부르고, 그 모델을 이 세션 동안 기억한다
            text, used = gm.write_memo(request.get('facts', ''), api_key, model=st.session_state.get('gemini_model', model))
            st.session_state['gemini_model'] = used
            resp = {'id': rid, 'key': request.get('key'), 'ok': True, 'text': text, 'model': used}
        except gm.GeminiError as e:
            resp = {'id': rid, 'key': request.get('key'), 'ok': False, 'message': str(e)}
        st.session_state['memo_last_id'] = rid
        st.session_state['memo_response'] = resp
        st.rerun()


def read_targets(req):
    """끌어다 놓은 목표 엑셀(base64) → 목표 JSON"""
    try:
        body = base64.b64decode(str(req.get('data') or ''), validate=True)
        tg = tgm.parse_targets(body, str(req.get('name') or '목표 파일')[:200])
        ok = any(tgm.count(tg))
    except Exception as e:  # noqa: BLE001 - 다른 양식의 엑셀은 읽는 곳마다 다른 예외를 낸다
        raise bs.SheetError('목표 파일로 읽지 못했습니다. 월TOTAL요약(누계) 시트가 있는 목표 엑셀인지 확인해 주세요') from e
    if not ok:
        raise bs.SheetError('이 엑셀에서 목표를 찾지 못했습니다. 월TOTAL요약(누계) 시트가 있는 목표 엑셀인지 확인해 주세요')
    tg['at'] = dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds')
    return {'targets': tg}


def read_budget(req):
    tab, text = bs.fetch(req.get('link') or sheet_link, req.get('apply', ''))
    return {'tab': tab, 'text': text}


SERVE = {'budget_sheet': read_budget, 'targets': read_targets, 'tableau_today': lambda req: {'text': tf.rest(tableau) if tableau else tf.fetch()},
         'af_codes': lambda req: {'codes': ac.fetch(req.get('link') or af_link, req.get('codes'))},
         'media_mix': lambda req: {'mix': mm.fetch(req.get('link') or mix_link, req.get('apply', ''), wide=bool(req.get('wide')))}}
if isinstance(request, dict) and request.get('type') in SERVE and request.get('id'):
    rid = str(request['id'])[:100]
    if rid != st.session_state.get('sheet_last_id'):
        resp = {'id': rid, 'apply': str(request.get('apply', ''))[:10]}
        try:
            resp.update(ok=True, **SERVE[request['type']](request))
        except bs.SheetError as e:
            resp.update(ok=False, message=str(e))
        st.session_state['sheet_last_id'] = rid
        st.session_state['sheet_response'] = resp
        st.rerun()
