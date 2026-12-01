'use strict';

// Test public timing behaviour without synthesizing an expensive score, creating
// a real Worker or writing a WAV. The numeric contract is explicit: <=4096 notes
// AND <=48,000,000 note samples at 48 kHz. synthesize takes {signal} as arg 4.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {EventEmitter}=require('node:events');
const source=fs.readFileSync(path.join(__dirname,'..','timing.cjs'),'utf8');
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve()};
const clone=value=>structuredClone(value);
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject}}
function observe(promise){const state={status:'pending'};promise.then(value=>Object.assign(state,{status:'fulfilled',value}),error=>Object.assign(state,{status:'rejected',error}));return state}
function harness(settings={}){
 const workers=[],writes=[],imports=[];
 class Worker extends EventEmitter{
  constructor(file,options){super();if(settings.spawnError)throw Error('worker spawn failed');this.file=file;this.options=clone(options);this.termination=deferred();this.terminateCalls=0;workers.push(this)}
  terminate(){this.terminateCalls++;return this.termination.promise}
 }
 const allowed={
  './core.cjs':{validate:p=>clone(p)},'node:path':path,'node:worker_threads':{Worker},
  'node:fs/promises':{async writeFile(file,bytes){if(settings.writeError)throw Error('WAV write failed');writes.push({file,bytes:Buffer.from(bytes)})}}
 };
 const module={exports:{}};
 vm.runInNewContext(source,{module,Buffer,AbortController,__dirname:path.resolve('C:/timing-qa/virtual'),
  // Old inline synthesis must fail immediately rather than execute billions of
  // operations if a future regression accidentally removes the cost guard.
  Float32Array:class{constructor(){throw Error('Unexpected synchronous synthesis allocation')}},
  require(name){assert.ok(Object.hasOwn(allowed,name),'Blocked import: '+name);imports.push(name);return allowed[name]}},{timeout:1000});
 return {T:module.exports,workers,writes,imports};
}
const project={fps:60,resolution:720,format:'16:9',scenes:[{id:'one',duration:1}]};
const timing={fps:60,frames:10800,duration:180,soundOffsetFrames:0};
const note={midi:60,frame:0,durationFrames:1,gain:0.5};
const output=path.resolve('C:/timing-qa/virtual/score.wav');
// 5*180 s + 100 s = exactly 1000 cumulative seconds / 48,000,000 samples.
const budgetScore=()=>[...Array.from({length:5},()=>({...note,durationFrames:10800})),{...note,durationFrames:6000}];
function transferBytes(){return Uint8Array.from([82,73,70,70,0,1,2,3]).buffer}

test('timing safety: 4096 short notes are accepted, 4097 are rejected',()=>{
 const {T}=harness(),notes=Array.from({length:4096},()=>({...note})),before=clone(notes);
 assert.equal(T.score(notes,timing).length,4096);assert.deepEqual(notes,before);assert.throws(()=>T.score([...notes,note],timing),/Partition|4096/i);
});

test('timing safety: exact sample budget accepted, one additional frame rejected',()=>{
 const {T}=harness(),notes=budgetScore();assert.equal(T.score(notes,timing).length,6);
 notes.at(-1).durationFrames++;assert.throws(()=>T.score(notes,timing),/dense|1000|48000000|limite/i);
});

test('timing safety: individually valid notes cannot bypass the cumulative budget',()=>{
 const {T}=harness();const dense=Array.from({length:4096},()=>({...note,durationFrames:timing.frames}));
 assert.throws(()=>T.score(dense,timing),/dense|1000|48000000|limite/i);
});

for(const [label,notes] of [
 ['note count',Array.from({length:4097},()=>({...note}))],
 ['sample budget',[...budgetScore(),note]],
 ['worst accepted duration',Array.from({length:4096},()=>({...note,durationFrames:10800}))]
])test('timing safety: synthesize rejects '+label+' before starting a worker or allocating audio',async()=>{
 const h=harness();await assert.rejects(h.T.synthesize(notes,timing,output),/Partition|dense|1000|limite/i);assert.equal(h.workers.length,0);assert.equal(h.writes.length,0);
});

test('timing safety: one-second 181 BPM film never emits the rounded end frame',()=>{
 const {T}=harness(),clock=T.make({...project,fps:24},{seconds:1,bpm:181},true);
 assert.equal(clock.frames,24);assert.deepEqual(clone(clock.beats.map(beat=>beat.frame)),[0,8,16]);
});

