'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {AssistantJob,inlineSkills,managedExecutable}=require('../assistant.cjs'),{initial,validate}=require('../core.cjs');
const wait=async predicate=>{const deadline=Date.now()+5000;while(!predicate()){if(Date.now()>deadline)throw Error('Local fixture timed out');await new Promise(r=>setTimeout(r,10));}};
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'motion-local-pipeline-')),requests=[],project=validate(initial());let reply,hold=false,pending;
 const server=http.createServer(async(req,res)=>{if(req.url==='/api/tags'){res.setHeader('content-type','application/json');return res.end(JSON.stringify({models:[{name:'fixture'}]}));}let raw='';for await(const chunk of req)raw+=chunk;requests.push(JSON.parse(raw));const send=()=>res.end(JSON.stringify({done:true,done_reason:'stop',message:{role:'assistant',content:JSON.stringify(reply)}}));pending=send;if(!hold)send();});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const runner=new AssistantJob(root,()=>{});let saves=0;
 const config={engine:'ollama',url:'http://127.0.0.1:'+server.address().port,model:'fixture'};
 const assets=new Map();let saved;
 const run=options=>runner.run(project,{root,get(id){if(!assets.has(id))throw Error('No media expected');return assets.get(id);},file(id){return path.join(root,id+'.jpg');}},[],next=>{saves++;saved=next;return {...next,revision:1};},[],{provider:'local',localConfig:config,...options});
 t.after(async()=>{runner.cancel();server.closeAllConnections();await new Promise(r=>server.close(r));const real=await fs.realpath(root);assert.equal(path.dirname(real),await fs.realpath(os.tmpdir()));assert.ok(path.basename(real).startsWith('motion-local-pipeline-'));await fs.rm(real,{recursive:true,force:true});});
 return {root,project,runner,run,requests,assets,get saved(){return saved;},get saves(){return saves;},set reply(v){reply=v;},set hold(v){hold=v;},respond:()=>pending()};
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

test('reference media informs the assistant without becoming an editable source and roles survive its answer',async t=>{
 const h=await fixture(t),id='a'.repeat(64),doc='d'.repeat(64);h.assets.set(id,{id,name:'Référence.png',kind:'image',width:320,height:180});h.project.contextMedia=[id];h.project.documents=[doc];h.project.compositionDocuments=[];
 h.reply={project:{...h.project,contextMedia:[],documents:[],compositionDocuments:[doc]},note:'Contexte lu'};
 h.run({mode:'edit',documentsContext:[{id:doc,text:'Objectif de la campagne'}]});await wait(()=>!h.runner.active);
 assert.equal(h.runner.job.state,'done');assert.deepEqual(h.saved.contextMedia,[id]);assert.deepEqual(h.saved.documents,[doc]);assert.deepEqual(h.saved.compositionDocuments,[]);assert.deepEqual(h.saved.media,[]);
 const request=JSON.parse(h.requests[0].messages.find(m=>m.role==='user').content);assert.deepEqual(request.media,[]);assert.equal(request.contextMedia[0].id,id);assert.equal(request.contextMedia[0].usage,'context-only');
});
test('a generated plan cannot place context-only media in the montage',async t=>{
 const h=await fixture(t),id='b'.repeat(64);h.assets.set(id,{id,name:'Contexte.png',kind:'image',width:320,height:180});h.project.contextMedia=[id];
 h.reply={project:{...h.project,media:[id],scenes:[{...h.project.scenes[0],kind:'media',style:'media',sourceId:id}]},note:'Must be refused'};
 h.run({mode:'edit'});await wait(()=>!h.runner.active);assert.equal(h.runner.job.state,'error');assert.equal(h.saves,0);assert.match(h.runner.job.error,/bibliothèque/);
});

test('a large source library prioritises timeline, approved and named sources even when they are last',async t=>{
 const h=await fixture(t),p=h.project;
 p.media=Array.from({length:1000},(_,i)=>i.toString(16).padStart(64,'0'));
 for(const [i,id] of p.media.entries())h.assets.set(id,{id,name:i===996?'Écume.png':'Clip '+i,kind:'video',width:1024,height:576,duration:20,audio:true});
 p.brief='Utiliser écume';
 p.scenes[0]={...p.scenes[0],sourceId:p.media.at(-1),kind:'media',style:'media'};
 p.audio=[{id:'audio',sourceId:p.media.at(-2),start:0,in:0,duration:3}];
 const approvedStoryboard={scenes:[{sourceIds:[p.media.at(-3)]}]};
 h.reply={project:{...p,media:[]},note:'OK'};
 h.run({mode:'edit',approvedStoryboard});await wait(()=>!h.runner.active);
 assert.equal(h.runner.job.state,'done',h.runner.job.error);
 const content=h.requests[0].messages[1].content,context=JSON.parse(content);
 assert.ok(Buffer.byteLength(content)<=96*1024);
 for(const id of p.media.slice(-4))assert.ok(context.media.some(m=>m.id===id));
 assert.deepEqual(context.approvedStoryboard,approvedStoryboard);
 assert.deepEqual(h.saved.media,p.media);
});

test('an oversized approved scenario never sends a partial plan or saves an incomplete project',async t=>{
 const h=await fixture(t),before=structuredClone(h.project);
 h.run({mode:'edit',approvedStoryboard:{scenes:[{description:'é'.repeat(52000)}]}});
 await wait(()=>!h.runner.active);
 assert.equal(h.runner.job.state,'error');assert.match(h.runner.job.error,/scénario validé/);
 assert.equal(h.requests.length,0);assert.equal(h.saves,0);assert.deepEqual(h.project,before);
});
