param([Parameter(Mandatory=$true)][string]$Workspace,[Parameter(Mandatory=$true)][string]$Catalog)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($Workspace).TrimEnd('\')
$settings=Join-Path $root '.claude\settings.json'
$config=Get-Content -LiteralPath $settings -Raw | ConvertFrom-Json
if(-not $config.enabledPlugins.'motion-studio@cdinnov-motion'){throw 'Installer le plugin unifie avant de ranger les anciens modules.'}
$backup=Join-Path $root ('archives\skills-before-motion-studio-'+(Get-Date -Format 'yyyyMMddHHmmss'))
$ids=@((Get-Content -LiteralPath $Catalog -Raw | ConvertFrom-Json).id)+@('studio-local')
$moved=@()
foreach($kind in @('.claude','.agents')){
 $folder=Join-Path $root "$kind\skills"
 foreach($item in @(Get-ChildItem -LiteralPath $folder -Directory -ErrorAction SilentlyContinue)){
  if($item.Name -eq 'motion-studio'){if($kind -eq '.agents'){continue}}elseif($item.Name -notin $ids){continue}
  $source=[IO.Path]::GetFullPath($item.FullName);$destination=[IO.Path]::GetFullPath((Join-Path $backup "$kind\$($item.Name)"))
  if(-not $source.StartsWith($folder+'\',[StringComparison]::OrdinalIgnoreCase) -or -not $destination.StartsWith($backup+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Chemin hors atelier'}
  New-Item -ItemType Directory -Force -Path (Split-Path $destination) | Out-Null
  Move-Item -LiteralPath $source -Destination $destination
  $moved+=[pscustomobject]@{from=$source;to=$destination}
 }
}
New-Item -ItemType Directory -Force -Path $backup | Out-Null
Copy-Item -LiteralPath $settings -Destination (Join-Path $backup 'claude-settings.json')
foreach($name in @('anidoodle@alexgreensh-anidoodle','unslop@heydamir','hallmark@hallmark','motion2code@motion2code','hyperframes@hyperframes','blender-agent-skills@blender-agent-skills')){
 if($config.enabledPlugins.PSObject.Properties[$name]){$config.enabledPlugins.$name=$false}
}
[IO.File]::WriteAllText($settings,($config|ConvertTo-Json -Depth 30),[Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText((Join-Path $backup 'moved.json'),(ConvertTo-Json -InputObject @($moved) -Depth 5),[Text.UTF8Encoding]::new($false))
Write-Output "$($moved.Count) dossiers archives. Plugin motion-studio actif. Sauvegarde : $backup"
