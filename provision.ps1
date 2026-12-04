param([Parameter(Mandatory=$true)][ValidateSet('blender','comfy','excalidraw','open-design','rembg','realesrgan','remotion','hyperframes','all')][string]$Component,[switch]$CheckOnly,[switch]$ProgressEvents,[string]$ProgressFile,[string]$CancelFile,[switch]$Nested,[ValidateRange(0,8)][int]$BatchCompleted=0,[ValidateRange(0,8)][int]$BatchTotal=0)
$ErrorActionPreference='Stop'
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$base=Join-Path $env:LOCALAPPDATA 'MotionStudio'
$downloads=Join-Path $base 'downloads'
$env:NODE_USE_SYSTEM_CA='1'; $env:UV_SYSTEM_CERTS='true'; $env:DISABLE_TELEMETRY='true'
. (Join-Path $PSScriptRoot 'provision-progress.ps1')
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
function Progress($stage,$label){
 # Function-only test harnesses may omit the display layer.
 if(Get-Command Write-MotionProgress -ErrorAction SilentlyContinue){Assert-MotionNotCancelled;Write-MotionProgress -Stage $stage -Label $label -Force}
}
function Run($exe,$arguments){Invoke-MotionInstallCommand -FilePath $exe -Arguments $arguments -Label ('Execution de '+[IO.Path]::GetFileName($exe))}
function Download($url,$file){Receive-MotionDownload -Url $url -File $file;Progress 'verify' 'Verification du telechargement'}
function GitHubAsset($repo,$pattern){
 $release=Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/latest" -Headers @{'User-Agent'='Motion-Studio'}
 $asset=@($release.assets | Where-Object {$_.name -match $pattern}) | Select-Object -First 1
 if(-not $asset){throw "Aucun installateur compatible pour $repo"}
 if($asset.digest -notmatch '^sha256:([0-9a-f]{64})$'){throw 'Empreinte officielle manquante : telechargement automatique interrompu.'}
 $expected=$Matches[1]; $file=Join-Path $downloads $asset.name
 if(-not (Test-Path $file) -or (Get-FileHash $file -Algorithm SHA256).Hash -ne $expected){Download $asset.browser_download_url $file}
 if((Get-FileHash $file -Algorithm SHA256).Hash -ne $expected){throw 'Empreinte du telechargement incorrecte'}
 return $file
}
function UV{
 $exe=Join-Path $base 'uv\uv.exe'
 if(-not(Test-Path $exe)){$zip=GitHubAsset 'astral-sh/uv' '^uv-x86_64-pc-windows-msvc\.zip$'; Expand-MotionArchive -LiteralPath $zip -DestinationPath (Join-Path $base 'uv') -Force}
 return $exe
}
function Node([int]$MinimumMajor=22){
 $global=Get-Command node.exe -ErrorAction SilentlyContinue
 if($global){$major=(& $global.Source -p 'parseInt(process.versions.node)'); if([int]$major -ge $MinimumMajor){return $global.Source}}
 $cache=Get-ChildItem (Join-Path $base 'node') -Filter node.exe -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
 if($cache){if($MinimumMajor -eq 22 -or [int](& $cache.FullName -p 'parseInt(process.versions.node)') -ge $MinimumMajor){return $cache.FullName}}
 $index=Invoke-RestMethod 'https://nodejs.org/dist/index.json'; $version=($index | Where-Object {$_.version -like 'v24.*'} | Select-Object -First 1).version
 $name="node-$version-win-x64.zip"; $url="https://nodejs.org/dist/$version"
 $sums=(Invoke-WebRequest -UseBasicParsing "$url/SHASUMS256.txt").Content; $line=($sums -split "`n" | Where-Object {$_ -match ([regex]::Escape($name)+'$')}); if(-not $line){throw 'Empreinte Node absente'}
 $file=Join-Path $downloads $name; Download "$url/$name" $file
 if((Get-FileHash $file -Algorithm SHA256).Hash -ne ($line -split '\s+')[0]){throw 'Empreinte Node incorrecte'}
 Expand-MotionArchive -LiteralPath $file -DestinationPath (Join-Path $base 'node') -Force
 return (Join-Path $base "node\node-$version-win-x64\node.exe")
}
# 0.4 components are opt-in individually or through the explicitly requested 'all' installer.
# Pinned SHA256 values below were measured from the official HTTPS release assets.
# Old GitHub releases have no publisher SHA256/signature; do not describe these pins as one.
function VerifiedAsset($repo,$tag,$name,$size,$sha256){
 $release=Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/tags/$tag" -Headers @{'User-Agent'='Motion-Studio'}
 $assets=@($release.assets | Where-Object {$_.name -ceq $name})
 $url="https://github.com/$repo/releases/download/$tag/$name"
 if($assets.Count -ne 1 -or $assets[0].browser_download_url -cne $url -or $assets[0].size -ne $size){throw 'Metadonnees officielles inattendues'}
 if($assets[0].digest -and $assets[0].digest -ne "sha256:$sha256"){throw 'Empreinte officielle differente du verrou local'}
 $file=Join-Path $downloads $name
 if(-not(Test-Path -LiteralPath $file) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $sha256){
  $partial="$file.$([guid]::NewGuid()).part"
  try{
   Download $url $partial
   if((Get-Item -LiteralPath $partial).Length -ne $size -or (Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $sha256){throw 'Telechargement incorrect : taille ou SHA256'}
   Move-Item -LiteralPath $partial -Destination $file -Force
  }finally{if(Test-Path -LiteralPath $partial){Remove-Item -LiteralPath $partial -Force}}
 }
 if((Get-Item -LiteralPath $file).Length -ne $size){throw 'Taille du cache incorrecte'}
 return $file
}
function WriteReceipt($folder,$record){
 $record.installedAt=[DateTime]::UtcNow.ToString('o')
 [IO.File]::WriteAllText((Join-Path $folder 'installation.json'),($record | ConvertTo-Json -Depth 8))
}
function InstallNodeEngine($id,$dependencies,$license){
 $node=Node 24;$npm=Join-Path (Split-Path $node) 'npm.cmd'
 if(-not(Test-Path -LiteralPath $npm)){throw 'npm.cmd absent a cote de Node; installation Node incomplete'}
 $folder=Join-Path $base "engines/$id";New-Item -ItemType Directory -Force -Path $folder | Out-Null
 # Project-local npm configuration, cache and lock; no global installation or user profile edits.
 $userConfig=Join-Path $folder '.npmrc';$globalConfig=Join-Path $folder '.npmrc-global'
 [IO.File]::WriteAllText($userConfig,"registry=https://registry.npmjs.org/`nignore-scripts=true`naudit=false`nfund=false`n")
 [IO.File]::WriteAllText($globalConfig,'')
 $manifest=@{name="motion-studio-$id-runtime";version='0.4.0';private=$true;dependencies=$dependencies}
 [IO.File]::WriteAllText((Join-Path $folder 'package.json'),($manifest | ConvertTo-Json -Depth 4))
 $npmArgs=@('--registry=https://registry.npmjs.org/','--ignore-scripts','--no-audit','--no-fund','--global=false','--prefix',$folder,'--userconfig',$userConfig,'--globalconfig',$globalConfig,'--cache',(Join-Path $folder 'npm-cache'))
 $previousPath=$env:PATH;$env:PATH=(Split-Path $node)+';'+$env:PATH
 Push-Location $folder
 try{
  Run $npm (@('install','--package-lock-only')+$npmArgs)
  # npm lock v2/v3 has an empty root key. Node parses it correctly on both PS 5 and PS 7.
  # Keep the validator beside this isolated runtime, never in the user's shared project.
  $lockValidator=Join-Path $folder 'validate-lock.cjs'
  $lockValidatorSource=@'
'use strict';
const fs = require('node:fs'), path = require('node:path');
const folder = process.argv[2];
const read = name => JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'));
const manifest = read('package.json'), lock = read('package-lock.json');
const fail = message => { throw new Error(message); };
if (![2, 3].includes(lock.lockfileVersion) || !lock.packages || !lock.packages['']) fail('Unsupported npm lock');
const pinned = manifest.dependencies || {}, root = lock.packages[''].dependencies || {};
if (Object.keys(root).length !== Object.keys(pinned).length) fail('Root dependencies differ from manifest');
for (const [name, version] of Object.entries(pinned)) {
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version) || root[name] !== version || lock.packages['node_modules/' + name]?.version !== version) fail('Unpinned or mismatched dependency: ' + name);
}
let count = 0;
for (const [name, entry] of Object.entries(lock.packages)) {
  if (name === '') continue;
  if (!name.startsWith('node_modules/') || entry.link || typeof entry.resolved !== 'string') fail('Unexpected package entry: ' + name);
  const url = new URL(entry.resolved);
  if (url.protocol !== 'https:' || url.hostname !== 'registry.npmjs.org' || url.port || url.username || url.password) fail('Nonofficial registry: ' + name);
  if (typeof entry.integrity !== 'string' || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(entry.integrity)) fail('Missing SHA512 integrity: ' + name);
  count++;
}
console.log(JSON.stringify({lockfileVersion: lock.lockfileVersion, packages: count, dependencies: pinned}));
'@
  [IO.File]::WriteAllText($lockValidator,$lockValidatorSource)
  Run $node @($lockValidator,$folder)
  Run $npm (@('ci')+$npmArgs)
  foreach($name in $dependencies.Keys){
   $package=Get-Content -LiteralPath (Join-Path $folder "node_modules/$name/package.json") -Raw | ConvertFrom-Json
   if($package.name -cne $name -or $package.version -cne $dependencies[$name]){throw "Version installee inattendue : $name"}
  }
  $relative=if($id -eq 'remotion'){'node_modules/@remotion/cli/remotion-cli.js'}else{'node_modules/hyperframes/bin/hyperframes.mjs'}
  $cli=Join-Path $folder $relative
  Run $node @('--check',$cli)
  WriteReceipt $folder @{component=$id;dependencies=$dependencies;node=$node;cli=$cli;registry='https://registry.npmjs.org/';lockSHA256=(Get-FileHash -LiteralPath (Join-Path $folder 'package-lock.json') -Algorithm SHA256).Hash;license=$license;verification='npm ci integrity SHA512; pinned direct versions; CLI syntax only';browserInstalled=$false;scriptsExecuted=$false}
  Write-Output 'Runtime local installe. Navigateur de rendu non telecharge; rendu a verifier separement.'
 }finally{Pop-Location;$env:PATH=$previousPath}
}
function ComfyInstallPlan($gpus,[int]$WindowsBuild){
 # Installation candidates only; never evidence of a working accelerator.
 # Official sources checked 2026-12-03:
 # https://github.com/Comfy-Org/ComfyUI/blob/master/docs/installation.md
 # https://rocm.docs.amd.com/en/docs-10.0.0/compatibility/compatibility-matrix.html
 # Match documented products, not a broad Radeon/series substring. The frozen ROCm
 # matrix specifies Windows 11 25H2; unknown products/OS fall back to CPU.
 $amdModels=@(
  'Radeon RX 9070 XT','Radeon RX 9070 GRE','Radeon RX 9070','Radeon RX 9060 XT LP','Radeon RX 9060 XT','Radeon RX 9060','Radeon RX 9050','Radeon RX 9050 4GB',
  'Radeon RX 7900 XTX','Radeon RX 7900 XT','Radeon RX 7900 GRE','Radeon RX 7800 XT','Radeon RX 7700 XT','Radeon RX 7700','Radeon RX 7600',
  'Radeon PRO W7900 Dual Slot','Radeon PRO W7900','Radeon PRO W7800 48GB','Radeon PRO W7800','Radeon PRO W7700','Radeon PRO W6800','Radeon PRO V710','Radeon PRO V620',
  'Radeon AI PRO R9700S','Radeon AI PRO R9700','Radeon AI PRO R9600D',
  'Radeon 8065S','Radeon 8050S','Radeon 8060S','Radeon 8040S','Radeon 890M','Radeon 880M','Radeon 860M','Radeon 840M','Radeon 820M','Radeon 780M','Radeon 760M','Radeon 740M'
 )
 if(@($gpus | Where-Object {$_.vendor -eq 'nvidia'}).Count){return @{backend='cuda';index='https://download.pytorch.org/whl/cu130';packages=@('torch','torchvision','torchaudio')}}
 if($WindowsBuild -ge 26200){
  foreach($gpu in @($gpus | Where-Object {$_.vendor -eq 'amd'})){
   $name=($gpu.name -replace '\(TM\)|\(R\)','' -replace '[^a-zA-Z0-9 ]','' -replace '^AMD\s+','' -replace '\s+Graphics$','' -replace '\s+',' ').Trim()
   if($name -in $amdModels){return @{backend='rocm';index='https://stable.repo.amd.com/rocm/whl-next/';packages=@('torch[device-all]==2.13.0+rocm10.0.0','torchvision[device-all]==0.28.0+rocm10.0.0','torchaudio==2.11.0.2+rocm10.0.0')}}
  }
 }
 if(@($gpus | Where-Object {$_.vendor -eq 'intel' -and $_.name -match '\bArc\b'}).Count){return @{backend='xpu';index='https://download.pytorch.org/whl/xpu';packages=@('torch','torchvision','torchaudio')}}
 return @{backend='cpu';index='https://download.pytorch.org/whl/cpu';packages=@('torch','torchvision','torchaudio')}
}
function InstallComfy {
 . (Join-Path $PSScriptRoot 'hardware-probe.ps1')
 $repo=Join-Path $base 'ComfyUI';$venv=Join-Path $base 'comfy-venv';$python=Join-Path $venv 'Scripts/python.exe'
 $lock=$null
 try{
  try{$lock=[IO.File]::Open((Join-Path $base 'comfy-install.lock'),'OpenOrCreate','ReadWrite','None')}catch{throw 'Une installation ComfyUI est deja en cours.'}
  # Never pip-install over an existing user environment, even after a failed probe.
  if(Test-Path -LiteralPath $venv){
   if(-not(Test-Path -LiteralPath $python -PathType Leaf) -or -not(Test-Path -LiteralPath (Join-Path $repo 'main.py') -PathType Leaf)){throw 'Installation ComfyUI existante incomplete, conservee. Verifier comfy-venv et ComfyUI avant toute reinstallation.'}
   Progress 'verify' 'Verification du moteur ComfyUI existant'
   $existing=Get-MotionHardware -ComfyPython $python -Runtime
   if(-not $existing.comfy.available){throw ('Environnement ComfyUI existant conserve. '+$existing.comfy.error)}
   Write-Output "Environnement ComfyUI existant conserve : $($existing.comfy.backend). Aucun paquet ou modele ajoute."
   return
  }
  Progress 'verify' 'Detection du materiel ComfyUI'
  $hardware=Get-MotionHardware
  $windowsBuild=0
  try{$windowsBuild=[int](Get-CimInstance -ClassName Win32_OperatingSystem -OperationTimeoutSec 5 -ErrorAction Stop).BuildNumber}catch{}
  $plan=ComfyInstallPlan $hardware.gpus $windowsBuild
  Write-Output "Installation ComfyUI candidate : $($plan.backend). Le calcul sera verifie avant confirmation."
  if(-not(Test-Path -LiteralPath (Join-Path $repo 'main.py') -PathType Leaf)){
   if(Test-Path -LiteralPath $repo){throw 'Dossier ComfyUI existant incomplet, conserve. Verifier son contenu avant installation.'}
   $zip=Join-Path $downloads 'ComfyUI.zip';Download 'https://github.com/Comfy-Org/ComfyUI/archive/refs/heads/master.zip' $zip
   $stage=Join-Path $downloads ('comfy-'+[guid]::NewGuid());Expand-MotionArchive -LiteralPath $zip -DestinationPath $stage
   $src=@(Get-ChildItem -LiteralPath $stage -Directory)
   if($src.Count -ne 1 -or -not(Test-Path -LiteralPath (Join-Path $src[0].FullName 'main.py'))){throw 'Archive ComfyUI incomplete'}
   $sourcePath=[IO.Path]::GetFullPath($src[0].FullName);$targetPath=[IO.Path]::GetFullPath($repo)
   if(-not $sourcePath.StartsWith([IO.Path]::GetFullPath($downloads)+'\',[StringComparison]::OrdinalIgnoreCase) -or $targetPath -ne (Join-Path $base 'ComfyUI')){throw 'Dossier inattendu'}
   Move-Item -LiteralPath $sourcePath -Destination $targetPath
  }
  $uv=UV
  Run $uv @('venv','--python','3.13','--no-config',$venv)
  try{Run $uv (@('pip','install','--no-config','--python',$python,'--index-url',$plan.index)+$plan.packages)}catch{
   if($plan.backend -eq 'cpu'){throw}
   Write-Output 'Installation GPU non aboutie. Essai CPU dans ce nouvel environnement uniquement.'
   Run $uv @('pip','install','--no-config','--python',$python,'--reinstall','--index-url','https://download.pytorch.org/whl/cpu','torch','torchvision','torchaudio')
  }
  Run $uv @('pip','install','--no-config','--python',$python,'--default-index','https://pypi.org/simple','-r',(Join-Path $repo 'requirements.txt'))
  Progress 'verify' 'Essai de calcul ComfyUI'
  $verified=Get-MotionHardware -ComfyPython $python -Runtime
  if(-not $verified.comfy.available){throw ('Installation non validee, aucun succes annonce. '+$verified.comfy.error)}
  # Compatibility receipt only. Launch always reprobes instead of trusting this file.
  $verified.comfy.backend | Set-Content -LiteralPath (Join-Path $base 'comfy-backend.txt')
  WriteReceipt $repo @{component='comfy';candidate=$plan.backend;backend=$verified.comfy.backend;devices=@($verified.comfy.devices);warnings=@($verified.warnings);verification='Torch allocation, matrix multiplication and synchronization';modelsInstalled=$false}
  Write-Output "ComfyUI : calcul $($verified.comfy.backend) verifie. Aucun modele de generation ajoute."
 }finally{if($lock){$lock.Dispose()}}
}
try{
 if($CheckOnly){Write-Output "Prerequis $Component : Windows x64, reseau HTTPS, espace libre. Dossier : $base"; exit 0}
 $total=if($BatchTotal){$BatchTotal}elseif($Component -eq 'all'){8}else{1}
 Initialize-MotionProgress -Component $Component -ProgressFile $ProgressFile -CancelFile $CancelFile -ProgressEvents:$ProgressEvents -CompletedComponents $BatchCompleted -TotalComponents $total
 Assert-MotionNotCancelled
 New-Item -ItemType Directory -Force -Path $base,$downloads | Out-Null
 if($Component -eq 'all'){
  $checks=@{
   blender=@((Join-Path $base 'blender-mcp-venv\Scripts\mcp-for-blender.exe'))
   comfy=@((Join-Path $base 'comfy-venv\Scripts\python.exe'),(Join-Path $base 'ComfyUI\main.py'))
   excalidraw=@((Join-Path $base 'excalidraw\node_modules\vite\bin\vite.js'))
   'open-design'=@((Join-Path $env:LOCALAPPDATA 'Programs\Open Design\Open Design.exe'))
   rembg=@((Join-Path $base 'rembg\venv\Scripts\python.exe'),(Join-Path $base 'rembg\models\u2netp.onnx'),(Join-Path $base 'rembg\installation.json'))
   realesrgan=@((Join-Path $base 'realesrgan\realesrgan-ncnn-vulkan.exe'),(Join-Path $base 'realesrgan\models\realesrgan-x4plus.param'),(Join-Path $base 'realesrgan\models\realesrgan-x4plus.bin'),(Join-Path $base 'realesrgan\installation.json'))
   remotion=@((Join-Path $base 'engines\remotion\node_modules\remotion\dist\cjs\index.js'),(Join-Path $base 'engines\remotion\node_modules\@remotion\cli\remotion-cli.js'),(Join-Path $base 'engines\remotion\installation.json'))
   hyperframes=@((Join-Path $base 'engines\hyperframes\node_modules\hyperframes\bin\hyperframes.mjs'),(Join-Path $base 'engines\hyperframes\installation.json'))
  }
  foreach($part in @('blender','comfy','excalidraw','open-design','rembg','realesrgan','remotion','hyperframes')){
   Assert-MotionNotCancelled;$script:MotionProgress.Component=$part
   Progress 'prepare' ('Preparation de '+$part)
   $missing=@($checks[$part] | Where-Object {-not(Test-Path -LiteralPath $_ -PathType Leaf) -or (Get-Item -LiteralPath $_ -ErrorAction SilentlyContinue).Length -eq 0})
   if($missing.Count -eq 0){Write-Output "Deja present : $part";Complete-MotionComponent -Nested -Skipped}else{
    & $PSCommandPath -Component $part -ProgressEvents:$ProgressEvents -ProgressFile $ProgressFile -CancelFile $CancelFile -Nested -BatchCompleted $script:MotionProgress.CompletedComponents -BatchTotal $total
    if($LASTEXITCODE -ne 0){throw "Installation interrompue : $part"}
    $script:MotionProgress.CompletedComponents++
   }
  }
  $script:MotionProgress.Component='all'
  Write-MotionProgress -Stage 'complete' -State 'done' -Label 'Installation des outils terminee' -Completed $total -Total $total -Unit 'components' -Force
  exit 0
 }
 switch($Component){
 'remotion'{
  InstallNodeEngine 'remotion' @{'remotion'='4.0.540';'@remotion/cli'='4.0.540';'react'='19.3.1';'react-dom'='19.3.1'} 'Remotion: SEE LICENSE IN LICENSE.md; React MIT'
 }
 'hyperframes'{
  InstallNodeEngine 'hyperframes' @{'hyperframes'='0.10.4'} 'Apache-2.0; dependencies retain their own licenses'
 }
 'rembg'{
  $folder=Join-Path $base 'rembg';$models=Join-Path $folder 'models'
  New-Item -ItemType Directory -Force -Path $folder,$models | Out-Null
  $uv=UV
  # Cache and managed Python are isolated too; no PATH, registry, shell profile or shared venv changes.
  $env:UV_CACHE_DIR=Join-Path $folder 'uv-cache';$env:UV_PYTHON_INSTALL_DIR=Join-Path $folder 'python'
  $venv=Join-Path $folder 'venv';$python=Join-Path $venv 'Scripts\python.exe'
  if(-not(Test-Path -LiteralPath $python)){Run $uv @('venv','--python','3.12','--managed-python',$venv)}
  $wheel='rembg-2.0.67-py3-none-any.whl';$wheelHash='365236b7521a1a0ffc86315de80ab7005cd9705cd02feebfaaec39fb21feb45a'
  $metadata=Invoke-RestMethod 'https://pypi.org/pypi/rembg/2.0.67/json'
  $asset=@($metadata.urls | Where-Object {$_.filename -ceq $wheel})
  if($asset.Count -ne 1 -or $asset[0].digests.sha256 -ne $wheelHash -or ([Uri]$asset[0].url).Host -ne 'files.pythonhosted.org'){throw 'Distribution PyPI inattendue'}
  $wheelFile=Join-Path $downloads $wheel
  if(-not(Test-Path -LiteralPath $wheelFile) -or (Get-FileHash -LiteralPath $wheelFile -Algorithm SHA256).Hash -ne $wheelHash){Download $asset[0].url $wheelFile}
  if((Get-FileHash -LiteralPath $wheelFile -Algorithm SHA256).Hash -ne $wheelHash){throw 'Empreinte rembg incorrecte'}
  # Resolve the full CPU wheel set with hashes, then install only that locked set from official PyPI.
  $requirements=Join-Path $folder 'requirements.in';$lock=Join-Path $folder 'requirements.lock'
  [IO.File]::WriteAllText($requirements,'rembg[cpu]==2.0.67')
  if(-not(Test-Path -LiteralPath $lock)){Run $uv @('pip','compile',$requirements,'--python',$python,'--default-index','https://pypi.org/simple','--no-config','--generate-hashes','--only-binary',':all:','--output-file',$lock) | Out-Null}
  Run $uv @('pip','sync','--python',$python,'--default-index','https://pypi.org/simple','--no-config','--require-hashes','--only-binary',':all:',$lock)
  $modelHash='309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8'
  $model=VerifiedAsset 'danielgatis/rembg' 'v0.0.0' 'u2netp.onnx' 4574861 $modelHash
  # This MD5 is published in rembg v2.0.67/rembg/sessions/u2netp.py.
  if((Get-FileHash -LiteralPath $model -Algorithm MD5).Hash -ne '8e83ca70e441ab06c318d82300c84806'){throw 'Empreinte u2netp amont incorrecte'}
  Copy-MotionFile $model (Join-Path $models 'u2netp.onnx')
  # Alpha matting is not used by this integration; skip its eager numba compilation.
  $env:NUMBA_DISABLE_JIT='1';$env:OMP_NUM_THREADS='2'
  Run $python @('-I','-B','-c','import rembg, onnxruntime; print(rembg.__version__, onnxruntime.get_available_providers())')
  WriteReceipt $folder @{component='rembg';version='2.0.67';python=$python;backend='onnxruntime CPU';wheelUrl=$asset[0].url;wheelSHA256=$wheelHash;model='u2netp';modelURL='https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx';modelSHA256=$modelHash;modelPublishedMD5='8e83ca70e441ab06c318d82300c84806';lockSHA256=(Get-FileHash -LiteralPath $lock -Algorithm SHA256).Hash;license='rembg MIT; U-2-Net Apache-2.0';verification='PyPI SHA256; model upstream MD5 plus locally pinned SHA256'}
 }
 'realesrgan'{
  $folder=Join-Path $base 'realesrgan';New-Item -ItemType Directory -Force -Path $folder | Out-Null
  $sha='abc02804e17982a3be33675e4d471e91ea374e65b70167abc09e31acb412802d'
  $zip=VerifiedAsset 'xinntao/Real-ESRGAN' 'v0.2.5.0' 'realesrgan-ncnn-vulkan-20220424-windows.zip' 45474481 $sha
  Expand-MotionArchive -LiteralPath $zip -DestinationPath $folder -Force
  $exe=Join-Path $folder 'realesrgan-ncnn-vulkan.exe'
  foreach($required in @($exe,(Join-Path $folder 'models/realesrgan-x4plus.param'),(Join-Path $folder 'models/realesrgan-x4plus.bin'))){if(-not(Test-Path -LiteralPath $required -PathType Leaf)){throw "Archive incomplete : $required"}}
  # Official Windows -h returns -1 (unsigned 4294967295 in Node). No inference here.
  $start=New-Object Diagnostics.ProcessStartInfo
  $start.FileName=$exe;$start.Arguments='-h';$start.UseShellExecute=$false;$start.CreateNoWindow=$true
  $start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
  $probe=New-Object Diagnostics.Process;$probe.StartInfo=$start
  try{
   $null=$probe.Start();$outTask=$probe.StandardOutput.ReadToEndAsync();$errTask=$probe.StandardError.ReadToEndAsync()
   if(-not $probe.WaitForExit(10000)){$probe.Kill();throw 'Diagnostic RealESRGAN expire'}
   $help=$outTask.Result+$errTask.Result
   if($help -notmatch 'Usage: realesrgan-ncnn-vulkan' -or $probe.ExitCode -notin @(0,1,-1)){throw 'Executable RealESRGAN invalide'}
  }finally{$probe.Dispose()}
  $hashes=@{};foreach($f in @($exe,(Join-Path $folder 'models/realesrgan-x4plus.param'),(Join-Path $folder 'models/realesrgan-x4plus.bin'))){$hashes[[IO.Path]::GetFileName($f)]=(Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash}
  WriteReceipt $folder @{component='realesrgan';version='20220424';release='v0.2.5.0';executable=$exe;model='realesrgan-x4plus';scale=4;url='https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip';sha256=$sha;files=$hashes;license='ncnn wrapper MIT; Real-ESRGAN BSD-3-Clause; bundled dependency notices';verification='Official HTTPS URL and release metadata/size; locally pinned SHA256, no publisher digest/signature supplied'}
 }
 'blender'{
  $exe=Get-ChildItem (Join-Path $base 'blender') -Filter blender.exe -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
  if(-not $exe){
   $name='blender-5.3.0-windows-x64.zip';$url='https://download.blender.org/release/Blender5.3'
   $sums=(Invoke-WebRequest -UseBasicParsing "$url/blender-5.3.0.sha256").Content
   $line=($sums -split "`n" | Where-Object {$_ -match ([regex]::Escape($name)+'\s*$')});if(-not $line){throw 'Empreinte Blender absente'}
   $file=Join-Path $downloads $name;Download "$url/$name" $file
   if((Get-FileHash $file -Algorithm SHA256).Hash -ne ($line.Trim() -split '\s+')[0]){throw 'Empreinte Blender incorrecte'}
   Expand-MotionArchive -LiteralPath $file -DestinationPath (Join-Path $base 'blender') -Force
   $exe=Join-Path $base 'blender\blender-5.3.0-windows-x64\blender.exe'
  }
  $uv=UV; $venv=Join-Path $base 'blender-mcp-venv';$python=Join-Path $venv 'Scripts\python.exe'
  if(-not(Test-Path $python)){Run $uv @('venv','--python','3.12',$venv)}
  Run $uv @('pip','install','--python',$python,'mcp-for-blender==2.4.0')
  $addon=Join-Path $env:APPDATA 'Blender Foundation\Blender\5.3\scripts\addons';New-Item -ItemType Directory -Force $addon | Out-Null
  Copy-MotionFile (Join-Path $PSScriptRoot 'optional\blender_mcp.py') (Join-Path $addon 'blender_mcp.py')
  $setup=Join-Path $downloads 'enable_blender_mcp.py';[IO.File]::WriteAllText($setup,'import bpy; bpy.ops.preferences.addon_enable(module="blender_mcp"); bpy.ops.wm.save_userpref()')
  Run $exe @('-b','--python',$setup)
 }
 'comfy'{
  InstallComfy
 }
 'excalidraw'{
  $node=Node;$npm=Join-Path (Split-Path $node) 'npm.cmd';$env:PATH=(Split-Path $node)+';'+$env:PATH
  $target=Join-Path $base 'excalidraw';New-Item -ItemType Directory -Force $target | Out-Null
  foreach($source in Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'optional\excalidraw') -File){Copy-MotionFile $source.FullName (Join-Path $target $source.Name)}
  Push-Location $target;try{Run $npm @('ci','--no-fund')}finally{Pop-Location}
 }
 'open-design'{
  $exe=Join-Path $env:LOCALAPPDATA 'Programs\Open Design\Open Design.exe'
  if(-not(Test-Path $exe)){$file=GitHubAsset 'nexu-io/open-design' '(?i)(setup|win|windows).*\.exe$';Run $file @('/S');if(-not(Test-Path -LiteralPath $exe)){throw 'Installation Open Design incomplete'}}
  $null=Node
  Copy-MotionFile (Join-Path $PSScriptRoot 'optional\open-design-proxy.mjs') (Join-Path $base 'open-design-proxy.mjs')
 }
 }
 Write-Output "Installation terminee : $Component"
 Assert-MotionNotCancelled;Complete-MotionComponent -Nested:$Nested
 exit 0
}catch{
 $failure=$_;$cancelled=($_.Exception -is [OperationCanceledException]) -or ($CancelFile -and (Test-Path -LiteralPath $CancelFile))
 try{Write-MotionProgress -Stage 'complete' -State $(if($cancelled){'cancelled'}else{'error'}) -Label $failure.Exception.Message -Force}catch{}
 [Console]::Error.WriteLine($failure.Exception.Message)
 if($cancelled){exit 2};exit 1
}
