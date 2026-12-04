'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),windows=process.platform==='win32';
const ps=path.join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
const prefix='MOTION_INSTALL_PROGRESS ',q=s=>"'"+s.replaceAll("'","''")+"'";
const read=n=>fs.readFileSync(path.join(root,n),'utf8');
const psTest=(name,fn)=>test(name,{skip:!windows,timeout:180000},fn);
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'motion progress space-'));
 const cleanup=[];
 t.after(async()=>{for(const fn of cleanup)await fn();fs.rmSync(dir,{recursive:true,force:true})});
 return {dir,cleanup,snapshot:path.join(dir,'progress.json'),cancel:path.join(dir,'cancel'),file:path.join(dir,'destination.bin')};
}
function script(f,body){
 const file=path.join(f.dir,'run-'+Math.random().toString(16).slice(2)+'.ps1');
 fs.writeFileSync(file,`$ErrorActionPreference='Stop'\n[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)\n. ${q(path.join(root,'provision-progress.ps1'))}\nInitialize-MotionProgress -Component 'comfy' -ProgressEvents -ProgressFile ${q(f.snapshot)} -CancelFile ${q(f.cancel)}\ntry{\n${body}\n}catch{[Console]::Error.WriteLine($_.Exception.Message);exit 1}\n`);
 return file;
}
function run(file,args=[],options={}){
 return new Promise(resolve=>cp.execFile(ps,['-NoProfile','-NonInteractive','-Sta','-ExecutionPolicy','Bypass','-File',file,...args],{windowsHide:true,timeout:45000,maxBuffer:4*1024*1024,...options},(error,stdout,stderr)=>resolve({status:error?.code??0,error,stdout,stderr,events:stdout.split(/\r?\n/).filter(s=>s.startsWith(prefix)).map(s=>JSON.parse(s.slice(prefix.length)))})));
}
function ownedPowerShell(t,f){
 // execFile's timeout kills only the parent on Windows. Keep the parent alive until
 // taskkill /T has stopped its own descendants; never target a process by name.
 // All cases share 140 seconds, with at most 10 more for tree cleanup.
 const deadline=Date.now()+140000,active=new Set();let closing=false;
 async function stop(record){
  if(record.stopping)return record.stopping;
  if(record.closed)return;
  record.stopping=new Promise((resolve,reject)=>{
   const killer=cp.execFile(path.join(process.env.SystemRoot||'C:/Windows','System32/taskkill.exe'),['/PID',String(record.child.pid),'/T','/F'],{windowsHide:true,timeout:8000},()=>{});
   let killerClosed=false,finished=false;
   const finish=()=>{if(!finished&&record.closed&&killerClosed){finished=true;clearTimeout(bound);resolve()}};
   const bound=setTimeout(()=>{if(finished)return;finished=true;reject(new Error('Fixture process-tree cleanup exceeded 10 seconds'))},10000);
   record.child.once('close',finish);killer.once('close',()=>{killerClosed=true;finish()});
   killer.once('error',()=>{killerClosed=true;finish()});finish();
  });
  return record.stopping;
 }
 f.cleanup.push(async()=>{closing=true;await Promise.all([...active].map(stop))});
 return (file,args=[],signal=t.signal)=>{
  t.signal.throwIfAborted();signal.throwIfAborted();assert.equal(closing,false,'fixture already closing');
  const signals=[...new Set([t.signal,signal])];
  const remaining=deadline-Date.now();assert.ok(remaining>0,'WinForms fixture exceeded shared child budget');
  return new Promise((resolve,reject)=>{
   const child=cp.spawn(ps,['-NoProfile','-NonInteractive','-Sta','-ExecutionPolicy','Bypass','-File',file,...args],{windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']});
   const record={child,closed:false,stopping:null};active.add(record);
   let stdout='',stderr='',failure=null,settled=false;
   const finish=async(code)=>{
    if(settled)return;settled=true;clearTimeout(timer);for(const signal of signals)signal.removeEventListener('abort',abort);
    try{if(record.stopping)await record.stopping;active.delete(record);if(failure)reject(failure);else resolve({status:code,stdout,stderr})}catch(error){reject(error)}
   };
   const halt=reason=>{if(failure||record.closed)return;failure=reason;void stop(record).catch(error=>{failure=error;void finish(null)})};
   const abort=()=>halt(new Error('WinForms test interrupted'));
   const timer=setTimeout(()=>halt(new Error('WinForms fixture exceeded shared child budget')),remaining);
   for(const signal of signals)signal.addEventListener('abort',abort,{once:true});if(signals.some(signal=>signal.aborted))abort();
   child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
   for(const [stream,key] of [[child.stdout,'out'],[child.stderr,'err']])stream.on('data',data=>{
    if(key==='out')stdout+=data;else stderr+=data;
    if(stdout.length+stderr.length>4*1024*1024)halt(new Error('Fixture output limit exceeded'));
   });
   child.once('error',error=>{failure=error});
   child.once('close',code=>{record.closed=true;void finish(code)});
  });
 };
}
function ok(r){assert.equal(r.status,0,r.stderr+'\n'+r.stdout)}
function bytes(r,stage){return r.events.filter(e=>e.stage===stage&&e.unit==='bytes')}
function cleanParts(f){assert.equal(fs.readdirSync(f.dir).some(n=>/\.(part|tmp)$/.test(n)),false)}
async function server(t,fn){
 const s=http.createServer(fn);await new Promise(r=>s.listen(0,'127.0.0.1',r));
 t.after(()=>{s.closeAllConnections();s.close()});return 'http://127.0.0.1:'+s.address().port;
}
psTest('PS5 measured download: real byte counts, complete snapshot, parser compatibility',async t=>{
 const f=fixture(t),data=Buffer.alloc(262144,0x71);
 const url=await server(t,(req,res)=>{res.writeHead(200,{'Content-Length':data.length});res.write(data.subarray(0,65536));setTimeout(()=>res.end(data.subarray(65536)),240)});
 const r=await run(script(f,`Receive-MotionDownload ${q(url)} ${q(f.file)}\nComplete-MotionComponent`));ok(r);
 assert.deepEqual(fs.readFileSync(f.file),data);
 const measures=bytes(r,'download');assert.ok(measures.length>=3);assert.equal(measures[0].completed,0);
 assert.ok(measures.some(e=>e.completed>0&&e.completed<data.length));
 measures.forEach((e,i)=>{assert.equal(e.total,data.length);assert.equal(e.percent,Math.round(e.completed/data.length*10000)/100);if(i)assert.ok(e.completed>=measures[i-1].completed)});
 assert.equal(measures.at(-1).completed,data.length);assert.equal(measures.at(-1).percent,100);
 assert.deepEqual(JSON.parse(fs.readFileSync(f.snapshot,'utf8')),r.events.at(-1));assert.equal(r.events.at(-1).state,'done');
 const {progress}=require('../install-progress.cjs');for(const e of r.events)assert.ok(progress(prefix+JSON.stringify(e)),JSON.stringify(e));cleanParts(f);
});
psTest('PS5 chunked download retains unknown percentage and counts real bytes',async t=>{
 const f=fixture(t),data=Buffer.alloc(16384,7),url=await server(t,(req,res)=>{res.write(data);setTimeout(()=>res.end(data),200)});
 const r=await run(script(f,`Receive-MotionDownload ${q(url)} ${q(f.file)}`));ok(r);
 const measures=bytes(r,'download');assert.ok(measures.length>=2);assert.equal(measures.at(-1).completed,data.length*2);
 assert.ok(measures.every(e=>e.total===null&&e.percent===null));assert.equal(fs.statSync(f.file).size,data.length*2);cleanParts(f);
});
psTest('PS5 truncated transfer preserves existing destination and removes only its partial',async t=>{
 const f=fixture(t);fs.writeFileSync(f.file,'original');fs.writeFileSync(path.join(f.dir,'other.part'),'unrelated');
 const url=await server(t,(req,res)=>{res.writeHead(200,{'Content-Length':65536});res.write(Buffer.alloc(1024));setTimeout(()=>res.destroy(),150)});
 const r=await run(script(f,`Receive-MotionDownload ${q(url)} ${q(f.file)}`));assert.notEqual(r.status,0);
 assert.equal(fs.readFileSync(f.file,'utf8'),'original');assert.equal(fs.readFileSync(path.join(f.dir,'other.part'),'utf8'),'unrelated');
 assert.deepEqual(fs.readdirSync(f.dir).filter(n=>n.endsWith('.part')),['other.part']);assert.ok(r.events.every(e=>e.state!=='done'));
});
psTest('PS5 cancellation interrupts a stalled transfer without publishing it',async t=>{
 const f=fixture(t);fs.writeFileSync(f.file,'original');
 const url=await server(t,(req,res)=>{res.writeHead(200,{'Content-Length':65536});res.write(Buffer.alloc(1024));setTimeout(()=>fs.writeFileSync(f.cancel,'cancel'),250)});
 const started=Date.now(),r=await run(script(f,`Receive-MotionDownload ${q(url)} ${q(f.file)}`));
 assert.notEqual(r.status,0);assert.match(r.stderr,/annulee/);assert.ok(Date.now()-started<20000);
 assert.equal(fs.readFileSync(f.file,'utf8'),'original');cleanParts(f);
});
psTest('PS5 copy/extract report exact bytes; ZIP traversal is refused before writing',async t=>{
 const f=fixture(t),input=path.join(f.dir,'source.bin'),out=path.join(f.dir,'extracted');fs.writeFileSync(input,Buffer.alloc(300001,6));
 const r=await run(script(f,`Copy-MotionFile ${q(input)} ${q(f.file)}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::Open((Join-Path $PSScriptRoot 'safe.zip'),'Create')
try{$null=[IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,${q(input)},'nested/one.bin');$null=[IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,${q(input)},'two.bin')}finally{$zip.Dispose()}
Expand-MotionArchive (Join-Path $PSScriptRoot 'safe.zip') ${q(out)}
$bad=[IO.Compression.ZipFile]::Open((Join-Path $PSScriptRoot 'bad.zip'),'Create')
try{$null=[IO.Compression.ZipFileExtensions]::CreateEntryFromFile($bad,${q(input)},'valid.bin');$null=$bad.CreateEntry('../escape.bin')}finally{$bad.Dispose()}
try{Expand-MotionArchive (Join-Path $PSScriptRoot 'bad.zip') (Join-Path $PSScriptRoot 'bad');throw 'Traversal accepted'}catch{if($_.Exception.Message -notmatch 'Chemin ZIP non autorise'){throw}}
`));ok(r);
 assert.deepEqual(fs.readFileSync(f.file),fs.readFileSync(input));assert.deepEqual(fs.readFileSync(path.join(out,'nested/one.bin')),fs.readFileSync(input));
 assert.equal(bytes(r,'copy').at(-1).completed,300001);const extracted=bytes(r,'extract').filter(e=>e.label.includes('safe.zip'));
 assert.equal(extracted.at(-1).completed,600002);assert.ok(extracted.every(e=>e.total===600002));
 for(let i=1;i<extracted.length;i++)assert.ok(extracted[i].completed>=extracted[i-1].completed);
 assert.equal(fs.existsSync(path.join(f.dir,'escape.bin')),false);assert.equal(fs.existsSync(path.join(f.dir,'bad','valid.bin')),false);cleanParts(f);
});
psTest('PS5 command arguments are literal, long output drains, and errors never become success',async t=>{
 const f=fixture(t),child=path.join(f.dir,'child space.cjs'),args=['space and & | $()','say "hello"','C:\\trailing\\',''];
 fs.writeFileSync(child,`console.log('ARGS '+JSON.stringify(process.argv.slice(2)));for(let i=0;i<2000;i++)console.log('line '+i);console.error('last error line');`);
 const r=await run(script(f,`Invoke-MotionInstallCommand ${q(process.execPath)} @(${[child,...args].map(q).join(',')})`));ok(r);
 assert.deepEqual(JSON.parse(r.stdout.split(/\r?\n/).find(s=>s.startsWith('ARGS ')).slice(5)),args);
 assert.match(r.stdout,/line 1999/);assert.match(r.stdout,/last error line/);
 assert.ok(r.events.filter(e=>e.stage==='command').every(e=>e.percent===null&&e.total===null));
 const failed=await run(script(f,`Invoke-MotionInstallCommand ${q(process.execPath)} @('-e','process.exit(17)')`));assert.equal(failed.status,1);assert.match(failed.stderr,/17/);
 const absent=await run(script(f,`Invoke-MotionInstallCommand (Join-Path $PSScriptRoot 'missing.exe') @()`));assert.equal(absent.status,1);assert.doesNotMatch(absent.stderr,/HasExited|associated|associe/);
});
psTest('PS5 hung command is bounded and cancellation stops its actual process tree',async t=>{
 const f=fixture(t),child=path.join(f.dir,'hang.cjs'),pidFile=path.join(f.dir,'pids.json');
 fs.writeFileSync(child,`const cp=require('node:child_process'),fs=require('node:fs');const child=cp.spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore',windowsHide:true});fs.writeFileSync(${JSON.stringify(pidFile)},JSON.stringify([process.pid,child.pid]));setInterval(()=>{},1000);`);
 let polling=setInterval(()=>{if(fs.existsSync(pidFile)){fs.writeFileSync(f.cancel,'cancel');clearInterval(polling)}},50);t.after(()=>clearInterval(polling));
 const r=await run(script(f,`Invoke-MotionInstallCommand ${q(process.execPath)} @(${q(child)})`));assert.equal(r.status,1);assert.match(r.stderr,/annulee/);
 for(const pid of JSON.parse(fs.readFileSync(pidFile,'utf8')))assert.throws(()=>process.kill(pid,0),'child process must have stopped');
 fs.unlinkSync(f.cancel);fs.unlinkSync(pidFile);
 const bounded=await run(script(f,`Invoke-MotionInstallCommand ${q(process.execPath)} @(${q(child)}) -TimeoutMs 250`));assert.equal(bounded.status,1);assert.match(bounded.stderr,/delai depasse/);
 for(const pid of JSON.parse(fs.readFileSync(pidFile,'utf8')))assert.throws(()=>process.kill(pid,0));
});
psTest('PS5 public all-component run preserves all existing tools and confirms completion once',async t=>{
 const f=fixture(t),base=path.join(f.dir,'MotionStudio');
 const files=['blender-mcp-venv/Scripts/mcp-for-blender.exe','comfy-venv/Scripts/python.exe','ComfyUI/main.py','excalidraw/node_modules/vite/bin/vite.js','rembg/venv/Scripts/python.exe','rembg/models/u2netp.onnx','rembg/installation.json','realesrgan/realesrgan-ncnn-vulkan.exe','realesrgan/models/realesrgan-x4plus.param','realesrgan/models/realesrgan-x4plus.bin','realesrgan/installation.json','engines/remotion/node_modules/remotion/dist/cjs/index.js','engines/remotion/node_modules/@remotion/cli/remotion-cli.js','engines/remotion/installation.json','engines/hyperframes/node_modules/hyperframes/bin/hyperframes.mjs','engines/hyperframes/installation.json'].map(n=>path.join(base,n));
 files.push(path.join(f.dir,'Programs/Open Design/Open Design.exe'));for(const file of files){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'preserved')}
 const args=['-Component','all','-ProgressEvents','-ProgressFile',f.snapshot,'-CancelFile',f.cancel],env={...process.env,LOCALAPPDATA:f.dir,APPDATA:f.dir};
 const r=await run(path.join(root,'provision.ps1'),args,{env});ok(r);
 assert.equal(r.events.filter(e=>e.state==='done').length,1);assert.equal(r.events.at(-1).completedComponents,8);assert.equal(r.events.at(-1).totalComponents,8);
 assert.deepEqual(r.events.filter(e=>e.stage==='component').map(e=>e.completedComponents),[1,2,3,4,5,6,7,8]);
 for(const file of files)assert.equal(fs.readFileSync(file,'utf8'),'preserved');
 fs.writeFileSync(f.cancel,'cancel');const cancelled=await run(path.join(root,'provision.ps1'),args,{env});assert.equal(cancelled.status,2);assert.equal(cancelled.events.at(-1).state,'cancelled');
 const checked=await run(path.join(root,'provision.ps1'),['-Component','all','-CheckOnly','-ProgressEvents'],{env});ok(checked);assert.deepEqual(checked.events,[]);
});
test('PS5 standalone progress UI runs a hidden worker, requires done plus exit zero, and cleans its own files',{skip:!windows,timeout:180000},async t=>{
 const f=fixture(t),runUI=ownedPowerShell(t,f);fs.copyFileSync(path.join(root,'provision-progress.ps1'),path.join(f.dir,'provision-progress.ps1'));
 // Exercise real WinForms controls/events without showing a window or invoking any installer.
 // Only ShowDialog and the triggering of Shown are replaced by an explicit message pump.
 let ui=read('provision-ui.ps1');assert.ok(ui.includes('$form.Add_Shown({'));ui=ui.replace('$form.Add_Shown({','$startWorker={');
 assert.ok(ui.includes('})\n$timer.Add_Tick(')||ui.includes('})\r\n$timer.Add_Tick('));ui=ui.replace(/\}\)\r?\n\$timer.Add_Tick\(/,'}\n$timer.Add_Tick(');
 const show=/ if\(\$OwnerHandle -ne 0 -and \[MotionInstallOwner\]::IsWindow\(\[IntPtr\]\$OwnerHandle\)\)\{\$owner=[^\r\n]+/;
 assert.ok(show.test(ui));ui=ui.replace(show,` & $startWorker
 $deadline=[DateTime]::UtcNow.AddSeconds(90)
 while(-not $script:finished -and [DateTime]::UtcNow -lt $deadline){[Windows.Forms.Application]::DoEvents();Start-Sleep -Milliseconds 20}
 if(-not $script:finished){throw 'UI worker hung'}
 [ordered]@{hidden=$script:worker.StartInfo.CreateNoWindow;shell=$script:worker.StartInfo.UseShellExecute;workerPid=$script:worker.Id;exitCode=$script:exitCode;session=$sessionDir;title=$title.Text} | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'ui-result.json')`);
 const uiFile=path.join(f.dir,'ui.ps1');fs.writeFileSync(uiFile,ui);
 const worker=path.join(f.dir,'provision.ps1');
 const fake=`param($Component,[switch]$ProgressEvents,$ProgressFile,$CancelFile)\n. (Join-Path $PSScriptRoot 'provision-progress.ps1')\n[Console]::Out.WriteLine('Journal ordinaire')\nInitialize-MotionProgress -Component $Component -ProgressEvents -ProgressFile $ProgressFile -CancelFile $CancelFile\n`;
 for(const [suffix,expected] of [['Complete-MotionComponent\nexit 0',0],['exit 0',1],['Complete-MotionComponent\nexit 7',7]]){
  t.signal.throwIfAborted();fs.writeFileSync(worker,fake+suffix);const r=await runUI(uiFile,['-Component','comfy']);assert.equal(r.status,expected,r.stderr);
  assert.match(r.stdout,/Journal ordinaire/);assert.doesNotMatch(r.stdout,/MOTION_INSTALL_PROGRESS/);
  const result=JSON.parse(fs.readFileSync(path.join(f.dir,'ui-result.json'),'utf8'));assert.equal(result.hidden,true);assert.equal(result.shell,false);assert.equal(result.exitCode,expected);assert.equal(fs.existsSync(result.session),false);
  assert.throws(()=>process.kill(result.workerPid,0),'fixture worker must have exited');
 }
 // Interrupt an actual UI fixture while its owned worker is still running. This
 // exercises the test runner's cleanup, not the installer's cooperative cancel.
 const workerPidFile=path.join(f.dir,'worker-pid.txt'),controller=new AbortController();
 fs.writeFileSync(worker,fake+`[IO.File]::WriteAllText(${q(workerPidFile)},[string]$PID)\nwhile($true){Start-Sleep -Milliseconds 100}\n`);
 const poll=setInterval(()=>{if(fs.existsSync(workerPidFile))controller.abort()},25);
 const bound=setTimeout(()=>controller.abort(),45000);
 try{
  await assert.rejects(runUI(uiFile,['-Component','comfy'],controller.signal),/WinForms test interrupted/);
  const pid=Number(fs.readFileSync(workerPidFile,'utf8'));assert.ok(Number.isInteger(pid)&&pid>0);
  assert.throws(()=>process.kill(pid,0),'interrupted fixture worker must have stopped');
 }finally{clearInterval(poll);clearTimeout(bound)}
});
