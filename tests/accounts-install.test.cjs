'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{EventEmitter}=require('node:events');
const source=fs.readFileSync(path.join(__dirname,'../accounts-install.cjs'),'utf8');
const tick=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
const watch=promise=>{const state={settled:false};state.result=promise.then(value=>{state.settled=true;return value;},error=>{state.settled=true;return error;});return state;};
function fixture(options={}){
 const spawned=[],workers=[],killers=[],timers=new Map(),created=[],directories=new Set(),files=new Map(),writes=[],removed=[];
 const temp=path.resolve('accounts-wrapper-fixture'),systemRoot=path.resolve('windows-fixture');let now=0,id=0;
 const fakeFs={
  mkdtempSync(prefix){assert.equal(prefix,path.join(temp,'motion-assistant-install-'));if(options.mkdirError)throw Error('ENOSPC fixture');const dir=prefix+created.length;created.push(dir);directories.add(dir);return dir;},
  writeFileSync(file,text,opts){assert.ok(directories.has(path.dirname(file)));assert.equal(path.basename(file),'cancel');assert.equal(opts.flag,'wx');assert.equal(opts.mode,0o600);if(options.writeError)throw Error('ENOSPC signal');assert.equal(files.has(file),false);files.set(file,text);writes.push(file);},
  unlinkSync(file){assert.ok(created.includes(path.dirname(file)));assert.equal(path.basename(file),'cancel');files.delete(file);removed.push(file);},
  rmdirSync(dir){assert.ok(directories.has(dir));assert.equal([...files].some(([file])=>path.dirname(file)===dir),false);directories.delete(dir);removed.push(dir);}
 };
 const spawn=(file,args,opts)=>{
  const tree=path.basename(file)==='taskkill.exe';spawned.push({file,args:[...args],opts:{...opts}});
  if(tree&&options.killerSpawnError)throw Error('Taskkill unavailable');if(!tree&&options.spawnError)throw Error('PowerShell unavailable');
  const child=new EventEmitter();child.pid=100+spawned.length;child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.killed=[];
  child.kill=signal=>{child.killed.push(signal);if(tree&&options.killThrows)throw Error('Kill refused');return !options.killFalse;};
  (tree?killers:workers).push(child);return child;
 };
 const module={exports:{}},imports={'node:path':path,'node:os':{tmpdir:()=>temp},'node:fs':fakeFs,'node:child_process':{spawn},'./install-progress.cjs':require('../install-progress.cjs')};
 vm.runInNewContext(source,{module,Error,Promise,process:{env:{SystemRoot:systemRoot}},
  setTimeout(fn,ms){const timer={id:++id,unref(){}};timers.set(timer,{fn,at:now+ms});return timer;},clearTimeout:timer=>timers.delete(timer),
  require:name=>{assert.ok(Object.hasOwn(imports,name),'Forbidden import '+name);return imports[name];}
 });
 return {spawned,workers,killers,timers,created,directories,files,writes,removed,systemRoot,install:module.exports.installAssistant,
  cancelFile(index=0){const call=spawned.filter(c=>path.basename(c.file)!=='taskkill.exe')[index];return call.args[call.args.indexOf('-CancelFile')+1];},
  close(child=workers[0],code=0){child.emit('close',code);},
  async advance(ms){const end=now+ms;let steps=0;for(;;){const entry=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!entry)break;assert.ok(++steps<100);now=entry[1].at;timers.delete(entry[0]);entry[1].fn();await tick();}now=end;await tick();}
 };
}
test('assistant installer reports measured progress and resolves only at successful process close',async()=>{
 const h=fixture(),values=[],abort=new AbortController(),pending=watch(h.install('C:/resources','codex',v=>values.push(v),abort.signal));
 assert.equal(h.spawned.length,1);const {file,args,opts}=h.spawned[0];assert.equal(file,'powershell.exe');assert.ok(args.includes('codex'));assert.equal(opts.shell,false);assert.equal(opts.windowsHide,true);assert.equal(h.cancelFile(),path.join(h.created[0],'cancel'));assert.equal(h.files.size,0);
 h.workers[0].stdout.emit('data',Buffer.from('MOTION_INSTALL_PROGRESS '+JSON.stringify({schemaVersion:1,label:'Download',stage:'download',state:'running',completed:4,total:10,totalComponents:1,completedComponents:0,unit:'bytes'})+'\n'));
 assert.deepEqual(values,[40]);await tick();assert.equal(pending.settled,false);h.close();assert.equal(await pending.result,undefined);assert.equal(h.timers.size,0);assert.equal(h.directories.size,0);
 abort.abort();assert.equal(h.files.size,0);assert.equal(h.spawned.length,1);
});
test('cancelling an installer retains ownership until the process exits',async()=>{
 const h=fixture(),abort=new AbortController(),pending=watch(h.install('C:/resources','claude',()=>{},abort.signal));
 abort.abort();await tick();assert.equal(pending.settled,false);assert.deepEqual(h.workers[0].killed,[]);assert.ok(h.files.has(h.cancelFile()));
 await h.advance(2999);assert.equal(h.killers.length,0);h.close();assert.match((await pending.result).message,/annulée/);assert.equal(h.timers.size,0);assert.equal(h.files.size,0);assert.equal(h.directories.size,0);
 await h.advance(10000);assert.equal(h.killers.length,0);
});
test('installer error with a running process waits for exit before releasing it',async()=>{
 const h=fixture(),pending=watch(h.install('C:/resources','claude',()=>{}));h.workers[0].emit('error',Error('Fixture error'));
 await tick();assert.equal(pending.settled,false);assert.ok(h.files.has(h.cancelFile()));assert.deepEqual(h.workers[0].killed,[]);
 h.close(undefined,1);assert.equal((await pending.result).message,'Fixture error');assert.equal(h.timers.size,0);assert.equal(h.directories.size,0);
});
test('missing executable and nonzero exit never report installation success',async()=>{
 const h=fixture(),pending=watch(h.install('C:/resources','codex',()=>{}));delete h.workers[0].pid;h.workers[0].emit('error',Error('Missing'));
 assert.equal((await pending.result).message,'Missing');assert.equal(h.timers.size,0);assert.equal(h.directories.size,0);
 const next=fixture(),failed=watch(next.install('C:/resources','codex',()=>{}));next.workers[0].stderr.emit('data','Download refused');next.close(undefined,1);assert.match((await failed.result).message,/Download refused/);assert.equal(next.directories.size,0);
});

