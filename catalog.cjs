'use strict';
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),crypto=require('node:crypto');
const MAX_BYTES=100*1024**2,MAX_FILES=1000,EXCLUDED=new Set(['.git','node_modules','.venv']);
const validId=id=>typeof id==='string'&&/^custom-[a-z0-9-]+$/.test(id);
const within=(base,target)=>{const rel=path.relative(base,target);return rel!==''&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)};
function noLinks(file){
 const absolute=path.resolve(file),volume=path.parse(absolute).root;
 let current=volume,stat=fs.lstatSync(volume);
 for(const part of absolute.slice(volume.length).split(path.sep).filter(Boolean)){
  current=path.join(current,part);stat=fs.lstatSync(current);
  if(stat.isSymbolicLink())throw Error('Les liens ne sont pas acceptés dans une compétence');
 }
 return stat;
}
function directory(folder){if(!noLinks(folder).isDirectory())throw Error('Dossier de compétence invalide')}
function checked(base,file,kind){
 base=path.resolve(base);file=path.resolve(file);
 if(!within(base,file))throw Error('Référence de compétence invalide');
 directory(base);const stat=noLinks(file);
 if(!within(fs.realpathSync(base),fs.realpathSync(file)))throw Error('Référence de compétence invalide');
 if(kind==='file'&&!stat.isFile()||kind==='directory'&&!stat.isDirectory())throw Error('Référence de compétence invalide');
 return {file,stat};
}
// Bound actual bytes, not just the initial stat, and hash exactly what is copied.
async function readBounded(base,file,limit){
 const before=checked(base,file,'file').stat;
 if(before.size>limit)throw Error('Compétence trop volumineuse');
 const handle=await fsp.open(file,'r');
 try{
  const opened=await handle.stat();checked(base,file,'file');
  if(!opened.isFile()||opened.dev!==before.dev||opened.ino!==before.ino)throw Error('La compétence a changé pendant l’import');
  const parts=[];let size=0;
  for(;;){
   const buffer=Buffer.allocUnsafe(Math.min(65536,limit-size+1));
   const {bytesRead}=await handle.read(buffer,0,buffer.length,null);
   if(!bytesRead)break;
   size+=bytesRead;if(size>limit)throw Error('Compétence trop volumineuse');
   parts.push(buffer.subarray(0,bytesRead));
  }
  const after=await handle.stat();
  if(before.size!==size||after.size!==size||after.mtimeMs!==before.mtimeMs)throw Error('La compétence a changé pendant l’import');
  return Buffer.concat(parts,size);
 }finally{await handle.close()}
}
async function snapshot(folder,destination){
 directory(folder);checked(folder,path.join(folder,'SKILL.md'),'file');
 const hash=crypto.createHash('sha256');let count=0,size=0,content;
 const visit=async(from,relative='')=>{
  const entries=await fsp.readdir(from,{withFileTypes:true});
  entries.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
  for(const entry of entries){
   if(EXCLUDED.has(entry.name)||(!relative&&entry.name==='catalog-entry.json'))continue;
   const rel=relative?relative+'/'+entry.name:entry.name,source=path.join(from,entry.name),stat=checked(folder,source).stat;
   if(stat.isDirectory()){
    hash.update(JSON.stringify(['directory',rel]));
    if(destination)await fsp.mkdir(path.join(destination,rel));
    await visit(source,rel);
   }else if(stat.isFile()){
    if(++count>MAX_FILES||size+stat.size>MAX_BYTES)throw Error('Compétence trop volumineuse');
    const bytes=await readBounded(folder,source,Math.min(MAX_BYTES-size,rel==='SKILL.md'?4000000:MAX_BYTES));
    size+=bytes.length;
    if(rel==='SKILL.md'){content=bytes.toString('utf8');if(content.length>1000000)throw Error('Compétence trop volumineuse')}
    hash.update(JSON.stringify(['file',rel,bytes.length]));hash.update(bytes);
    if(destination)await fsp.writeFile(path.join(destination,rel),bytes,{flag:'wx'});
   }else throw Error('Référence de compétence invalide');
  }
 };
 await visit(folder);
 if(content===undefined)throw Error('SKILL.md est absent');
 return {version:hash.digest('hex'),content};
}
class Catalog{
 constructor(resources,root){
  this.resources=path.resolve(resources);this.root=path.resolve(root,'extensions','skills');
  let parent=this.root;while(!fs.existsSync(parent))parent=path.dirname(parent);
  directory(parent);fs.mkdirSync(this.root,{recursive:true});directory(this.root);
 }
 record(id){
  if(!validId(id))throw Error('Compétence invalide');
  const folder=path.join(this.root,id),file=checked(this.root,path.join(folder,'catalog-entry.json'),'file').file;
  const record=JSON.parse(fs.readFileSync(file,'utf8'));
  if(record.id!==id||record.location!=='user'||record.file!=='SKILL.md')throw Error('Compétence invalide');
  this.file(record);return record;
 }
 list(){
  const plugin=path.join(this.resources,'plugin');
  const built=JSON.parse(fs.readFileSync(checked(plugin,path.join(plugin,'catalog.json'),'file').file,'utf8'));
  directory(this.root);const extra=[];
  for(const id of fs.readdirSync(this.root)){if(validId(id))try{extra.push(this.record(id))}catch{/* Ignore incomplete or unsafe entries. */}}
  return [...built,...extra];
 }
 file(entry){
  if(entry.location==='user'){
   if(!validId(entry.id))throw Error('Compétence invalide');
   return checked(this.root,path.join(this.root,entry.id,'SKILL.md'),'file').file;
  }
  const base=path.join(this.resources,'plugin');
  if(typeof entry.file!=='string')throw Error('Référence de compétence invalide');
  return checked(base,path.resolve(base,entry.file),'file').file;
 }
 async add(input){
  const folder=path.resolve(input);directory(folder);directory(this.root);
  if(folder===this.root||within(folder,this.root))throw Error('Dossier de compétence invalide');
  const stage=path.join(this.root,'.pending-'+crypto.randomUUID());await fsp.mkdir(stage);
  try{
   const {content,version}=await snapshot(folder,stage);
   const front=/^---\s*\n([\s\S]*?)\n---/.exec(content.replace(/\r\n/g,'\n'))?.[1]||'';
   const name=(/^name:\s*(.+)$/m.exec(front)?.[1]||path.basename(folder)).replace(/^["']|["']$/g,'').trim();
   const description=(/^description:\s*(.+)$/m.exec(front)?.[1]||'Instructions personnelles de '+name).replace(/^["']|["']$/g,'').slice(0,600);
   const slug=name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60)||'competence';
   // Existing projects keep their legacy IDs; compare every stored reference.
   const legacy='custom-'+slug+'-'+crypto.createHash('sha256').update(content).digest('hex').slice(0,8);
   if(fs.existsSync(path.join(this.root,legacy))){
    const old=this.record(legacy);
    if((await snapshot(path.join(this.root,legacy))).version===version)return old;
   }
   for(const length of [8,24]){
    const id='custom-'+slug+'-'+version.slice(0,length),dest=path.join(this.root,id);
    const existing=()=>{
     if(!fs.existsSync(dest))return null;
     const old=this.record(id);return old.version===version?old:null;
    };
    const old=existing();if(old)return old;
    if(fs.existsSync(dest))continue;
    const record={id,name,displayName:name,description,file:'SKILL.md',location:'user',source:'Import local',version};
    await fsp.writeFile(path.join(stage,'catalog-entry.json'),JSON.stringify(record,null,2));
    checked(this.root,stage,'directory');
    try{await fsp.rename(stage,dest);return record}
    catch(e){
     const winner=existing();if(winner)return winner;
     if(!fs.existsSync(dest))throw e;
    }
   }
   throw Error('Collision d’identifiants de compétences');
  }finally{
   if(fs.existsSync(stage)){
    if(path.dirname(path.resolve(stage))!==this.root||!path.basename(stage).startsWith('.pending-'))throw Error('Dossier temporaire invalide');
    checked(this.root,stage,'directory');await fsp.rm(stage,{recursive:true,force:true});
   }
  }
 }
}
module.exports={Catalog};
