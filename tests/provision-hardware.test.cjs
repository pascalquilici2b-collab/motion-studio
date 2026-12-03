'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const desktop=path.resolve(__dirname,'..'),windows=process.platform==='win32';
const ps=windows?path.join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe'):'pwsh';
const psAvailable=cp.spawnSync(ps,['-NoProfile','-NonInteractive','-Command','exit 0'],{windowsHide:true,timeout:10000}).status===0;
const python=windows?'python.exe':'python3';
const pythonAvailable=cp.spawnSync(python,['-I','-B','-c','print(1)'],{windowsHide:true,timeout:10000}).status===0;
const read=name=>fs.readFileSync(path.join(desktop,name),'utf8'),q=s=>"'"+s.replaceAll("'","''")+"'";
const gpu=(name,vendor)=>({name,vendor,driverVersion:'32.0.test',AdapterRAM:4293918720,SerialNumber:'DO-NOT-EXPOSE',PNPDeviceID:'DO-NOT-EXPOSE'});
const device=(index,memoryGiB,name='Fixture GPU')=>({index,name,memoryBytes:memoryGiB*1024**3});
const runtime=(backend='cuda',devices=[device(0,12)])=>({checked:true,available:true,backend,devices:backend==='cpu'?[]:devices,warnings:[]});
function fixture(t,settings={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'motion hardware space-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const base=path.join(root,'MotionStudio'),repo=path.join(base,'ComfyUI');fs.mkdirSync(repo,{recursive:true});
 fs.writeFileSync(path.join(repo,'main.py'),'# preserved user source');fs.writeFileSync(path.join(repo,'requirements.txt'),'# fixture');
 fs.mkdirSync(path.join(base,'downloads'));fs.writeFileSync(path.join(base,'comfy-backend.txt'),'obsolete-amd');
 const executable=path.join(base,'comfy-venv','Scripts','python.exe');
 if(!settings.fresh){fs.mkdirSync(path.dirname(executable),{recursive:true});fs.writeFileSync(executable,'preserve-environment');}
 fs.writeFileSync(path.join(root,'fixture.json'),JSON.stringify({gpus:[],runtime:runtime(),...settings}));
 // Only the child-process boundary is replaced. Hardware normalization and all script logic stay real.
 fs.writeFileSync(path.join(root,'hardware-probe.ps1'),read('hardware-probe.ps1')+`
function Invoke-MotionPython($Python,$Source,$TimeoutMs=30000){
 $script:probeCalls++;$script:cpuOnly=($Source -match 'CPU_ONLY = True')
 if($f.noRuntime){throw 'Runtime must not run'}
 if($script:cpuOnly){return [pscustomobject]@{checked=$true;available=$true;backend='cpu';devices=@();warnings=@()}}
 return $f.runtime
}
`);
 return {root,base,repo,executable};
}
function simulate(t,kind,settings={},action){
 const f=fixture(t,settings),source=path.join(desktop,kind==='install'?'provision.ps1':'launch-tools.ps1');
 const wrapper=String.raw`
$ErrorActionPreference='Stop';[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$f=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'fixture.json') -Raw | ConvertFrom-Json
$env:LOCALAPPDATA=$PSScriptRoot;$base=Join-Path $PSScriptRoot 'MotionStudio';$downloads=Join-Path $base 'downloads'
$env:CUDA_VISIBLE_DEVICES=$null;$env:HIP_VISIBLE_DEVICES=$null;$env:ONEAPI_DEVICE_SELECTOR=$null
$env:ROCR_VISIBLE_DEVICES=$null;$env:GPU_DEVICE_ORDINAL=$null;$env:SYCL_DEVICE_FILTER=$null
if($f.visibility){$env:CUDA_VISIBLE_DEVICES=$f.visibility;$env:HIP_VISIBLE_DEVICES=$f.visibility}
if($f.xpuVisibility){$env:ONEAPI_DEVICE_SELECTOR=$f.xpuVisibility}
$ComputeMode=if($f.mode){$f.mode}else{'Auto'}
$script:calls=@();$script:probeCalls=0;$script:cpuOnly=$false;$script:started=$false;$script:stopped=@();$script:httpCalls=0;$script:disposed=$false
function Get-CimInstance($ClassName,$Filter,$OperationTimeoutSec,$ErrorAction){
 if($ClassName -eq 'Win32_VideoController'){if($f.cimError){throw 'CIM denied'};return $f.gpus}
 if($ClassName -eq 'Win32_OperatingSystem'){return [pscustomobject]@{BuildNumber=$(if($f.build){$f.build}else{26200})}}
 if($ClassName -eq 'Win32_Process'){return [pscustomobject]@{ParentProcessId=$(if($f.childOwner){42}else{0})}}
 throw 'Unexpected CIM query'
}
function Invoke-WebRequest {throw 'Network forbidden in simulation'}
function Get-NetTCPConnection($LocalPort,$State,$ErrorAction){
 if($LocalPort -ne 8188){throw 'Unexpected port'}
 if($f.existing -or ($script:started -and -not $f.noPort)){return [pscustomobject]@{OwningProcess=$(if($f.foreignOwner -or $f.childOwner){99}else{42})}}
}
function Invoke-RestMethod($Uri,$TimeoutSec,$MaximumRedirection,$ErrorAction){
 if($Uri -ne 'http://127.0.0.1:8188/system_stats'){throw 'Network forbidden'}
 $script:httpCalls++
 if($f.httpFail -or ($f.readyAfter -and $script:httpCalls -lt $f.readyAfter)){throw 'Not ready'}
 if($f.foreignService){return [pscustomobject]@{ok=$true}}
 $type=if($f.runningCpu){'cpu'}elseif($f.wrongBackend -or ($f.existing -and $ComputeMode -eq 'Cpu')){'cuda'}elseif($ComputeMode -eq 'Cpu' -or $f.runtime.backend -eq 'cpu'){'cpu'}elseif($f.runtime.backend -eq 'xpu'){'xpu'}else{'cuda'}
 return [pscustomobject]@{system=[pscustomobject]@{comfyui_version='fixture'};devices=@([pscustomobject]@{name='Fixture runtime';type=$type;vram_total=17179869184})}
}
function Start-Process($FilePath,$ArgumentList,$WorkingDirectory,$WindowStyle,[switch]$PassThru,$RedirectStandardOutput,$RedirectStandardError){
 $script:calls+=@{kind='start';exe=$FilePath;arguments=$ArgumentList;cwd=$WorkingDirectory;hidden=$WindowStyle;passThru=[bool]$PassThru}
 if($FilePath -eq 'http://127.0.0.1:8188'){return}
 if($FilePath -ne (Join-Path $base 'comfy-venv/Scripts/python.exe')){throw 'Unexpected executable'}
 if($WindowStyle -ne 'Hidden' -or -not $PassThru){throw 'Unsafe process start'}
 $script:started=$true
 $process=[pscustomobject]@{Id=42;HasExited=[bool]$f.exits;ExitCode=17}
 $process | Add-Member ScriptMethod Refresh {}
 $process | Add-Member ScriptMethod Dispose {$script:disposed=$true}
 return $process
}
function Stop-Process($Id,[switch]$Force,$ErrorAction){$script:stopped+=@($Id)}
function Start-Sleep($Milliseconds){}
`+`
$tokens=$null;$parseErrors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile(${q(source)},[ref]$tokens,[ref]$parseErrors)
if($parseErrors.Count){throw ($parseErrors | Out-String)}
# Keep file-backed script blocks: Invoke-Expression would erase PSScriptRoot inside functions.
$definitions=@($ast.EndBlock.Statements | Where-Object {$_ -is [Management.Automation.Language.FunctionDefinitionAst]} | ForEach-Object {$_.Extent.Text})
$functionFile=Join-Path $PSScriptRoot 'functions.ps1';[IO.File]::WriteAllText($functionFile,($definitions -join "\n"))
. $functionFile
function UV {return 'fixture-uv'}
function Download {throw 'Download forbidden in simulation'}
function Run($exe,$arguments){
 if($exe -ne 'fixture-uv'){throw 'Unexpected installer'}
 $script:calls+=@{kind='run';exe=$exe;arguments=@($arguments)}
 if($arguments[0] -eq 'venv'){$dir=Join-Path $base 'comfy-venv/Scripts';$null=New-Item -ItemType Directory -Force $dir;[IO.File]::WriteAllText((Join-Path $dir 'python.exe'),'new-environment')}
 if($f.installFails -and $arguments[0] -eq 'pip'){throw 'Installer failed'}
 if($f.gpuInstallFails -and @($arguments | Where-Object {$_ -match '/cu130|/whl-next|/xpu$'}).Count){throw 'GPU installer failed'}
}
$ok=$true;$message='';$result=$null;$held=$null
try{
 if($f.lock){$held=[IO.File]::Open((Join-Path $base '${kind==='install'?'comfy-install.lock':'comfy-launch.lock'}'),'OpenOrCreate','ReadWrite','None')}
 ${action||(kind==='install'?'InstallComfy | Out-Null':`StartComfy -StartupTimeoutMs ${settings.httpFail||settings.foreignOwner?100:5000} | Out-Null`)}
}catch{$ok=$false;$message=$_.Exception.Message}finally{if($held){$held.Dispose()}}
$profilePath=Join-Path $base 'comfy-profile.json';$profile=$null;if(Test-Path $profilePath){$profile=Get-Content -LiteralPath $profilePath -Raw | ConvertFrom-Json}
[ordered]@{ok=$ok;message=$message;calls=@($script:calls);stopped=@($script:stopped);probes=$script:probeCalls;cpuOnly=$script:cpuOnly;httpCalls=$script:httpCalls;disposed=$script:disposed;profile=$profile;result=$result} | ConvertTo-Json -Compress -Depth 15
`;
 const script=path.join(f.root,'simulate.ps1');fs.writeFileSync(script,wrapper);
 const r=cp.spawnSync(ps,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script],{windowsHide:true,encoding:'utf8',timeout:30000,maxBuffer:1024**2});
 assert.equal(r.status,0,r.stderr||r.error?.message);return {...JSON.parse(r.stdout.trim()),fixture:f};
}
const psTest=(name,fn)=>test(name,{skip:!psAvailable&&'PowerShell unavailable'},async t=>{const result=fn(t);await new Promise(setImmediate);return result;});
psTest('metadata stays read-only and ignores overflowing WMI memory and private identifiers',t=>{
 const r=simulate(t,'launch',{gpus:[gpu('NVIDIA laptop','nvidia'),gpu('AMD Radeon','amd'),gpu('Intel Arc','intel')],noRuntime:true},`. (Join-Path $PSScriptRoot 'hardware-probe.ps1');$result=Get-MotionHardware`);
 assert.equal(r.ok,true,r.message);assert.equal(r.probes,0);assert.equal(r.result.comfy.checked,false);assert.equal(r.result.comfy.available,false);
 assert.deepEqual(r.result.gpus.map(x=>x.vendor),['nvidia','amd','intel']);
 for(const x of r.result.gpus){assert.equal(x.dedicatedMemoryBytes,null);assert.equal(x.memorySource,null);assert.deepEqual(Object.keys(x).sort(),['dedicatedMemoryBytes','driverVersion','memorySource','name','vendor']);}
 assert.ok(!JSON.stringify(r.result).includes('DO-NOT-EXPOSE'));
});
psTest('metadata CIM failure and missing Python produce bounded diagnostics without imports',t=>{
 const r=simulate(t,'launch',{fresh:true,cimError:true},`. (Join-Path $PSScriptRoot 'hardware-probe.ps1');$result=Get-MotionHardware -Runtime`);
 assert.equal(r.probes,0);assert.equal(r.result.comfy.installed,false);assert.equal(r.result.comfy.checked,false);
 assert.deepEqual(r.result.warnings,['GPU_METADATA_UNAVAILABLE','COMFY_PYTHON_MISSING']);
});
psTest('public script emits only JSON and preserves GPU metadata when the runtime child fails',t=>{
 const f=fixture(t),script=path.join(f.root,'entry.ps1');
 fs.writeFileSync(script,`$ErrorActionPreference='Stop'\n[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)\n$env:LOCALAPPDATA=$PSScriptRoot\nfunction Get-CimInstance {return [pscustomobject]@{Name='AMD Radeon fixture';DriverVersion='fixture';AdapterRAM=42}}\n$metadata=& ${q(path.join(desktop,'hardware-probe.ps1'))}\n# Node rejects Python flags: exercise the real process-failure path without importing Torch.\n$failed=& ${q(path.join(desktop,'hardware-probe.ps1'))} -ComfyPython ${q(process.execPath)} -Runtime\n@(($metadata|ConvertFrom-Json),($failed|ConvertFrom-Json)) | ConvertTo-Json -Compress -Depth 8`);
 const r=cp.spawnSync(ps,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script],{windowsHide:true,encoding:'utf8',timeout:30000});assert.equal(r.status,0,r.stderr);
 const [metadata,failed]=JSON.parse(r.stdout);assert.equal(metadata.comfy.checked,false);assert.equal(failed.comfy.checked,true);assert.equal(failed.comfy.available,false);assert.equal(failed.comfy.backend,'unknown');assert.deepEqual(failed.gpus,metadata.gpus);
 // An immediate exit may either close stdin during its write or reach the exit-code check.
 assert.equal(failed.warnings.length,1);assert.ok(['TORCH_PROCESS_FAILED','TORCH_PROBE_FAILED'].includes(failed.warnings[0]));
});
for(const backend of ['cuda','rocm','xpu'])psTest(`launch ${backend}: uses maximum verified memory and one device`,t=>{
 const r=simulate(t,'launch',{runtime:runtime(backend,[device(0,4),device(2,16)]),readyAfter:2,childOwner:true});
 assert.equal(r.ok,true,r.message);assert.equal(r.profile.backend,backend);assert.equal(r.profile.device.index,2);assert.equal(r.httpCalls,2);
 const flags=r.profile.flags;assert.ok(!flags.includes('--lowvram'));assert.ok(!flags.includes('--cpu'));assert.ok(!flags.includes('--disable-dynamic-vram'));assert.ok(!flags.includes('all'));
 assert.equal(flags.at(-2),backend==='xpu'?'--oneapi-device-selector':'--cuda-device');assert.equal(flags.at(-1),backend==='xpu'?'level_zero:2':'2');
 assert.equal(r.calls.length,2);assert.equal(r.calls[0].hidden,'Hidden');assert.equal(r.calls[1].exe,'http://127.0.0.1:8188');assert.equal(r.disposed,true);assert.deepEqual(r.stopped,[]);
});
for(const size of [4,8])psTest(`VRAM ${size} GiB: lowvram threshold is based on runtime, not the GPU label`,t=>{
 const r=simulate(t,'launch',{gpus:[gpu('NVIDIA huge imaginary GPU','nvidia')],runtime:runtime('cuda',[device(0,size)])});
 assert.equal(r.ok,true,r.message);assert.equal(r.profile.flags.includes('--lowvram'),size<8);assert.equal(r.profile.flags.includes('--disable-dynamic-vram'),size<8);
});
psTest('forced CPU verifies CPU without touching accelerators or applying lowvram',t=>{
 const r=simulate(t,'launch',{mode:'Cpu'});assert.equal(r.ok,true,r.message);assert.equal(r.cpuOnly,true);assert.equal(r.profile.backend,'cpu');
 assert.ok(r.profile.flags.includes('--cpu'));assert.ok(!r.profile.flags.includes('--lowvram'));assert.ok(!r.profile.flags.includes('--cuda-device'));
});
psTest('CPU fallback ignores obsolete backend marker and NVIDIA marketing name',t=>{
 const r=simulate(t,'launch',{gpus:[gpu('NVIDIA RTX fixture','nvidia')],runtime:runtime('cpu')});
 assert.equal(r.ok,true,r.message);assert.equal(r.profile.backend,'cpu');assert.ok(r.profile.flags.includes('--cpu'));
});
psTest('CUDA visibility maps logical verified device to the inherited physical index',t=>{
 const r=simulate(t,'launch',{visibility:'3,5',runtime:runtime('cuda',[device(0,4),device(1,16)])});
 assert.equal(r.ok,true,r.message);assert.equal(r.profile.flags.at(-1),'5');
});
psTest('XPU visibility maps one selected device and rejects unsupported filter expressions',t=>{
 const good=simulate(t,'launch',{xpuVisibility:'level_zero:3,5',runtime:runtime('xpu',[device(1,16)])});assert.equal(good.ok,true,good.message);assert.equal(good.profile.flags.at(-1),'level_zero:5');
 const bad=simulate(t,'launch',{xpuVisibility:'opencl:*',runtime:runtime('xpu')});assert.equal(bad.ok,false);assert.match(bad.message,/Filtre Intel/);assert.equal(bad.calls.length,0);
});
for(const [name,settings,message] of [
 ['Torch allocation failure',{runtime:{...runtime(),available:false,error:'CPU allocation failed'}},/CPU allocation/],
 ['process exits',{exits:true},/code 17/],
 ['foreign service',{existing:true,foreignService:true},/port 8188/],
 ['busy launch lock',{lock:true},/deja en cours/],
 ['running GPU conflicts with forced CPU',{existing:true,mode:'Cpu'},/deja sur GPU/]
])psTest(`launch rejects ${name} without false success`,t=>{
 const r=simulate(t,'launch',settings);assert.equal(r.ok,false);assert.match(r.message,message);assert.ok(!r.calls.some(c=>c.exe==='http://127.0.0.1:8188'));assert.deepEqual(r.stopped,[]);
});
for(const settings of [{httpFail:true},{foreignOwner:true}])psTest(`startup timeout stops only its own process (${JSON.stringify(settings)})`,t=>{
 const r=simulate(t,'launch',settings);assert.equal(r.ok,false);assert.match(r.message,/ne repond pas/);assert.deepEqual(r.stopped,[42]);assert.equal(r.disposed,true);assert.equal(r.calls.length,1);
});
psTest('an existing validated service is reused without spawning or stopping Python',t=>{
 const r=simulate(t,'launch',{existing:true,runningCpu:true,runtime:runtime('rocm')});assert.equal(r.ok,true,r.message);assert.equal(r.calls.length,1);assert.equal(r.calls[0].exe,'http://127.0.0.1:8188');assert.deepEqual(r.stopped,[]);assert.equal(r.profile.applied,false);
 assert.equal(r.profile.source,'existing-service');assert.equal(r.profile.serviceDevices[0].type,'cpu');assert.equal(r.profile.backend,undefined);assert.equal(r.profile.flags,undefined);
});
psTest('new service reporting GPU despite forced CPU is stopped and never reported ready',t=>{
 const r=simulate(t,'launch',{mode:'Cpu',wrongBackend:true});assert.equal(r.ok,false);assert.match(r.message,/different du profil/);assert.deepEqual(r.stopped,[42]);assert.equal(r.calls.length,1);assert.equal(r.profile,null);
});
psTest('installer preserves a functional existing environment, sources, and backend marker',t=>{
 const r=simulate(t,'install');assert.equal(r.ok,true,r.message);assert.equal(r.calls.length,0);assert.equal(r.probes,1);
 assert.equal(fs.readFileSync(r.fixture.executable,'utf8'),'preserve-environment');assert.equal(fs.readFileSync(path.join(r.fixture.repo,'main.py'),'utf8'),'# preserved user source');assert.equal(fs.readFileSync(path.join(r.fixture.base,'comfy-backend.txt'),'utf8'),'obsolete-amd');
});
psTest('installer refuses to overwrite a broken existing environment',t=>{
 const r=simulate(t,'install',{runtime:{...runtime(),available:false,error:'Torch failed'}});assert.equal(r.ok,false);assert.match(r.message,/existant conserve/);assert.equal(r.calls.length,0);assert.equal(fs.readFileSync(r.fixture.executable,'utf8'),'preserve-environment');
});
const plans=[
 ['NVIDIA laptop','nvidia',26200,'cuda','/cu130'],
 ['AMD Radeon RX 9060 XT','amd',26200,'rocm','/whl-next/'],
 ['AMD Radeon RX 7900 XTX','amd',26200,'rocm','/whl-next/'],
 ['AMD Radeon PRO W6800','amd',26200,'rocm','/whl-next/'],
 ['AMD Radeon(TM) 890M Graphics','amd',26200,'rocm','/whl-next/'],
 ['AMD Radeon RX 9060 XT','amd',19045,'cpu','/cpu'],
 ['AMD Radeon RX 580','amd',26200,'cpu','/cpu'],
 ['AMD Radeon RX 9060 XT Mystery Unsupported','amd',26200,'cpu','/cpu'],
 ['Intel(R) Arc(TM) A770 Graphics','intel',26200,'xpu','/xpu'],
 ['Intel UHD Graphics','intel',26200,'cpu','/cpu']
];
psTest('fresh installation candidates follow official Windows products/OS, never assert runtime support',t=>{
 const entries=plans.map(([name,vendor,build])=>({name,vendor,build}));
 const action=`$result=@();foreach($entry in (${q(JSON.stringify(entries))} | ConvertFrom-Json)){$plan=ComfyInstallPlan @($entry) $entry.build;$result+=@($plan)}`;
 const r=simulate(t,'install',{},action);assert.equal(r.ok,true,r.message);
 for(let i=0;i<plans.length;i++){assert.equal(r.result[i].backend,plans[i][3],plans[i][0]);assert.ok(r.result[i].index.endsWith(plans[i][4]));}
 assert.equal(r.calls.length,0);assert.equal(r.probes,0);
 const amd=r.result[1];assert.ok(amd.packages.includes('torch[device-all]==2.13.0+rocm10.0.0'));assert.ok(amd.packages.includes('torchvision[device-all]==0.28.0+rocm10.0.0'));
});
for(const backend of ['cuda','rocm','xpu','cpu'])psTest(`new ${backend} candidate installs only in a new environment then records verified runtime`,t=>{
 const row=plans.find(p=>p[3]===backend),r=simulate(t,'install',{fresh:true,gpus:[gpu(row[0],row[1])],build:row[2],runtime:runtime(backend)});
 assert.equal(r.ok,true,r.message);assert.equal(r.calls.length,3);assert.equal(r.calls[0].arguments[0],'venv');assert.equal(r.calls[1].arguments[0],'pip');assert.ok(r.calls[1].arguments.includes('--no-config'));assert.equal(r.calls[2].arguments.at(-2),'-r');
 const receipt=JSON.parse(fs.readFileSync(path.join(r.fixture.repo,'installation.json'),'utf8'));assert.equal(receipt.backend,backend);assert.equal(receipt.modelsInstalled,false);
 assert.equal(fs.readFileSync(path.join(r.fixture.repo,'main.py'),'utf8'),'# preserved user source');
});
psTest('failed GPU package install falls back only in the newly created environment',t=>{
 const r=simulate(t,'install',{fresh:true,gpus:[gpu('NVIDIA laptop','nvidia')],gpuInstallFails:true,runtime:runtime('cpu')});
 assert.equal(r.ok,true,r.message);assert.equal(r.calls.length,4);assert.ok(r.calls[2].arguments.includes('--reinstall'));assert.ok(r.calls[2].arguments.includes('https://download.pytorch.org/whl/cpu'));assert.equal(fs.readFileSync(path.join(r.fixture.base,'comfy-backend.txt'),'utf8').trim(),'cpu');
});
psTest('fresh GPU packages with CPU-only runtime are recorded as CPU, never CUDA',t=>{
 const r=simulate(t,'install',{fresh:true,gpus:[gpu('NVIDIA laptop','nvidia')],runtime:runtime('cpu')});assert.equal(r.ok,true,r.message);
 const receipt=JSON.parse(fs.readFileSync(path.join(r.fixture.repo,'installation.json'),'utf8'));assert.equal(receipt.candidate,'cuda');assert.equal(receipt.backend,'cpu');
});
psTest('failed fresh runtime or installer never writes a successful receipt',t=>{
 for(const settings of [{runtime:{...runtime(),available:false,error:'CPU allocation failed'}},{installFails:true},{lock:true}]){
  const r=simulate(t,'install',{fresh:true,...settings});assert.equal(r.ok,false);assert.equal(fs.existsSync(path.join(r.fixture.repo,'installation.json')),false);
 }
});