test('after three seconds cancellation targets only its process tree with a hidden native taskkill',async()=>{
 const h=fixture(),abort=new AbortController(),pending=watch(h.install('C:/resources','codex',()=>{},abort.signal));abort.abort();await h.advance(2999);assert.equal(h.killers.length,0);await h.advance(1);
 const call=h.spawned[1];assert.equal(call.file,path.join(h.systemRoot,'System32','taskkill.exe'));assert.deepEqual(call.args,['/PID',String(h.workers[0].pid),'/T','/F']);assert.equal(call.opts.windowsHide,true);assert.equal(call.opts.shell,false);assert.equal(call.opts.stdio,'ignore');assert.deepEqual(h.workers[0].killed,[]);
 h.close(h.killers[0]);await h.advance(600000);assert.equal(pending.settled,false);assert.ok(h.files.has(h.cancelFile()));assert.equal(h.directories.size,1);assert.equal(h.killers.length,1);
 h.close();assert.match((await pending.result).message,/annulée/);assert.equal(h.directories.size,0);assert.equal(h.timers.size,0);
});

test('a stuck taskkill is stopped after five seconds without falsely releasing the installer',async()=>{
 const h=fixture(),abort=new AbortController(),pending=watch(h.install('C:/resources','claude',()=>{},abort.signal));abort.abort();await h.advance(3000);await h.advance(4999);assert.deepEqual(h.killers[0].killed,[]);await h.advance(1);
 assert.deepEqual(h.killers[0].killed,['SIGKILL']);assert.equal(pending.settled,false);assert.ok(h.files.has(h.cancelFile()));
 h.close();await tick();assert.equal(pending.settled,false);assert.equal(h.directories.size,1);h.close(h.killers[0],1);assert.match((await pending.result).message,/annulée/);assert.equal(h.directories.size,0);assert.equal(h.timers.size,0);
});

