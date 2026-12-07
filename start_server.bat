@echo off
chcp 65001 >nul
echo ============================================================
echo   台灣糖業股份有限公司（台糖總公司）BlenderGIS 3D 立體園區導覽系統
echo   Taiwan Sugar Corporation HQ 3D GIS Campus Tour System
echo ============================================================
echo.
echo 正在啟動本機網頁伺服器 (http://localhost:8092) ...
start "" http://localhost:8092/index.html
cd /d "%~dp0"
python -m http.server 8092
pause
