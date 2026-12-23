@echo off
rem DA dashboard v2 - sales list (order detail xlsx / csv). Drag the daily files, or folders of monthly files, onto this .bat.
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
%PY% -c "import pandas, pyxlsb, openpyxl" >nul 2>nul || %PY% -m pip install -r "%HERE%requirements.txt"
rem Faster excel reader (about 10x). Works without it, only slower.
%PY% -c "import python_calamine" >nul 2>nul || %PY% -m pip install python-calamine
if "%~1"=="" (
  echo Drag sales list files [.xlsx / .csv] or a folder of them onto this .bat icon.
  pause
  exit /b 0
)
%PY% "%HERE%build_data.py" --sales %*
if errorlevel 1 (
  echo.
  echo [ERROR] sales file could not be read. See the message above.
  pause
  exit /b 1
)
echo.
echo Done. Drag the newest file in the "backup" folder onto the dashboard.
start "" explorer "%HERE%backup"
pause
