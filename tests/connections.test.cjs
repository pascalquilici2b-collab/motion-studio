'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {Connections}=require('../connections.cjs');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};};
async function harness(t,options={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'motion-connections-'));
 t.after(async()=>{const real=await fs.realpath(root);assert.equal(path.dirname(real),await fs.realpath(os.tmpdir()));assert.ok(path.basename(real).startsWith('motion-connections-'));await fs.rm(real,{recursive:true,force:true});});
 const states={claude:{provider:'claude',state:'disconnected'},codex:{provider:'codex',state:'disconnected'}},calls=[],events=[];
 const cloud={busy:false,snapshot:()=>structuredClone(states),status:async id=>structuredClone(states[id]),start:async id=>{calls.push(['login',id]);states[id].state='connecting';cloud.busy=true;},cancel:async()=>{calls.push(['cancel']);cloud.busy=false;},openLogin:async id=>{calls.push(['open',id]);return true;},submitCode:async(id,code)=>{calls.push(['code',id,code]);},close:async()=>{calls.push(['close']);}};
 const local={normalizeConfig:value=>{assert.ok(['ollama','lmstudio'].includes(value.engine));return {engine:value.engine,url:value.url,model:value.model||''}},probe:async config=>({state:config.model==='fixture'?'connected':'disconnected',models:[{id:'fixture',label:'Fixture'}]})};
 const c=new Connections(root,{cloud,local,notify:event=>events.push(event),...options});return {root,c,cloud,local,states,calls,events};
}
test('provider and local model persist separately from project and account data',async t=>{
 const h=await harness(t);h.c.select('codex');await h.c.configureLocal({engine:'ollama',url:'http://127.0.0.1:11434',model:'fixture'});
 const stored=JSON.parse(await fs.readFile(h.c.file,'utf8'));assert.deepEqual(Object.keys(stored).sort(),['local','selected','version']);
 const reopened=new Connections(h.root,{cloud:h.cloud,local:h.local});assert.equal(reopened.settings.selected,'codex');assert.equal(reopened.settings.local.model,'fixture');
 assert.deepEqual(await fs.readdir(h.root),['assistant-settings.json']);assert.throws(()=>h.c.select('unknown'));
});
test('a connection is never inferred from provider selection or from starting login',async t=>{
 const h=await harness(t);h.c.select('claude');await assert.rejects(h.c.ready(),/Connectez/);await h.c.login('claude');assert.equal(h.c.snapshot().providers.claude.state,'connecting');await assert.rejects(h.c.ready(),/Terminez/);
 await h.c.cancel();h.states.claude={provider:'claude',state:'connected',method:'claude.ai'};assert.deepEqual(await h.c.ready(),{provider:'claude'});
 h.states.claude.method='api_key';await assert.rejects(h.c.ready(),/Utilisez/);
});
test('local connection requires the explicitly selected available model',async t=>{
 const h=await harness(t);h.c.select('local');await assert.rejects(h.c.ready(),/Choisissez/);await h.c.configureLocal({engine:'ollama',url:'http://127.0.0.1:11434',model:'fixture'});
 assert.equal((await h.c.ready()).localConfig.model,'fixture');h.local.probe=async()=>({state:'disconnected',models:[]});await assert.rejects(h.c.ready(),/Choisissez/);
});
test('an older local probe cannot overwrite the newly configured endpoint',async t=>{
 const h=await harness(t),old=deferred();h.local.probe=config=>config.url.endsWith('11434')?old.promise:Promise.resolve({state:'connected',models:[{id:'new',label:'New'}]});
 const pending=h.c.refreshLocal();await h.c.configureLocal({engine:'lmstudio',url:'http://127.0.0.1:1234',model:'new'});old.resolve({state:'disconnected',models:[]});await pending;
 assert.equal(h.c.snapshot().providers.local.state,'connected');assert.equal(h.c.snapshot().providers.local.models[0].id,'new');
});
test('running generation blocks changes but keeps the selected provider readable',async t=>{
 const h=await harness(t,{busy:()=>true});assert.throws(()=>h.c.select('codex'),/Terminez/);await assert.rejects(h.c.configureLocal({engine:'ollama',url:'http://127.0.0.1:11434'}),/Terminez/);assert.equal(h.c.snapshot().selected,'claude');
});
test('installation failure stays retryable and never starts login',async t=>{
 const h=await harness(t,{install:async()=>{throw Error('Download failed');}});await h.c.install('codex');await h.c.installTask;
 assert.equal(h.c.snapshot().providers.codex.state,'missing');assert.match(h.c.snapshot().providers.codex.error,/Download/);assert.deepEqual(h.calls,[]);
});
test('cancellation during post-install verification prevents a late login',async t=>{
 const gate=deferred(),h=await harness(t,{install:async()=>{}});h.cloud.status=()=>gate.promise;
 await h.c.install('claude');await Promise.resolve();assert.equal(h.c.snapshot().busy,true);const cancelled=h.c.cancel();gate.resolve({state:'disconnected'});await cancelled;
 assert.deepEqual(h.calls,[['cancel']]);assert.equal(h.c.snapshot().busy,false);
});
test('cancellation returns to the UI while a stubborn installer keeps the operation locked',async t=>{
 const gate=deferred(),h=await harness(t,{install:()=>gate.promise});await h.c.install('claude');
 const result=await h.c.cancel();assert.equal(result.busy,true);assert.match(result.providers.claude.error,/fermeture/);assert.throws(()=>h.c.select('codex'),/Terminez/);
 gate.resolve();await h.c.installTask;assert.equal(h.c.snapshot().busy,false);assert.equal(h.calls.some(c=>c[0]==='login'),false);
});
test('reopening a valid login returns a boolean and known billable account methods are rejected',async t=>{
 const h=await harness(t);h.cloud.openLogin=async()=>({provider:'claude',state:'connecting'});assert.equal(await h.c.reopen('claude'),true);
 for(const method of ['api_key','api_key_helper','third_party','workload_identity']){h.states.claude={state:'connected',method};await assert.rejects(h.c.ready('claude'),/Utilisez/);}
 h.local.probe=async()=>({state:'connected',models:[{id:'fixture'}]});await h.c.refreshLocal();assert.equal(h.c.snapshot().providers.local.state,'disconnected');
});
test('a concurrent refresh cannot invalidate the readiness result for its captured local model',async t=>{
 const h=await harness(t);await h.c.configureLocal({engine:'ollama',url:'http://127.0.0.1:11434',model:'fixture'});h.c.localStatus={state:'unknown',models:[]};
 const first=deferred(),second=deferred();let count=0;h.local.probe=()=>++count===1?first.promise:second.promise;
 const ready=h.c.ready('local'),refresh=h.c.refreshLocal();first.resolve({state:'connected',models:[{id:'fixture'}]});assert.equal((await ready).localConfig.model,'fixture');
 second.resolve({state:'connected',models:[{id:'fixture'}]});await refresh;
});
