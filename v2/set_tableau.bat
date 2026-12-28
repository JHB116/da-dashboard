@echo off
rem DA dashboard v2: save the Tableau personal access token on this PC (v2\.streamlit\secrets.toml)
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONIOENCODING=utf-8
set PY=python
where python >nul 2>nul || set PY=py
%PY% -c "import openpyxl" >nul 2>nul || %PY% -m pip install -r requirements.txt
%PY% today_file.py
echo.
pause