const torchSource=/\$torchSource=@'\r?\n([\s\S]*?)\r?\n'@/.exec(read('hardware-probe.ps1'))[1];
function torchSimulation(settings){
 const code=`import sys, types, json, contextlib\ncfg=json.loads(${JSON.stringify(JSON.stringify(settings))})\ntrace=[]\n`+String.raw`
class Tensor:
    def __init__(self, device): self.device=device
    def __matmul__(self, other):
        trace.append(['matmul',self.device])
        if cfg.get('multiplyFailure') == self.device: raise RuntimeError('private user path must not escape')
        return self
    def sum(self): return self
    def item(self): return 63 if cfg.get('wrongResult') == self.device else 64
class API:
    def __init__(self, kind): self.kind=kind
    def is_available(self):
        trace.append(['available',self.kind])
        return self.kind == cfg.get('api','cuda') and not cfg.get('unavailable')
    def device_count(self): return len(cfg.get('memories',[12*1024**3]))
    @contextlib.contextmanager
    def device(self,index): yield
    def synchronize(self,index):
        trace.append(['sync',self.kind,index])
        if index == cfg.get('syncFailure'): raise RuntimeError('driver error')
    def get_device_properties(self,index):
        trace.append(['properties',self.kind,index])
        return types.SimpleNamespace(name='GPU '+str(index),total_memory=cfg.get('memories',[12*1024**3])[index])
def ones(shape,device):
    trace.append(['allocate',device,list(shape)])
    if cfg.get('allocationFailure') == device: raise MemoryError('private user path')
    return Tensor(device)
torch=types.ModuleType('torch');torch.ones=ones;torch.cuda=API('cuda');torch.xpu=API('xpu')
torch.version=types.SimpleNamespace(hip='10.0' if cfg.get('backend')=='rocm' else None,cuda='13.0' if cfg.get('backend','cuda')=='cuda' else None)
sys.modules['torch']=torch
CPU_ONLY=cfg.get('cpuOnly',False)
`+torchSource+`\nprint('TRACE='+json.dumps(trace))\n`;
 const r=cp.spawnSync(python,['-I','-B','-c',code],{windowsHide:true,encoding:'utf8',timeout:10000});assert.equal(r.status,0,r.stderr);
 return {result:JSON.parse(r.stdout.match(/^MOTION_TORCH_JSON=(.+)$/m)[1]),trace:JSON.parse(r.stdout.match(/^TRACE=(.+)$/m)[1])};
}
for(const backend of ['cuda','rocm','xpu'])test(`real probe Python code: ${backend} requires allocation, multiplication, synchronization and memory`,{skip:!pythonAvailable},()=>{
 const {result,trace}=torchSimulation({backend,api:backend==='xpu'?'xpu':'cuda',memories:[4*1024**3,16*1024**3]});
 assert.equal(result.available,true);assert.equal(result.backend,backend);assert.deepEqual(result.devices.map(d=>d.memoryBytes),[4*1024**3,16*1024**3]);
 const kind=backend==='xpu'?'xpu':'cuda';for(let i=0;i<2;i++){
  const allocation=trace.findIndex(x=>x[0]==='allocate'&&x[1]===`${kind}:${i}`),multiply=trace.findIndex(x=>x[0]==='matmul'&&x[1]===`${kind}:${i}`),sync=trace.findIndex(x=>x[0]==='sync'&&x[2]===i),properties=trace.findIndex(x=>x[0]==='properties'&&x[2]===i);
  assert.ok(allocation>=0&&allocation<multiply&&multiply<sync&&sync<properties);
 }
});
test('real probe Python: CPU failures cannot be disguised as an accelerator success',{skip:!pythonAvailable},()=>{
 for(const settings of [{allocationFailure:'cpu'},{multiplyFailure:'cpu'},{wrongResult:'cpu'}]){
  const {result,trace}=torchSimulation(settings);assert.equal(result.available,false);assert.equal(result.backend,'unknown');assert.deepEqual(result.devices,[]);assert.ok(!trace.some(x=>x[0]==='available'));assert.ok(!JSON.stringify(result).includes('private user path'));
 }
});
test('real probe Python: advertised availability without working kernels falls back to tested CPU',{skip:!pythonAvailable},()=>{
 for(const settings of [{allocationFailure:'cuda:0'},{multiplyFailure:'cuda:0'},{syncFailure:0},{wrongResult:'cuda:0'},{memories:[0]},{unavailable:true}]){
  const {result}=torchSimulation(settings);assert.equal(result.available,true);assert.equal(result.backend,'cpu');assert.deepEqual(result.devices,[]);assert.ok(result.warnings.length);
 }
});
test('real probe Python: failing GPU excluded, other GPUs retained; forced CPU never initializes GPU',{skip:!pythonAvailable},()=>{
 const mixed=torchSimulation({memories:[4*1024**3,16*1024**3],syncFailure:0});assert.deepEqual(mixed.result.devices.map(d=>d.index),[1]);
 const cpu=torchSimulation({cpuOnly:true});assert.equal(cpu.result.backend,'cpu');assert.ok(!cpu.trace.some(x=>x[0]==='available'||x[0]==='sync'));
});

