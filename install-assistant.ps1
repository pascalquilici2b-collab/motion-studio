param(
 [ValidateSet('claude','codex')][string]$Provider,
 [string]$Root,
 [string]$CancelFile,
 [switch]$ProgressEvents
)
# Native packages only. No npm scripts, global PATH changes, login or executable launch.
# -Root is the assistants base directory; each provider has its own installation.json.
# Dot-sourcing defines helpers without downloading or installing anything (test harness).
. (Join-Path $PSScriptRoot 'provision-progress.ps1')

function Get-AssistantPackage {
 param([string]$Name)
 switch($Name){
  claude {return @{name='@anthropic-ai/claude-code-win32-x64';version='2.1.332';executable='package/claude.exe';integrity='sha512-BqPm3Fqw8LqRooC8QZUVAfaepl+jNb7JV1yp1atCyoU6kpm1CZ7z/6+IUHsrD8ljq/K2yb13obMw0mo3BA5dzw=='}}
  codex {return @{name='@openai/codex';version='0.172.0-win32-x64';executable='package/vendor/x86_64-pc-windows-msvc/bin/codex.exe';integrity='sha512-48pULjlTwpBZ/TfbOnpnmloHaTQAYELbaiKHEX7qmrtLFIcnPigaNN3omyetPdAuvrRXrmNFRlKfvQme19ZmRA=='}}
  default {throw 'Fournisseur assistant invalide'}
 }
}
function Assert-AssistantPath {
 param([string]$Path)
 $cursor=[IO.Path]::GetFullPath($Path)
 while($cursor){
  if((Test-Path -LiteralPath $cursor) -and ((Get-Item -LiteralPath $cursor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Lien de destination non autorise'}
  $cursor=[IO.Path]::GetDirectoryName($cursor)
 }
}
function Remove-AssistantStage {
 param([string]$Path,[string]$Parent)
 $absolute=[IO.Path]::GetFullPath($Path);$boundary=[IO.Path]::GetFullPath($Parent).TrimEnd('\')+'\'
 if(-not $absolute.StartsWith($boundary,[StringComparison]::OrdinalIgnoreCase) -or $absolute -eq $boundary.TrimEnd('\')){throw 'Nettoyage hors du dossier autorise'}
 Assert-AssistantPath $absolute
 if(Test-Path -LiteralPath $absolute){Remove-Item -LiteralPath $absolute -Recurse -Force}
}
function Assert-AssistantUrl {
 param([string]$Url)
 $uri=[Uri]$Url
 if($uri.Scheme -ne 'https' -or $uri.Host -ne 'registry.npmjs.org' -or $uri.Port -ne 443 -or $uri.UserInfo -or $uri.Query -or $uri.Fragment){throw 'Seul le registre npm officiel est autorise'}
 return $uri
}
function Initialize-AssistantTransfer {
 if('MotionStudio.AssistantTransfer' -as [type]){return}
 # Run the entire byte loop in .NET. PowerShell only samples progress: waiting
 # between individual TLS records previously imposed a large per-record delay.
 Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
namespace MotionStudio {
 public sealed class AssistantTransfer {
  private readonly CancellationTokenSource cancellation = new CancellationTokenSource();
  private long bytes;
  public long Bytes { get { return Interlocked.Read(ref bytes); } }
  public Task Work { get; private set; }
  public AssistantTransfer(Stream source, Stream target, long limit, long total) {
   Work = CopyAsync(source, target, limit, total);
   // Cancellation cleanup may outlive the caller briefly; always observe faults.
   Work.ContinueWith(t => { var observed = t.Exception; }, TaskContinuationOptions.OnlyOnFaulted);
  }
  private async Task CopyAsync(Stream source, Stream target, long limit, long total) {
   if (limit < 0 || total < -1 || total > limit) throw new IOException("Telechargement trop volumineux");
   var buffer = new byte[131072];
   try {
    while (true) {
     cancellation.Token.ThrowIfCancellationRequested();
     int read = await source.ReadAsync(buffer, 0, buffer.Length, cancellation.Token).ConfigureAwait(false);
     if (read == 0) break;
     long count = Bytes;
     if (read > limit - count || (total >= 0 && read > total - count)) throw new IOException("Telechargement trop volumineux");
     await target.WriteAsync(buffer, 0, read, cancellation.Token).ConfigureAwait(false);
     Interlocked.Add(ref bytes, read);
    }
    if (total >= 0 && Bytes != total) throw new IOException("Telechargement incomplet");
    await target.FlushAsync(cancellation.Token).ConfigureAwait(false);
   } finally { /* Streams belong to Receive-AssistantFile, not this worker. */ }
  }
  public void Cancel() { cancellation.Cancel(); }
 }
}
'@
}
function Copy-AssistantBounded {
 param($Source,$Target,[long]$Limit,[Nullable[long]]$Total=$null,$Request=$null)
 if($null -ne $Total -and ($Total -lt 0 -or $Total -gt $Limit)){throw 'Telechargement trop volumineux'}
 Assert-MotionNotCancelled;Initialize-AssistantTransfer;Assert-MotionNotCancelled
 $expected=if($null -eq $Total){-1L}else{[long]$Total}
 $transfer=New-Object MotionStudio.AssistantTransfer($Source,$Target,$Limit,$expected)
 $watch=[Diagnostics.Stopwatch]::StartNew();$lastBytes=0L;$lastChange=0L
 Write-MotionProgress -Stage 'download' -Label 'Telechargement du client assistant' -Completed 0 -Total $Total -Unit 'bytes' -Force
 try{
  while(-not $transfer.Work.IsCompleted){
   Assert-MotionNotCancelled
   $count=$transfer.Bytes;$elapsed=$watch.ElapsedMilliseconds
   if($count -ne $lastBytes){$lastBytes=$count;$lastChange=$elapsed}
   if($elapsed -gt 600000){throw 'Telechargement trop long'}
   if($elapsed-$lastChange -gt 60000){throw 'Telechargement sans reponse'}
   Write-MotionProgress -Stage 'download' -Label 'Telechargement du client assistant' -Completed $count -Total $Total -Unit 'bytes'
   Start-Sleep -Milliseconds 200
  }
  $null=$transfer.Work.GetAwaiter().GetResult();Assert-MotionNotCancelled
  Write-MotionProgress -Stage 'download' -Label 'Telechargement du client assistant' -Completed $transfer.Bytes -Total $Total -Unit 'bytes' -Force
  return $transfer.Bytes
 }finally{
  if(-not $transfer.Work.IsCompleted){
   $transfer.Cancel()
   # HttpWebRequest's response stream does not always honour cancellation tokens.
   if($Request){$Request.Abort()}else{$Source.Dispose()}
  }
 }
}
function Receive-AssistantFile {
 param([string]$Url,[string]$File,[long]$Limit)
 $uri=Assert-AssistantUrl $Url
 $request=[Net.HttpWebRequest]::Create($uri);$request.AllowAutoRedirect=$false;$request.Timeout=60000;$request.ReadWriteTimeout=60000;$request.UserAgent='Motion-Studio';$response=$null;$source=$null;$target=$null
 try{
  Assert-MotionNotCancelled
  $response=Wait-MotionTask ($request.GetResponseAsync())
  if([int]$response.StatusCode -ne 200){throw 'Reponse du registre npm refusee'}
  if($response.Headers['Content-Encoding'] -and $response.Headers['Content-Encoding'] -ne 'identity'){throw 'Encodage de telechargement refuse'}
  $total=if($response.ContentLength -ge 0){[long]$response.ContentLength}else{$null}
  if($null -ne $total -and $total -gt $Limit){throw 'Telechargement trop volumineux'}
  $source=$response.GetResponseStream();$target=[IO.File]::Open($File,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  $null=Copy-AssistantBounded $source $target $Limit $total $request
 }finally{$request.Abort();if($target){$target.Dispose()};if($source){$source.Dispose()};if($response){$response.Dispose()}}
}
function Assert-AssistantMetadata {
 param($Metadata,$Spec)
 if($Metadata.name -cne $Spec.name -or $Metadata.version -cne $Spec.version -or @($Metadata.os) -notcontains 'win32' -or @($Metadata.cpu) -notcontains 'x64'){throw 'Paquet npm inattendu'}
 if($Metadata.dist.integrity -cne $Spec.integrity -or $Metadata.dist.integrity -cnotmatch '^sha512-[A-Za-z0-9+/]{86}==$'){throw 'Empreinte npm inattendue'}
 $expected='https://registry.npmjs.org/'+$Spec.name+'/-/'+($Spec.name.Split('/')[-1])+'-'+$Spec.version+'.tgz'
 if($Metadata.dist.tarball -cne $expected){throw 'URL du paquet npm inattendue'}
 $null=Assert-AssistantUrl $Metadata.dist.tarball
 if($Metadata.dist.unpackedSize -le 0 -or $Metadata.dist.unpackedSize -gt 1073741824 -or $Metadata.dist.fileCount -lt 1 -or $Metadata.dist.fileCount -gt 10000){throw 'Taille du paquet npm refusee'}
}
function Assert-AssistantIntegrity {
 param([string]$File,[string]$Integrity)
 if($Integrity -cnotmatch '^sha512-[A-Za-z0-9+/]{86}==$'){throw 'Empreinte SHA512 requise'}
 $stream=[IO.FileStream]::new($File,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read,1048576,[IO.FileOptions]::SequentialScan);$hash=[Security.Cryptography.SHA512]::Create()
 try{$actual='sha512-'+[Convert]::ToBase64String($hash.ComputeHash($stream))}finally{$hash.Dispose();$stream.Dispose()}
 if($actual -cne $Integrity){throw 'Empreinte SHA512 du paquet incorrecte'}
}
function Invoke-AssistantTar {
 param([string[]]$Arguments)
 $tar=Join-Path $env:SystemRoot 'System32/tar.exe'
 if(-not [IO.File]::Exists($tar)){throw 'tar Windows est absent'}
 $info=New-Object Diagnostics.ProcessStartInfo;$info.FileName=$tar;$info.Arguments=ConvertTo-MotionArguments $Arguments
 $info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
 $info.StandardOutputEncoding=[Text.Encoding]::UTF8;$info.StandardErrorEncoding=[Text.Encoding]::UTF8
 $process=New-Object Diagnostics.Process;$process.StartInfo=$info;$started=$false
 $buffers=@((New-Object char[] 4096),(New-Object char[] 4096));$strings=@((New-Object Text.StringBuilder),(New-Object Text.StringBuilder))
 try{
  Assert-MotionNotCancelled;$started=$process.Start();$watch=[Diagnostics.Stopwatch]::StartNew()
  $readers=@($process.StandardOutput,$process.StandardError);$tasks=@($readers[0].ReadAsync($buffers[0],0,4096),$readers[1].ReadAsync($buffers[1],0,4096))
  while($null -ne $tasks[0] -or $null -ne $tasks[1] -or -not $process.HasExited){
   Assert-MotionNotCancelled;if($watch.ElapsedMilliseconds -gt 120000){throw 'Extraction du paquet trop longue'}
   for($i=0;$i -lt 2;$i++){
    if($null -ne $tasks[$i] -and $tasks[$i].IsCompleted){
     $n=$tasks[$i].GetAwaiter().GetResult()
     if($n -eq 0){$tasks[$i]=$null}else{
      if($strings[$i].Length+$n -gt 2097152){throw 'Liste archive trop volumineuse'}
      $null=$strings[$i].Append($buffers[$i],0,$n);$tasks[$i]=$readers[$i].ReadAsync($buffers[$i],0,4096)
     }
    }
   }
   Start-Sleep -Milliseconds 10
  }
  if($process.ExitCode -ne 0){throw ('Archive invalide : '+$strings[1].ToString().Substring(0,[Math]::Min(500,$strings[1].Length)))}
  return $strings[0].ToString()
 }finally{try{if($started -and -not $process.HasExited){Stop-MotionInstallProcess $process}}finally{$process.Dispose()}}
}
function Assert-AssistantEntry {
 param([string]$Name)
 if($Name.Length -gt 240 -or $Name -cnotmatch '^package(?:/[A-Za-z0-9_@+ .-]+)*/?$' -or $Name.Contains('//')){throw 'Chemin archive refuse'}
 foreach($part in $Name.TrimEnd('/').Split('/')){
  if($part -in @('.','..') -or $part.EndsWith('.') -or $part.EndsWith(' ') -or $part -match '^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)'){throw 'Chemin archive Windows refuse'}
 }
}
function Expand-AssistantPackage {
 param([string]$Archive,[string]$Destination,[long]$ExpectedBytes,[int]$ExpectedFiles)
 $names=@((Invoke-AssistantTar @('-tf',$Archive)) -split '\r?\n' | Where-Object {$_ -ne ''})
 $details=@((Invoke-AssistantTar @('-tvf',$Archive)) -split '\r?\n' | Where-Object {$_ -ne ''})
 if($names.Count -lt 1 -or $names.Count -gt 10000 -or $details.Count -ne $names.Count){throw 'Liste archive invalide'}
 $seen=New-Object 'Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase);$bytes=0L;$files=0
 for($i=0;$i -lt $names.Count;$i++){
  Assert-AssistantEntry $names[$i]
  if(-not $seen.Add($names[$i].TrimEnd('/'))){throw 'Entree archive dupliquee'}
  # Only ordinary files/directories. Symlinks, hardlinks, devices and sparse entries fail closed.
  if($details[$i] -cnotmatch '^([-d])[rwxStTs-]{9}\s+\d+\s+\S+\s+\S+\s+(\d+)\s+'){throw 'Lien ou type archive refuse'}
  if($Matches[1] -eq '-'){$files++;$bytes+=[long]$Matches[2]}
  if($bytes -gt 1073741824){throw 'Archive decompressee trop volumineuse'}
 }
 if($files -ne $ExpectedFiles -or $bytes -ne $ExpectedBytes){throw 'Contenu archive different du registre npm'}
 Assert-AssistantPath $Destination
 $null=[IO.Directory]::CreateDirectory($Destination)
 $null=Invoke-AssistantTar @('-xf',$Archive,'-C',$Destination,'--no-same-owner','--no-same-permissions')
 $actual=0L;$count=0
 foreach($entry in Get-ChildItem -LiteralPath $Destination -Recurse -Force){
  if($entry.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Lien extrait refuse'}
  if(-not $entry.PSIsContainer){$actual+=$entry.Length;$count++}
 }
 if($actual -ne $bytes -or $count -ne $files){throw 'Extraction incomplete'}
 Write-MotionProgress -Stage 'extract' -Label 'Paquet complet extrait' -Completed $bytes -Total $bytes -Unit 'bytes' -Force
}
function Publish-AssistantReceipt {
 param([string]$Temporary,[string]$Target)
 Assert-MotionNotCancelled;Assert-AssistantPath $Target
 # The only commit point: old receipt or complete new receipt, never a partial file.
 Publish-MotionFile $Temporary $Target
}
function Install-Assistant {
 param([ValidateSet('claude','codex')][string]$Name,[string]$Base)
 Assert-MotionNotCancelled
 if(($env:PROCESSOR_ARCHITECTURE -ne 'AMD64') -and ($env:PROCESSOR_ARCHITEW6432 -ne 'AMD64')){throw 'Ce client necessite Windows x64'}
 if(-not $Base){$Base=Join-Path $env:LOCALAPPDATA 'MotionStudio/assistants'}
 if(-not [IO.Path]::IsPathRooted($Base)){throw 'Dossier assistant absolu requis'}
 $Base=[IO.Path]::GetFullPath($Base);Assert-AssistantPath $Base
 $target=Join-Path $Base $Name;$releases=Join-Path $target 'releases';Assert-AssistantPath $releases
 $null=[IO.Directory]::CreateDirectory($releases)
 $lock=$null;$stage=$null;$release=$null;$committed=$false
 try{
  $lockPath=Join-Path $target '.install.lock';Assert-AssistantPath $lockPath
  $lock=[IO.File]::Open($lockPath,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  $spec=Get-AssistantPackage $Name;$id=[guid]::NewGuid().ToString('N')
  $stage=Join-Path $Base ('.stage-'+$Name+'-'+$id);$null=[IO.Directory]::CreateDirectory($stage)
  $metaFile=Join-Path $stage 'metadata.json';$archive=Join-Path $stage 'package.tgz';$payload=Join-Path $stage 'payload'
  $metadataUrl='https://registry.npmjs.org/'+[Uri]::EscapeDataString($spec.name)+'/'+$spec.version
  Receive-AssistantFile $metadataUrl $metaFile 1048576
  $metadata=[IO.File]::ReadAllText($metaFile) | ConvertFrom-Json
  Assert-AssistantMetadata $metadata $spec
  Receive-AssistantFile $metadata.dist.tarball $archive 536870912
  Write-MotionProgress -Stage 'verify' -Label 'Verification du paquet officiel' -Force
  Assert-AssistantIntegrity $archive $metadata.dist.integrity
  Expand-AssistantPackage $archive $payload $metadata.dist.unpackedSize $metadata.dist.fileCount
  $manifest=[IO.File]::ReadAllText((Join-Path $payload 'package/package.json')) | ConvertFrom-Json
  if($manifest.name -cne $spec.name -or $manifest.version -cne $spec.version){throw 'Identite du paquet extrait incorrecte'}
  $binary=Join-Path $payload $spec.executable
  Assert-AssistantPath $binary
  if(-not [IO.File]::Exists($binary)){throw 'Executable attendu absent du paquet'}
  $stream=[IO.File]::OpenRead($binary)
  try{if($stream.Length -lt 2 -or $stream.ReadByte() -ne 77 -or $stream.ReadByte() -ne 90){throw 'Executable Windows invalide'}}finally{$stream.Dispose()}
  Write-MotionProgress -Stage 'verify-executable' -Label 'Verification de l executable complet' -Force
  $stream=[IO.FileStream]::new($binary,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read,1048576,[IO.FileOptions]::SequentialScan);$sha=[Security.Cryptography.SHA256]::Create()
  try{$hash=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant()}finally{$sha.Dispose();$stream.Dispose()}
  $releaseName=$spec.version+'-'+$id;$release=Join-Path $releases $releaseName
  $receipt=[ordered]@{provider=$Name;version=$spec.version;package=$spec.name;executable=('releases/'+$releaseName+'/'+$spec.executable);sha256=$hash;integrity=$spec.integrity;installedAt=[DateTime]::UtcNow.ToString('o')}
  $receiptTemp=Join-Path $stage 'installation.json'
  [IO.File]::WriteAllText($receiptTemp,($receipt | ConvertTo-Json -Compress),(New-Object Text.UTF8Encoding($false)))
  Assert-MotionNotCancelled;Assert-AssistantPath $releases
  [IO.Directory]::Move($payload,$release)
  Publish-AssistantReceipt $receiptTemp (Join-Path $target 'installation.json');$committed=$true
  # Old releases remain usable by already-running processes. A hard cancellation
  # before the receipt switch can leave only an inert stage/release, never half an installation.
  Complete-MotionComponent
  return [pscustomobject]$receipt
 }finally{
  try{if(-not $committed -and $release -and [IO.Directory]::Exists($release)){Remove-AssistantStage $release $releases}}finally{
   try{if($stage -and [IO.Directory]::Exists($stage)){Remove-AssistantStage $stage $Base}}finally{if($lock){$lock.Dispose()}}
  }
 }
}
if($MyInvocation.InvocationName -ne '.'){
 $ErrorActionPreference='Stop';[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
 [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
 Initialize-MotionProgress -Component $Provider -ProgressEvents:$ProgressEvents -CancelFile $CancelFile
 try{
  if(-not $Provider){throw 'Le parametre -Provider claude ou codex est requis'}
  $result=Install-Assistant $Provider $Root
  [Console]::Out.WriteLine(($result | ConvertTo-Json -Compress))
 }catch{
  $state=if($_.Exception -is [OperationCanceledException]){'cancelled'}else{'error'}
  Write-MotionProgress -Stage 'error' -State $state -Label 'Installation du client assistant interrompue' -Force
  [Console]::Error.WriteLine($_.Exception.Message);exit 1
 }
}
