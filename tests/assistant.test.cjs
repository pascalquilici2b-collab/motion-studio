'use strict';

// Fail-closed VM imports: no real child_process, Electron, network, account,
// environment, executable discovery or assistant filesystem access is exposed.
// main/UI are inspected as text; only the launch handler runs with VM stubs.
// Neither module is imported or booted.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const crypto=require('node:crypto');
const {StringDecoder}=require('node:string_decoder');
const {EventEmitter}=require('node:events');
const base=path.resolve(__dirname,'..');
const assistantSource=fs.readFileSync(path.join(base,'assistant.cjs'),'utf8');
const coreSource=fs.readFileSync(path.join(base,'core.cjs'),'utf8');
const mainSource=fs.readFileSync(path.join(base,'main.cjs'),'utf8');
const uiSource=fs.readFileSync(path.join(base,'ui/app.js'),'utf8');
const VIDEO='a'.repeat(64),OTHER='b'.repeat(64);
const clone=value=>structuredClone(value);

function closedImports(imports){return name=>{
  if(!Object.hasOwn(imports,name))throw Error('QA blocked unexpected import: '+name);
  return imports[name];
}}
function load(source,filename,imports,globals={}){
  const module={exports:{}};
  vm.runInNewContext(source,{module,exports:module.exports,require:closedImports(imports),
    structuredClone,Buffer,...globals},{filename,timeout:1000});
  return module.exports;
}
const blockedFs=new Proxy({}, {get(_target,key){throw Error('QA blocked core filesystem access: '+String(key))}});
const core=load(coreSource,'core.cjs (validation dependency)',{'node:fs':blockedFs,'node:crypto':crypto,'./creative.cjs':require('../creative.cjs')});

function harness(options={}){
  const env={USERPROFILE:path.resolve('C:/motion-qa/fake-user'),QA_TEST:'no-account'};
  const local=path.join(env.USERPROFILE,'.local','bin','claude.exe');
  const fallback=path.resolve('C:/motion-qa/fake-bin/claude.exe');
  const calls=[],discoveries=[],events=[],saves=[],trace=[],children=[],dirs=[],timers=new Map();
  let timerId=0,now=0;
  function setTimer(fn,ms,...args){const id=++timerId;timers.set(id,{fn:()=>fn(...args),at:now+Number(ms)});return {id,unref(){}}}
  function clearTimer(token){timers.delete(token?.id??token)}
  function advance(ms){now+=ms;let steps=0;for(;;){const due=[...timers].find(([,x])=>x.at<=now);if(!due)break;
    assert.ok(++steps<100,'timer loop');timers.delete(due[0]);due[1].fn()}}
  function makeChild(){
    const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdin=new EventEmitter();
    child.stdin.end=value=>{if(options.stdinThrow)throw Error('stdin write failed');child.prompt=value};
    child.kills=[];child.kill=signal=>{child.kills.push(signal||'SIGTERM');if(options.killThrows)throw Error('kill failed');return options.killResult??true};
    children.push(child);return child;
  }
  const fakeFs={existsSync(file){return options.absent?false:options.useFallback?file===fallback:file===local},
    mkdirSync(file){dirs.push(file);if(options.mkdirThrow)throw Error('mkdir failed')}};
  const fakeProcesses={
    spawnSync(binary,args,opts){
      assert.equal(binary,'where.exe');assert.deepEqual(clone(args),['claude.exe']);assert.notEqual(opts.shell,true);
      discoveries.push({binary,args:clone(args),opts:clone(opts)});
      return options.absent?{status:1,stdout:''}:{status:0,stdout:fallback+'\r\nC:\\ignored.exe\r\n'};
    },
    spawn(binary,args,opts){
      calls.push({binary,args:clone(args),opts:clone(opts)});
      if(options.spawnThrow)throw Error('spawn failed synchronously');
      return makeChild();
    }
  };
  const validators={validate(value){trace.push('validate');return core.validate(value)},
    validateMedia(value,store){trace.push('validateMedia');return core.validateMedia(value,store)}};
  const api=load(assistantSource,'assistant.cjs (isolated)',{
    'node:fs':fakeFs,'node:path':path,'node:crypto':crypto,'./creative.cjs':require('../creative.cjs'),
    'node:child_process':fakeProcesses,'./core.cjs':validators,'node:string_decoder':{StringDecoder}
  },{process:{env},AbortController,setTimeout:setTimer,clearTimeout:clearTimer});
  const asset={id:VIDEO,name:'clip.mp4',kind:'video',duration:12,width:1920,height:1080,audio:'audio.wav',thumbnail:'thumb.png'};
  // Normalize the VM object's prototypes before host-side strict comparisons.
  const project=clone(core.validate({...core.initial(),revision:7,brief:'Un montage simple ; & $(do-not-run)',
    modules:['quality','custom-local'],moduleOverrides:{sound:false,'custom-local':true},media:[VIDEO]}));
  let live=clone(project);
  const store={root:path.resolve('C:/motion-qa/virtual/media'),get(id){
    if(options.storeThrow||id!==VIDEO)throw Error('Unknown media '+id);return clone(asset)
  },file(id,kind){assert.equal(id,VIDEO);assert.equal(kind,'thumb');return path.join(this.root,id,'thumb.png')}};
  const skills=[{id:'custom-local',name:'Local',file:path.resolve('C:/motion-qa/virtual/skills/SKILL.md')}];
  const roots=[path.resolve('C:/motion-qa/virtual/plugin'),path.resolve('C:/motion-qa/virtual/extensions')];
  function save(value,expected){
    trace.push('save');saves.push({value:clone(value),expected});
    if(expected!==live.revision)throw Error('Le projet a changé ailleurs. Votre brouillon est conservé.');
    if(options.saveThrow)throw Error('disk full');
    live={...clone(value),revision:expected+1};return clone(live);
  }
  const job=new api.AssistantJob(path.resolve('C:/motion-qa/virtual'),event=>events.push(clone(event)));
  return {api,job,project,asset,store,skills,roots,calls,discoveries,events,saves,trace,children,timers,dirs,local,fallback,advance,
    get live(){return clone(live)},edit(){live={...live,name:'Concurrent UI edit',revision:live.revision+1}},
    run(){return job.run(project,store,skills,save,roots)},
    output(value={project:clone(project),note:'Montage prêt'}){return JSON.stringify({structured_output:value})},
    finish(text,code=0,stderr=''){
      const child=children.at(-1);if(text!==undefined)child.stdout.emit('data',Buffer.from(text));
      if(stderr)child.stderr.emit('data',Buffer.from(stderr));child.emit('close',code);
    }
  };
}
function failedWithoutSave(h,pattern){
  assert.equal(h.job.job.state,'error');assert.equal(h.saves.length,0);assert.equal(h.live.revision,7);
  if(pattern)assert.match(h.job.job.error,pattern);
  assert.equal(h.job.child,null);assert.equal(h.events.at(-1).job.state,'error');
  assert.equal(h.timers.size,0,'completed process retained a timer');
}

