'use strict';

// Behavioural orchestration tests. Nothing launches Electron/FFmpeg, opens a
// socket, or writes production files: all imports are VM allowlisted fakes.
// Public contract: new Production(root, store, notify), render(id) -> job,
// cancel(), job and promise. A kill request does NOT imply a child close event.
// Browser pixels are deliberately constant; real rendering belongs to e2e.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const crypto=require('node:crypto'),{EventEmitter,once}=require('node:events');
const source=fs.readFileSync(path.join(__dirname,'..','production.cjs'),'utf8');
const clone=value=>structuredClone(value);
const flush=async()=>{for(let i=0;i<100;i++)await Promise.resolve()};
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}}
function observed(promise){const state={status:'pending'};promise.then(value=>Object.assign(state,{status:'fulfilled',value}),error=>Object.assign(state,{status:'rejected',error}));return state}

function harness(settings={}){
 const root=path.resolve('C:/production-qa/virtual'),id='11111111-1111-4111-8111-111111111111';
 const dir=path.join(root,'productions',id),manifest=path.join(dir,'manifest.json'),previousOutput=path.join(dir,'previous.mp4');
 const files=new Map(),directories=new Set(),operations=[],children=[],windows=[],servers=[],sessions=[],events=[],timers=new Map();
 let now=0,timerSequence=0,qualityCalls=0,reportCalls=0,frameCalls=0;
 const normalize=file=>path.resolve(file);
 function inside(file){const absolute=normalize(file),rel=path.relative(root,absolute);assert.ok(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep),'write outside fixture: '+absolute);return absolute}
 function put(file,content){file=inside(file);directories.add(path.dirname(file));files.set(file,Buffer.from(content));return file}
 function read(file){const bytes=files.get(normalize(file));if(!bytes)throw Object.assign(Error('ENOENT '+file),{code:'ENOENT'});return bytes}
 const stat=file=>{file=normalize(file);if(!files.has(file)&&!directories.has(file))throw Object.assign(Error('ENOENT '+file),{code:'ENOENT'});return {size:files.get(file)?.length||0,isFile:()=>files.has(file),isDirectory:()=>directories.has(file),isSymbolicLink:()=>false}};
 const fakeFs={
  mkdirSync(file){directories.add(inside(file))},
  existsSync(file){return files.has(normalize(file))||directories.has(normalize(file))},
  statSync:stat,lstatSync:stat,realpathSync:normalize,
  readFileSync(file,encoding){const bytes=read(file);return encoding?bytes.toString(encoding):Buffer.from(bytes)},
  writeFileSync(file,content){put(file,content);operations.push({type:'write',file:normalize(file)})},
  copyFileSync(from,to){put(to,read(from));operations.push({type:'copy',from:normalize(from),file:normalize(to)})},
  renameSync(from,to){put(to,read(from));files.delete(normalize(from));operations.push({type:'rename',from:normalize(from),file:normalize(to)})},
  unlinkSync(file){file=inside(file);operations.push({type:'unlink',file});files.delete(file)},
  rmSync(file){file=inside(file);operations.push({type:'remove',file});for(const key of files.keys())if(key===file||key.startsWith(file+path.sep))files.delete(key)},
  readdirSync(folder){return [...new Set([...files.keys(),...directories].filter(file=>path.dirname(file)===normalize(folder)).map(file=>path.basename(file)))]}
 };
 fakeFs.promises=Object.fromEntries(['mkdir','readFile','writeFile','copyFile','rename','unlink','rm','stat','lstat','realpath','readdir'].map(name=>[name,async(...args)=>fakeFs[name+'Sync'](...args)]));
 const guardedFs=new Proxy(fakeFs,{get(target,key){assert.ok(key in target,'Blocked fs method: '+String(key));return target[key]}});
 const setTimer=(fn,ms)=>{const id=++timerSequence;timers.set(id,{fn,at:now+ms});return {id,unref(){return this}}};
 const clearTimer=token=>timers.delete(token?.id??token);
 async function advance(ms){const target=now+ms;let steps=0;await flush();for(;;){const entry=[...timers].filter(([,t])=>t.at<=target).sort((a,b)=>a[1].at-b[1].at)[0];if(!entry)break;assert.ok(++steps<1000,'virtual timer loop');now=entry[1].at;timers.delete(entry[0]);entry[1].fn();await flush()}now=target;await flush()}
 function screenshotPng(width,height){
  // Only header validation and byte comparisons are exercised here. FFmpeg is
  // mocked; actual PNG decoding/pixels remain the responsibility of e2e.
  const payload=Buffer.from(settings.stateful?'frame-'+frameCalls:'constant frame'),png=Buffer.alloc(33+payload.length);
  Buffer.from('89504e470d0a1a0a','hex').copy(png);png.writeUInt32BE(13,8);png.write('IHDR',12,'ascii');
  png.writeUInt32BE(settings.pngWidth??width,16);png.writeUInt32BE(settings.pngHeight??height,20);png[24]=8;png[25]=6;payload.copy(png,33);
  if(settings.pngBadSignatureAt!==undefined)png[settings.pngBadSignatureAt]^=255;
  if(settings.pngBadIHDR)png.write('IDAT',12,'ascii');
  return settings.pngTruncated?png.subarray(0,20):png;
 }
 class FakeWindow{
  constructor(options){this.options={...options,webPreferences:{...options.webPreferences}};this.destroyed=false;this.index=windows.length;this.renderedFrame=0;this.debuggerAttached=false;
   operations.push({type:'window-create',window:this.index});this.webContents={
   setWindowOpenHandler:fn=>{this.openHandler=fn},on(){},
   debugger:{
    attach:version=>{
     assert.equal(this.url,'about:blank','renderer initialization must finish before debugger attachment');
     operations.push({type:'debugger-attach',window:this.index,version});
     if(settings.cdpAttachError)throw Error('CDP attach failed');
     assert.equal(version,'1.3');this.debuggerAttached=true;
    },
    sendCommand:async(method,params)=>{
     assert.ok(!this.destroyed&&this.debuggerAttached,'CDP requires a live attached window');
     operations.push({type:'cdp-command',window:this.index,method,params:clone(params),frame:this.renderedFrame});
     assert.equal(method,'Emulation.setDeviceMetricsOverride','CDP is reserved for viewport metrics');
     assert.equal(this.url,'about:blank');
     if(settings.metricsGate)await settings.metricsGate.promise;
     if(settings.cdpMetricsError)throw Error('CDP metrics failed');
     this.metrics=clone(params);operations.push({type:'metrics-ready',window:this.index});return {};
    }
   },
   executeJavaScript:async script=>{
    if(this.destroyed)throw Error('window destroyed');
    if(script.includes('window.__ready')){this.ready=true;operations.push({type:'page-ready',window:this.index});return true;}
    if(script.includes('getBoundingClientRect'))return {frame:0,hero:{x:0,y:0,width:2,height:2},source:'DOM',texts:[]};
    frameCalls++;
    if(settings.frameError&&children.at(-1)?.writes.length)throw Error('frame failed');
    if(settings.frameGate)await settings.frameGate.promise;
    this.renderedFrame=frameCalls;operations.push({type:'frame-ready',window:this.index,frame:frameCalls});return undefined;
   },
   capturePage:async rect=>{
    assert.ok(!this.destroyed&&this.url?.endsWith('/film.html')&&this.ready&&this.renderedFrame,'native capture requires a completed renderAt on the ready film');
    operations.push({type:'capture',window:this.index,rect:clone(rect),frame:this.renderedFrame});
    if(settings.captureGate)await settings.captureGate.promise;
    if(settings.captureError||(settings.captureErrorAfterWrite&&children.at(-1)?.writes.length))throw Error('Native capture failed');
    const png=screenshotPng(rect.width,rect.height);
    return {getSize:()=>({width:rect.width,height:rect.height}),toPNG:()=>Buffer.from(png)};
   }
  };windows.push(this)}
  setContentSize(width,height){operations.push({type:'content-size',window:this.index,width,height});this.contentSize={width,height}}
  async loadURL(url){
   operations.push({type:'load-start',window:this.index,url});
   assert.ok(this.contentSize,'native content size must be set before navigation');
   if(url==='about:blank'){if(settings.blankGate)await settings.blankGate.promise;}
   else assert.ok(this.metrics,'device metrics must finish before film navigation');
   this.url=url;operations.push({type:'load-ready',window:this.index,url});
  }
  isDestroyed(){return this.destroyed}
  destroy(){this.destroyed=true;this.debuggerAttached=false;operations.push({type:'window-destroy',window:this.index})}
 }
 function spawn(binary,args,options){
  assert.equal(binary,'fixture-ffmpeg');assert.notEqual(options.shell,true);
  const child=new EventEmitter();child.pid=100+children.length;child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdin=new EventEmitter();child.args=clone(args);child.writes=[];child.kills=[];child.closed=false;child.ended=false;
  child.close=code=>{if(child.closed)return;child.closed=true;child.emit('close',code)};
  child.stdin.write=bytes=>{child.writes.push(Buffer.from(bytes));return !settings.blockWrites};
  child.stdin.end=()=>{child.ended=true;put(args.at(-1),'NEW ENCODED VIDEO '+children.length);if(settings.closeOnEnd!==false)queueMicrotask(()=>child.close(0))};
  child.stdin.destroy=()=>{child.stdin.destroyed=true};
  child.kill=signal=>{child.kills.push(signal||'SIGTERM');if(settings.closeOnKill)queueMicrotask(()=>child.close(1));return settings.killResult??false};
  children.push(child);return child;
 }
 const quality={
  async analyze(input,folder,options){qualityCalls++;operations.push({type:'analyze',file:normalize(input)});assert.ok(files.has(normalize(input)),'analyzer needs a completed encoded file');await settings.qualityGate?.promise;if(settings.qualityError)throw Error('quality failed');return {source:input,status:'review',checks:{},video:{frameCount:3}}},
  async writeReport(report,folder){reportCalls++;operations.push({type:'report-start',file:normalize(folder)});await settings.reportGate?.promise;if(settings.reportError)throw Error('report failed');put(path.join(folder,'report.json'),JSON.stringify(report));put(path.join(folder,'report.html'),'<html>report</html>');operations.push({type:'report-done',file:normalize(folder)})}
 };
 const imports={
  './creative.cjs':require('../creative.cjs'),'node:fs':guardedFs,'node:path':path,'node:crypto':crypto,'node:events':{once},'node:child_process':{spawn},
  'node:http':{createServer(){const server=new EventEmitter();Object.assign(server,{listen(_port,host,ready){assert.equal(host,'127.0.0.1');queueMicrotask(ready)},address:()=>({port:12345}),closeAllConnections(){this.connectionsClosed=true},close(){this.closed=true}});servers.push(server);return server}},
  electron:{BrowserWindow:FakeWindow,session:{fromPartition(){const session={setPermissionRequestHandler(){},on(){},webRequest:{onBeforeRequest(fn){session.filter=fn}}};sessions.push(session);return session}}},
  './media.cjs':{FF:()=> 'fixture-ffmpeg',async run(){throw Error('Unexpected mux in silent fixture')}},
  './timing.cjs':{},'./quality.cjs':quality,
  './core.cjs':{atomic(file,value){fakeFs.writeFileSync(file,JSON.stringify(value));operations.push({type:'commit',file:normalize(file)})}}
 };
 const module={exports:{}};
 vm.runInNewContext(source,{module,Buffer,URL,AbortController,structuredClone,__dirname:root,setTimeout:setTimer,clearTimeout:clearTimer,
  require(name){assert.ok(Object.hasOwn(imports,name),'Blocked import: '+name);return imports[name]}},{timeout:1000});
 const production=new module.exports.Production(root,{file(){throw Error('Unexpected media access')}},event=>events.push(clone(event)));
 directories.add(dir);
 put(previousOutput,'PREVIOUS VALID VIDEO');
 const original={id,name:'Fixture film',createdAt:'2026-01-01T00:00:00Z',revision:7,media:[],timing:{frames:3,fps:24,duration:3/24,width:settings.width??2,height:settings.height??2,heroMinWidth:0,loop:false},score:[],state:'rendered',output:previousOutput};
 put(manifest,JSON.stringify(original));put(path.join(dir,'film.html'),'<html></html>');put(path.join(dir,'timing.json'),JSON.stringify(original.timing));
 const snapshot=()=>clone(JSON.parse(read(manifest)));
 return {production,id,dir,settings,files,operations,children,windows,servers,sessions,events,timers,advance,flush,previousOutput,original,snapshot,
  get qualityCalls(){return qualityCalls},get reportCalls(){return reportCalls},
  start(){production.render(id);return observed(production.promise)},
  preserved(){assert.deepEqual(snapshot(),original);assert.equal(read(previousOutput).toString(),'PREVIOUS VALID VIDEO')},
  finalCopies(){return operations.filter(op=>['copy','rename'].includes(op.type)&&op.file.endsWith('.mp4')&&!op.file.includes('.partial'))}
 };
}

