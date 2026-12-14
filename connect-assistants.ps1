param([Parameter(Mandatory=$true)][string]$Workspace,[Parameter(Mandatory=$true)][string]$StudioExe,[Parameter(Mandatory=$true)][string]$Resources)
$ErrorActionPreference='Stop'
$Workspace=[IO.Path]::GetFullPath($Workspace)
New-Item -ItemType Directory -Force -Path $Workspace | Out-Null
function Backup($file){if(Test-Path -LiteralPath $file){Copy-Item -LiteralPath $file -Destination ($file+'.before-motion-'+(Get-Date -Format 'yyyyMMddHHmmss'))}}
function WriteJson($file,$value){Backup $file;[IO.File]::WriteAllText($file,($value|ConvertTo-Json -Depth 30),[Text.UTF8Encoding]::new($false))}
$bridge=Join-Path $Resources 'bridge.cjs'
$mcp=@{command=$StudioExe;args=@($bridge);env=@{ELECTRON_RUN_AS_NODE='1'}}
# Prefer a standalone Node runtime when available. Some desktop clients drop
# ELECTRON_RUN_AS_NODE before starting their connector.
$node=Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if($node -and (Get-Item -LiteralPath $node.Source).VersionInfo.FileMajorPart -ge 18){
 $mcp=@{command=$node.Source;args=@($bridge);env=@{}}
}
$servers=@{'motion-studio'=$mcp}
$base=Join-Path $env:LOCALAPPDATA 'MotionStudio'
$blender=Join-Path $base 'blender-mcp-venv\Scripts\mcp-for-blender.exe'
if(Test-Path $blender){$servers['blender']=@{command=$blender;args=@();env=@{DISABLE_TELEMETRY='true';BLENDER_HOST='127.0.0.1';BLENDER_PORT='9876';PYTHONIOENCODING='utf-8'}}}
$design=Join-Path $env:LOCALAPPDATA 'Programs\Open Design\Open Design.exe'
if(Test-Path $design){$servers['open-design']=@{command=$design;args=@((Join-Path (Split-Path $design) 'resources\app\prebundled\daemon\daemon-cli.mjs'),'mcp','--daemon-url','http://127.0.0.1:7456');env=@{ELECTRON_RUN_AS_NODE='1';OD_DATA_DIR=(Join-Path $base 'open-design-data')}}}
$config=Join-Path $Workspace '.mcp.json'
$obj=if(Test-Path $config){Get-Content $config -Raw|ConvertFrom-Json}else{[pscustomobject]@{}}
if(-not $obj.PSObject.Properties['mcpServers']){$obj|Add-Member -NotePropertyName mcpServers -NotePropertyValue ([pscustomobject]@{})}
foreach($entry in $servers.GetEnumerator()){$obj.mcpServers | Add-Member -NotePropertyName $entry.Key -NotePropertyValue $entry.Value -Force}
WriteJson $config $obj
$pluginInstalled=$false
$claude=Get-Command claude.exe -ErrorAction SilentlyContinue
if($claude){
 Push-Location $Workspace
 try{
  & $claude.Source plugin install motion-studio --marketplace $Resources --scope project --json
  if($LASTEXITCODE -eq 0){$pluginInstalled=$true}
 }finally{Pop-Location}
}
$targets=if($pluginInstalled){@('.agents')}else{@('.claude','.agents')}
foreach($assistant in $targets){
 $dir=Join-Path $Workspace "$assistant\skills\motion-studio";New-Item -ItemType Directory -Force $dir|Out-Null
 $file=Join-Path $dir 'SKILL.md';Backup $file
 Copy-Item -LiteralPath (Join-Path $Resources 'plugin\skills\motion-studio\SKILL.md') -Destination $file -Force
}
$dir=Join-Path $Workspace '.codex';New-Item -ItemType Directory -Force $dir|Out-Null
$file=Join-Path $dir 'config.toml';$text=if(Test-Path $file){Get-Content $file -Raw}else{''}
Backup $file
foreach($entry in $servers.GetEnumerator()){
 $id=$entry.Key
 if($text -match ('(?m)^\[mcp_servers\.'+[regex]::Escape($id)+'\]')){Write-Output "Codex : serveur $id deja configure, conserve.";continue}
 $command=ConvertTo-Json -InputObject $entry.Value.command -Compress
 $arguments=ConvertTo-Json -InputObject @($entry.Value.args) -Compress
 $text+="`n[mcp_servers.$id]`ncommand = $command`nargs = $arguments`n[mcp_servers.$id.env]`n"
 foreach($setting in $entry.Value.env.GetEnumerator()){$value=ConvertTo-Json -InputObject $setting.Value -Compress;$text+="$($setting.Key) = $value`n"}
}
[IO.File]::WriteAllText($file,$text,[Text.UTF8Encoding]::new($false))
$settings=Join-Path $Workspace '.claude\settings.json'
$s=if(Test-Path $settings){Get-Content $settings -Raw|ConvertFrom-Json}else{[pscustomobject]@{}}
$s|Add-Member -NotePropertyName model -NotePropertyValue 'claude-opus-5-5' -Force
WriteJson $settings $s
Write-Output "Dossier configure : $Workspace. Reouvrir Claude Code ou Codex dans ce dossier. Autoriser le connecteur si l'assistant le demande. Aucun compte copie."
