# -*- coding: utf-8 -*-
"""DA 광고 실적 대시보드 v2 — Streamlit 배포용 (Main file path: v2/app.py)

dashboard.html 을 화면 가득 띄운다. 실적 데이터는 저장소에도 서버에도 없다.
- 원천은 PC 에서 ★make_backup.bat(매일) · ★make_backup_24.bat(24년, 처음 한 번) · ★make_targets.bat(목표 파일)로 백업(.json.gz)을 만들어
  화면에 끌어다 놓는다 → 이 브라우저(IndexedDB)에 날짜 단위로 합쳐 저장. 서버는 원천을 받지 않아 메모리가 거의 들지 않는다.
- 리뷰 메모: 처음엔 화면의 규칙 기반 초안. Gemini 키(Streamlit Secrets 의 GEMINI_API_KEY)가 있으면 '초안 다시 쓰기'를 눌렀을 때만 서버가 Gemini 로 쓴다.
  Gemini 에는 화면이 계산한 요약 숫자만 보낸다.
- 예산시트: 화면(캠페인 조정)이 넘긴 구글 시트 링크를 서버가 대신 내려받아 그 주차 탭만 돌려준다(budget_sheet.py). 저장하지 않는다.
기존 대시보드(저장소 루트 dashboard.py)와는 따로 배포한다.
"""
from pathlib import Path

import streamlit as st
import streamlit.components.v1 as components

import budget_sheet as bs
import gemini_memo as gm

ROOT = Path(__file__).resolve().parent
SCRIPTS = ('calc.js', 'adjust.js')      # dashboard.html 이 <script src="…"></script> 로 부르는 파일들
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
    return html


api_key, model = gm.load_config(st.secrets)
sheet_link = bs.default_link(st.secrets)
stamp = tuple((ROOT / f).stat().st_mtime for f in ('dashboard.html', *SCRIPTS))
request = DASHBOARD(
    html=page(stamp), pageStamp='|'.join(map(str, stamp)),
    gemini={'configured': bool(api_key), 'model': st.session_state.get('gemini_model', model)},
    memoResponse=st.session_state.get('memo_response'), sheetResponse=st.session_state.get('sheet_response'),
    sheetDefault=bool(sheet_link),      # 링크 자체는 화면에 보내지 않는다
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
if isinstance(request, dict) and request.get('type') == 'budget_sheet' and request.get('id'):
    rid = str(request['id'])[:100]
    if rid != st.session_state.get('sheet_last_id'):
        resp = {'id': rid, 'apply': str(request.get('apply', ''))[:10]}
        try:
            tab, text = bs.fetch(request.get('link') or sheet_link, request.get('apply', ''))
            resp.update(ok=True, tab=tab, text=text)
        except bs.SheetError as e:
            resp.update(ok=False, message=str(e))
        st.session_state['sheet_last_id'] = rid
        st.session_state['sheet_response'] = resp
        st.rerun()