test('failed tree-stop launch or kill keeps the lock and marker until closure is confirmed',async()=>{
 for(const options of [{killerSpawnError:true},{killThrows:true},{killFalse:true}]){
  const h=fixture(options),abort=new AbortController(),pending=watch(h.install('C:/resources','claude',()=>{},abort.signal));abort.abort();await h.advance(8000);
  assert.equal(pending.settled,false);assert.ok(h.files.has(h.cancelFile()));assert.equal(h.directories.size,1);
  if(h.killers.length)h.close(h.killers[0],1);await tick();assert.equal(pending.settled,false);h.close(undefined,1);assert.match((await pending.result).message,/annulée/);assert.equal(h.directories.size,0);
 }
});

test('an exited PID is never reused for taskkill while inherited pipes postpone close',async()=>{
 const h=fixture(),abort=new AbortController(),pending=watch(h.install('C:/resources','codex',()=>{},abort.signal));abort.abort();h.workers[0].emit('exit',0);await h.advance(600000);
 assert.equal(h.killers.length,0);assert.equal(pending.settled,false);assert.ok(h.files.has(h.cancelFile()));h.close();assert.match((await pending.result).message,/annulée/);assert.equal(h.directories.size,0);
});

test('installation deadline uses cooperative cancellation and a late zero exit is still failure',async()=>{
 const h=fixture(),pending=watch(h.install('C:/resources','codex',()=>{}));await h.advance(15*60*1000-1);assert.equal(h.files.size,0);await h.advance(1);
 assert.ok(h.files.has(h.cancelFile()));assert.equal(pending.settled,false);assert.equal(h.killers.length,0);h.close();assert.match((await pending.result).message,/Délai maximal/);assert.equal(h.timers.size,0);
});

test('disk failure writing cancellation does not prevent the bounded tree-stop attempt',async()=>{
 const h=fixture({writeError:true}),abort=new AbortController(),pending=watch(h.install('C:/resources','claude',()=>{},abort.signal));abort.abort();assert.equal(h.files.size,0);await h.advance(3000);assert.equal(h.killers.length,1);
 h.close(h.killers[0]);h.close();assert.match((await pending.result).message,/annulée/);assert.equal(h.directories.size,0);assert.equal(h.timers.size,0);
});

test('overlapping installs have isolated markers and one cleanup cannot erase the other',async()=>{
 const h=fixture(),one=new AbortController(),two=new AbortController();const first=watch(h.install('C:/resources','claude',()=>{},one.signal)),second=watch(h.install('C:/resources','codex',()=>{},two.signal));
 const firstFile=h.cancelFile(0),secondFile=h.cancelFile(1);assert.notEqual(firstFile,secondFile);one.abort();two.abort();assert.ok(h.files.has(firstFile));assert.ok(h.files.has(secondFile));
 h.close(h.workers[0]);assert.match((await first.result).message,/annulée/);assert.equal(h.files.has(firstFile),false);assert.ok(h.files.has(secondFile));assert.equal(second.settled,false);
 await h.advance(3000);assert.deepEqual(h.spawned[2].args,['/PID',String(h.workers[1].pid),'/T','/F']);h.close(h.killers[0]);h.close(h.workers[1]);assert.match((await second.result).message,/annulée/);assert.equal(h.directories.size,0);assert.equal(h.files.size,0);
});

test('pre-aborted, invalid and failed startup paths never leave a process or temporary directory',async()=>{
 const h=fixture(),abort=new AbortController();abort.abort();await assert.rejects(h.install('C:/resources','claude',()=>{},abort.signal),/annulée/);await assert.rejects(h.install('C:/resources','invalid',()=>{}),/inconnu/);assert.equal(h.created.length,0);assert.equal(h.spawned.length,0);
 for(const options of [{mkdirError:true},{spawnError:true}]){const next=fixture(options);await assert.rejects(next.install('C:/resources','claude',()=>{}));assert.equal(next.workers.length,0);assert.equal(next.directories.size,0);assert.equal(next.timers.size,0);}
});

test('taskkill spawn errors cannot masquerade as installer closure',async()=>{
 const h=fixture(),abort=new AbortController(),pending=watch(h.install('C:/resources','codex',()=>{},abort.signal));abort.abort();await h.advance(3000);delete h.killers[0].pid;h.killers[0].emit('error',Error('Taskkill missing'));
 await tick();assert.equal(pending.settled,false);assert.ok(h.files.has(h.cancelFile()));h.close(undefined,1);assert.match((await pending.result).message,/annulée/);assert.equal(h.directories.size,0);assert.equal(h.timers.size,0);
});
