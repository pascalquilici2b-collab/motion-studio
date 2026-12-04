'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),fsp=fs.promises,path=require('node:path'),os=require('node:os');
const {pipeline}=require('node:stream/promises'),yazl=require('yazl'),yauzl=require('yauzl');
const {pack,unpack}=require('../archive.cjs'),{MediaStore}=require('../media.cjs'),{Documents}=require('../documents.cjs');
const {initial,validate,sceneFromMedia}=require('../core.cjs');
const roles=['media','contextMedia','documents','compositionDocuments'];
async function workspace(t){
 const root=await fsp.mkdtemp(path.join(os.tmpdir(),'motion-archive-context-'));
 t.after(async()=>{const real=await fsp.realpath(root);assert.equal(path.dirname(real),await fsp.realpath(os.tmpdir()));assert.ok(path.basename(real).startsWith('motion-archive-context-'));await fsp.rm(real,{recursive:true,force:true})});
 return {root,store:new MediaStore(path.join(root,'source')),documents:new Documents(path.join(root,'source'))};
}
async function writeZip(file,entries){
 const zip=new yazl.ZipFile(),done=pipeline(zip.outputStream,fs.createWriteStream(file));
 for(const [name,bytes] of entries)zip.addBuffer(bytes,name);zip.end();await done;
}
async function readZip(file){
 return new Promise((resolve,reject)=>yauzl.open(file,{lazyEntries:true},(error,zip)=>{
  if(error)return reject(error);const entries=new Map();zip.on('error',reject);zip.on('end',()=>resolve(entries));
  zip.on('entry',entry=>zip.openReadStream(entry,(error,stream)=>{
   if(error){zip.close();return reject(error)}
   (async()=>{const parts=[];for await(const part of stream)parts.push(part);assert.ok(!entries.has(entry.fileName),'duplicate archive path');entries.set(entry.fileName,Buffer.concat(parts));zip.readEntry()})().catch(error=>{zip.close();reject(error)});
  }));zip.readEntry();
 }));
}
async function document(root,store,name,text){const file=path.join(root,name);await fsp.writeFile(file,text);return store.importOne(file)}
async function media(store,name){return store.importOne(path.join(__dirname,'fixtures','media',name))}
function manifestEntry(manifest){return ['manifest.json',Buffer.from(JSON.stringify(manifest))]}

test('motionpack deduplicates role unions and preserves all four selections and original bytes on another store',async t=>{
 const {root,store,documents}=await workspace(t);
 const montage=await media(store,'tone-pcm.wav'),shared=await media(store,'pattern-alpha.png'),context=await media(store,'pattern.jpg');
 const contextDoc=await document(root,documents,'brief.txt','Context only brief'),sharedDoc=await document(root,documents,'shared.txt','Explicitly shared source'),visualDoc=await document(root,documents,'visual.txt','Composition only source');
 const p={...initial(),media:[montage.id,shared.id],contextMedia:[shared.id,context.id],documents:[contextDoc.id,sharedDoc.id],compositionDocuments:[sharedDoc.id,visualDoc.id]};
 p.scenes=[sceneFromMedia(shared)];const before=structuredClone(p),file=path.join(root,'roles.motionpack');
 assert.equal((await pack(file,p,store,documents)).media,3);assert.deepEqual(p,before);
 const entries=await readZip(file),manifest=JSON.parse(entries.get('manifest.json'));
 assert.equal(manifest.version,2);assert.deepEqual(manifest.media.map(a=>a.id),[montage.id,shared.id,context.id]);assert.deepEqual(manifest.documents.map(a=>a.id),[contextDoc.id,sharedDoc.id,visualDoc.id]);
 assert.equal(entries.size,1+manifest.media.reduce((n,a)=>n+new Set([a.original,a.preview,a.audio,a.thumbnail].filter(Boolean)).size,0)+6);
 const targetRoot=path.join(root,'target'),target=new MediaStore(targetRoot),refs=new Documents(targetRoot),restored=await unpack(file,target,refs);
 assert.deepEqual(restored,validate(p));for(const role of roles)assert.deepEqual(restored[role],p[role]);
 const reopenedMedia=new MediaStore(targetRoot),reopenedDocs=new Documents(targetRoot);
 for(const asset of [montage,shared,context])assert.deepEqual(await fsp.readFile(reopenedMedia.file(asset.id,'original')),await fsp.readFile(store.file(asset.id,'original')));
 for(const asset of [contextDoc,sharedDoc,visualDoc])for(const kind of ['original','text'])assert.deepEqual(await fsp.readFile(reopenedDocs.file(asset.id,kind)),await fsp.readFile(documents.file(asset.id,kind)));
});