test('assistant: pins Opus 5.5, Read only, restricted/strict MCP and never a shell',()=>{
  const h=harness();h.run();assert.equal(h.calls.length,1);assert.equal(h.discoveries.length,0);
  const {binary,args,opts}=h.calls[0],arg=name=>args[args.indexOf(name)+1];
  assert.equal(binary,h.local);assert.equal(arg('--model'),'claude-opus-5-5');assert.equal(arg('--effort'),'high');
  for(const flag of ['-p','--restricted','--strict-mcp-config','--no-session-persistence','--disable-slash-commands'])assert.ok(args.includes(flag),flag);
  assert.equal(arg('--tools'),'Read');assert.equal(arg('--allowedTools'),'Read');assert.equal(arg('--output-format'),'json');
  assert.notEqual(opts.shell,true);assert.equal(opts.windowsHide,true);assert.deepEqual(opts.stdio,['pipe','pipe','pipe']);
  assert.equal(opts.env.CLAUDE_CODE_EFFORT_LEVEL,'high');assert.equal(args.includes(h.project.brief),false);
  assert.deepEqual(args.flatMap((x,i)=>x==='--add-dir'?[args[i+1]]:[]),[h.store.root,...h.roots]);
  const prompt=JSON.parse(h.children[0].prompt);assert.deepEqual(prompt.project,h.project);
  assert.deepEqual(prompt.skills,h.skills);assert.equal(prompt.media[0].id,VIDEO);assert.match(prompt.media[0].thumbnail,/thumb\.png$/);
  h.finish(h.output());assert.equal(h.job.job.state,'done');
});

