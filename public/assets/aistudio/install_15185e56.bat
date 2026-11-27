@echo off
cd /d %~dp0
echo Zaroori cheezein install ho rahi hain (pehli dafa thora waqt lagega)...
python -m pip install -r requirements.txt
echo.
echo Desktop shortcut (apne logo ke saath) ban raha hai...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0create_shortcut.ps1"
echo.
echo Install mukammal. Desktop par "Shabeer AI Video Maker" icon se kholein.
pause
