'use strict';

// No real CLI, account, network, timers or assistant files. VM imports are
// allowlisted; fs below is an in-memory implementation including the final file.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const crypto=require('node:crypto'),{EventEmitter}=require('node:events');
const {StringDecoder}=require('node:string_decoder');
const base=path.resolve(__dirname,'..'),source=fs.readFileSync(path.join(base,'assistant.cjs'),'utf8');
const clone=x=>structuredClone(x);
function load(source,imports,globals={}){
 const module={exports:{}};
 vm.runInNewContext(source,{module,exports:module.exports,structuredClone,Buffer,
  require(name){assert.ok(Object.hasOwn(imports,name),'Blocked import: '+name);return imports[name]},...globals},{timeout:1000});
 return module.exports;
}
const core=load(fs.readFileSync(path.join(base,'core.cjs'),'utf8'),{'node:crypto':crypto,'./creative.cjs':require('../creative.cjs'),
 'node:fs':new Proxy({},{get(_target,key){throw Error('Blocked core fs: '+String(key))}})});
const tick=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve()};
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}}
const VIDEO='a'.repeat(64),OTHER='b'.repeat(64);
function harness(settings={}){
 const env={USERPROFILE:path.resolve('C:/v4/user'),CODEX_HOME:path.resolve('C:/v4/auth'),PERSONAL_AUTH:'unchanged'};
 const local=provider=>path.join(env.USERPROFILE,'.local','bin',provider+'.exe');
 const shim=path.resolve('C:/v4/npm/codex.cmd'),exe=path.resolve('C:/v4/native/codex.exe');
 const arch=settings.arch||'x64',triple=arch==='arm64'?'aarch64':'x86_64';
 const npmRoot=path.join(path.dirname(shim),'node_modules','@openai','codex');
 const vendorRoot=settings.vendor==='legacy'?npmRoot:settings.vendor==='sibling'?path.join(npmRoot,'..','codex-win32-'+arch):path.join(npmRoot,'node_modules','@openai','codex-win32-'+arch);
 const native=path.join(vendorRoot,'vendor',triple+'-pc-windows-msvc',settings.vendor==='legacy'?'codex':'bin','codex.exe');
 const files=new Map(),fds=new Map(),dirs=[],removed=[],calls=[],discoveries=[],children=[],events=[],saves=[],artifacts=[],signals=[],trace=[];
 const timers=new Map();let sequence=0,now=0,fdSequence=0;
 const fakeFs={
  existsSync(file){return !settings.absent&&(settings.discovery?[shim,exe,...(settings.missingNative?[]:[native])].includes(file):[local('claude'),local('codex')].includes(file))},
  mkdirSync(file){dirs.push(file)},
  mkdtempSync(prefix){if(settings.tempError)throw Error('temp denied');const dir=prefix+(++sequence);dirs.push(dir);return dir},
  rmSync(dir,options){assert.deepEqual(clone(options),{recursive:true,force:true});removed.push(dir);for(const file of files.keys())if(file.startsWith(dir+path.sep))files.delete(file)},
  readFileSync(file,encoding){assert.equal(file,shim);assert.equal(encoding,'utf8');return settings.unknownShim?'unrelated command':'"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*'},
  openSync(file,flags){assert.equal(flags,'r');if(!files.has(file))throw Error('ENOENT final file');const fd=++fdSequence;fds.set(fd,file);return fd},
  fstatSync(fd){assert.ok(fds.has(fd));return {size:settings.fileSize??files.get(fds.get(fd)).length,isFile:()=>!settings.notFile}},
  readSync(fd,buffer,offset,length,position){if(settings.readError)throw Error('final read failed');const data=files.get(fds.get(fd));return data.copy(buffer,offset,position,position+Math.min(length,settings.readChunk||length))},
  closeSync(fd){assert.ok(fds.delete(fd))}
 };
 const fakeProcesses={
  spawnSync(binary,args,opts){assert.equal(binary,'where.exe');assert.equal(opts.shell,false);assert.equal(opts.timeout,5000);discoveries.push(clone({binary,args,opts}));return {stdout:settings.absent?'':settings.onlyExe?exe:shim+'\r\n'+exe}},
  spawn(binary,args,opts){
   calls.push(clone({binary,args,opts}));if(settings.spawnError)throw Error('spawn failed');
   const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdin=new EventEmitter();child.kills=[];
   child.stdin.end=text=>{if(settings.stdinError)throw Error('stdin failed');child.prompt=text};
   child.kill=signal=>{child.kills.push(signal);if(settings.killThrows)throw Error('kill denied');return settings.killResult??true};
   children.push(child);return child;
  }
 };
 const api=load(source,{'node:fs':fakeFs,'node:path':path,'node:crypto':crypto,'./creative.cjs':require('../creative.cjs'),'node:child_process':fakeProcesses,
  './core.cjs':{validate(p){trace.push('validate');return core.validate(p)},validateMedia(p,s){trace.push('media');return core.validateMedia(p,s)}},'node:string_decoder':{StringDecoder}},
  {process:{env,arch},AbortController,setTimeout(fn,ms){const id=++sequence;timers.set(id,{fn,at:now+ms});return {id,unref(){}}},clearTimeout(t){timers.delete(t?.id)}});
 const project=clone(core.validate({...core.initial(),revision:7,brief:'HTML & $(must-stay-data)',modules:['quality'],moduleOverrides:{sound:false},media:[VIDEO]}));
 let live=clone(project);
 const asset={id:VIDEO,name:'clip.mp4',kind:'video',duration:12,width:1920,height:1080,audio:true,thumbnail:true};
 const store={root:path.resolve('C:/v4/media'),get(id){if(settings.storeError||id!==VIDEO)throw Error('unknown media');return clone(asset)},file(id){return path.join(this.root,id,'thumb.png')}};
 const skills=[{id:'quality',file:path.resolve('C:/v4/plugin/SKILL.md')}],roots=[path.resolve('C:/v4/plugin')];
 const save=(value,expected)=>{trace.push('save');saves.push({value:clone(value),expected});if(expected!==live.revision)throw Error('Le projet a changé ailleurs');live={...clone(value),revision:expected+1};return clone(live)};
 const job=new api.AssistantJob(path.resolve('C:/v4/app'),event=>{events.push(clone(event));settings.notify?.(event,job)});
 const onArtifact=async(value,snapshot,signal)=>{trace.push('artifact');signals.push(signal);artifacts.push({value:clone(value),snapshot:clone(snapshot)});return settings.callback?.(value,snapshot,signal)};
 return {api,job,project,store,skills,roots,env,dirs,removed,files,fds,calls,discoveries,children,events,saves,artifacts,signals,trace,timers,local,shim,exe,native,onArtifact,
  get live(){return clone(live)},edit(){live={...live,name:'UI edit',revision:live.revision+1}},
  run(options={}){return job.run(project,store,skills,save,roots,options)},
  runHTML(provider='claude',options={}){return this.run({provider,mode:'html',contract:'durationFrames=120; fps=30; import THREE from vendor/three.mjs',onArtifact,...options})},
  file(text){const args=calls.at(-1).args;files.set(args[args.indexOf('--output-last-message')+1],Buffer.from(text))},
  finish(data={project:clone(project),note:'prêt'},options={}){
   const child=children.at(-1),provider=job.job.provider;
   if(provider==='codex'&&!options.missingFile)this.file(options.fileText??JSON.stringify(data));
   const out=options.out??(provider==='claude'?JSON.stringify({structured_output:data}):'{"type":"turn.completed","usage":{}}\n');
   child.stdout.emit('data',Buffer.from(out));if(options.stderr)child.stderr.emit('data',Buffer.from(options.stderr));child.emit('close',Object.hasOwn(options,'code')?options.code:0);
  },
  advance(ms){now+=ms;let count=0;for(;;){const due=[...timers].find(([,t])=>t.at<=now);if(!due)break;assert.ok(++count<100);timers.delete(due[0]);due[1].fn()}}
 };
}
const html={html:'<!doctype html><html><body>Café 🎬</body></html>',note:'Animation prête'};
const note={midi:60,frame:0,durationFrames:30,gain:0.5};
for(const provider of ['claude','codex'])test(`creative direction reaches ${provider} and cannot be replaced by its edit response`,()=>{
 const h=harness();h.project.creativeDirection={styleId:'blueprint',notes:'Garder les traits lisibles'};
 h.run({provider});const prompt=h.children[0].prompt;assert.ok(prompt.includes('Schéma technique'));assert.ok(prompt.includes('Garder les traits lisibles'));
 const response=clone(h.project);response.creativeDirection={styleId:'pixel',notes:'changed by model'};
 h.finish({project:response,note:'ok'});assert.equal(h.job.job.state,'done');assert.deepEqual(h.saves[0].value.creativeDirection,h.project.creativeDirection);
});
function failed(h,pattern){assert.equal(h.job.job.state,'error');assert.equal(h.saves.length,0);assert.equal(h.artifacts.length,0);if(pattern)assert.match(h.job.job.error,pattern)}