test('production VM: completion waits for quality and report, then publishes a unique output',async()=>{
 const qualityGate=deferred(),reportGate=deferred(),h=harness({qualityGate,reportGate});const run=h.start();await flush();
 assert.equal(h.qualityCalls,1);assert.equal(run.status,'pending');assert.equal(h.production.job.state,'running');h.preserved();assert.equal(h.finalCopies().length,0);assert.throws(()=>h.production.render(h.id),/cours/);
 qualityGate.resolve();await flush();assert.equal(h.reportCalls,1);assert.equal(run.status,'pending');h.preserved();assert.equal(h.finalCopies().length,0);
 reportGate.resolve();await flush();assert.equal(run.status,'fulfilled');assert.equal(h.production.job.state,'done');assert.equal(h.production.job.progress,100);
 const first=h.snapshot().output;assert.notEqual(first,h.previousOutput);assert.ok(h.files.has(first));assert.equal(h.files.get(h.previousOutput).toString(),'PREVIOUS VALID VIDEO');
 const publish=h.operations.findIndex(op=>op.type==='copy'&&op.file===first),report=h.operations.findIndex(op=>op.type==='report-done');assert.ok(publish>report);
 const second=h.start();await flush();assert.equal(second.status,'fulfilled');assert.equal(h.production.job.state,'done');assert.notEqual(h.snapshot().output,first);assert.ok(h.files.has(first));
 assert.notEqual(h.children[0].args.at(-1),h.children[1].args.at(-1),'per-run partials must not be shared');
 assert.ok(h.windows.every(win=>win.destroyed));assert.ok(h.servers.every(server=>server.closed));
});

