# Shared installation measurements; no installation runs when this file is dot-sourced.
function Initialize-MotionProgress {
 param([string]$Component,[string]$ProgressFile,[string]$CancelFile,[switch]$ProgressEvents,[int]$CompletedComponents=0,[int]$TotalComponents=1)
 $script:MotionProgress=@{Component=$Component;File=$ProgressFile;Cancel=$CancelFile;Events=[bool]$ProgressEvents;CompletedComponents=$CompletedComponents;TotalComponents=$TotalComponents;LastTick=0L;LastKey=''}
 Write-MotionProgress -Stage 'prepare' -Label 'Preparation de l installation' -Force
}
function Assert-MotionNotCancelled {
 if($script:MotionProgress -and $script:MotionProgress.Cancel -and (Test-Path -LiteralPath $script:MotionProgress.Cancel)){throw [OperationCanceledException]::new('Installation des outils annulee.')}
}
function Write-MotionProgress {
 param([string]$Stage,[string]$Label,[ValidateSet('running','done','error','cancelled')][string]$State='running',[long]$Completed=0,[Nullable[long]]$Total=$null,[string]$Unit,[switch]$Force)
 $ctx=$script:MotionProgress;if(-not $ctx){return}
 if($Completed -lt 0 -or ($null -ne $Total -and ($Total -lt 0 -or $Completed -gt $Total))){throw 'Mesure de progression invalide'}
 $key="$Stage|$State|$Label|$Unit";$tick=[Environment]::TickCount -band 0x7fffffff
 if(-not $Force -and $key -eq $ctx.LastKey -and $tick -ge $ctx.LastTick -and ($tick-$ctx.LastTick) -lt 150 -and ($null -eq $Total -or $Completed -ne $Total)){return}
 $ctx.LastTick=$tick;$ctx.LastKey=$key
 $percent=if($null -ne $Total -and $Total -gt 0){[Math]::Round(100.0*$Completed/$Total,2)}else{$null}
 $record=[ordered]@{schemaVersion=1;component=$ctx.Component;stage=$Stage;state=$State;label=$Label;completed=$Completed;total=$Total;unit=$(if($Unit){$Unit}else{$null});percent=$percent;completedComponents=$ctx.CompletedComponents;totalComponents=$ctx.TotalComponents}
 $json=$record | ConvertTo-Json -Compress -Depth 4
 if($ctx.File){
  $target=[IO.Path]::GetFullPath($ctx.File);$temp=$target+'.'+[guid]::NewGuid().ToString('N')+'.tmp'
  try{
   [IO.File]::WriteAllText($temp,$json,(New-Object Text.UTF8Encoding($false)))
   # A reader sees either the previous snapshot or the complete new one.
   if([IO.File]::Exists($target)){[IO.File]::Replace($temp,$target,[System.Management.Automation.Language.NullString]::Value)}else{[IO.File]::Move($temp,$target)}
  }finally{if([IO.File]::Exists($temp)){[IO.File]::Delete($temp)}}
 }
 # Do not contaminate the PowerShell success pipeline (UV/Node helpers return paths).
 if($ctx.Events){[Console]::Out.WriteLine('MOTION_INSTALL_PROGRESS '+$json)}
}
function Complete-MotionComponent {
 param([switch]$Nested,[switch]$Skipped)
 $script:MotionProgress.CompletedComponents++
 Write-MotionProgress -Stage 'component' -Label $(if($Skipped){'Outil deja present'}else{'Outil termine'}) -Completed $script:MotionProgress.CompletedComponents -Total $script:MotionProgress.TotalComponents -Unit 'components' -Force
 if(-not $Nested){Write-MotionProgress -Stage 'complete' -State 'done' -Label 'Installation terminee' -Completed $script:MotionProgress.CompletedComponents -Total $script:MotionProgress.TotalComponents -Unit 'components' -Force}
}
function Wait-MotionTask {
 param($Task,[int]$TimeoutMs=60000)
 $watch=[Diagnostics.Stopwatch]::StartNew()
 while(-not $Task.IsCompleted){Assert-MotionNotCancelled;if($watch.ElapsedMilliseconds -ge $TimeoutMs){throw 'Operation sans reponse : delai depasse'};Start-Sleep -Milliseconds 40}
 Assert-MotionNotCancelled
 return $Task.GetAwaiter().GetResult()
}
function Copy-MotionStream {
 param($Source,$Target,[Nullable[long]]$Total,[string]$Stage,[string]$Label,[long]$Offset=0)
 $buffer=New-Object byte[] 131072;$count=0L
 Write-MotionProgress -Stage $Stage -Label $Label -Completed $Offset -Total $Total -Unit 'bytes' -Force
 while($true){
  $read=Wait-MotionTask ($Source.ReadAsync($buffer,0,$buffer.Length))
  if($read -eq 0){break}
  $null=Wait-MotionTask ($Target.WriteAsync($buffer,0,$read));$count+=$read
  if($null -ne $Total -and $Offset+$count -gt $Total){throw 'Taille recue superieure a la taille annoncee'}
  Write-MotionProgress -Stage $Stage -Label $Label -Completed ($Offset+$count) -Total $Total -Unit 'bytes'
 }
 $Target.Flush();Assert-MotionNotCancelled
 return $count
}
function Publish-MotionFile {
 param([string]$Temporary,[string]$Target)
 if([IO.File]::Exists($Target)){[IO.File]::Replace($Temporary,$Target,[System.Management.Automation.Language.NullString]::Value)}else{[IO.File]::Move($Temporary,$Target)}
}
function Receive-MotionDownload {
 param([string]$Url,[string]$File)
 $uri=[Uri]$Url
 if($uri.Scheme -ne 'https' -and -not($uri.Scheme -eq 'http' -and $uri.IsLoopback)){throw 'Telechargement HTTPS requis'}
 $file=[IO.Path]::GetFullPath($File);$temporary=$file+'.'+[guid]::NewGuid().ToString('N')+'.part'
 $request=[Net.HttpWebRequest]::Create($uri);$request.Timeout=60000;$request.ReadWriteTimeout=60000;$request.UserAgent='Motion-Studio';$response=$null;$inputStream=$null;$outputStream=$null
 $label='Telechargement de '+[IO.Path]::GetFileName($file)
 try{
  Assert-MotionNotCancelled;Write-MotionProgress -Stage 'download' -Label $label -Force
  $response=Wait-MotionTask ($request.GetResponseAsync())
  if($response.ResponseUri.Scheme -ne 'https' -and -not $response.ResponseUri.IsLoopback){throw 'Redirection de telechargement non securisee'}
  $total=if($response.ContentLength -ge 0){[long]$response.ContentLength}else{$null}
  $inputStream=$response.GetResponseStream();$outputStream=[IO.File]::Create($temporary)
  $count=Copy-MotionStream $inputStream $outputStream $total 'download' $label
  if($null -ne $total -and $count -ne $total){throw 'Telechargement incomplet'}
  $outputStream.Dispose();$outputStream=$null
  Publish-MotionFile $temporary $file
  Write-MotionProgress -Stage 'download' -Label $label -Completed $count -Total $total -Unit 'bytes' -Force
 }finally{
  $request.Abort();if($outputStream){$outputStream.Dispose()};if($inputStream){$inputStream.Dispose()};if($response){$response.Dispose()}
  if([IO.File]::Exists($temporary)){[IO.File]::Delete($temporary)}
 }
}
function Copy-MotionFile {
 param([string]$Source,[string]$Destination)
 $source=[IO.Path]::GetFullPath($Source);$destination=[IO.Path]::GetFullPath($Destination)
 $temporary=$destination+'.'+[guid]::NewGuid().ToString('N')+'.part';$inputStream=$null;$outputStream=$null
 try{
  $inputStream=[IO.File]::OpenRead($source);$total=$inputStream.Length;$outputStream=[IO.File]::Create($temporary)
  $label='Copie de '+[IO.Path]::GetFileName($source)
  $count=Copy-MotionStream $inputStream $outputStream $total 'copy' $label
  if($count -ne $total){throw 'Copie incomplete'}
  $outputStream.Dispose();$outputStream=$null;Publish-MotionFile $temporary $destination
  Write-MotionProgress -Stage 'copy' -Label $label -Completed $count -Total $total -Unit 'bytes' -Force
 }finally{if($outputStream){$outputStream.Dispose()};if($inputStream){$inputStream.Dispose()};if([IO.File]::Exists($temporary)){[IO.File]::Delete($temporary)}}
}
function Expand-MotionArchive {
 param([string]$LiteralPath,[string]$DestinationPath,[switch]$Force)
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 $root=[IO.Path]::GetFullPath($DestinationPath).TrimEnd('\')+'\'
 $archive=[IO.Compression.ZipFile]::OpenRead([IO.Path]::GetFullPath($LiteralPath))
 try{
  $entries=@();$total=0L
  foreach($entry in $archive.Entries){
   $target=[IO.Path]::GetFullPath([IO.Path]::Combine($root,$entry.FullName))
   if(-not $target.StartsWith($root,[StringComparison]::OrdinalIgnoreCase) -or $entry.FullName.Contains(':') -or (($entry.ExternalAttributes -shr 16) -band 0xf000) -eq 0xa000){throw 'Chemin ZIP non autorise'}
   $cursor=$target
   while($cursor -and $cursor.Length -ge $root.TrimEnd('\').Length){
    if((Test-Path -LiteralPath $cursor) -and ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Lien de destination ZIP non autorise'}
    $cursor=[IO.Path]::GetDirectoryName($cursor)
   }
   if($entry.Name -and [IO.File]::Exists($target) -and -not $Force){throw 'Fichier ZIP deja present'}
   $entries+=@([pscustomobject]@{Entry=$entry;Target=$target});$total+=$entry.Length
  }
  $done=0L;$label='Extraction de '+[IO.Path]::GetFileName($LiteralPath)
  Write-MotionProgress -Stage 'extract' -Label $label -Completed 0 -Total $total -Unit 'bytes' -Force
  foreach($item in $entries){
   Assert-MotionNotCancelled
   if(-not $item.Entry.Name){$null=[IO.Directory]::CreateDirectory($item.Target);continue}
   $null=[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($item.Target))
   $temp=$item.Target+'.'+[guid]::NewGuid().ToString('N')+'.part';$inputStream=$null;$outputStream=$null
   try{
    $inputStream=$item.Entry.Open();$outputStream=[IO.File]::Create($temp)
    $count=Copy-MotionStream $inputStream $outputStream $total 'extract' $label $done
    if($count -ne $item.Entry.Length){throw 'Archive ZIP incomplete'}
    $outputStream.Dispose();$outputStream=$null;Publish-MotionFile $temp $item.Target;$done+=$count
   }finally{if($inputStream){$inputStream.Dispose()};if($outputStream){$outputStream.Dispose()};if([IO.File]::Exists($temp)){[IO.File]::Delete($temp)}}
  }
  Write-MotionProgress -Stage 'extract' -Label $label -Completed $done -Total $total -Unit 'bytes' -Force
 }finally{$archive.Dispose()}
}
function ConvertTo-MotionArguments {
 param([string[]]$Arguments)
 return (($Arguments | ForEach-Object {'"'+($_ -replace '(\\*)"','$1$1\"' -replace '(\\+)$','$1$1')+'"'}) -join ' ')
}
function Stop-MotionInstallProcess {
 param($Process)
 if($Process.HasExited){return}
 # Target only the process this installation started, including its descendants.
 $stop=New-Object Diagnostics.ProcessStartInfo
 $stop.FileName=Join-Path $env:SystemRoot 'System32/taskkill.exe';$stop.Arguments="/PID $($Process.Id) /T /F";$stop.UseShellExecute=$false;$stop.CreateNoWindow=$true
 $stop.RedirectStandardOutput=$true;$stop.RedirectStandardError=$true
 $killer=[Diagnostics.Process]::Start($stop)
 try{$out=$killer.StandardOutput.ReadToEndAsync();$err=$killer.StandardError.ReadToEndAsync();if(-not $killer.WaitForExit(5000)){$killer.Kill()}}finally{$killer.Dispose()}
 if(-not $Process.WaitForExit(2000)){$Process.Kill();$null=$Process.WaitForExit(2000)}
}
function Invoke-MotionInstallCommand {
 param([string]$FilePath,[string[]]$Arguments,[string]$Label='Installation des dependances',[int]$TimeoutMs=3600000)
 if([IO.Path]::GetExtension($FilePath) -eq '.cmd'){
  # npm.cmd is a shell shim. Execute its Node entry point without cmd interpolation.
  if([IO.Path]::GetFileName($FilePath) -ne 'npm.cmd'){throw 'Commande de script non prise en charge'}
  $folder=Split-Path $FilePath;$cli=Join-Path $folder 'node_modules/npm/bin/npm-cli.js'
  $FilePath=Join-Path $folder 'node.exe';if(-not [IO.File]::Exists($cli) -or -not [IO.File]::Exists($FilePath)){throw 'Installation Node/npm incomplete'}
  $Arguments=@($cli)+$Arguments
 }
 Assert-MotionNotCancelled;Write-MotionProgress -Stage 'command' -Label $Label -Force
 $start=New-Object Diagnostics.ProcessStartInfo
 $start.FileName=$FilePath;$start.Arguments=ConvertTo-MotionArguments $Arguments;$start.WorkingDirectory=(Get-Location).Path
 $start.UseShellExecute=$false;$start.CreateNoWindow=$true;$start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
 $start.StandardOutputEncoding=[Text.Encoding]::UTF8;$start.StandardErrorEncoding=[Text.Encoding]::UTF8
 $process=New-Object Diagnostics.Process;$process.StartInfo=$start;$started=$false
 try{
  $started=$process.Start();$watch=[Diagnostics.Stopwatch]::StartNew()
  $out=$process.StandardOutput.ReadLineAsync();$err=$process.StandardError.ReadLineAsync();$drain=$null
  while($true){
   Assert-MotionNotCancelled
   if($watch.ElapsedMilliseconds -gt $TimeoutMs){throw 'Commande interrompue : delai depasse'}
   foreach($which in @('out','err')){
    for($lineCount=0;$lineCount -lt 100;$lineCount++){
     $task=if($which -eq 'out'){$out}else{$err}
     if($null -eq $task -or -not $task.IsCompleted){break}
     $line=$task.GetAwaiter().GetResult()
     if($null -ne $line){[Console]::Out.WriteLine($line);$next=if($which -eq 'out'){$process.StandardOutput.ReadLineAsync()}else{$process.StandardError.ReadLineAsync()}}else{$next=$null}
     if($which -eq 'out'){$out=$next}else{$err=$next}
    }
   }
   if($process.HasExited){
    if($null -eq $out -and $null -eq $err){break}
    if(-not $drain){$drain=[Diagnostics.Stopwatch]::StartNew()}
    if($drain.ElapsedMilliseconds -gt 5000){throw 'Sortie de commande non fermee'}
   }
   Start-Sleep -Milliseconds 10
  }
  if($process.ExitCode -ne 0){throw "Commande interrompue ($($process.ExitCode)) : $([IO.Path]::GetFileName($FilePath))"}
 }finally{try{if($started -and -not $process.HasExited){Stop-MotionInstallProcess $process}}finally{$process.Dispose()}}
}