test('v4 defaults and explicit options are recorded without changing the existing API',()=>{
 const h=harness(),job=h.run();assert.equal(job,h.job.job);
 for(const [key,value] of Object.entries({provider:'claude',mode:'edit',effort:'high',model:'claude-opus-5-5'}))assert.equal(job[key],value);
 assert.match(job.name,/montage.*Claude/);h.finish();assert.equal(job.state,'done');
});
for(const options of [null,[],{provider:'other'},{provider:'__proto__'},{provider:null},{effort:'low'},{mode:'files'},{contract:{}},{mode:'html'},{mode:'html',onArtifact:42}])
 test('v4 rejects invalid options before discovery/spawn: '+JSON.stringify(options),()=>{
  const h=harness();assert.throws(()=>h.run(options));assert.equal(h.calls.length,0);assert.equal(h.discoveries.length,0);assert.equal(h.job.job,null);
 });
for(const provider of ['claude','codex'])for(const effort of ['medium','high'])test(`v4 ${provider} ${effort}: isolated CLI args, stdin, personal auth`,()=>{
 const h=harness();h.run({provider,effort});const {binary,args,opts}=h.calls[0],arg=key=>args[args.indexOf(key)+1];
 assert.equal(binary,h.local(provider));assert.equal(opts.shell,false);assert.equal(opts.windowsHide,true);assert.deepEqual(opts.stdio,['pipe','pipe','pipe']);
 assert.equal(opts.env.CODEX_HOME,h.env.CODEX_HOME);assert.equal(opts.env.PERSONAL_AUTH,'unchanged');
 assert.equal(args.includes(h.project.brief),false);assert.ok(h.children[0].prompt.includes(h.project.brief));assert.equal(h.job.job.effort,effort);
 if(provider==='claude'){
  assert.equal(arg('--model'),'claude-opus-5-5');assert.equal(arg('--effort'),effort);assert.equal(opts.env.CLAUDE_CODE_EFFORT_LEVEL,effort);
  assert.ok(args.includes('--restricted'));assert.ok(args.includes('--strict-mcp-config'));assert.equal(arg('--tools'),'Read');assert.ok(!args.includes('--bare'));
 }else{
  for(const flag of ['exec','--ignore-user-config','--ephemeral','--skip-git-repo-check','--json'])assert.ok(args.includes(flag));
  assert.equal(arg('--sandbox'),'read-only');assert.equal(arg('-c'),'model_reasoning_effort="'+effort+'"');assert.equal(args.at(-1),'-');
  for(const flag of ['--model','-m','--output-schema','--add-dir','--trust','--oss'])assert.equal(args.includes(flag),false);
  assert.equal(h.job.job.model,null);assert.equal(path.dirname(arg('--output-last-message')),opts.cwd);
 }
 h.finish();assert.equal(h.job.job.state,'done');assert.deepEqual(h.trace,['validate','media','save']);assert.equal(h.saves[0].expected,7);
 assert.equal(h.timers.size,0);assert.equal(h.fds.size,0);if(provider==='codex')assert.deepEqual(h.removed,[opts.cwd]);
});
for(const settings of [{},{arch:'arm64'},{vendor:'legacy'},{vendor:'sibling'},{onlyExe:true},{missingNative:true},{unknownShim:true}])test('v4 native Windows discovery '+JSON.stringify(settings),()=>{
 const h=harness({discovery:true,...settings});assert.equal(h.api.executable('codex'),settings.onlyExe||settings.missingNative||settings.unknownShim?h.exe:h.native);
 assert.deepEqual(h.discoveries[0].args,['codex.cmd','codex.exe']);assert.equal(h.calls.length,0);
});
test('v4 missing Codex reports absence without a job or model fallback',()=>{
 const h=harness({absent:true});assert.throws(()=>h.run({provider:'codex'}),/Codex CLI est absent/);assert.equal(h.calls.length,0);assert.equal(h.job.job,null);
});

