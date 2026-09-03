@echo off
rem Otto - ingest 배포. 눌러서 씁니다. 결과는 deploy-ingest.log 에 남습니다.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy-ingest.ps1"
echo.
pause
