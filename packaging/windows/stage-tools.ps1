param([Parameter(Mandatory)][string]$Prefix, [Parameter(Mandatory)][string]$ToolsDirectory)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'This script stages Windows binaries.' }
$conda = Get-Command conda.exe -ErrorAction SilentlyContinue
if ($conda) { $CondaExe = $conda.Source }
elseif ($env:CONDA -and (Test-Path (Join-Path $env:CONDA 'Scripts\conda.exe'))) { $CondaExe = Join-Path $env:CONDA 'Scripts\conda.exe' }
else { throw 'Conda is not available on the Windows build runner.' }
& $CondaExe create -y -p $Prefix --override-channels -c https://conda.anaconda.org/conda-forge 'tesseract=5.5.3=he87eeb8_0' 'poppler=26.11.0=h466caf0_1'
if ($LASTEXITCODE -ne 0) { throw 'Could not stage the pinned OCR and PDF packages.' }
$bin = Join-Path $Prefix 'Library\bin'
$licenses = Join-Path $ToolsDirectory 'licenses'
$tessdata = Join-Path $ToolsDirectory 'tessdata'
New-Item -ItemType Directory -Force $ToolsDirectory,$licenses,$tessdata | Out-Null
Copy-Item (Join-Path $bin '*.dll') $ToolsDirectory
foreach ($tool in @('tesseract.exe','pdftoppm.exe','pdfinfo.exe')) {
  Copy-Item (Join-Path $bin $tool) $ToolsDirectory
}
$languageHashes = @{
  eng = '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2'
  hin = '4c73ffc59d497c186b19d1e90f5d721d678ea6b2e277b719bee4e2af12271825'
}
foreach ($lang in $languageHashes.Keys) {
  $dest = Join-Path $tessdata "$lang.traineddata"
  Invoke-WebRequest "https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0/$lang.traineddata" -OutFile $dest
  if ((Get-FileHash $dest -Algorithm SHA256).Hash -ne $languageHashes[$lang]) { throw "Unexpected OCR language data: $lang" }
}
Invoke-WebRequest 'https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0/LICENSE' -OutFile (Join-Path $licenses 'tessdata-fast.txt')
$info = (& $CondaExe info --json | Out-String) | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Unable to locate dependency notices.' }
$index = foreach ($rec in (Get-ChildItem (Join-Path $Prefix 'conda-meta\*.json'))) {
  $p = Get-Content $rec.FullName -Raw | ConvertFrom-Json
  if ($p.url -notmatch '^https://conda\.anaconda\.org/conda-forge/') { throw "Unexpected package source: $($p.name)" }
  $dist = "$($p.name)-$($p.version)-$($p.build)"
  foreach ($cache in $info.pkgs_dirs) {
    $cachePackage = Join-Path $cache $dist
    $notices = Join-Path $cachePackage 'info\licenses'
    if (Test-Path $notices) { Copy-Item $notices (Join-Path $licenses $dist) -Recurse; break }
  }
  [PSCustomObject]@{ Name=$p.name; Version=$p.version; Build=$p.build; License=$p.license; URL=$p.url; SHA256=$p.sha256 }
}
$index | Sort-Object Name | ConvertTo-Json | Set-Content (Join-Path $licenses 'windows-packages.json')
if (-not (Get-ChildItem $licenses -Directory -Filter 'poppler-*')) { throw 'Poppler licensing notice was not found.' }
@'
Recall Windows beta: native dependencies
========================================
Pinned source versions and build artifacts are recorded in windows-packages.json.
Poppler source: https://poppler.freedesktop.org/poppler-26.11.0.tar.xz
Poppler packaging sources: https://github.com/conda-forge/poppler-feedstock
Tesseract source: https://github.com/tesseract-ocr/tesseract/tree/5.5.3
Tesseract packaging sources: https://github.com/conda-forge/tesseract-feedstock
Language data: https://github.com/tesseract-ocr/tessdata_fast/tree/4.1.0
The installer uses Tesseract and Poppler as separate command-line tools.
'@ | Set-Content (Join-Path $licenses 'SOURCES.txt')
$wv = Join-Path $ToolsDirectory 'MicrosoftEdgeWebView2Setup.exe'
Invoke-WebRequest 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $wv
$sig = Get-AuthenticodeSignature $wv
if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'CN=Microsoft Corporation(?:,|$)') {
  throw 'The WebView2 bootstrapper did not have a valid Microsoft signature.'
}