for(const phase of ['quality','report'])test('production VM: '+phase+' failure preserves the previous movie and manifest',async()=>{
 const h=harness({[phase+'Error']:true}),run=h.start();await flush();assert.equal(run.status,'fulfilled');assert.equal(h.production.job.state,'error');assert.match(h.production.job.error,/failed/);h.preserved();assert.equal(h.finalCopies().length,0);
});

test('production VM: cancellation during quality cannot publish a late successful result',async()=>{
 const qualityGate=deferred(),h=harness({qualityGate}),run=h.start();await flush();assert.equal(h.qualityCalls,1);h.production.cancel();qualityGate.resolve();await flush();
 assert.equal(run.status,'fulfilled');assert.equal(h.production.job.state,'cancelled');h.preserved();assert.equal(h.finalCopies().length,0);
});

test('production VM: cancellation kills a child blocked on drain without faking its close',async()=>{
 const h=harness({blockWrites:true}),run=h.start();await flush();const child=h.children[0];assert.equal(child.writes.length,1);assert.equal(child.closed,false);
 h.production.cancel();await flush();assert.ok(child.kills.length>0,'cancel must request child termination without a drain event');assert.equal(h.windows[0].destroyed,true);assert.throws(()=>h.production.render(h.id),/cours/);
 await h.advance(35000);assert.equal(run.status,'fulfilled','cancelled drain must settle within the 30s wait + 5s cleanup bound');assert.equal(h.production.job.state,'cancelled');assert.equal(h.production.job.stopping,true);h.preserved();
 assert.throws(()=>h.production.render(h.id),/cours/,'terminal job must still own its unclosed child');
 child.close(1);await flush();assert.equal(h.production.job.stopping,false);h.settings.blockWrites=false;const next=h.start();await flush();assert.equal(next.status,'fulfilled');assert.equal(h.production.job.state,'done');
});

