param([Parameter(Mandatory = $true)][string]$Girdi, [string]$Cikti)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$araclar = Join-Path $here 'araclar'
New-Item -ItemType Directory -Force -Path $araclar | Out-Null

if (-not (Test-Path -LiteralPath $Girdi)) { throw "Dosya bulunamadi: $Girdi" }
if (-not $Cikti) { $Cikti = [IO.Path]::ChangeExtension((Resolve-Path -LiteralPath $Girdi).Path, '.xml') }

function Indir($url, $hedef) {
  Write-Host "Indiriliyor: $url"
  & curl.exe -L --fail --silent --show-error -o $hedef $url
  if ($LASTEXITCODE -ne 0) { throw "Indirme basarisiz: $url" }
}

# 1) Java (Java 17+ yoksa tasinabilir bir JRE indirilir; yalnizca bu klasore kurulur)
$java = Get-ChildItem -Path (Join-Path $araclar 'jre') -Recurse -Filter java.exe -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $java) {
  $zip = Join-Path $araclar 'jre.zip'
  Indir 'https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jre/hotspot/normal/eclipse' $zip
  Expand-Archive -Path $zip -DestinationPath (Join-Path $araclar 'jre') -Force
  Remove-Item $zip -Force
  $java = Get-ChildItem -Path (Join-Path $araclar 'jre') -Recurse -Filter java.exe | Select-Object -First 1
}

# 2) MPXJ kutuphanesi (MPP okuyucu, acik kaynak)
$jar = Get-ChildItem -Path (Join-Path $araclar 'mpxj') -Recurse -Filter mpxj.jar -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $jar) {
  $zip = Join-Path $araclar 'mpxj.zip'
  Indir 'https://github.com/joniles/mpxj/releases/download/v16.12.0/mpxj-16.12.0.zip' $zip
  Expand-Archive -Path $zip -DestinationPath (Join-Path $araclar 'mpxj') -Force
  Remove-Item $zip -Force
  $jar = Get-ChildItem -Path (Join-Path $araclar 'mpxj') -Recurse -Filter mpxj.jar | Select-Object -First 1
}
$lib = Join-Path $jar.DirectoryName 'lib'
$cp = "$here;$($jar.FullName);$lib\*"

# 3) Donustur
$env:JAVA_TOOL_OPTIONS = '-Dfile.encoding=UTF-8'
& $java.FullName -cp $cp MppToMsdpi (Resolve-Path -LiteralPath $Girdi).Path $Cikti
if ($LASTEXITCODE -ne 0) { throw 'Donusturme basarisiz.' }
Write-Host ''
Write-Host "Hazir: $Cikti"
Write-Host "PS Planlayici > Projeler > 'MS Project XML icin ice aktar' ile (veya dosyayi surukleyip birakarak) yukleyin."
