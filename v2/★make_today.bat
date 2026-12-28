@echo off
rem DA dashboard v2 - get today's results from Tableau (needs make_tableau.bat once). Double-click and keep this window open: it downloads again every hour.
setlocal
set "HERE=%~dp0"
rem If this .bat was moved out of the v2 folder, look for v2 in the folders next to it
if not exist "%HERE%build_data.py" for /d %%D in ("%HERE%*") do if exist "%%~fD\v2\build_data.py" set "HERE=%%~fD\v2\"
if not exist "%HERE%build_data.py" for /d %%D in ("%HERE%*") do if exist "%%~fD\build_data.py" set "HERE=%%~fD\"
rem ZIP unzipped one level deeper (da-dashboard-main\da-dashboard-main\v2)
if not exist "%HERE%build_data.py" for /d %%D in ("%HERE%*") do for /d %%E in ("%%~fD\*") do if exist "%%~fE\v2\build_data.py" set "HERE=%%~fE\v2\"
if not exist "%HERE%build_data.py" (
  echo [ERROR] build_data.py not found. Keep this .bat in the v2 folder, or in the folder that holds da-dashboard-main.
  pause
  exit /b 1
)
set PYTHONIOENCODING=utf-8
set PY=python
where python >nul 2>nul || set PY=py
chcp 65001 >nul
%PY% -c "import openpyxl" >nul 2>nul || %PY% -m pip install -r "%HERE%requirements.txt"
%PY% "%HERE%today_file.py" today
echo.
pause