test('production VM: a hung drain times out even without cancellation and retains the process lock',async()=>{
 const h=harness({blockWrites:true}),run=h.start();await flush();await h.advance(35000);
 assert.equal(run.status,'fulfilled','silent drain needs a finite watchdog');assert.equal(h.production.job.state,'error');assert.ok(h.children[0].kills.length);assert.equal(h.production.job.stopping,true);assert.throws(()=>h.production.render(h.id),/cours/);h.preserved();
 h.children[0].close(1);await flush();assert.equal(h.production.job.stopping,false);
});

test('production VM: cancellation also bounds the final FFmpeg wait after stdin ends',async()=>{
 const h=harness({closeOnEnd:false}),run=h.start();await flush();const child=h.children[0];assert.equal(child.ended,true);assert.equal(child.closed,false);
 h.production.cancel();await flush();assert.ok(child.kills.length>0);await h.advance(35000);
 try{assert.equal(run.status,'fulfilled','final encoder wait must not remain pending forever after cancellation');assert.equal(h.production.job.state,'cancelled');h.preserved();assert.throws(()=>h.production.render(h.id),/cours/)}
 finally{child.close(1);await flush()}
});

test('production VM: a silent encoder has a deadline after stdin ends even without cancel',async()=>{
 const h=harness({closeOnEnd:false}),run=h.start();await flush();assert.equal(h.children[0].ended,true);await h.advance(35000);
 try{assert.equal(run.status,'fulfilled','final encoder completion needs a finite deadline');assert.equal(h.production.job.state,'error');h.preserved()}
 finally{h.children[0].close(1);await flush()}
});

