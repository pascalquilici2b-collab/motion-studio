'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {AssistantJob,inlineSkills,managedExecutable}=require('../assistant.cjs'),{initial,validate}=require('../core.cjs');
const wait=async predicate=>{const deadline=Date.now()+5000;while(!predicate()){if(Date.now()>deadline)throw Error('Local fixture timed out');await new Promise(r=>setTimeout(r,10));}};
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'motion-local-pipeline-')),requests=[],project=validate(initial());let reply,hold=false,pending;
 const server=http.createServer(async(req,res)=>{if(req.url==='/api/tags'){res.setHeader('content-type','application/json');return res.end(JSON.stringify({models:[{name:'fixture'}]}));}let raw='';for await(const chunk of req)raw+=chunk;requests.push(JSON.parse(raw));const send=()=>res.end(JSON.stringify({done:true,done_reason:'stop',message:{role:'assistant',content:JSON.stringify(reply)}}));pending=send;if(!hold)send();});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const runner=new AssistantJob(root,()=>{});let saves=0;
 const config={engine:'ollama',url:'http://127.0.0.1:'+server.address().port,model:'fixture'};
 const run=options=>runner.run(project,{root,get(){throw Error('No media expected');}},[],next=>{saves++;return {...next,revision:1};},[],{provider:'local',localConfig:config,...options});
 t.after(async()=>{runner.cancel();server.closeAllConnections();await new Promise(r=>server.close(r));const real=await fs.realpath(root);assert.equal(path.dirname(real),await fs.realpath(os.tmpdir()));assert.ok(path.basename(real).startsWith('motion-local-pipeline-'));await fs.rm(real,{recursive:true,force:true});});
 return {root,project,runner,run,requests,get saves(){return saves;},set reply(v){reply=v;},set hold(v){hold=v;},respond:()=>pending()};
}
test('local edit uses the shared validator and preserves brief and manual skills',async t=>{
 const h=await fixture(t);h.project.brief='Conserver';h.project.moduleOverrides={};h.reply={project:{...h.project,brief:'Replace',scenes:h.project.scenes},note:'Montage'};
 h.run({mode:'edit'});await wait(()=>!h.runner.active);assert.equal(h.runner.job.state,'done');assert.equal(h.saves,1);assert.equal(h.project.brief,'Conserver');assert.equal(h.runner.job.model,'fixture');
 const context=JSON.parse(h.requests[0].messages[1].content);assert.equal(context.request,'Conserver');
});
test('invalid local storyboard cannot call the callback or save a montage',async t=>{
 const h=await fixture(t);h.reply={reformulation:'Invalid',scenes:[]};let calls=0;
 h.run({mode:'storyboard',onStoryboard:async()=>{calls++;}});await wait(()=>!h.runner.active);assert.equal(h.runner.job.state,'error');assert.equal(calls,0);assert.equal(h.saves,0);
});
test('local HTML uses the production callback and retains ownership until it settles',async t=>{
 const h=await fixture(t);h.reply={html:'<!doctype html><canvas></canvas>',note:'Film'};let resolve,signal;const pending=new Promise(r=>resolve=r);
 h.run({mode:'html',contract:'2 seconds',onArtifact:async(value,snapshot,s)=>{signal=s;assert.equal(snapshot.revision,0);assert.equal(value.html,'<!doctype html><canvas></canvas>');return pending;}});
 await wait(()=>!!signal);assert.ok(h.runner.active);h.runner.cancel();assert.equal(signal.aborted,true);assert.throws(()=>h.run({mode:'edit'}),/arrêt/i);resolve({productionId:'late',revision:1});await wait(()=>!h.runner.active);assert.equal(h.runner.job.state,'cancelled');assert.equal(h.runner.job.productionId,undefined);assert.equal(h.saves,0);
});
test('cancelling the local HTTP generation discards its late answer',async t=>{
 const h=await fixture(t);h.hold=true;h.reply={project:h.project,note:'Late'};h.run({mode:'edit'});await wait(()=>h.requests.length===1);h.runner.cancel();h.respond();await wait(()=>!h.runner.active);assert.equal(h.runner.job.state,'cancelled');assert.equal(h.saves,0);
});
test('selected local skills are bounded text and cannot escape catalogue roots',async t=>{
 const h=await fixture(t),catalog=path.join(h.root,'catalog'),skill=path.join(catalog,'SKILL.md');await fs.mkdir(catalog);await fs.writeFile(skill,'a'.repeat(20000));
 const result=inlineSkills([{id:'one',name:'One',file:skill}],[catalog]);assert.equal(result[0].instructions.length,16384);assert.equal(result[0].truncated,true);assert.equal(result[0].file,undefined);
 const outside=path.join(h.root,'outside.md');await fs.writeFile(outside,'outside');assert.throws(()=>inlineSkills([{file:outside}],[catalog]),/hors/);
});
test('managed native clients require an in-root receipt and provider binary',async t=>{
 const h=await fixture(t),old=process.env.LOCALAPPDATA;process.env.LOCALAPPDATA=h.root;t.after(()=>{if(old===undefined)delete process.env.LOCALAPPDATA;else process.env.LOCALAPPDATA=old;});
 const root=path.join(h.root,'MotionStudio','assistants','claude');await fs.mkdir(root,{recursive:true});await fs.writeFile(path.join(root,'claude.exe'),'fixture');const receipt=path.join(root,'installation.json');
 await fs.writeFile(receipt,JSON.stringify({provider:'claude',executable:'claude.exe'}));assert.equal(await fs.realpath(managedExecutable('claude')),await fs.realpath(path.join(root,'claude.exe')));
 await fs.writeFile(receipt,JSON.stringify({provider:'claude',executable:'../claude.exe'}));assert.equal(managedExecutable('claude'),null);
 await fs.writeFile(receipt,JSON.stringify({provider:'codex',executable:'claude.exe'}));assert.equal(managedExecutable('claude'),null);
});