test('context-only media and composition-only documents survive sharing without silently gaining another role',async t=>{
 const {root,store,documents}=await workspace(t),asset=await media(store,'pattern-alpha.png'),doc=await document(root,documents,'visual.txt','Visual source only');
 const p={...initial(),contextMedia:[asset.id],compositionDocuments:[doc.id]},file=path.join(root,'only.motionpack');await pack(file,p,store,documents);
 const manifest=JSON.parse((await readZip(file)).get('manifest.json'));assert.equal(manifest.version,2);
 const restored=await unpack(file,new MediaStore(path.join(root,'target')),new Documents(path.join(root,'target')));
 for(const role of roles)assert.deepEqual(restored[role],p[role]);assert.equal(restored.scenes[0].kind,'title');
});

test('export rejects missing context assets before publishing an archive',async t=>{
 const {root,store,documents}=await workspace(t),missing='a'.repeat(64),file=path.join(root,'missing.motionpack');
 for(const field of ['contextMedia','compositionDocuments']){
  await assert.rejects(pack(file,{...initial(),[field]:[missing]},store,documents),/introuvable/);
  await assert.rejects(fsp.stat(file),{code:'ENOENT'});
 }
 assert.deepEqual((await fsp.readdir(root)).filter(name=>name.endsWith('.partial')),[]);
});

test('import rejects missing context assets and composition documents before publishing any library entries',async t=>{
 const {root,store,documents}=await workspace(t),asset=await media(store,'pattern-alpha.png'),doc=await document(root,documents,'visual.txt','Composition source');
 const file=path.join(root,'valid.motionpack');await pack(file,{...initial(),contextMedia:[asset.id],compositionDocuments:[doc.id]},store,documents);
 const original=await readZip(file);
 const changes=[
  ['media metadata',manifest=>manifest.media=[],null,/Média absent de l’archive/],
  ['document metadata',manifest=>manifest.documents=[],null,/Document absent de l’archive/],
  ['media file',null,'media/'+asset.id+'/'+asset.preview,/Média incomplet/],
  ['document file',null,'documents/'+doc.id+'/'+doc.text,/Document incomplet/]
 ];
 for(const [name,change,omit,error] of changes){
  const entries=new Map(original),manifest=JSON.parse(entries.get('manifest.json'));if(change)change(manifest);if(omit)entries.delete(omit);entries.set(...manifestEntry(manifest));
  const broken=path.join(root,name+'.motionpack');await writeZip(broken,entries);
  const targetRoot=path.join(root,name),target=new MediaStore(targetRoot),refs=new Documents(targetRoot);
  await assert.rejects(unpack(broken,target,refs),error);assert.equal(target.assets.size,0);assert.equal(refs.assets.size,0);
  assert.deepEqual(await fsp.readdir(path.join(target.root,'.imports')),[]);
 }
});

test('a tampered archive cannot promote context media into a scene',async t=>{
 const {root,store,documents}=await workspace(t),asset=await media(store,'pattern-alpha.png'),file=path.join(root,'context.motionpack');
 await pack(file,{...initial(),contextMedia:[asset.id]},store,documents);
 const entries=await readZip(file),manifest=JSON.parse(entries.get('manifest.json'));manifest.project.scenes=[sceneFromMedia(asset)];entries.set(...manifestEntry(manifest));await writeZip(file,entries);
 const target=new MediaStore(path.join(root,'target'));await assert.rejects(unpack(file,target),/Média du plan absent de la bibliothèque/);assert.equal(target.assets.size,0);
});

for(const version of [1,2])test('legacy motionpack v'+version+' keeps existing roles and defaults the new selections to empty',async t=>{
 const {root,store,documents}=await workspace(t),asset=await media(store,'pattern-alpha.png'),p={...initial(),media:[asset.id]},file=path.join(root,'legacy.motionpack');
 if(version===2){const doc=await document(root,documents,'brief.txt','Legacy selected context');p.documents=[doc.id]}
 await pack(file,p,store,documents);const entries=await readZip(file),manifest=JSON.parse(entries.get('manifest.json'));assert.equal(manifest.version,version);
 delete manifest.project.contextMedia;delete manifest.project.compositionDocuments;if(version===1)delete manifest.project.documents;
 entries.set(...manifestEntry(manifest));await writeZip(file,entries);
 const targetRoot=path.join(root,'target'),restored=await unpack(file,new MediaStore(targetRoot),version===2?new Documents(targetRoot):undefined);
 for(const role of roles)assert.deepEqual(restored[role],p[role]);
});

test('archive metadata bounds allow validation of unions up to 2000 and reject 2001',async t=>{
 const {root,store,documents}=await workspace(t);
 for(const kind of ['media','documents'])for(const count of [2000,2001]){
  // Invalid entries intentionally stop before decoding: distinguish the union
  // bound from asset validation, without thousands of media subprocesses.
  const manifest={format:'motion-studio',version:2,project:initial(),media:[],documents:[],[kind]:Array(count).fill(null)},file=path.join(root,kind+count+'.motionpack');
  await writeZip(file,[manifestEntry(manifest)]);
  const expected=count===2001?(kind==='media'?/Archive Motion Studio invalide/:/Documents d’archive invalides/):/Métadonnées/;
  await assert.rejects(unpack(file,store,documents),expected);
 }
});