test('production VM: failed-frame cleanup blocks restarts until actual close; late events cannot touch the next run',async()=>{
 const qualityGate=deferred(),h=harness({frameError:true,qualityGate}),first=h.start();await flush();const child=h.children[0];assert.equal(child.writes.length,1);assert.equal(h.production.job.state,'error');assert.equal(first.status,'pending');
 assert.throws(()=>h.production.render(h.id),/cours/,'do not restart while cleanup is waiting');await h.advance(5000);assert.equal(first.status,'fulfilled');assert.equal(h.production.job.stopping,true);assert.throws(()=>h.production.render(h.id),/cours/);h.preserved();
 child.close(1);await flush();h.settings.frameError=false;const second=h.start();await flush();const newId=h.production.job.id,partial=h.children[1].args.at(-1),operationCount=h.operations.length;
 assert.equal(second.status,'pending');assert.ok(h.files.has(partial));assert.notEqual(child.args.at(-1),partial);
 child.emit('close',1);child.emit('error',Error('late old process error'));await flush();
 assert.equal(h.production.job.id,newId);assert.equal(h.production.job.state,'running');assert.ok(h.files.has(partial));assert.equal(h.operations.length,operationCount,'old events must not clean the new run');
 qualityGate.resolve();await flush();assert.equal(second.status,'fulfilled');assert.equal(h.production.job.state,'done');
});

test('production VM: a failed seek never starts FFmpeg or publishes a movie',async()=>{
 const h=harness({stateful:true}),run=h.start();await flush();assert.equal(run.status,'fulfilled');assert.equal(h.production.job.state,'error');assert.match(h.production.job.error,/seek/);assert.equal(h.children.length,0);assert.equal(h.qualityCalls,0);h.preserved();
});

