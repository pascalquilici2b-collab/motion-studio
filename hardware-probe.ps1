param([string]$ComfyPython,[switch]$Runtime)
# Read-only. Dot-sourcing defines shared helpers; executing emits exactly one JSON object.
# No AdapterRAM: Win32_VideoController exposes a uint32 which truncates large VRAM.
function Invoke-MotionPython {
 param([string]$Python,[string]$Source,[int]$TimeoutMs=90000)
 $start=New-Object Diagnostics.ProcessStartInfo
 $start.FileName=$Python;$start.Arguments='-I -B -X utf8 -';$start.UseShellExecute=$false;$start.CreateNoWindow=$true
 $start.RedirectStandardInput=$true;$start.RedirectStandardOutput=$true;$start.RedirectStandardError=$true
 $start.StandardOutputEncoding=[Text.Encoding]::UTF8;$start.StandardErrorEncoding=[Text.Encoding]::UTF8
 $process=New-Object Diagnostics.Process;$process.StartInfo=$start
 try{
  $watch=[Diagnostics.Stopwatch]::StartNew();$null=$process.Start()
  $stdout=$process.StandardOutput.ReadToEndAsync();$stderr=$process.StandardError.ReadToEndAsync()
  $inputTask=$process.StandardInput.WriteAsync($Source)
  if(-not $inputTask.Wait([Math]::Max(1,$TimeoutMs-[int]$watch.ElapsedMilliseconds))){throw 'TORCH_TIMEOUT'}
  $process.StandardInput.Close()
  if(-not $process.WaitForExit([Math]::Max(1,$TimeoutMs-[int]$watch.ElapsedMilliseconds))){
   try{$process.Kill();$null=$process.WaitForExit(2000)}catch{}
   throw 'TORCH_TIMEOUT'
  }
  if($process.ExitCode -ne 0){throw 'TORCH_PROCESS_FAILED'}
  if(-not $stdout.Wait(2000) -or -not $stderr.Wait(2000)){throw 'TORCH_OUTPUT_TIMEOUT'}
  $output=$stdout.GetAwaiter().GetResult()
  # Capture import chatter inside the child, never forward it or paths from its stderr.
  if($output.Length -gt 65536){throw 'TORCH_OUTPUT_LIMIT'}
  $line=@($output -split "`n" | Where-Object {$_ -like 'MOTION_TORCH_JSON=*'})
  if($line.Count -ne 1){throw 'TORCH_INVALID_RESPONSE'}
  return ($line[0].Substring(18) | ConvertFrom-Json -ErrorAction Stop)
 }finally{try{if(-not $process.HasExited){$process.Kill();$null=$process.WaitForExit(2000)}}catch{};$process.Dispose()}
}
function Get-MotionTorch {
 param([string]$Python,[switch]$CpuOnly)
 $torchSource=@'
import contextlib, json, sys
result = dict(checked=True, available=False, backend="unknown", devices=[], warnings=[])
with contextlib.redirect_stdout(sys.stderr):
    try:
        import torch
        # A CPU fallback is only usable after its own allocation and calculation succeed.
        a = torch.ones((4, 4), device="cpu")
        if (a @ a).sum().item() != 64:
            raise RuntimeError("CPU calculation")
        result.update(available=True, backend="cpu")
        if not CPU_ONLY:
            candidates = []
            hip = getattr(torch.version, "hip", None)
            cuda = getattr(torch.version, "cuda", None)
            if hip or cuda:
                candidates.append(("rocm" if hip else "cuda", torch.cuda, "cuda"))
            xpu = getattr(torch, "xpu", None)
            if xpu is not None:
                candidates.append(("xpu", xpu, "xpu"))
            for backend, api, device_type in candidates:
                try:
                    if not api.is_available():
                        if backend != "xpu":
                            result["warnings"].append("GPU_UNAVAILABLE")
                        continue
                    devices = []
                    for index in range(min(api.device_count(), 32)):
                        try:
                            with api.device(index):
                                a = torch.ones((4, 4), device=device_type + ":" + str(index))
                                value = (a @ a).sum()
                                api.synchronize(index)
                                if value.item() != 64:
                                    raise RuntimeError("GPU calculation")
                                props = api.get_device_properties(index)
                                memory = int(props.total_memory)
                                if memory <= 0:
                                    raise RuntimeError("GPU memory")
                            devices.append(dict(name=str(props.name), memoryBytes=memory, index=index))
                        except Exception:
                            result["warnings"].append("GPU_DEVICE_FAILED")
                    if devices:
                        result.update(backend=backend, devices=devices)
                        result.pop("error", None)
                        break
                    result["warnings"].append("GPU_RUNTIME_FAILED")
                    result["error"] = "GPU calculation failed; CPU verified."
                except Exception as error:
                    result["warnings"].append("GPU_RUNTIME_FAILED")
                    result["error"] = "GPU calculation failed (" + type(error).__name__ + "); CPU verified."
    except Exception as error:
        result.update(available=False, backend="unknown", devices=[], error="Torch calculation failed (" + type(error).__name__ + ").")
        result["warnings"].append("TORCH_RUNTIME_FAILED")
print("MOTION_TORCH_JSON=" + json.dumps(result, ensure_ascii=True))
'@
 $torchSource='CPU_ONLY = '+$(if($CpuOnly){'True'}else{'False'})+"`n"+$torchSource
 try{ return Invoke-MotionPython -Python $Python -Source $torchSource }
 catch{
  $code=if($_.Exception.Message -match '^TORCH_[A-Z_]+$'){$_.Exception.Message}else{'TORCH_PROBE_FAILED'}
  return [pscustomobject]@{checked=$true;available=$false;backend='unknown';devices=@();warnings=@($code);error="Diagnostic Torch non abouti ($code). Verifier Python, Torch et le pilote."}
 }
}
function Get-MotionHardware {
 param([string]$ComfyPython,[switch]$Runtime,[switch]$CpuOnly)
 $warnings=@();$gpus=@()
 try{
  $gpus=@(Get-CimInstance -ClassName Win32_VideoController -OperationTimeoutSec 5 -ErrorAction Stop | ForEach-Object {
   $name=[string]$_.Name
   $vendor=if($name -match 'NVIDIA'){'nvidia'}elseif($name -match 'AMD|Radeon|Advanced Micro Devices'){'amd'}elseif($name -match 'Intel'){'intel'}else{'unknown'}
   [pscustomobject]@{name=$name;vendor=$vendor;driverVersion=[string]$_.DriverVersion;dedicatedMemoryBytes=$null;memorySource=$null}
  })
 }catch{$warnings+='GPU_METADATA_UNAVAILABLE'}
 if(-not $ComfyPython){$ComfyPython=Join-Path $env:LOCALAPPDATA 'MotionStudio/comfy-venv/Scripts/python.exe'}
 $installed=Test-Path -LiteralPath $ComfyPython -PathType Leaf
 $comfy=[ordered]@{installed=[bool]$installed;checked=$false;available=$false;backend='unknown';devices=@()}
 if($Runtime -and $installed){
  $probe=Get-MotionTorch -Python $ComfyPython -CpuOnly:$CpuOnly
  $comfy.checked=[bool]$probe.checked;$comfy.available=[bool]$probe.available;$comfy.backend=$probe.backend;$comfy.devices=@($probe.devices)
  if($probe.error){$comfy.error=$probe.error}
  $warnings+=@($probe.warnings)
 }elseif($Runtime){$warnings+='COMFY_PYTHON_MISSING'}
 return [pscustomobject]@{gpus=@($gpus);comfy=[pscustomobject]$comfy;warnings=@($warnings | Select-Object -Unique)}
}
if($MyInvocation.InvocationName -ne '.'){
 $ErrorActionPreference='Stop';[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
 Get-MotionHardware -ComfyPython $ComfyPython -Runtime:$Runtime | ConvertTo-Json -Depth 6 -Compress
}
