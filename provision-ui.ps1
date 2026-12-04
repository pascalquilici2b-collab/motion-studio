param([ValidateSet('blender','comfy','excalidraw','open-design','rembg','realesrgan','remotion','hyperframes','all')][string]$Component='all',[long]$OwnerHandle=0)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'provision-progress.ps1')
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Windows.Forms;
using System.Runtime.InteropServices;
public sealed class MotionInstallOwner : IWin32Window {
 public IntPtr Handle { get; private set; }
 public MotionInstallOwner(long value) { Handle = new IntPtr(value); }
 [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr handle);
}
'@
[Windows.Forms.Application]::EnableVisualStyles()
$sessionDir=Join-Path ([IO.Path]::GetTempPath()) ('motion-install-'+[guid]::NewGuid().ToString('N'))
$null=[IO.Directory]::CreateDirectory($sessionDir)
$snapshotPath=Join-Path $sessionDir 'progress.json';$cancelPath=Join-Path $sessionDir 'cancel'
$script:worker=$null;$script:finished=$false;$script:exitCode=1;$script:cancelWatch=$null;$script:lastSnapshot=$null
$form=New-Object Windows.Forms.Form
$form.Text='Motion Studio - installation des outils';$form.ClientSize=New-Object Drawing.Size(620,292)
$form.FormBorderStyle='FixedDialog';$form.MaximizeBox=$false;$form.MinimizeBox=$false;$form.StartPosition='CenterParent'
$form.Font=New-Object Drawing.Font('Segoe UI',10)
$form.BackColor=[Drawing.Color]::FromArgb(28,28,32);$form.ForeColor=[Drawing.Color]::FromArgb(235,235,240)
$title=New-Object Windows.Forms.Label;$title.SetBounds(22,18,576,24);$title.Text='Installation des outils de l atelier';$form.Controls.Add($title)
$stage=New-Object Windows.Forms.Label;$stage.SetBounds(22,50,576,44);$stage.Text='Preparation...';$form.Controls.Add($stage)
$bar=New-Object Windows.Forms.ProgressBar;$bar.SetBounds(22,100,576,24);$bar.Style='Marquee';$bar.MarqueeAnimationSpeed=30;$bar.Maximum=10000;$form.Controls.Add($bar)
$measure=New-Object Windows.Forms.Label;$measure.SetBounds(22,132,576,24);$measure.Text='En attente des mesures';$form.Controls.Add($measure)
$overall=New-Object Windows.Forms.Label;$overall.SetBounds(22,170,576,24);$overall.Text='0 outil termine';$form.Controls.Add($overall)
$overallBar=New-Object Windows.Forms.ProgressBar;$overallBar.SetBounds(22,198,576,16);$overallBar.Maximum=$(if($Component -eq 'all'){8}else{1});$form.Controls.Add($overallBar)
$button=New-Object Windows.Forms.Button;$button.SetBounds(390,238,208,32);$button.Text='Annuler les outils';$form.Controls.Add($button)
$button.UseVisualStyleBackColor=$false;$button.BackColor=[Drawing.Color]::FromArgb(55,55,62);$button.ForeColor=$form.ForeColor
$timer=New-Object Windows.Forms.Timer;$timer.Interval=120
function Request-MotionUICancel {
 if(-not $script:cancelWatch -and -not $script:finished){
  [IO.File]::WriteAllText($cancelPath,'cancel');$script:cancelWatch=[Diagnostics.Stopwatch]::StartNew()
  $button.Enabled=$false;$stage.Text='Arret demande. Nettoyage des operations en cours...'
 }
}
function Read-MotionUISnapshot {
 if(-not [IO.File]::Exists($snapshotPath)){return}
 $stream=$null;$reader=$null
 try{
  $stream=[IO.File]::Open($snapshotPath,'Open','Read',([IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete))
  $reader=New-Object IO.StreamReader($stream,[Text.Encoding]::UTF8);$data=$reader.ReadToEnd() | ConvertFrom-Json
  if($data.schemaVersion -ne 1 -or $data.state -notin @('running','done','error','cancelled') -or $data.totalComponents -lt 1 -or $data.totalComponents -gt 8 -or $data.completedComponents -lt 0 -or $data.completedComponents -gt $data.totalComponents){return}
  $script:lastSnapshot=$data
  if(-not $script:cancelWatch){$stage.Text=$data.component+' - '+$data.label}
  $overall.Text="Outils : $($data.completedComponents)/$($data.totalComponents)"
  $overallBar.Maximum=$data.totalComponents;$overallBar.Value=$data.completedComponents
  if($data.unit -eq 'bytes'){
   $received=[Math]::Round($data.completed/1MB,1)
   if($null -ne $data.total){$measure.Text="$received / $([Math]::Round($data.total/1MB,1)) Mo"}else{$measure.Text="$received Mo recus - taille totale inconnue"}
  }elseif($data.unit -eq 'components'){$measure.Text='Verification des outils terminee'}else{$measure.Text='Operation en cours'}
  if($null -ne $data.percent -and $data.percent -ge 0 -and $data.percent -le 100){$bar.Style='Continuous';$bar.Value=[int]($data.percent*100)}else{$bar.Style='Marquee'}
 }catch{
  # Retain the last complete snapshot if the writer is currently replacing it.
 }finally{if($reader){$reader.Dispose()}elseif($stream){$stream.Dispose()}}
}
$button.Add_Click({if($script:finished){$form.Close()}else{Request-MotionUICancel}})
$form.Add_FormClosing({param($sender,$eventArgs);if(-not $script:finished -and $script:worker -and -not $script:worker.HasExited){$eventArgs.Cancel=$true;Request-MotionUICancel}})
$form.Add_Shown({
 try{
  $start=New-Object Diagnostics.ProcessStartInfo
  $start.FileName=Join-Path $PSHOME 'powershell.exe'
  $start.Arguments=ConvertTo-MotionArguments @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',(Join-Path $PSScriptRoot 'provision.ps1'),'-Component',$Component,'-ProgressEvents','-ProgressFile',$snapshotPath,'-CancelFile',$cancelPath)
  $start.UseShellExecute=$false;$start.CreateNoWindow=$true;$start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
  $start.StandardOutputEncoding=[Text.Encoding]::UTF8;$start.StandardErrorEncoding=[Text.Encoding]::UTF8
  $script:worker=[Diagnostics.Process]::Start($start)
  $script:outputTask=$script:worker.StandardOutput.ReadLineAsync();$script:errorTask=$script:worker.StandardError.ReadLineAsync()
  $timer.Start();$form.Activate()
 }catch{$script:finished=$true;$script:exitCode=1;$stage.Text=$_.Exception.Message;$bar.Style='Continuous';$bar.Value=0;$button.Text='Fermer'}
})
$timer.Add_Tick({
 try{
  # NSIS displays ordinary logs only; the window reads structured progress from its file.
  foreach($which in @('outputTask','errorTask')){
   for($lineCount=0;$lineCount -lt 50;$lineCount++){
    $task=Get-Variable -Name $which -Scope Script -ValueOnly
    if($null -eq $task -or -not $task.IsCompleted){break}
    $line=$task.GetAwaiter().GetResult()
    if($null -ne $line){if(-not $line.StartsWith('MOTION_INSTALL_PROGRESS ')){[Console]::Out.WriteLine($line)};$next=if($which -eq 'outputTask'){$script:worker.StandardOutput.ReadLineAsync()}else{$script:worker.StandardError.ReadLineAsync()}}else{$next=$null}
    Set-Variable -Name $which -Scope Script -Value $next
   }
  }
  Read-MotionUISnapshot
  if($OwnerHandle -ne 0 -and -not [MotionInstallOwner]::IsWindow([IntPtr]$OwnerHandle)){Request-MotionUICancel}
  if($script:cancelWatch -and $script:cancelWatch.ElapsedMilliseconds -gt 15000 -and -not $script:worker.HasExited){Stop-MotionInstallProcess $script:worker}
  if($script:worker.HasExited){
   $timer.Stop();Read-MotionUISnapshot;$script:exitCode=$script:worker.ExitCode
   if($script:cancelWatch){$script:exitCode=2}
   if($script:exitCode -eq 0 -and $script:lastSnapshot.state -ne 'done'){$script:exitCode=1;$stage.Text='Le programme a termine sans confirmer la fin de l installation.'}
   $script:finished=$true;$button.Enabled=$true;$button.Text='Continuer'
   $bar.Style='Continuous'
   if($script:exitCode -eq 0){$title.Text='Outils installes';$bar.Value=10000}
   elseif($script:exitCode -eq 2){$title.Text='Installation des outils annulee';$stage.Text='Motion Studio reste installe. Les outils peuvent etre repris depuis Atelier.'}
   else{$title.Text='Installation des outils incomplete';$measure.Text='Motion Studio reste installe. Reprendre les outils depuis Atelier.'}
   $null=$button.Focus()
  }
 }catch{
  $timer.Stop();$stage.Text=$_.Exception.Message;$script:exitCode=1
  try{if($script:worker -and -not $script:worker.HasExited){Stop-MotionInstallProcess $script:worker}}catch{}
  $script:finished=$true;$button.Enabled=$true;$button.Text='Fermer';$bar.Style='Continuous'
 }
})
try{
 if($OwnerHandle -ne 0 -and [MotionInstallOwner]::IsWindow([IntPtr]$OwnerHandle)){$owner=New-Object MotionInstallOwner($OwnerHandle);$null=$form.ShowDialog($owner)}else{$form.StartPosition='CenterScreen';$null=$form.ShowDialog()}
}finally{
 $timer.Stop();$timer.Dispose()
 if($script:worker){try{if(-not $script:worker.HasExited){Stop-MotionInstallProcess $script:worker}}finally{$script:worker.Dispose()}}
 $form.Dispose()
 # Only this invocation's two small files; no recursive removal of user directories.
 foreach($file in @($snapshotPath,$cancelPath)){if([IO.File]::Exists($file)){[IO.File]::Delete($file)}}
 if([IO.Directory]::Exists($sessionDir) -and [IO.Directory]::GetFileSystemEntries($sessionDir).Length -eq 0){[IO.Directory]::Delete($sessionDir)}
}
exit $script:exitCode