test('assistant: executable discovery is simulated, bounded and checks the returned path',()=>{
  const h=harness({useFallback:true});assert.equal(h.api.executable(),h.fallback);
  assert.equal(h.discoveries[0].opts.timeout,5000);assert.equal(h.discoveries[0].opts.windowsHide,true);
  const absent=harness({absent:true});assert.throws(()=>absent.run(),/absent/);
  assert.equal(absent.calls.length,0);assert.equal(absent.job.job,null);
});

test('assistant: validates project then media before one save with the snapshot revision',()=>{
  const h=harness(),before=clone(h.project);h.run();const proposed=clone(h.project);
  Object.assign(proposed,{name:'Generated',revision:999,brief:'Discarded',modules:[],moduleOverrides:{sound:true},media:[]});
  h.finish(h.output({project:proposed,note:'n'.repeat(220)}));
  assert.deepEqual(h.trace,['validate','validateMedia','save']);assert.equal(h.saves.length,1);
  assert.equal(h.saves[0].expected,7);assert.equal(h.job.job.revision,8);assert.equal(h.job.job.progress,100);
  for(const key of ['brief','modules','moduleOverrides','media'])assert.deepEqual(h.live[key],before[key]);
  assert.equal(h.live.name,'Generated');assert.equal(h.job.job.note.length,200);assert.deepEqual(h.project,before);
  assert.deepEqual(h.events.map(x=>x.job.state),['running','done']);assert.equal(h.job.child,null);
});

test('assistant: caller mutations after launch do not change the saved snapshot fields',()=>{
  const h=harness(),before=clone(h.project);h.run();h.project.brief='Later';h.project.modules.push('later');h.project.revision=88;
  h.finish(h.output({project:before,note:'ok'}));assert.equal(h.saves[0].expected,7);
  assert.equal(h.live.brief,before.brief);assert.deepEqual(h.live.modules,before.modules);
});

test('assistant: a concurrent UI save is preserved and stale output is never retried',()=>{
  const h=harness();h.run();h.edit();const current=h.live;h.finish(h.output());
  assert.equal(h.job.job.state,'error');assert.match(h.job.job.error,/changé ailleurs/);
  assert.deepEqual(h.live,current);assert.equal(h.saves.length,1);assert.equal(h.saves[0].expected,7);assert.equal(h.calls.length,1);
});

test('assistant: save failure becomes an error without changing the current project',()=>{
  const h=harness({saveThrow:true});h.run();h.finish(h.output());
  assert.equal(h.job.job.state,'error');assert.match(h.job.job.error,/disk full/);assert.equal(h.live.revision,7);
});

for(const [label,mutate] of [
  ['empty timeline',p=>p.scenes=[]],['invalid color',p=>p.background='url(secret)'],
  ['unknown media',p=>p.scenes=[{...p.scenes[0],kind:'media',style:'media',sourceId:OTHER}]],
  ['media source overrun',p=>p.scenes=[{...p.scenes[0],kind:'media',style:'media',sourceId:VIDEO,in:10,duration:4,speed:1}]]
])test('assistant: rejects '+label+' before save',()=>{
  const h=harness();h.run();const p=clone(h.project);mutate(p);h.finish(h.output({project:p,note:'invalid'}));failedWithoutSave(h);
});

for(const [label,text,code,stderr,pattern] of [
  ['quota structured error',JSON.stringify({is_error:true,result:'429 usage_limit reached'}),0,'',/quota Claude/],
  ['quota process failure','',1,'weekly usage limit reached',/quota Claude/],
  ['auth structured error',JSON.stringify({subtype:'error_during_execution',errors:['401 authentication required']}),0,'',/Connectez votre compte/],
  ['auth process failure','',1,'Please login',/Connectez votre compte/],
  ['invalid JSON','not JSON',0,'',undefined],
  ['missing project','{}',0,'',/montage exploitable/],
  ['truncated output','{"structured_output":',0,'',undefined],
  ['signal termination','',null,'',/interrompu/]
])test('assistant: '+label+' preserves project and has no retry',()=>{
  const h=harness();h.run();h.finish(text,code,stderr);failedWithoutSave(h,pattern);assert.equal(h.calls.length,1);
});

test('assistant: a nonzero exit never saves even when stdout contains a valid project',()=>{
  const h=harness();h.run();h.finish(h.output(),2,'process failed');failedWithoutSave(h,/process failed/);
});

for(const fenced of [false,true])test('assistant: accepts '+(fenced?'fenced':'plain')+' result JSON fallback',()=>{
  const h=harness();h.run();let result=JSON.stringify({project:h.project,note:'Fallback'});
  if(fenced)result='```json\n'+result+'\n```';h.finish(JSON.stringify({result}));assert.equal(h.job.job.state,'done');assert.equal(h.saves.length,1);
});

