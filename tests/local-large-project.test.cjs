'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto');
const {AssistantJob}=require('../assistant.cjs'),{initial,validate,sceneFromMedia}=require('../core.cjs');
const Storyboard=require('../storyboard.cjs'),Timing=require('../timing.cjs'),Creative=require('../creative.cjs');

const ids=(role,count)=>Array.from({length:count},(_,i)=>createHash('sha256').update(role+'-'+i).digest('hex'));
const tip=id=>`Pour ${id}, laisser respirer le titre pendant douze images avant la coupe.`;
const model='fixture';

async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'motion-local-large-'));
 t.after(async()=>{
  const real=await fs.realpath(root);
  assert.equal(path.dirname(real),await fs.realpath(os.tmpdir()));
  assert.ok(path.basename(real).startsWith('motion-local-large-'));
  await fs.rm(real,{recursive:true,force:true});
 });
 const modules=['direction','timing','quality','captions','brand'],catalog=path.join(root,'catalog');
 const skills=modules.map(id=>({id,name:'Guide '+id,file:path.join(catalog,id,'SKILL.md')}));
 for(const skill of skills){
  await fs.mkdir(path.dirname(skill.file),{recursive:true});
  await fs.writeFile(skill.file,tip(skill.id)+'\n'+'Vérifier le raccord, la lumière et le rythme des éléments à l’écran.\n'.repeat(400));
 }
 const media=ids('source',14),contextMedia=ids('reference',121),assets=new Map();
 for(const [i,id] of [...media,...contextMedia].entries()){
  const video=i%2===0;
  assets.set(id,{id,name:`Séquence ${i}.${video?'mp4':'png'}`,kind:video?'video':'image',duration:video?12:0,
   width:1920,height:1080,audio:video,thumbnail:'thumb.jpg'});
 }
 const store={root,get(id){assert.ok(assets.has(id),'Unknown fixture media');return assets.get(id)},file:id=>path.join(root,id,'thumb.jpg')};
 const project=validate({...initial(),revision:17,media,contextMedia,documents:ids('document',249),compositionDocuments:ids('page',44),
  brief:'Raconter en huit secondes le trajet du papier de la presse à la reliure.\nTerminer par « Édition bleue ».',
  creativeDirection:{styleId:'blueprint',notes:'Tracé blanc sur fond bleu. Garder les marges de 8 % et les accents.'},
  modules,moduleOverrides:{brand:true,papercraft:false},scenes:[{...sceneFromMedia(store.get(media[0])),duration:4}],
  productionSource:'00000000-0000-4000-8000-000000000001',
  productionDocument:{html:'<!doctype html><html><title>Ancienne édition</title><script>window.renderAt=t=>{}</script></html>',settings:{seconds:4},score:[]}});
 // Documents.context shares 24,000 characters between at most 20 extracts.
 const documentsContext=project.documents.slice(0,20).map((id,i)=>({
  id,name:`Cahier ${i}.pdf`,format:'pdf',readable:true,status:'ready',truncated:true,
  text:(`Le cahier ${i} comporte ${16+i} feuillets numérotés et une couverture gaufrée.\n`+
   'La série "Édition bleue" est imprimée sur du papier recyclé.\n'.repeat(24)).slice(0,1200)
 }));
 const compositionDocumentsContext=project.compositionDocuments.map((id,i)=>({id,name:`Planche ${i}.pdf`,format:'pdf'}));
 const plan=Storyboard.validate({reformulation:'Suivre la fabrication du livre.',direction:'Une ligne blanche relie les plans.',audio:'Bruit de presse.',
  scenes:[
   {title:'Impression',description:'La feuille passe sous le rouleau.',duration:3,motion:'Travelling lent',screenText:'La presse',audio:'Déclic',sourceIds:[media[0]]},
   {title:'Reliure',description:'La couverture se ferme.',duration:5,motion:'Plan fixe',screenText:'Édition bleue',audio:'Silence',sourceIds:[media.at(-1)]}
  ]},project);
 return {root,catalog,project,store,skills,documentsContext,compositionDocumentsContext,plan};
}

