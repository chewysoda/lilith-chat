@echo off
rem Opens Lilith in her own maximized Windows Terminal window, using the "lilith" profile.
set "NODE=node"
where node >nul 2>nul || set "NODE=%ProgramFiles%\nodejs\node.exe"
where wt >nul 2>nul && (
  start "" wt -w new -M new-tab -p "lilith" --title "lilith" --suppressApplicationTitle "%NODE%" "%~dp0app.mjs"
  exit /b
)
rem no Windows Terminal: open a normal console window (Lilith.exe starts this with no window of its own)
start "lilith" "%NODE%" "%~dp0app.mjs"