test('assistant: spawn error and duplicate close events finish only once',()=>{
  const h=harness();h.run();const c=h.children[0];c.emit('error',Error('ENOENT simulated'));c.emit('close',1);c.emit('close',0);
  failedWithoutSave(h,/ENOENT/);assert.deepEqual(h.events.map(x=>x.job.state),['running','error','error']);
  assert.equal(h.events[1].job.stopping,true);assert.equal(h.events[2].job.stopping,false);
});

test('assistant: successful close is idempotent and late errors cannot replace done',()=>{
  const h=harness();h.run();h.finish(h.output());const c=h.children[0];c.emit('close',0);c.emit('error',Error('late'));
  assert.equal(h.saves.length,1);assert.deepEqual(h.events.map(x=>x.job.state),['running','done']);
});

test('assistant: rejects a second launch while running, permits another after completion',()=>{
  const h=harness();h.run();assert.throws(()=>h.run(),/déjà en cours/);assert.equal(h.calls.length,1);
  h.finish(h.output());h.project.revision=8;h.run();h.finish(h.output());assert.equal(h.calls.length,2);assert.equal(h.job.job.state,'done');
});

test('assistant: cancellation kills the child and discards valid late output',()=>{
  const h=harness();h.job.cancel();h.run();h.job.cancel();assert.equal(h.children[0].kills.length,1);
  h.finish(h.output());assert.equal(h.job.job.state,'cancelled');assert.equal(h.saves.length,0);assert.equal(h.live.revision,7);
  assert.equal(h.job.child,null);assert.equal(h.events.at(-1).job.state,'cancelled');
});

test('assistant: stderr is bounded and never copied unbounded into user errors',()=>{
  const h=harness();h.run();h.finish('',1,'z'.repeat(20000));failedWithoutSave(h);assert.ok(h.job.job.error.length<=1500);
});

test('assistant: output overflow kills the process and nonzero termination cannot save',()=>{
  const h=harness();h.run();h.children[0].stdout.emit('data',Buffer.from('x'.repeat(10000001)));
  assert.ok(h.children[0].kills.length>=1);h.finish('',1);failedWithoutSave(h);
});

test('assistant regression: UTF-8 split across process chunks must preserve project text',()=>{
  for(const [character,offset] of [['é',1],['🎬',2]]){
    const h=harness();h.run();const proposed=clone(h.project);proposed.name='Café 🎬';
    const bytes=Buffer.from(h.output({project:proposed,note:'ok'}));
    const split=bytes.indexOf(Buffer.from(character))+offset;assert.ok(split>0);
    const child=h.children[0];child.stdout.emit('data',bytes.subarray(0,split));child.stdout.emit('data',bytes.subarray(split));
    child.emit('close',0);assert.equal(h.job.job.state,'done');assert.equal(h.live.name,'Café 🎬');
  }
});

test('assistant regression: overflowing valid output must remain rejected even after exit zero',()=>{
  const h=harness();h.run();const output=h.output()+' '.repeat(10000001);h.finish(output);
  assert.ok(h.children[0].kills.length>=1);failedWithoutSave(h);
  const utf8=harness();utf8.run();utf8.finish(utf8.output({project:utf8.project,note:'é'.repeat(5000000)}));
  failedWithoutSave(utf8,/10 Mo/); // Byte bound, even when the character count is below the limit.
});

for(const [label,option] of [['media lookup','storeThrow'],['spawn','spawnThrow'],['stdin write','stdinThrow']])
  test('assistant regression: synchronous '+label+' failure cannot leave an unfinishable running job',()=>{
    const h=harness({[option]:true});try{h.run()}catch{/* Caller may receive the startup failure. */}
    assert.equal(h.saves.length,0);assert.equal(h.job.job?.state,'error');
    assert.equal(h.job.child,null);
    if(h.children.length)assert.ok(h.children[0].kills.length>0,'started child was not stopped');
  });

test('assistant regression: a silent hung process has a finite watchdog',()=>{
  const h=harness();h.run();h.advance(10*60*1000); // Virtual time only.
  assert.equal(h.job.job.state,'error');assert.match(h.job.job.error,/Délai maximal/);
  assert.deepEqual(h.children[0].kills,['SIGTERM']);assert.equal(h.saves.length,0);
  assert.throws(()=>h.run(),/arrêt|confirmé/i);
  h.advance(1000);assert.deepEqual(h.children[0].kills,['SIGTERM','SIGKILL']);
  h.finish(h.output());failedWithoutSave(h,/Délai maximal/);
});

