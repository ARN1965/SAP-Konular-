@echo off
rem PS Planlayici'yi varsayilan tarayicida acar (kurulum gerekmez).
set "DOSYA=%~dp0PS-Planlayici.html"
if not exist "%DOSYA%" (
  echo PS-Planlayici.html bulunamadi. Bu dosya Baslat.bat ile ayni klasorde olmali.
  pause
  exit /b 1
)
start "" "%DOSYA%"