async function localServer(t,engine,reply){
 const ollama=engine==='ollama',requests=[];
 const listing=ollama?{models:[{name:model}]}:{data:[{id:model}]};
 const message={role:'assistant',content:JSON.stringify(reply)};
 const answer=ollama?{done:true,done_reason:'stop',message}:{choices:[{finish_reason:'stop',message}]};
 const server=http.createServer((req,res)=>{
  const chunks=[];
  req.on('data',chunk=>chunks.push(chunk));
  req.on('end',()=>{
   requests.push({route:req.method+' '+req.url,headers:req.headers,raw:Buffer.concat(chunks)});
   res.writeHead(200,{'Content-Type':'application/json'});
   res.end(JSON.stringify(req.method==='GET'?listing:answer));
  });
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)}));
 const localConfig={engine,url:'http://127.0.0.1:'+server.address().port,model};
 function received(){
  assert.deepEqual(requests.map(r=>r.route),ollama?['GET /api/tags','POST /api/chat']:['GET /v1/models','POST /v1/chat/completions']);
  const {headers,raw}=requests[1],body=JSON.parse(raw.toString('utf8'));
  assert.equal(headers.authorization,undefined);
  assert.equal(headers.cookie,undefined);
  assert.equal(body.model,model);
  assert.deepEqual(body.messages.map(m=>m.role),['system','user']);
  const [system,user]=body.messages,schema=ollama?body.format:body.response_format.json_schema.schema;
  // The limit applies to the actual UTF-8 user message, before parsing or re-serializing it.
  const bytes=Buffer.byteLength(user.content,'utf8');
  t.diagnostic(`Context: ${bytes} bytes, HTTP body: ${raw.length} bytes`);
  assert.ok(bytes<=96*1024,`JSON context exceeds 96 KiB (${bytes} bytes)`);
  assert.ok(bytes+Buffer.byteLength(system.content)+Buffer.byteLength(JSON.stringify(schema))<=128*1024);
  const context=JSON.parse(user.content);
  assert.ok(!system.content.includes(context.request),'The brief belongs in the user message');
  assert.ok(!system.content.includes(tip('direction')),'Skill excerpts belong in the user message');
  return context;
 }
 return {localConfig,received};
}

function checkContext(context,project,store,documentsContext){
 assert.equal(context.request,project.brief);
 assert.deepEqual(context.creativeDirection.selection,project.creativeDirection);
 assert.deepEqual(context.creativeDirection.palette,{background:project.background,accent:project.accent});
 assert.deepEqual(context.project.modules,project.modules);
 assert.deepEqual(context.project.moduleOverrides,project.moduleOverrides);
 assert.deepEqual(context.project.scenes,project.scenes);
 assert.deepEqual(context.totals,{media:14,documents:249,contextMedia:121,compositionDocuments:44});
 for(const field of ['media','documents','contextMedia','compositionDocuments','productionDocument','productionSource']){
  assert.equal(context.project[field],undefined,`Duplicate or private project field: ${field}`);
 }
 assert.deepEqual(context.media.map(m=>m.id),project.media);
 for(const source of context.media){
  const asset=store.get(source.id);
  for(const field of ['name','kind','duration','width','height','audio'])assert.equal(source[field],asset[field]);
  assert.equal(source.thumbnail,undefined);
  assert.notEqual(source.usage,'context-only');
 }
 // Reference lists may be shortened, but no item may change roles.
 for(const role of ['contextMedia','documents','compositionDocuments']){
  assert.ok(context[role].length>0,`Missing ${role}`);
  for(const entry of context[role])assert.ok(project[role].includes(entry.id),`Unexpected ${role} ID`);
 }
 for(const ref of context.contextMedia){
  assert.equal(ref.usage,'context-only');
  assert.equal(ref.thumbnail,undefined);
 }
 assert.deepEqual(context.skills.map(s=>s.id),project.modules);
 for(const skill of context.skills){
  assert.equal(skill.file,undefined);
  assert.equal(skill.truncated,true);
 }
 const guides=context.skills.filter(s=>s.instructions?.includes(tip(s.id)));
 assert.ok(guides.length>=2,'Expected useful instructions from multiple selected skills');
 assert.ok(context.documents.length<=20);
 for(const doc of context.documents){
  const original=documentsContext.find(d=>d.id===doc.id);
  assert.ok(original?.text.startsWith(doc.text),'Reference text must come from the matching extract');
 }
 const excerpts=documentsContext.filter(doc=>context.documents.some(d=>d.id===doc.id&&d.text?.includes(doc.text.split('\n')[0])));
 assert.ok(excerpts.length>=2,'Expected useful text from multiple distinct references');
}