test('timing safety: beats remain ordered and inside the film for supported fps and boundary tempos',()=>{
 const {T}=harness();
 for(const fps of [24,25,30,50,60])for(const bpm of [20,119,120,121,181,399,400])for(const seconds of [.5,1,1.5,8,180]){
  const clock=T.make({...project,fps},{seconds,bpm},true);let previous=-1;
  for(const beat of clock.beats){assert.ok(Number.isInteger(beat.frame)&&beat.frame>=0&&beat.frame<clock.frames,`${fps} fps / ${bpm} BPM / ${seconds}s: frame ${beat.frame} outside ${clock.frames}`);assert.ok(beat.frame>previous);previous=beat.frame}
 }
});

for(const change of [{midi:-1},{midi:128},{frame:-1},{frame:10800},{durationFrames:0},{durationFrames:10801},{gain:NaN},{gain:Infinity}])
 test('timing safety: malformed note rejected before any worker '+JSON.stringify(change),async()=>{
  const h=harness();await assert.rejects(h.T.synthesize([{...note,...change}],timing,output),/Note|Partition/i);assert.equal(h.workers.length,0);assert.equal(h.writes.length,0);
 });

for(const change of [{duration:181},{duration:0},{duration:Infinity},{fps:0},{fps:NaN}])
 test('timing safety: malformed synthesis clock is rejected '+JSON.stringify(change),async()=>{
  const h=harness();await assert.rejects(h.T.synthesize([], {...timing,...change},output),/Horloge|clock|invalide/i);assert.equal(h.workers.length,0);assert.equal(h.writes.length,0);
 });

test('timing safety: an already-aborted signal starts no worker and writes no file',async()=>{
 const h=harness(),controller=new AbortController();controller.abort();await assert.rejects(h.T.synthesize([note],timing,output,{signal:controller.signal}),/annul|abort/i);assert.equal(h.workers.length,0);assert.equal(h.writes.length,0);
});

test('timing safety: asynchronous worker output is the only WAV data written',async()=>{
 const h=harness(),controller=new AbortController(),pending=h.T.synthesize([note],timing,output,{signal:controller.signal}),state=observe(pending);await flush();
 assert.equal(h.workers.length,1);assert.equal(state.status,'pending');assert.equal(h.writes.length,0);
 const worker=h.workers[0];assert.deepEqual(worker.options.workerData.notes,[note]);assert.deepEqual(worker.options.workerData.timing,timing);
 worker.emit('message',transferBytes());worker.emit('exit',0);assert.equal(await pending,output);assert.equal(h.writes.length,1);assert.deepEqual(h.writes[0].bytes,Buffer.from(transferBytes()));assert.equal(controller.signal.aborted,false);
 controller.abort();assert.equal(worker.terminateCalls,0,'settled worker must no longer receive cancellation');
});

test('timing safety: cancellation waits for worker termination and never writes WAV',async()=>{
 const h=harness(),controller=new AbortController(),pending=h.T.synthesize([note],timing,output,{signal:controller.signal}),state=observe(pending);await flush();
 const worker=h.workers[0];controller.abort();await flush();assert.equal(worker.terminateCalls,1);assert.equal(state.status,'pending');assert.equal(h.writes.length,0);
 worker.termination.resolve(1);await assert.rejects(pending,/annul|abort/i);assert.equal(h.writes.length,0);
});

test('timing safety: a late worker message during cancellation cannot release the task before termination',async()=>{
 const h=harness(),controller=new AbortController(),pending=h.T.synthesize([note],timing,output,{signal:controller.signal}),state=observe(pending);await flush();
 const worker=h.workers[0];controller.abort();worker.emit('message',transferBytes());await flush();
 try{assert.equal(state.status,'pending','late message must not bypass the pending terminate operation');assert.equal(h.writes.length,0)}
 finally{worker.termination.resolve(1);await pending.catch(()=>{})}
});

for(const event of ['error','exit'])test('timing safety: worker '+event+' without a message cannot produce a WAV',async()=>{
 const h=harness(),pending=h.T.synthesize([note],timing,output),state=observe(pending);await flush();
 h.workers[0].emit(event,event==='error'?Error('worker failed'):1);await flush();assert.equal(state.status,'rejected');assert.match(state.error.message,/worker failed|interrompue/i);assert.equal(h.writes.length,0);
});

test('timing safety: synchronous worker spawn failure and WAV write failure propagate',async()=>{
 const spawn=harness({spawnError:true});await assert.rejects(spawn.T.synthesize([note],timing,output),/worker spawn failed/);assert.equal(spawn.writes.length,0);
 const write=harness({writeError:true}),pending=write.T.synthesize([note],timing,output),state=observe(pending);await flush();write.workers[0].emit('message',transferBytes());await flush();assert.equal(state.status,'rejected');assert.match(state.error.message,/WAV write failed/);
});
