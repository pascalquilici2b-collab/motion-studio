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