test('assistant regression: cancellation settles even if kill fails and close never arrives',()=>{
  for(const options of [{killResult:false},{killThrows:true}]){
    const h=harness(options);h.run();const first=h.children[0];h.job.cancel();h.advance(1000);
    assert.deepEqual(first.kills,['SIGTERM','SIGKILL']);assert.equal(h.job.job.state,'cancelled');assert.equal(h.saves.length,0);
    assert.equal(h.job.job.stopping,true);assert.match(h.job.job.error,/pas pu être confirmé/);
    assert.throws(()=>h.run(),/arrêt|confirmé/i);assert.equal(h.calls.length,1);
    h.finish(h.output());assert.equal(h.timers.size,0);assert.equal(h.job.job.stopping,false);
    h.run();const id=h.job.job.id;first.emit('close',0);first.emit('error',Error('late'));
    assert.equal(h.job.job.id,id);assert.equal(h.job.job.state,'running');
    h.finish(h.output());assert.equal(h.saves.length,1);assert.equal(h.job.job.state,'done');
  }
});

test('wiring read only: main checks launch revision and save revision before persistence',()=>{
  const branch=mainSource.split("case 'assistant-run':{")[1]?.split("case 'assistant-cancel':")[0];assert.ok(branch);
  assert.ok(branch.indexOf('data.revision!==project.revision')<branch.indexOf('assistant.run('));
  assert.match(branch,/project\.modules\.map/);assert.match(branch,/skillCatalog\.file\(s\)/);
  assert.match(branch,/assistant\.run\(project,store,skills,save,/);
  const save=mainSource.match(/function save\(p,revision\)\{([\s\S]*?)\n\}/)?.[1];assert.ok(save);
  assert.match(save,/revision!==project\.revision/);assert.match(save,/conflicts/);
  assert.ok(save.indexOf('revision!==project.revision')<save.indexOf("'project.json'"));
  assert.ok(save.indexOf('validateMedia(validate(p),store)')<save.indexOf("'project.json'"));
  assert.match(mainSource,/case 'assistant-cancel':[^\n]*assistant\.cancel\(\)/);
  assert.match(mainSource,/r\.canceled\?null:(?:await\s+)?skillCatalog\.add\(r\.filePaths\[0\]\)/);
});

test('wiring read only: UI awaits flush and passes the current revision and selected provider/mode',async()=>{
  const handler=uiSource.match(/\$\(['"]generateBtn['"]\)\.onclick\s*=\s*(async\s*\(\)\s*=>\s*\{[\s\S]*?\});\s*(?:\r?\n|$)/)?.[1];assert.ok(handler);
  const calls=[],errors=[],selection={provider:{value:'claude'},creationMode:{value:'edit'},effort:{value:'high'}};
  const p={brief:'Create an animation',revision:7,production:{durationFrames:120,fps:30}},jobs={};
  let release,flushed=false;const gate=new Promise(resolve=>{release=resolve});
  const launch=vm.runInNewContext('('+handler+')',{
    p,jobs,$:id=>selection[id],flush:async()=>{await gate;flushed=true},
    api:{call:async(name,data)=>{assert.equal(flushed,true);calls.push({name,data:clone(data)});return {id:'test-job'}}},
    showJobs(){},updateJobIndicator(){},fail:error=>errors.push(error)
  },{timeout:1000});
  const pending=launch();await Promise.resolve();assert.equal(calls.length,0,'launch must wait for flush');
  // flush may update the revision; the user may change selectors while it runs.
  p.revision=8;selection.provider.value='codex';selection.creationMode.value='html';selection.effort.value='medium';
  release();await pending;assert.deepEqual(errors,[]);assert.equal(calls.length,1);assert.equal(calls[0].name,'assistant-run');
  assert.equal(calls[0].data.revision,8);assert.equal(calls[0].data.provider,'codex');assert.equal(calls[0].data.mode,'html');
  assert.equal(calls[0].data.effort,'medium');assert.deepEqual(calls[0].data.settings,p.production);assert.equal(jobs.assistant.id,'test-job');
  assert.match(uiSource,/assistant:'assistant-cancel'/);
  assert.match(uiSource,/\$\('generateBtn'\)\.disabled=jobs\.assistant\?\.state==='running'/);
});
