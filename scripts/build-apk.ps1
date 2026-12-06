$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$studioJbr = 'C:\Program Files\Android\Android Studio\jbr'
if (Test-Path "$studioJbr\bin\java.exe") {
  $env:JAVA_HOME = $studioJbr
}

if (-not $env:ANDROID_HOME -and (Test-Path "$env:LOCALAPPDATA\Android\Sdk")) {
  $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
  $env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
}

$env:CAPACITOR_TELEMETRY = 'false'

Push-Location $root
try {
  node scripts/build-pages.mjs
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  npx.cmd cap sync android
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  $gsJson = Join-Path $root 'android\app\google-services.json'
  if (-not (Test-Path $gsJson)) {
    Write-Warning 'android\app\google-services.json 파일이 아직 없습니다. APK는 정상 빌드되지만 FCM 푸시는 google-services.json 추가 후 재빌드해야 동작합니다.'
  }

  Push-Location (Join-Path $root 'android')
  try {
    .\gradlew.bat assembleDebug --no-daemon
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  } finally {
    Pop-Location
  }

  $apkPath = Join-Path $root 'android\app\build\outputs\apk\debug\app-debug.apk'
  if (Test-Path $apkPath) {
    $outApk = Join-Path $root '진주업무공유-debug.apk'
    Copy-Item $apkPath $outApk -Force
    Write-Host "APK 빌드 완료: $apkPath"
    Write-Host "복사본: $outApk"
  }
} finally {
  Pop-Location
}