for(const [width,height] of [[2,2],[1280,720],[1920,1080],[3840,2160],[2160,3840]])test(`production VM: hybrid viewport ${width}x${height} uses native rectangular capture`,async()=>{
 const h=harness({width,height}),run=h.start();await flush();
 assert.equal(run.status,'fulfilled');assert.equal(h.production.job.state,'done',h.production.job.error);
 const position=predicate=>h.operations.findIndex(predicate);
 const sized=position(op=>op.type==='content-size'),blankStart=position(op=>op.type==='load-start'&&op.url==='about:blank');
 const blank=position(op=>op.type==='load-ready'&&op.url==='about:blank'),attach=position(op=>op.type==='debugger-attach');
 const metrics=position(op=>op.type==='metrics-ready'),film=position(op=>op.type==='load-start'&&op.url.endsWith('/film.html'));
 assert.ok(sized>=0&&blankStart>sized&&blank>blankStart&&attach>blank&&metrics>attach&&film>metrics,'content size -> blank -> attach -> metrics -> film');
 assert.deepEqual(h.windows[0].contentSize,{width,height});
 assert.equal(h.windows[0].options.enableLargerThanScreen,true);
 assert.equal(h.windows[0].options.maxWidth,width+100);assert.equal(h.windows[0].options.maxHeight,height+100);
 assert.deepEqual(clone(h.windows[0].options.webPreferences.offscreen),{deviceScaleFactor:1});
 assert.equal(h.operations[attach].version,'1.3');
 assert.deepEqual(h.windows[0].metrics,{width,height,deviceScaleFactor:1,mobile:false,scale:1,screenWidth:width,screenHeight:height});
 const commands=h.operations.filter(op=>op.type==='cdp-command');
 assert.equal(commands.length,1);assert.equal(commands[0].method,'Emulation.setDeviceMetricsOverride');
 let frame=0,captures=0,ready=false;
 for(const op of h.operations){
  if(op.type==='page-ready')ready=true;
  if(op.type==='frame-ready')frame=op.frame;
  if(op.type==='capture'){
   assert.ok(ready,'every capture follows readiness');
   assert.ok(frame>0);assert.equal(op.frame,frame,'native capture follows completed renderAt');captures++;
   assert.deepEqual(op.rect,{x:0,y:0,width,height});
  }
 }
 assert.equal(captures,h.operations.filter(op=>op.type==='frame-ready').length);assert.ok(captures>0);
 for(const bytes of h.children[0].writes){assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(bytes.toString('ascii',12,16),'IHDR');assert.equal(bytes.readUInt32BE(16),width);assert.equal(bytes.readUInt32BE(20),height);}
 assert.equal(h.windows[0].destroyed,true);assert.equal(h.windows[0].debuggerAttached,false);
});

test('production VM: blank initialization and device metrics are both awaited',async()=>{
 const blankGate=deferred(),metricsGate=deferred(),h=harness({blankGate,metricsGate}),run=h.start();await flush();
 assert.equal(run.status,'pending');assert.equal(h.windows.length,1);
 assert.equal(h.operations.filter(op=>op.type==='debugger-attach').length,0);
 blankGate.resolve();await flush();assert.equal(run.status,'pending');
 assert.equal(h.operations.filter(op=>op.type==='debugger-attach').length,1);
 assert.equal(h.operations.filter(op=>op.type==='load-start'&&op.url.endsWith('/film.html')).length,0);
 metricsGate.resolve();await flush();assert.equal(run.status,'fulfilled');assert.equal(h.production.job.state,'done');
});

