'use strict';

// Small, isolated media/process regressions. No Electron, accounts or network.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
const exec=promisify(execFile);
const {MediaStore,run,sha,probe,FF}=require('../media.cjs');

async function workspace(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'motion-media-safety-'));
 t.after(async()=>{const real=await fs.realpath(root);assert.equal(path.dirname(real),await fs.realpath(os.tmpdir()));assert.ok(path.basename(real).startsWith('motion-media-safety-'));await fs.rm(real,{recursive:true,force:true});});
 return root;
}
test('an already-aborted run rejects without spawning a missing executable or crashing Node',async t=>{
 const root=await workspace(t);
 const code="const {run}=require(process.argv[1]);const c=new AbortController();c.abort();run(process.argv[2],[],{signal:c.signal}).then(()=>process.exitCode=2,e=>{if(!/annul/.test(e.message))throw e;console.log('cancelled');});";
 const result=await exec(process.execPath,['-e',code,path.resolve(__dirname,'../media.cjs'),path.join(root,'missing.exe')],{windowsHide:true,timeout:10000});
 assert.equal(result.stdout.trim(),'cancelled');assert.equal(result.stderr,'');
});
test('hashing an existing source honors an already-aborted signal',async t=>{
 const root=await workspace(t),file=path.join(root,'source.bin');await fs.writeFile(file,'unchanged');
 const c=new AbortController();c.abort();await assert.rejects(sha(file,c.signal),/annul/);
 assert.equal(await fs.readFile(file,'utf8'),'unchanged');
});
for(const [label,sar,expected] of [['wide','2/1',[320,96]],['narrow','1/2',[80,96]],['square','1/1',[160,96]]]){
 test('video import preserves display geometry with '+label+' source pixels',{timeout:120000},async t=>{
  const root=await workspace(t),file=path.join(root,label+'.mp4'),store=new MediaStore(path.join(root,'library'));
  await run(FF(),['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=160x96:rate=8:duration=1','-vf','setsar='+sar,'-an','-c:v','libx264','-preset','ultrafast','-threads','1','-pix_fmt','yuv420p',file],{signal:t.signal});
  const before=await sha(file,t.signal),asset=await store.importOne(file,t.signal),preview=store.file(asset.id),v=(await probe(preview,t.signal)).streams.find(s=>s.codec_type==='video');
  assert.deepEqual([v.width,v.height],expected);assert.equal(v.sample_aspect_ratio,'1:1');
  assert.deepEqual([asset.width,asset.height],expected);assert.equal(await sha(file),before);assert.equal(await sha(store.file(asset.id,'original')),before);
  const info=JSON.parse((await run(require('../media.cjs').FP(),['-v','error','-count_frames','-show_streams','-of','json',preview],{signal:t.signal})).stdout);
  assert.equal(Number(info.streams[0].nb_read_frames),8);assert.ok(Math.abs(Number(info.streams[0].duration)-1)<.01);
 });
}
