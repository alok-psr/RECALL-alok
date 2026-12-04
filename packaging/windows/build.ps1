param(
  [Parameter(Mandatory)] [string] $ToolsDirectory,
  [Parameter(Mandatory)] [string] $InnoCompiler,
  [string] $Python = 'python',
  [string] $Version = '1.0.0'
)
$ErrorActionPreference = 'Stop'
function Run([string] $File, [string[]] $Arguments) {
  & $File @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$File failed with exit code $LASTEXITCODE." }
}
if (-not $IsWindows -or -not [Environment]::Is64BitProcess) {
  throw 'Use 64-bit PowerShell 7 on Windows.'
}
if ($Version -notmatch '^\d+\.\d+\.\d+(-[a-zA-Z0-9.]+)?$') { throw 'Invalid version.' }
$ToolsDirectory = (Resolve-Path $ToolsDirectory).Path
$InnoCompiler = (Resolve-Path $InnoCompiler).Path
foreach ($file in @('tesseract.exe', 'pdfinfo.exe', 'pdftoppm.exe', 'tessdata\eng.traineddata', 'tessdata\hin.traineddata', 'MicrosoftEdgeWebView2Setup.exe')) {
  if (-not (Test-Path (Join-Path $ToolsDirectory $file) -PathType Leaf)) {
    throw "Missing build input: $file"
  }
}
# ToolsDirectory must be a staged redistributable payload with DLLs and notices, not a full machine PATH.
if (-not (Test-Path (Join-Path $ToolsDirectory 'licenses') -PathType Container)) {
  throw 'Stage the OCR/PDF redistribution notices in ToolsDirectory\licenses first.'
}
Push-Location (Resolve-Path "$PSScriptRoot\..\..")
try {
  Run 'npm.cmd' @('--prefix','recall-frontend','ci')
  Run 'npm.cmd' @('--prefix','recall-frontend','run','build')
  Run $Python @('-m','venv','.release\windows-venv')
  $venv = (Resolve-Path '.release\windows-venv\Scripts\python.exe').Path
  Run $venv @('-m','pip','install','-r','backend\requirements-desktop.txt','pyinstaller==6.22.3')
  $frontendDist = (Resolve-Path 'recall-frontend\dist').Path
  Run $venv @('-m','PyInstaller','--noconfirm','--clean','--windowed','--onedir','--name','Recall',
    '--distpath','.release\frozen','--workpath','.release\work','--specpath','.release',
    '--paths','backend','--collect-submodules','uvicorn','--collect-all','webview',
    '--add-data',"${frontendDist}:recall-frontend\dist",'--add-data',"${ToolsDirectory}:tools",
    'backend\desktop.py')
  $check = Start-Process -FilePath '.release\frozen\Recall\Recall.exe' -ArgumentList '--check-runtime' -PassThru -Wait
  if ($check.ExitCode -ne 0) { throw "Frozen Recall runtime check failed: $($check.ExitCode)" }
  Run $InnoCompiler @("/DVersion=$Version",'packaging\windows\Recall.iss')
  Get-FileHash '.release\installers\Recall-Setup-x64.exe' -Algorithm SHA256
} finally { Pop-Location }