for(const provider of ['claude','codex']){
 test(`v4 ${provider}: CLI completion and successful callback never abort its signal`,async()=>{
  const pending=deferred(),h=harness({callback:()=>pending.promise});h.runHTML(provider);h.finish(html);
  const signal=h.signals[0];assert.ok(signal instanceof AbortSignal);assert.equal(signal.aborted,false);assert.equal(h.job.job.state,'running');
  pending.resolve({productionId:'ready'});await tick();assert.equal(h.job.job.state,'done');assert.equal(signal.aborted,false);
 });
 for(const action of ['cancel','timeout'])test(`v4 ${provider}: ${action} aborts production and awaits its cleanup`,async()=>{
  const cleanup=deferred();let aborts=0;
  const h=harness({callback:async(_value,_snapshot,signal)=>{
   await new Promise(resolve=>signal.addEventListener('abort',()=>{aborts++;resolve()},{once:true}));
   await cleanup.promise;signal.throwIfAborted();
  }});
  h.runHTML(provider);h.finish(html);action==='cancel'?h.job.cancel():h.advance(600000);
  assert.equal(aborts,1);assert.equal(h.signals[0].aborted,true);assert.match(h.signals[0].reason.message,action==='cancel'?/annulée/:/Délai maximal/);
  assert.equal(h.job.job.state,action==='cancel'?'cancelled':'error');assert.throws(()=>h.runHTML(provider),/arrêt/);assert.equal(h.removed.length,0);
  await tick();assert.notEqual(h.job.active,null);cleanup.resolve();await tick();await tick();
  assert.equal(h.job.active,null);assert.equal(h.job.job.state,action==='cancel'?'cancelled':'error');assert.equal(h.saves.length,0);assert.equal(h.job.job.productionId,undefined);
 });
 test(`v4 ${provider}: direct synchronous callback throw is caught and aborts its signal`,async()=>{
  let signal;const h=harness();h.runHTML(provider,{onArtifact(_value,_snapshot,value){signal=value;throw Error('direct callback error')}});h.finish(html);await tick();
  assert.equal(h.job.job.state,'error');assert.match(h.job.job.error,/direct callback error/);assert.equal(signal.aborted,true);assert.equal(h.job.active,null);
 });
 test(`v4 ${provider}: HTML contract, score, asynchronous receipt and immutable snapshot`,async()=>{
  const pending=deferred(),h=harness({callback:()=>pending.promise}),before=clone(h.project);
  const job=h.runHTML(provider,{effort:'medium'});assert.equal(job.mode,'html');assert.match(job.name,/HTML/);
  const prompt=h.children[0].prompt;assert.ok(prompt.includes('durationFrames=120; fps=30; import THREE from vendor/three.mjs'));
  if(provider==='claude'){
   const args=h.calls[0].args,schema=JSON.parse(args[args.indexOf('--json-schema')+1]);assert.deepEqual(schema.required,['html','note']);assert.equal(schema.properties.score.maxItems,4096);assert.ok(!schema.properties.project);
  }
  h.project.revision=999;h.project.brief='changed';
  const data={...html,note:'n'.repeat(250),score:[note,{midi:127,frame:119,durationFrames:1,gain:1}]};h.finish(data);
  assert.equal(job.state,'running');assert.equal(h.artifacts.length,1);assert.deepEqual(h.artifacts[0],{value:data,snapshot:before});assert.deepEqual(h.trace,['artifact']);
  assert.equal(h.saves.length,0);assert.throws(()=>h.runHTML(provider),/déjà en cours/);assert.equal(h.removed.length,0);
  h.children[0].emit('close',0);h.children[0].emit('error',Error('late'));h.children[0].stdout.emit('error',Error('late stream'));
  assert.equal(job.state,'running');pending.resolve({revision:11,productionId:'production-123'});await tick();
  assert.equal(job.state,'done');assert.equal(job.revision,11);assert.equal(job.productionId,'production-123');assert.equal(job.note.length,200);assert.equal(job.progress,100);
  assert.equal(h.live.revision,7);assert.equal(h.saves.length,0);assert.equal(h.timers.size,0);assert.equal(h.job.active,null);assert.deepEqual(h.events.map(e=>e.job.state),['running','done']);
 });
 test(`v4 ${provider}: score is optional, empty is valid, exact 2 MB UTF-8 is valid`,async()=>{
  for(const score of [undefined,[]]){
   const h=harness();h.runHTML(provider);h.finish({...html,html:'é'.repeat(1000000),...(score?{score}:{})});await tick();assert.equal(h.job.job.state,'done');
   assert.equal(h.job.job.revision,7);assert.equal(h.job.job.productionId,undefined);assert.equal(Object.hasOwn(h.artifacts[0].value,'score'),score!==undefined);
  }
 });
 test(`v4 ${provider}: 4096 notes and MIDI/gain boundaries are valid`,async()=>{
  const h=harness();h.runHTML(provider);h.finish({...html,score:Array.from({length:4096},(_,i)=>({midi:i%2?127:0,frame:i,durationFrames:1,gain:i%2?1:0}))});await tick();assert.equal(h.job.job.state,'done');assert.equal(h.artifacts[0].value.score.length,4096);
 });
 for(const [label,data,pattern] of [
  ['empty HTML',{...html,html:'   '},/HTML exploitable/],['missing HTML',{project:{}},/HTML exploitable/],['nonstring HTML',{...html,html:{}},/HTML exploitable/],
  ['oversize UTF-8',{...html,html:'é'.repeat(1000001)},/2 Mo/],['missing note',{html:html.html},/note HTML/],
  ['null score',{...html,score:null},/partition/],['oversize score',{...html,score:Array(4097).fill(note)},/4096/],
  ...[{midi:-1},{midi:128},{midi:1.5},{frame:-1},{frame:0.5},{frame:9007199254740992},{durationFrames:0},{durationFrames:1.2},{gain:-0.1},{gain:1.1},{gain:'1'}].map(change=>['bad note '+JSON.stringify(change),{...html,score:[{...note,...change}]},/Note de partition/])
 ])test(`v4 ${provider}: rejects ${label} before callback`,()=>{const h=harness();h.runHTML(provider);h.finish(data);failed(h,pattern);assert.equal(h.job.active,null)});
 test(`v4 ${provider}: callback rejection and synchronous throw keep the project`,async()=>{
  for(const callback of [async()=>{throw Error('quota disque plein')},()=>{throw Error('conflit de révision')}]){
   const h=harness({callback});h.runHTML(provider);h.finish(html);await tick();assert.equal(h.job.job.state,'error');assert.match(h.job.job.error,/quota disque plein|conflit de révision/);assert.equal(h.saves.length,0);assert.equal(h.live.revision,7);assert.equal(h.job.active,null);
  }
 });
 for(const receipt of [null,undefined,{}, {revision:0}, {productionId:'p'}])test(`v4 ${provider}: optional callback receipt ${JSON.stringify(receipt)}`,async()=>{
  const h=harness({callback:async()=>receipt});h.runHTML(provider);h.finish(html);await tick();assert.equal(h.job.job.state,'done');assert.equal(h.job.job.revision,receipt?.revision??7);assert.equal(h.job.job.productionId,receipt?.productionId);
 });
 for(const receipt of [false,[],{revision:-1},{revision:1.5},{productionId:42}])test(`v4 ${provider}: invalid callback receipt ${JSON.stringify(receipt)}`,async()=>{
  const h=harness({callback:async()=>receipt});h.runHTML(provider);h.finish(html);await tick();assert.equal(h.job.job.state,'error');assert.equal(h.job.job.revision,7);assert.equal(h.saves.length,0);
 });
 test(`v4 ${provider}: revision conflict in edit preserves the live UI`,()=>{
  const h=harness();h.run({provider});h.edit();const live=h.live;h.finish();assert.equal(h.job.job.state,'error');assert.match(h.job.job.error,/changé/);assert.deepEqual(h.live,live);assert.equal(h.saves[0].expected,7);
 });
 for(const [label,mutate] of [['timeline',p=>p.scenes=[]],['media overrun',p=>p.scenes=[{...p.scenes[0],kind:'media',style:'media',sourceId:VIDEO,in:10,duration:4,speed:1}]],['unknown media',p=>p.scenes=[{...p.scenes[0],kind:'media',style:'media',sourceId:OTHER}]]])test(`v4 ${provider}: edit validates ${label} before save`,()=>{
  const h=harness();h.run({provider});const project=clone(h.project);mutate(project);h.finish({project,note:'invalid'});failed(h);
 });
 for(const mode of ['edit','html'])test(`v4 ${provider}/${mode}: cancel, process kill escalation, late output and restart`,async()=>{
  const h=harness({killThrows:true});mode==='html'?h.runHTML(provider):h.run({provider});h.job.cancel();const child=h.children[0];
  assert.equal(h.job.job.state,'cancelled');h.advance(1000);assert.deepEqual(child.kills,['SIGTERM','SIGKILL']);assert.throws(()=>h.run({provider}),/arrêt/);
  h.finish(mode==='html'?html:undefined);await tick();assert.equal(h.saves.length,0);assert.equal(h.artifacts.length,0);assert.equal(h.job.active,null);assert.equal(h.timers.size,0);
  h.run({provider});child.emit('error',Error('old'));child.emit('close',0);h.finish();assert.equal(h.job.job.state,'done');assert.equal(h.saves.length,1);
 });
 for(const settle of ['resolve','reject'])test(`v4 ${provider}: cancel while callback pending ignores late ${settle}`,async()=>{
  const pending=deferred(),h=harness({callback:()=>pending.promise});h.runHTML(provider);h.finish(html);h.job.cancel();
  assert.equal(h.job.job.state,'cancelled');assert.equal(h.children[0].kills.length,0);assert.throws(()=>h.runHTML(provider),/arrêt/);assert.equal(h.removed.length,0);
  settle==='resolve'?pending.resolve({revision:99,productionId:'late'}):pending.reject(Error('late failure'));await tick();
  assert.equal(h.job.job.state,'cancelled');assert.equal(h.job.job.revision,7);assert.equal(h.job.job.productionId,undefined);assert.equal(h.job.active,null);assert.equal(h.saves.length,0);
 });
 test(`v4 ${provider}: watchdog includes callback time and blocks overlapping production`,async()=>{
  const pending=deferred(),h=harness({callback:()=>pending.promise});h.runHTML(provider);h.finish(html);h.advance(600000);
  assert.equal(h.job.job.state,'error');assert.match(h.job.job.error,/Délai maximal/);assert.throws(()=>h.runHTML(provider),/arrêt/);
  pending.resolve({revision:99});await tick();assert.equal(h.job.job.state,'error');assert.equal(h.job.job.revision,7);assert.equal(h.job.active,null);
 });
 for(const stream of ['stdout','stderr'])test(`v4 ${provider}: bounded ${stream}, no partial artifact`,()=>{
  const h=harness();h.runHTML(provider);h.children[0][stream].emit('data',Buffer.alloc(10000001,120));assert.equal(h.job.job.state,'error');h.finish(html);failed(h,/10 Mo/);assert.equal(h.job.active,null);
 });
 for(const fault of ['spawnError','stdinError','storeError'])test(`v4 ${provider}: ${fault} never orphans running state`,()=>{
  const h=harness({[fault]:true});h.runHTML(provider);assert.equal(h.job.job.state,'error');if(h.children.length)h.finish(html);assert.equal(h.job.active,null);assert.equal(h.saves.length,0);assert.equal(h.artifacts.length,0);
 });
}

