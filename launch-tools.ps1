param([ValidateSet('blender','comfy','excalidraw','open-design')][string]$Component,[ValidateSet('Auto','Cpu')][string]$ComputeMode='Auto')
$ErrorActionPreference='Stop';$base=Join-Path $env:LOCALAPPDATA 'MotionStudio'
$env:DISABLE_TELEMETRY='true';$env:PYTHONIOENCODING='utf-8'
function Node{ $n=Get-Command node.exe -ErrorAction SilentlyContinue;if($n){return $n.Source};return (Get-ChildItem (Join-Path $base 'node') -Filter node.exe -Recurse | Select-Object -First 1 -ExpandProperty FullName) }
function StartService($port,$exe,$arguments,$cwd,$id){
 if(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue){return}
 Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $cwd -WindowStyle Hidden -RedirectStandardOutput "$base\$id.log" -RedirectStandardError "$base\$id-error.log"
}
function ComfyStatus {
 try{
  $status=Invoke-RestMethod -Uri 'http://127.0.0.1:8188/system_stats' -TimeoutSec 2 -MaximumRedirection 0 -ErrorAction Stop
  if($status.system.comfyui_version -and @($status.devices).Count -gt 0){return $status}
 }catch{}
 return $null
}
function ComfyOwnsPort($processId,$listeners){
 foreach($listener in $listeners){
  $owner=[int]$listener.OwningProcess
  for($depth=0;$depth -lt 4 -and $owner -gt 0;$depth++){
   if($owner -eq $processId){return $true}
   $parent=Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $owner" -OperationTimeoutSec 2 -ErrorAction SilentlyContinue
   if(-not $parent){break};$owner=[int]$parent.ParentProcessId
  }
 }
 return $false
}
function ComfyDeviceSelector($backend,$index){
 # Runtime indices are relative to the visibility filter inherited by Python.
 if($backend -eq 'rocm' -and ($env:ROCR_VISIBLE_DEVICES -or $env:GPU_DEVICE_ORDINAL)){throw 'Filtre ROCm additionnel non resolu; conserver le service existant ou choisir CPU.'}
 $filter=if($backend -eq 'rocm'){$env:HIP_VISIBLE_DEVICES}else{$env:CUDA_VISIBLE_DEVICES}
 if($backend -eq 'xpu'){
  if($env:SYCL_DEVICE_FILTER){throw 'Filtre Intel SYCL_DEVICE_FILTER non resolu; conserver le service existant ou choisir CPU.'}
  $filter=$env:ONEAPI_DEVICE_SELECTOR
  if(-not $filter){return "level_zero:$index"}
  if($filter -match '^level_zero:([0-9]+(?:,[0-9]+)*)$'){$ids=$Matches[1] -split ',';if($index -lt $ids.Count){return 'level_zero:'+$ids[$index]}}
  throw 'Filtre Intel ONEAPI_DEVICE_SELECTOR non resolu. Conserver ce service existant ou choisir CPU.'
 }
 if(-not $filter){return [string]$index}
 $ids=$filter -split ','
 if($index -ge $ids.Count -or $ids[$index].Trim() -notmatch '^(\d+|GPU-[a-fA-F0-9-]+|MIG-[a-zA-Z0-9/-]+)$'){throw 'Filtre de visibilite GPU non resolu; choisir CPU ou verifier la configuration du moteur.'}
 return $ids[$index].Trim()
}
function StartComfy {
 param([int]$StartupTimeoutMs=90000)
 . (Join-Path $PSScriptRoot 'hardware-probe.ps1')
 $python=Join-Path $base 'comfy-venv/Scripts/python.exe';$repo=Join-Path $base 'ComfyUI'
 if(-not(Test-Path -LiteralPath $python -PathType Leaf) -or -not(Test-Path -LiteralPath (Join-Path $repo 'main.py') -PathType Leaf)){throw 'ComfyUI incomplet. Installer ComfyUI depuis Atelier.'}
 $lock=$null;$process=$null;$ready=$false
 try{
  try{$lock=[IO.File]::Open((Join-Path $base 'comfy-launch.lock'),'OpenOrCreate','ReadWrite','None')}catch{throw 'Un lancement ComfyUI est deja en cours.'}
  $report=Get-MotionHardware -ComfyPython $python -Runtime -CpuOnly:($ComputeMode -eq 'Cpu')
  if(-not $report.comfy.available){throw ('ComfyUI non lance : '+$report.comfy.error+' Aucune installation existante modifiee.')}
  $backend=$report.comfy.backend
  $arguments=@('-B','main.py','--listen','127.0.0.1','--port','8188')
  $selected=$null
  if($backend -eq 'cpu'){$arguments+='--cpu'}elseif($backend -in @('cuda','rocm','xpu')){
   $selected=@($report.comfy.devices | Sort-Object -Property @{Expression='memoryBytes';Descending=$true},index)[0]
   if(-not $selected -or $selected.memoryBytes -le 0){throw 'Memoire du peripherique non verifiee.'}
   $selector=ComfyDeviceSelector $backend $selected.index
   if($backend -eq 'xpu'){$arguments+=@('--oneapi-device-selector',$selector)}else{$arguments+=@('--cuda-device',$selector)}
   # Below 8 GiB, text encoders on CPU; lowvram is ineffective with dynamic VRAM.
   if($selected.memoryBytes -lt 8GB){$arguments+=@('--lowvram','--disable-dynamic-vram')}
  }else{throw 'Moteur de calcul non verifie.'}
  $profile=@{source='started-service';computeMode=$ComputeMode;backend=$backend;device=$selected;flags=$arguments;warnings=@($report.warnings);verifiedAt=[DateTime]::UtcNow.ToString('o');applied=$false}
  $listeners=@(Get-NetTCPConnection -LocalPort 8188 -State Listen -ErrorAction SilentlyContinue)
  if($listeners.Count){
   $status=ComfyStatus
   if(-not $status){throw 'Le port 8188 est occupe mais ComfyUI ne repond pas correctement. Aucun service existant arrete.'}
   if($ComputeMode -eq 'Cpu' -and @($status.devices | Where-Object {$_.type -ne 'cpu'}).Count){throw 'ComfyUI tourne deja sur GPU. Arreter ce service avant de demander le mode CPU.'}
   # This service may use another Python/backend. Its live stats are the only active profile.
   $profile=@{source='existing-service';computeMode=$ComputeMode;applied=$false;observedAt=[DateTime]::UtcNow.ToString('o')}
   Write-Output 'ComfyUI deja disponible; son profil actif est conserve.'
  }else{
   # Start-Process joins arguments on Windows: quote each argument, including future paths.
   $quoted=($arguments | ForEach-Object {'"'+($_ -replace '(\\*)"','$1$1\"' -replace '(\\+)$','$1$1')+'"'}) -join ' '
   $process=Start-Process -FilePath $python -ArgumentList $quoted -WorkingDirectory $repo -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $base 'comfy.log') -RedirectStandardError (Join-Path $base 'comfy-error.log')
   $deadline=[DateTime]::UtcNow.AddMilliseconds($StartupTimeoutMs)
   do{
    $process.Refresh()
    if($process.HasExited){throw "ComfyUI s'est arrete (code $($process.ExitCode)). Consulter comfy-error.log dans le dossier MotionStudio."}
    $status=ComfyStatus
    $listeners=@(Get-NetTCPConnection -LocalPort 8188 -State Listen -ErrorAction SilentlyContinue)
    if($status -and (ComfyOwnsPort $process.Id $listeners)){
     $expectedType=if($backend -eq 'rocm'){'cuda'}else{$backend}
     if(@($status.devices | Where-Object {$_.type -ne $expectedType}).Count){throw 'ComfyUI annonce un peripherique different du profil demande. Consulter comfy-error.log.'}
     $ready=$true;break
    }
    Start-Sleep -Milliseconds 400
   }while([DateTime]::UtcNow -lt $deadline)
   if(-not $ready){throw 'ComfyUI ne repond pas apres 90 s. Consulter comfy-error.log (pilote, dependances ou port).'}
   $profile.applied=$true
   Write-Output 'ComfyUI disponible sur http://127.0.0.1:8188.'
  }
  $profile.serviceDevices=@($status.devices | Select-Object name,type,vram_total)
  [IO.File]::WriteAllText((Join-Path $base 'comfy-profile.json'),($profile | ConvertTo-Json -Depth 6))
  Write-Output ('Profil ComfyUI : '+($profile | ConvertTo-Json -Depth 6 -Compress))
  Start-Process 'http://127.0.0.1:8188'
 }finally{
  if($process){
   if(-not $ready -and -not $process.HasExited){Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue}
   $process.Dispose()
  }
  if($lock){$lock.Dispose()}
 }
}
try{
switch($Component){
 'blender'{
  $exe=Get-ChildItem "$base\blender" -Filter blender.exe -Recurse | Select-Object -First 1 -ExpandProperty FullName
  StartService 9876 $exe @('--python-expr','"import bpy; bpy.ops.blendermcp.start_server()"') $base 'blender'
 }
 'comfy'{
  StartComfy
 }
 'excalidraw'{
  StartService 5179 (Node) @(('"'+$base+'\excalidraw\node_modules\vite\bin\vite.js"'),'--host','127.0.0.1','--port','5179','--strictPort') "$base\excalidraw" 'excalidraw'
  Start-Process 'http://127.0.0.1:5179'
 }
 'open-design'{
  $app=Join-Path $env:LOCALAPPDATA 'Programs\Open Design';$env:OD_DATA_DIR="$base\open-design-data";$previous=$env:ELECTRON_RUN_AS_NODE;$env:ELECTRON_RUN_AS_NODE='1'
  $env:PATH="$env:USERPROFILE\.local\bin;"+$env:PATH
  StartService 7456 "$app\Open Design.exe" @(('"'+$app+'\resources\app\prebundled\daemon\daemon-cli.mjs"'),'--host','127.0.0.1','--port','7456','--no-open') $base 'open-design'
  $env:ELECTRON_RUN_AS_NODE=$previous;$env:PORT='7458';$env:HOSTNAME='127.0.0.1'
  $web="$app\resources\open-design-web-standalone\apps\web"
  StartService 7458 (Node) @(('"'+$web+'\server.js"')) $web 'open-design-web'
  StartService 7457 (Node) @(('"'+$base+'\open-design-proxy.mjs"')) $base 'open-design-proxy'
  Start-Process 'http://127.0.0.1:7457'
 }
}
}catch{Write-Error $_;exit 1}