test('production VM: native capture waits for renderAt without any preliminary screenshot',async()=>{
 const frameGate=deferred(),h=harness({frameGate}),run=h.start();await flush();
 assert.equal(run.status,'pending');assert.equal(h.windows[0].ready,true);
 assert.equal(h.operations.filter(op=>op.type==='frame-ready').length,0);
 assert.equal(h.operations.filter(op=>op.type==='capture').length,0);assert.equal(h.children.length,0);
 frameGate.resolve();await flush();assert.equal(run.status,'fulfilled');assert.equal(h.production.job.state,'done',h.production.job.error);
 assert.equal(h.production.job.report.seek.match,true);
});

for(const [label,settings] of [
 ['wrong width',{pngWidth:3}],['wrong height',{pngHeight:3}],
 ['signature byte 0',{pngBadSignatureAt:0}],['signature byte 4',{pngBadSignatureAt:4}],['signature byte 7',{pngBadSignatureAt:7}],
 ['wrong IHDR type',{pngBadIHDR:true}],['truncated header',{pngTruncated:true}]
])test('production VM: rejects PNG '+label+' before encoding or publication',async()=>{
 const h=harness(settings),run=h.start();await flush();
 assert.equal(run.status,'fulfilled');assert.equal(h.production.job.state,'error');assert.match(h.production.job.error,/PNG|dimensions/i);
 assert.equal(h.children.length,0);assert.equal(h.qualityCalls,0);assert.equal(h.reportCalls,0);assert.equal(h.finalCopies().length,0);h.preserved();
 assert.equal(h.windows[0].destroyed,true);assert.equal(h.windows[0].debuggerAttached,false);assert.equal(h.servers[0].closed,true);
});

for(const phase of ['Attach','Metrics'])test('production VM: CDP '+phase+' error preserves the previous movie',async()=>{
 const h=harness({['cdp'+phase+'Error']:true}),run=h.start();await flush();
 assert.equal(run.status,'fulfilled');assert.equal(h.production.job.state,'error');assert.match(h.production.job.error,/CDP .* failed/);
 assert.equal(h.children.length,0);assert.equal(h.qualityCalls,0);assert.equal(h.finalCopies().length,0);h.preserved();
 assert.equal(h.windows[0].destroyed,true);assert.equal(h.windows[0].debuggerAttached,false);assert.equal(h.production.active,false);
});

test('production VM: native capture error before encoding preserves the previous movie',async()=>{
 const h=harness({captureError:true}),run=h.start();await flush();
 assert.equal(run.status,'fulfilled');assert.equal(h.production.job.state,'error');assert.match(h.production.job.error,/Native capture failed/);
 assert.equal(h.children.length,0);assert.equal(h.qualityCalls,0);assert.equal(h.finalCopies().length,0);h.preserved();
 assert.equal(h.windows[0].destroyed,true);assert.equal(h.windows[0].debuggerAttached,false);assert.equal(h.production.active,false);
});

test('production VM: native capture error after encoding starts kills the child without publication',async()=>{
 const h=harness({captureErrorAfterWrite:true,closeOnKill:true}),run=h.start();await flush();
 assert.equal(run.status,'fulfilled');assert.equal(h.production.job.state,'error');assert.match(h.production.job.error,/Native capture failed/);
 assert.equal(h.children[0].writes.length,1);assert.ok(h.children[0].kills.length);assert.equal(h.children[0].closed,true);
 assert.equal(h.qualityCalls,0);assert.equal(h.finalCopies().length,0);h.preserved();assert.equal(h.windows[0].destroyed,true);
});

for(const phase of ['blank','metrics','capture'])test('production VM: hung '+phase+' operation is bounded and cannot publish a late result',async()=>{
 const gate=deferred(),h=harness({[phase+'Gate']:gate}),run=h.start();await flush();assert.equal(run.status,'pending');
 await h.advance(20000);assert.equal(run.status,'fulfilled');assert.equal(h.production.job.state,'error');assert.match(h.production.job.error,/répond pas/);
 assert.equal(h.windows[0].destroyed,true);assert.equal(h.production.active,false);h.preserved();
 gate.resolve();await flush();assert.equal(h.production.job.state,'error');assert.equal(h.children.length,0);assert.equal(h.finalCopies().length,0);h.preserved();
});
