@echo off
setlocal EnableExtensions
rem Lance scripts\ingest.mjs dans un shell qui autorise l'exécution de programmes.
rem Ils compensent seulement un PATH reduit, pas une interdiction de politique d'exécution.
rem La base par defaut est celle de la racine d'installation ; un --db explicite
rem passe apres reste prioritaire (ingest.mjs retient la derniere occurrence).
rem Usage : run-ingest.cmd --list-requests
rem         run-ingest.cmd --request ID --input "<racine>\export-ID.json"
set "ROOT=%~dp0.."
set "INGEST=%ROOT%\scripts\ingest.mjs"
set "DEFAULT_DB=%ROOT%\zero-mail.db"

set "NODE="
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE set "NODE=%%i"

if not defined NODE (
  for %%p in (
    "%ProgramFiles%\nodejs\node.exe"
    "%ProgramFiles(x86)%\nodejs\node.exe"
    "%LOCALAPPDATA%\Programs\nodejs\node.exe"
    "%LOCALAPPDATA%\Microsoft\WinGet\Links\node.exe"
  ) do if not defined NODE if exist %%p set "NODE=%%~p"
)

if not defined NODE (
  echo Node.js >= 22.23.3 est introuvable. Réinstallez zero-mail avec son bootstrap PowerShell, qui installe Node via winget. 1>&2
  exit /b 1
)

rem Vérifie la version avec Node lui-même : >= 22.23.3 requis pour node:sqlite.
"%NODE%" -e "const [a,b,c]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&(b>23||(b===23&&c>=3)))?0:1)" >nul 2>&1
if errorlevel 1 (
  echo Node.js >= 22.23.3 est requis ^(trouvé ^: "%NODE%"^). Réinstallez zero-mail avec son bootstrap PowerShell. 1>&2
  exit /b 1
)

if not exist "%INGEST%" (
  echo Script d'ingestion introuvable ^: "%INGEST%". Vérifiez la racine d'installation. 1>&2
  exit /b 1
)

"%NODE%" "%INGEST%" --db "%DEFAULT_DB%" %*
exit /b %ERRORLEVEL%