test('real Python child transport: timeout, exit errors and invalid output fail without exposing stderr',{skip:!psAvailable||!pythonAvailable},t=>{
 const f=fixture(t),resolved=cp.spawnSync(python,['-I','-B','-c','import sys;print(sys.executable)'],{encoding:'utf8',windowsHide:true}).stdout.trim();
 const samples=[['import time;time.sleep(60)','TORCH_TIMEOUT',100],['import sys;sys.stderr.write("private-user-path");sys.exit(7)','TORCH_PROCESS_FAILED',10000],['print("not-json")','TORCH_INVALID_RESPONSE',10000],['print(\'MOTION_TORCH_JSON={"available":true}\')',null,10000]];
 const script=path.join(f.root,'child.ps1');
 fs.writeFileSync(script,`$ErrorActionPreference='Stop'\n. ${q(path.join(desktop,'hardware-probe.ps1'))}\n$result=@()\nforeach($sample in (${q(JSON.stringify(samples))}|ConvertFrom-Json)){$watch=[Diagnostics.Stopwatch]::StartNew();try{$value=Invoke-MotionPython -Python ${q(resolved)} -Source $sample[0] -TimeoutMs $sample[2];$result+=@{ok=$true;value=$value;elapsedMs=$watch.ElapsedMilliseconds}}catch{$result+=@{ok=$false;error=$_.Exception.Message;elapsedMs=$watch.ElapsedMilliseconds}}}\nConvertTo-Json -InputObject @($result) -Compress -Depth 5`);
 const r=cp.spawnSync(ps,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script],{encoding:'utf8',windowsHide:true,timeout:30000});assert.equal(r.status,0,r.stderr);
 const output=JSON.parse(r.stdout);for(let i=0;i<3;i++){assert.equal(output[i].ok,false);assert.equal(output[i].error,samples[i][1]);}assert.ok(output[0].elapsedMs<7000);assert.equal(output[3].value.available,true);assert.ok(!r.stdout.includes('private-user-path'));
});