for(const engine of ['ollama','lmstudio']){
 for(const scenario of ['storyboard','regeneration','edit','html']){
  test(`large local project: ${engine} / ${scenario} fits 96 KiB without losing selections`,async t=>{
   const {root,catalog,project,store,skills,documentsContext,compositionDocumentsContext,plan}=await fixture(t);
   const before=structuredClone(project),mode=scenario==='regeneration'?'storyboard':scenario;
   const settings={seconds:8,bpm:96},planContext={previous:null,feedback:'',settings,creationMode:'edit'};
   if(scenario==='regeneration'){
    planContext.previous={...plan,reformulation:'Proposition précédente',scenes:plan.scenes.map(s=>({...s,duration:4}))};
    planContext.feedback='Réduire le premier plan à trois secondes et prolonger la reliure.';
   }
   const contract=JSON.stringify({timing:Timing.make(project,settings,true),creativeDirection:Creative.context(project),previousSource:project.productionDocument.html,
    instructions:'Charger timing.json et exposer window.renderAt(t). Conserver le dernier plan cinq secondes.'});
   // A model reply must not replace the original selections with a compacted or reclassified subset.
   const edit={...project,brief:'Autre demande',modules:[],moduleOverrides:{},creativeDirection:{styleId:'auto',notes:''},
    documents:[],compositionDocuments:[project.documents[0]],media:[project.contextMedia[0]],contextMedia:[],productionDocument:undefined,productionSource:undefined,
    scenes:[{...project.scenes[0],title:'Montage reçu',sourceId:project.media.at(-1)}]};
   const reply=mode==='storyboard'?plan:mode==='edit'?{project:edit,note:'Montage'}:
    {html:'<!doctype html><html><canvas></canvas><script>window.renderAt=t=>{}</script></html>',note:'Film'};
   const server=await localServer(t,engine,reply),runner=new AssistantJob(root,()=>{}),calls=[];
   t.after(()=>runner.cancel());
   const save=(next,revision)=>{calls.push({mode:'edit',next,revision});return {...next,revision:revision+1}};
   const job=runner.run(project,store,skills,save,[catalog],{
    provider:'local',localConfig:server.localConfig,mode,documentsContext:structuredClone(documentsContext),compositionDocumentsContext,
    hardwareContext:{profile:{comfyBackend:'cpu'}},
    ...(mode==='storyboard'?{planContext:structuredClone(planContext),effort:'medium'}:{approvedStoryboard:structuredClone(plan),contract}),
    onStoryboard:async(value,snapshot)=>{calls.push({mode:'storyboard',value,snapshot});return {storyboardId:'draft',storyboardVersion:1}},
    onArtifact:async(value,snapshot)=>{calls.push({mode:'html',value,snapshot});return {productionId:'film',revision:snapshot.revision+1}}
   });
   await t.waitFor(()=>assert.ok(!runner.active),{interval:10,timeout:5000});
   assert.deepEqual(project,before);
   assert.equal(job.state,'done',job.error);
   assert.equal(job.provider,'local');
   const context=server.received();
   checkContext(context,before,store,documentsContext);
   assert.equal(context.contract,mode==='html'?contract:undefined);
   assert.equal(job.revision,mode==='storyboard'?before.revision:before.revision+1);
   if(mode==='storyboard'){
    assert.deepEqual(context.planContext,planContext);
    assert.equal(context.approvedStoryboard,undefined);
    assert.equal(job.storyboardId,'draft');
   }else{
    assert.deepEqual(context.approvedStoryboard,plan);
    if(mode==='html')assert.equal(job.productionId,'film');
   }
   assert.deepEqual(calls.map(c=>c.mode),[mode]);
   if(mode==='edit'){
    assert.equal(calls[0].revision,before.revision);
    assert.deepEqual(calls[0].next,{...before,scenes:edit.scenes});
   }else{
    assert.deepEqual(calls[0].snapshot,before);
    assert.deepEqual(calls[0].value,reply);
   }
  });
 }
}
