'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {atomic}=require('./core.cjs');
const Timing=require('./timing.cjs');
const clone=value=>structuredClone(value);
const hash=project=>crypto.createHash('sha256').update(JSON.stringify(project)).digest('hex');
const FINGERPRINT_VERSION=3;
function canonical(value){
 if(Array.isArray(value))return value.map(canonical);
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
 return value;
}
// Selecting guides changes execution, not the approved story. Every creative
// field and every referenced asset still participates in this fingerprint.
function withoutEmptyRoles(project){const value={...project};for(const field of ['contextMedia','compositionDocuments'])if(!value[field]?.length)delete value[field];return value}
function creativeProject(project){const {revision,modules,moduleOverrides,...creative}=withoutEmptyRoles(project);if(!creative.documents?.length)delete creative.documents;return creative}
function fingerprint(project){return hash(canonical(creativeProject(project)))}
function matches(draft,project){
 if(draft.fingerprintVersion===FINGERPRINT_VERSION)return draft.fingerprint===fingerprint(project);
 // Old hashes cannot reveal their original key order. Only an exact match using
 // that old algorithm proves the current project is safe to migrate.
 if(draft.fingerprintVersion===2)return draft.fingerprint===hash(creativeProject(project));
 if(draft.fingerprintVersion!==undefined&&draft.fingerprintVersion!==1)return false;
 const normalized=withoutEmptyRoles(project),legacy={...normalized};if(!legacy.documents?.length)delete legacy.documents;
 return draft.baseRevision===project.revision&&(draft.fingerprint===hash(project)||draft.fingerprint===hash(normalized)||draft.fingerprint===hash(legacy));
}
function text(value,name,max,required=false){
 if(typeof value!=='string'||value.length>max||(required&&!value.trim())||value.includes('\0'))throw Error('Scénario invalide : '+name);
 return value.trim();
}
function validate(content,project){
 if(!content||typeof content!=='object'||!Array.isArray(content.scenes)||content.scenes.length<1||content.scenes.length>40)throw Error('Le scénario doit contenir de 1 à 40 scènes.');
 const allowed=new Set(project.media||[]),fps=project.fps;
 if(!Number.isInteger(fps)||fps<1||fps>120)throw Error('Cadence du projet invalide.');
 const result={reformulation:text(content.reformulation,'reformulation',16000,true),direction:text(content.direction,'direction',8000,true),audio:text(content.audio,'son',8000),scenes:content.scenes.map((s,i)=>{
  if(!s||typeof s!=='object'||typeof s.duration!=='number'||!Number.isFinite(s.duration)||s.duration<.1||s.duration>180)throw Error('Durée invalide pour la scène '+(i+1));
  if(!Array.isArray(s.sourceIds)||s.sourceIds.length>100||s.sourceIds.some(id=>typeof id!=='string'||!allowed.has(id)))throw Error('Média inconnu dans la scène '+(i+1));
  return {title:text(s.title,'titre',300,true),description:text(s.description,'description',8000,true),motion:text(s.motion,'mouvement',4000,true),duration:Math.max(Math.ceil(.1*fps),Math.round(s.duration*fps))/fps,screenText:text(s.screenText,'texte à l’écran',4000),audio:text(s.audio,'son de la scène',4000),sourceIds:[...new Set(s.sourceIds)]};
 })};
 const frames=result.scenes.reduce((n,s)=>n+Math.round(s.duration*fps),0);
 if(frames/fps<.5||frames/fps>180)throw Error('La durée totale doit être comprise entre 0,5 et 180 secondes.');
 return result;
}
function options(value={}){
 const out={provider:value.provider||'claude',mode:value.mode||'auto',effort:value.effort||'high',settings:Timing.options(value.settings||{})};
 if(!['claude','codex','local'].includes(out.provider)||!['auto','html','edit'].includes(out.mode)||!['low','medium','high'].includes(out.effort))throw Error('Réglages de création invalides.');
 return out;
}
class Storyboards{
 constructor(root){
  this.file=path.join(root,'storyboards.json');this.items=[];
  if(fs.existsSync(this.file))try{
   const data=JSON.parse(fs.readFileSync(this.file,'utf8'));
   if(data.version!==1||!Array.isArray(data.items)||data.items.length>20||data.items.some(x=>!x||typeof x.id!=='string'||!Number.isInteger(x.version)||x.version<1||typeof x.fingerprint!=='string'||!x.content||!x.options))throw Error('Archive invalide');
   this.items=data.items;
  }catch{fs.copyFileSync(this.file,this.file+'.recovery-'+Date.now());}
 }
 persist(items){atomic(this.file,{version:1,items});this.items=items}
 find(id){const item=this.items.find(x=>x.id===id);if(!item)throw Error('Scénario introuvable.');return item}
 migrateCurrent(draft,project){
  if(draft.fingerprintVersion===FINGERPRINT_VERSION)return draft;
  if(!matches(draft,project))throw Error('Le projet a changé. Régénérez le scénario avant de créer la vidéo.');
  const next={...draft,fingerprintVersion:FINGERPRINT_VERSION,fingerprint:fingerprint(project)};
  this.persist(this.items.map(x=>x.id===draft.id?next:x));return next;
 }
 get(project,id){let draft=id?this.find(id):this.items[0];const current=!!draft&&matches(draft,project);if(current)draft=this.migrateCurrent(draft,project);return {draft:draft?clone(draft):null,history:this.items.map(x=>({id:x.id,version:x.version,createdAt:x.createdAt,reformulation:x.content.reformulation})),stale:!!draft&&!current}}
 assertCurrent(draft,project,revision){if(revision!==project.revision||!matches(draft,project))throw Error('Le projet a changé. Régénérez le scénario avant de créer la vidéo.');}
 create(content,snapshot,current,settings={},signal){
  if(signal?.aborted)throw Error('Préparation annulée');
  const draft={id:crypto.randomUUID(),version:1,baseRevision:snapshot.revision,fingerprintVersion:FINGERPRINT_VERSION,fingerprint:fingerprint(snapshot),createdAt:new Date().toISOString(),content:validate(content,snapshot),options:options(settings)};
  this.assertCurrent(draft,current,snapshot.revision);
  if(signal?.aborted)throw Error('Préparation annulée');
  this.persist([draft,...this.items].slice(0,20));return clone(draft);
 }
 save({id,version,content,revision},project){
  const previous=this.find(id);this.assertCurrent(previous,project,revision);
  if(previous.version!==version)throw Error('Ce scénario a été modifié ailleurs. Rouvrez-le avant de le modifier.');
  const next={...previous,fingerprintVersion:FINGERPRINT_VERSION,fingerprint:fingerprint(project),baseRevision:project.revision,version:previous.version+1,content:validate(content,project),updatedAt:new Date().toISOString()};
  this.persist(this.items.map(x=>x.id===id?next:x));return clone(next);
 }
 approve({storyboardId,storyboardVersion,revision},project){
  const draft=this.find(storyboardId);this.assertCurrent(draft,project,revision);
  if(draft.version!==storyboardVersion)throw Error('Ce scénario a changé. Relisez sa dernière version.');
  const content=validate(draft.content,project),settings=options(draft.options);
  settings.settings.seconds=content.scenes.reduce((frames,s)=>frames+Math.round(s.duration*project.fps),0)/project.fps;
  this.migrateCurrent(draft,project);
  return {...settings,revision,approvedStoryboard:clone(content)};
 }
 context(id,feedback=''){
  return {previous:id?clone(this.find(id).content):null,feedback:text(feedback,'ajustements',8000)};
 }
}
module.exports={Storyboards,validate,options,fingerprint};
