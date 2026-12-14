'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {initial,validate}=require('./core.cjs');
const {Storyboards}=require('./storyboard.cjs');
const projectId=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value)?value:null;
function boardsFor(root,project){
 const key=projectId(project.studioId);
 if(!key)return new Storyboards(root);
 const dir=path.join(root,'projects',key);
 fs.mkdirSync(dir,{recursive:true});
 return new Storyboards(dir);
}
function prepareProject(root,input){
 const value=validate(input);
 value.studioId=crypto.randomBytes(16).toString('hex');
 const draft=value.savedScenario;
 delete value.savedScenario;
 value.production=require('./timing.cjs').options(value.production);
 const boards=boardsFor(root,value);
 if(draft){
  if(draft.stale===true){
   // Keep the text for reference without reactivating removed assets or
   // treating an older proposal as approved for the new version.
   const content=structuredClone(draft.content);
   for(const scene of content.scenes)scene.sourceIds=scene.sourceIds.filter(id=>value.media.includes(id));
   const restored=boards.create(content,value,value,draft.options);
   boards.persist([{...restored,fingerprint:'stale'}]);
  }else boards.create(draft.content,value,value,draft.options);
 }
 return {value,boards};
}
function cleared(project,scope){
 if(!['media','context','all'].includes(scope))throw Error('Sélection à vider inconnue.');
 const next=structuredClone(project);
 if(scope!=='media'){next.contextMedia=[];next.documents=[];}
 if(scope!=='context'){
  next.media=[];next.compositionDocuments=[];next.audio=[];
  next.layers=next.layers.filter(l=>l.type!=='image');
  // Keep the timing, titles and non-media overlays of each former shot.
  next.scenes=next.scenes.map(s=>{
   if(s.kind!=='media')return s;
   return {...initial().scenes[0],id:s.id,title:s.title,subtitle:s.subtitle,text:s.text,duration:s.duration,transition:s.transition};
  });
  delete next.productionDocument;delete next.productionSource;
 }
 return validate(next);
}
function fileName(name){
 const base=name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'-').trim().replace(/[. ]+$/,'');
 return (!base||/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base)?'Projet':base)+'.motion';
}
function digest(raw){return crypto.createHash('sha256').update(raw).digest('hex')}
function motionFile(project,boards,id){
 const snapshot=structuredClone(project),{draft,stale}=boards.get(project,id);
 delete snapshot.studioId;delete snapshot.savedScenario;
 if(draft)snapshot.savedScenario={content:draft.content,options:draft.options,stale};
 const raw=JSON.stringify(snapshot,null,2);
 if(Buffer.byteLength(raw)>32*1024*1024)throw Error('Le projet dépasse 32 Mio. Le fichier précédent a été conservé.');
 return raw;
}
function directory(root){
 const dir=path.join(root,'projets');fs.mkdirSync(dir,{recursive:true});return dir;
}
function backup(root,project,boards,id){
 const file=path.join(directory(root),fileName(project.name).slice(0,-7)+' · v'+project.revision+'.motion');
 const raw=motionFile(project,boards,id);
 const dest=fs.existsSync(file)?file.slice(0,-7)+'-'+crypto.randomUUID()+'.motion':file;
 fs.writeFileSync(dest,raw,{flag:'wx'});
}
// Only a path picked in the native dialog in this session can be reused.
// Never infer a writable destination from fields in an imported project.
class ProjectFiles{
 constructor(){this.forget()}
 forget(){this.file=null;this.hash=null}
 opened(file,bytes){
  this.forget();
  if(bytes&&path.extname(file).toLowerCase()==='.motion'){this.file=file;this.hash=digest(bytes)}
 }
 async write(project,boards,ask,as,check,id){
  let target=this.file;
  const verify=()=>{
   let same=false;
   try{same=fs.statSync(target).size<=32*1024*1024&&digest(fs.readFileSync(target))===this.hash;}catch{}
   if(!same)throw Error('Le fichier a changé ou a été déplacé. Utilisez « Enregistrer sous ».');
  };
  const reuse=!as&&!!target;
  if(as||!target){
   const choice=await ask({title:'Enregistrer le projet',defaultPath:fileName(project.name),filters:[{name:'Projet local Motion Studio',extensions:['motion']}]});
   if(choice.canceled)return null;
   target=choice.filePath;
   if(path.extname(target).toLowerCase()!=='.motion')throw Error('Choisissez un fichier .motion.');
  }else verify();
  check();
  const raw=motionFile(project,boards,id),tmp=target+'.'+crypto.randomUUID()+'.tmp';
  try{fs.writeFileSync(tmp,raw,{flag:'wx'});if(reuse)verify();fs.renameSync(tmp,target)}
  finally{try{fs.unlinkSync(tmp)}catch{}}
  this.opened(target,raw);
  return path.basename(target);
 }
}
module.exports={ProjectFiles,prepareProject,boardsFor,cleared,fileName,projectId,directory,backup};
