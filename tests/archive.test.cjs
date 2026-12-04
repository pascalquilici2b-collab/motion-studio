'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {pack,unpack}=require('../archive.cjs');
const {MediaStore}=require('../media.cjs');
const {initial}=require('../core.cjs');

async function workspace(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'motion-archive-review-'));
 t.after(async()=>{const real=await fs.realpath(root);assert.equal(path.dirname(real),await fs.realpath(os.tmpdir()));assert.ok(path.basename(real).startsWith('motion-archive-review-'));await fs.rm(real,{recursive:true,force:true});});
 return {root,store:new MediaStore(path.join(root,'library'))};
}
test('pack preserves an unrelated predictable partial and publishes a readable archive',async t=>{
 const {root,store}=await workspace(t),file=path.join(root,'project.motionpack'),sentinel=file+'.partial',p=initial();
 await fs.writeFile(sentinel,'user data');
 await pack(file,p,store);
 assert.equal(await fs.readFile(sentinel,'utf8'),'user data');
 assert.equal((await unpack(file,new MediaStore(path.join(root,'restored')))).scenes[0].id,p.scenes[0].id);
});
test('concurrent packs own distinct temporary files even for the same destination',async t=>{
 const {root,store}=await workspace(t),file=path.join(root,'shared.motionpack');
 const first={...initial(),name:'first'},second={...initial(),name:'second'};
 const outcomes=await Promise.allSettled([pack(file,first,store),pack(file,second,store)]);
 assert.deepEqual(outcomes.map(x=>x.status),['fulfilled','fulfilled']);
 const restored=await unpack(file,new MediaStore(path.join(root,'restored')));
 assert.ok(['first','second'].includes(restored.name));
 assert.deepEqual((await fs.readdir(root)).filter(n=>n.endsWith('.partial')),[]);
});
test('failed archive publication removes only its own temporary file',async t=>{
 const {root,store}=await workspace(t),file=path.join(root,'destination.motionpack');
 await fs.mkdir(file);await fs.writeFile(file+'.partial','preserve on failure');
 await assert.rejects(pack(file,initial(),store));
 assert.equal(await fs.readFile(file+'.partial','utf8'),'preserve on failure');
 assert.deepEqual((await fs.readdir(root)).filter(n=>n.endsWith('.partial')),['destination.motionpack.partial']);
});

test('motionpack transports selected reference originals and extracted text across machines',async t=>{
 const {root,store}=await workspace(t),{Documents}=require('../documents.cjs');const refs=new Documents(path.join(root,'first'));const input=path.join(root,'charte.txt');await fs.writeFile(input,'Couleur principale : orange. Identité locale.');const doc=await refs.importOne(input);const p=initial();p.documents=[doc.id];const file=path.join(root,'references.motionpack');await pack(file,p,store,refs);
 const other=new Documents(path.join(root,'second')),target=new MediaStore(path.join(root,'second'));const restored=await unpack(file,target,other);assert.deepEqual(restored.documents,[doc.id]);assert.equal(await fs.readFile(other.file(doc.id,'original'),'utf8'),'Couleur principale : orange. Identité locale.');assert.match(JSON.stringify(other.context(restored.documents)),/Identité locale/);
});
test('altered extracted reference text is refused before publishing archive documents',async t=>{
 const {root,store}=await workspace(t),{Documents}=require('../documents.cjs'),yazl=require('yazl'),{pipeline}=require('node:stream/promises');const refs=new Documents(path.join(root,'first')),input=path.join(root,'brief.txt');await fs.writeFile(input,'Une animation sobre.');const doc=await refs.importOne(input),meta=refs.get(doc.id),p=initial();p.documents=[doc.id];const zip=new yazl.ZipFile(),file=path.join(root,'tampered.motionpack'),stream=require('node:fs').createWriteStream(file),done=pipeline(zip.outputStream,stream);
 zip.addBuffer(Buffer.from(JSON.stringify({format:'motion-studio',version:2,project:p,media:[],documents:[meta]})),'manifest.json');zip.addFile(refs.file(doc.id,'original'),'documents/'+doc.id+'/'+meta.original);zip.addBuffer(Buffer.from('Contenu falsifié'),'documents/'+doc.id+'/'+meta.text);zip.end();await done;
 const other=new Documents(path.join(root,'second'));await assert.rejects(unpack(file,store,other));assert.equal(other.list().length,0);
});


test('document registry failure rolls back new files, repaired files and memory',async t=>{
 const {root,store}=await workspace(t),{Documents}=require('../documents.cjs');
 const refs=new Documents(path.join(root,'first')),inputA=path.join(root,'a.txt'),inputB=path.join(root,'b.txt');
 await fs.writeFile(inputA,'Premier document');await fs.writeFile(inputB,'Second document');
 const a=await refs.importOne(inputA),b=await refs.importOne(inputB),p=initial();p.documents=[a.id,b.id];
 const file=path.join(root,'rollback.motionpack');await pack(file,p,store,refs);
 const other=new Documents(path.join(root,'second'));await other.importOne(inputA);
 const oldMeta=JSON.parse(JSON.stringify(other.get(a.id))),oldIndex=await fs.readFile(other.index,'utf8');
 await fs.writeFile(other.file(a.id,'text'),'existing damaged content');
 other.persist=()=>{throw Object.assign(Error('no space'),{code:'ENOSPC'});};
 await assert.rejects(unpack(file,store,other),{code:'ENOSPC'});
 assert.deepEqual(other.list(),[oldMeta]);assert.equal(await fs.readFile(other.index,'utf8'),oldIndex);
 assert.equal(await fs.readFile(other.file(a.id,'text'),'utf8'),'existing damaged content');
 await assert.rejects(fs.stat(path.join(other.root,b.id)),{code:'ENOENT'});
 assert.deepEqual((await fs.readdir(other.root)).filter(n=>n.startsWith('.previous-')),[]);
 assert.equal(new Documents(path.join(root,'second')).list().length,1);
});


test('rollback continues and restores memory when a backup cannot be renamed',async t=>{
 const {root,store}=await workspace(t),{Documents}=require('../documents.cjs');
 const refs=new Documents(path.join(root,'first')),inputA=path.join(root,'a.txt'),inputB=path.join(root,'b.txt');
 await fs.writeFile(inputA,'Nouveau document');await fs.writeFile(inputB,'Document existant');
 const a=await refs.importOne(inputA),b=await refs.importOne(inputB),p=initial();p.documents=[a.id,b.id];
 const file=path.join(root,'locked.motionpack');await pack(file,p,store,refs);
 const other=new Documents(path.join(root,'second'));await other.importOne(inputB);const before=JSON.parse(JSON.stringify(other.list()));
 await fs.writeFile(other.file(b.id,'text'),'old content to recover');
 other.persist=()=>{throw Object.assign(Error('no space'),{code:'ENOSPC'});};
 const rename=fs.rename;t.mock.method(fs,'rename',async(from,to)=>{
  if(path.basename(from).startsWith('.previous-'))throw Object.assign(Error('locked backup'),{code:'EACCES'});
  return rename(from,to);
 });
 await assert.rejects(unpack(file,store,other),error=>error.code==='ENOSPC'&&error.recoveryErrors.length===1);
 assert.deepEqual(other.list(),before);
 await assert.rejects(fs.stat(path.join(other.root,a.id)),{code:'ENOENT'});
 const backups=(await fs.readdir(other.root)).filter(n=>n.startsWith('.previous-'));assert.equal(backups.length,1);
 assert.equal(await fs.readFile(path.join(other.root,backups[0],'content.txt'),'utf8'),'old content to recover');
});