for(const [label,options,pattern] of [
 ['missing final file',{missingFile:true},/ENOENT/],['malformed final JSON',{fileText:'not JSON'},undefined],['truncated final JSON',{fileText:'{"html":'},undefined],
 ['no stdout fallback',{missingFile:true,out:JSON.stringify({type:'item.completed',item:{type:'agent_message',text:JSON.stringify(html)}})},/ENOENT/],
 ['quota after long diagnostics',{code:1,out:JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'a'.repeat(4000)}})+'\n'+JSON.stringify({type:'turn.failed',error:{message:'429 usage_limit exceeded'}})},/quota Codex/],
 ['error with successful exit',{out:'{"type":"error","message":"rate limit"}\n'},/quota Codex/],
 ['failed turn with successful exit',{out:'{"type":"turn.failed","error":{"message":"Please login"}}\n'},/compte dans Codex CLI/],
 ['error item',{out:'{"type":"item.completed","item":{"type":"error","message":"tool failed"}}\n'},/tool failed/],
 ['nonzero exit despite valid artifact',{code:1,stderr:'connection lost'},/connection lost/],['signal exit',{code:null,out:''},/interrompu/],
 ['invalid JSONL',{out:'garbled'},undefined]
])test('v4 Codex: '+label,()=>{const h=harness();h.runHTML('codex');h.finish(html,options);failed(h,pattern);assert.equal(h.job.active,null);assert.equal(h.fds.size,0)});
for(const settings of [{fileSize:10000001},{notFile:true},{readError:true}])test('v4 Codex: bounded final file '+JSON.stringify(settings),()=>{
 const h=harness(settings);h.runHTML('codex');h.finish(html);failed(h);assert.equal(h.fds.size,0);assert.equal(h.removed.length,1);
});
test('v4 Codex: growing final file is bounded even when initial stat is small',()=>{
 const h=harness({fileSize:10});h.runHTML('codex');h.finish(html,{fileText:'x'.repeat(10000001)});failed(h,/10 Mo/);assert.equal(h.fds.size,0);
});
test('v4 Codex: bounded read assembles short reads and fenced final JSON',async()=>{
 const h=harness({readChunk:7});h.runHTML('codex');h.finish(html,{fileText:'```json\n'+JSON.stringify(html)+'\n```'});await tick();assert.equal(h.job.job.state,'done');assert.equal(h.artifacts[0].value.html,html.html);
});
test('v4 Codex: private last-message path cannot reuse previous output',()=>{
 const h=harness();h.run({provider:'codex'});const first=h.calls[0].opts.cwd;h.finish();h.run({provider:'codex'});assert.notEqual(h.calls[1].opts.cwd,first);h.finish(undefined,{missingFile:true});assert.equal(h.job.job.state,'error');assert.equal(h.saves.length,1);
});
test('v4 notifications cannot orphan the process; immediate cancellation prevents spawn',()=>{
 const h=harness({notify:()=>{throw Error('UI observer failed')}});h.run({provider:'codex'});h.finish();assert.equal(h.job.job.state,'done');assert.equal(h.job.active,null);
 const cancel=harness({notify:(event,job)=>{if(event.job.state==='running')job.cancel()}});cancel.run({provider:'codex'});assert.equal(cancel.job.job.state,'cancelled');assert.equal(cancel.calls.length,0);assert.equal(cancel.job.active,null);
});

for(const provider of ['claude','codex'])test('hardware profile reaches '+provider+' in both creation modes',()=>{
 for(const mode of ['edit','html']){const h=harness();const hardwareContext={profile:{comfyBackend:'rocm',lowVram:true},rules:['No model supplied']};if(mode==='html')h.runHTML(provider,{hardwareContext});else h.run({provider,hardwareContext});assert.ok(h.children[0].prompt.includes('rocm'));assert.ok(h.children[0].prompt.includes('No model supplied'));h.finish(mode==='html'?html:undefined);}
});
