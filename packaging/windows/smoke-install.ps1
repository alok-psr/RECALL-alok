param([Parameter(Mandatory)][string]$Installer)
$ErrorActionPreference = 'Stop'
$base = Join-Path $env:RUNNER_TEMP ('recall-' + [guid]::NewGuid().ToString('N'))
$destination = Join-Path $base 'installed'
$data = Join-Path $base 'test-data'
$log = Join-Path $base 'installer.log'
New-Item -ItemType Directory -Force $base | Out-Null
$setup = Start-Process -FilePath (Resolve-Path $Installer) -ArgumentList @(
  '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',"/DIR=`"$destination`"","/LOG=`"$log`""
) -Wait -PassThru
if ($setup.ExitCode -ne 0) {
  if (Test-Path $log) { Get-Content $log -Tail 80 }
  throw "Recall installer exited $($setup.ExitCode)."
}
$exe = Join-Path $destination 'Recall.exe'
if (-not (Test-Path $exe -PathType Leaf)) { throw 'Installer did not lay down Recall.exe.' }
$run = Start-Process -FilePath $exe -ArgumentList '--check-runtime' -Wait -PassThru
if ($run.ExitCode -ne 0) { throw "Installed Recall runtime check failed: $($run.ExitCode)." }
$window = Start-Process -FilePath $exe -ArgumentList @('--check-window',"--data-dir=`"$data`"",'--port=8878') -PassThru
if (-not $window.WaitForExit(60000)) {
  Stop-Process -Id $window.Id -Force -ErrorAction SilentlyContinue
  throw 'The installed Recall window did not finish its render test.'
}
if ($window.ExitCode -ne 0) { throw "Installed Recall window check failed: $($window.ExitCode)." }
Write-Output 'Recall installer, bundled OCR/PDF commands, and native WebView2 rendering verified.'
