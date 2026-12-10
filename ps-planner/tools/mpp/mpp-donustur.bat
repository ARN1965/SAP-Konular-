@echo off
chcp 65001 >nul
setlocal
rem .mpp dosyasini bu dosyanin ustune surukleyip birakin (veya: mpp-donustur.bat proje.mpp [cikti.xml])
if "%~1"=="" (
  echo Kullanim: .mpp dosyasini bu .bat dosyasinin uzerine surukleyip birakin.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0mpp-donustur.ps1" -Girdi "%~1" %2
if errorlevel 1 (
  echo.
  echo HATA olustu. Internet baglantinizi kontrol edin veya MS Project'te Dosya ^> Farkli Kaydet ^> XML yolunu kullanin.
)
pause
