param([ValidateSet('blender','comfy','excalidraw','open-design')][string]$Component)
$ErrorActionPreference='Stop';$base=Join-Path $env:LOCALAPPDATA 'MotionStudio'
$env:DISABLE_TELEMETRY='true';$env:PYTHONIOENCODING='utf-8'
function Node{ $n=Get-Command node.exe -ErrorAction SilentlyContinue;if($n){return $n.Source};return (Get-ChildItem (Join-Path $base 'node') -Filter node.exe -Recurse | Select-Object -First 1 -ExpandProperty FullName) }
function StartService($port,$exe,$arguments,$cwd,$id){
 if(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue){return}
 Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $cwd -WindowStyle Hidden -RedirectStandardOutput "$base\$id.log" -RedirectStandardError "$base\$id-error.log"
}
switch($Component){
 'blender'{
  $exe=Get-ChildItem "$base\blender" -Filter blender.exe -Recurse | Select-Object -First 1 -ExpandProperty FullName
  StartService 9876 $exe @('--python-expr','"import bpy; bpy.ops.blendermcp.start_server()"') $base 'blender'
 }
 'comfy'{
  $args=@('-B','main.py','--listen','127.0.0.1','--port','8188','--disable-dynamic-vram')
  if((Get-Content "$base\comfy-backend.txt" -ErrorAction SilentlyContinue) -eq 'cpu'){$args+='--cpu'}else{$args+=@('--cuda-device','all')}
  StartService 8188 "$base\comfy-venv\Scripts\python.exe" $args "$base\ComfyUI" 'comfy'
  Start-Process 'http://127.0.0.1:8188'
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
