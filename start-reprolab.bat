@echo off
setlocal
set "ROOT=%~dp0"
if not exist "%ROOT%backend\.venv\Scripts\python.exe" (
  echo Backend environment not found. Follow docs\INSTALLATION.md first.
  exit /b 1
)
if not exist "%ROOT%web\node_modules\next\dist\bin\next" (
  echo Frontend dependencies not found. Run npm ci in the web folder.
  exit /b 1
)
start "ReproLab API" cmd /k "cd /d ""%ROOT%backend"" && ""%ROOT%backend\.venv\Scripts\python.exe"" -m uvicorn app.main:app --app-dir ""%ROOT%backend"" --reload"
start "ReproLab Web" cmd /k "cd /d ""%ROOT%web"" && npm run dev"
endlocal
