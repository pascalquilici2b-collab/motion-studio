'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Hardware,normalize,route,context}=require('../hardware.cjs');
const GB=1024**3,system={platform:'win32',arch:'x64',cpu:{name:'Processor',logicalCores:8},memory:{totalBytes:32*GB,freeBytes:20*GB},storage:{totalBytes:500*GB,freeBytes:100*GB}};
const inventory=[{id:'comfy',installed:true},{id:'rembg',installed:true}];
const runtime=(backend='cuda',memory=12*GB)=>({gpus:[{name:'Dedicated GPU',vendor:'nvidia'}],comfy:{installed:true,checked:true,available:true,backend,devices:[{name:'Dedicated GPU',index:0,memoryBytes:memory}]}});
test('GPU presence alone never proves acceleration or truncated WMI VRAM',()=>{
 const r=normalize({gpus:[{name:'RTX 4090',vendor:'nvidia',dedicatedMemoryBytes:4294967295,memorySource:'AdapterRAM'}]},system,{},inventory);
 assert.equal(r.gpus[0].dedicatedMemoryBytes,null);assert.equal(r.profile.accelerated,false);assert.equal(r.recommendations.find(x=>x.id==='comfy').state,'unknown');assert.equal(r.graphics.webgl,'unknown');
});
for(const backend of ['cuda','rocm','xpu'])test(backend+' uses verified computation and memory independently of display GPU',()=>{
 const raw=runtime(backend);raw.gpus.push({name:'Integrated GPU',vendor:'intel'});const r=normalize(raw,system,{webgl:'enabled'},inventory);
 assert.equal(r.profile.comfyBackend,backend);assert.equal(r.profile.accelerated,true);assert.equal(r.profile.lowVram,false);assert.equal(r.gpus[0].dedicatedMemoryBytes,12*GB);assert.equal(r.gpus[1].dedicatedMemoryBytes,null);
 assert.equal(r.recommendations.find(x=>x.id==='realesrgan').state,'missing');
});
test('an installed CPU runtime is usable but explicitly slow',()=>{
 const r=normalize({comfy:{checked:true,available:true,backend:'cpu',devices:[]}},system,{},inventory);
 assert.equal(r.profile.accelerated,false);assert.equal(r.profile.comfyBackend,'cpu');assert.equal(r.recommendations.find(x=>x.id==='comfy').state,'limited');
});
test('forced CPU preference does not mislabel browser acceleration',()=>{
 const r=normalize(runtime(),system,{webgl2:'enabled'},inventory,'cpu');assert.equal(r.profile.accelerated,false);assert.equal(r.profile.comfyBackend,'cpu');assert.equal(r.graphics.webgl,'hardware');assert.equal(r.comfy.backend,'cuda');
});
test('broken CUDA allocation or removed runtime cannot be promoted to ready',()=>{
 const failed=runtime();failed.comfy.available=false;
 for(const r of [normalize(failed,system,{},inventory),normalize(runtime(),system,{},[])]){assert.equal(r.profile.accelerated,false);assert.notEqual(r.recommendations.find(x=>x.id==='comfy').state,'ready');}
 assert.equal(normalize(failed,system,{},inventory).recommendations.find(x=>x.id==='comfy').state,'broken');
});
test('unknown or absent memory remains unknown, including zero and invalid values',()=>{
 const r=normalize({gpus:[{name:'GPU',dedicatedMemoryBytes:-1,memorySource:'torch'}],comfy:{checked:true,available:true,backend:'cuda',devices:[]}}, {platform:'win32',arch:'x64'}, {},inventory);
 assert.equal(r.memory.totalBytes,null);assert.equal(r.memory.freeBytes,null);assert.equal(r.storage.freeBytes,null);assert.equal(r.gpus[0].dedicatedMemoryBytes,null);assert.equal(r.profile.accelerated,false);
});
test('limited VRAM, RAM, free disk and software WebGL surface actual limitations',()=>{
 const r=normalize(runtime('rocm',4*GB),{...system,memory:{totalBytes:6*GB,freeBytes:GB},storage:{freeBytes:2*GB,totalBytes:100*GB}},{webgl:'unavailable_software'},inventory);
 assert.equal(r.profile.lowVram,true);assert.equal(r.profile.previewResolution,720);assert.equal(r.profile.renderConcurrency,1);assert.deepEqual(r.warnings.map(x=>x.id),['memory','memory-free','storage']);assert.equal(r.graphics.webgl,'software');
});
test('probe failures are unknown and disclose no raw process errors or private identifiers',()=>{
 const r=normalize({failed:true,serial:'secret',hostname:'private',comfy:{error:'C:/Users/private/token'}},system,{},[]);
 assert.equal(r.warnings[0].id,'probe');assert.ok(!JSON.stringify(r).includes('secret'));assert.ok(!JSON.stringify(r).includes('private'));assert.equal(r.settings.comfyMode,'auto');
});
test('a slow first start stays unknown rather than being labelled broken or CPU verified',()=>{
 const r=normalize({warnings:['TORCH_TIMEOUT'],gpus:[{name:'AMD Radeon',vendor:'amd'}],comfy:{checked:true,available:false,backend:'unknown'}},system,{},inventory);
 assert.equal(r.recommendations.find(x=>x.id==='comfy').state,'unknown');assert.equal(r.profile.comfyBackend,'unknown');assert.ok(r.warnings.some(x=>x.id==='probe-timeout'));assert.equal(r.gpus.length,1);
});
test('non-Windows or ARM installation is identified rather than labelled supported',()=>{
 assert.equal(normalize({}, {...system,arch:'arm64'}).supported,false);assert.equal(normalize({}, {...system,platform:'linux'}).supported,false);
});
test('automatic 3D uses bundled motion when Blender is missing without mutating routes',()=>{
 const p={required:['direction','blender','quality'],optional:['sound']},before=structuredClone(p);const r=route(p,'Une scène 3D',normalize({},system,{},[]));
 assert.deepEqual(p,before);assert.ok(r.required.includes('motion-playbook'));assert.ok(!r.required.includes('blender'));assert.ok(r.optional.includes('blender'));assert.equal(r.execution.engine,'native');
});
test('explicit tools remain requested even when absent; installed Blender is recommended',()=>{
 const p={required:['blender'],optional:[]};let r=route(p,'Blender',normalize({},system,{},[]));assert.ok(r.required.includes('blender'));assert.equal(r.execution.engine,'blender');assert.equal(r.execution.state,'missing');
 r=route(p,'Une mascotte',normalize({},system,{},[{id:'blender',installed:true}]));assert.equal(r.execution.engine,'blender');assert.ok(r.required.includes('blender'));
 r=route({required:[],optional:[]},'ComfyUI',normalize(runtime('xpu'),system,{},inventory));assert.equal(r.execution.backend,'xpu');assert.equal(r.execution.engine,'comfy');
});
test('absent optional renderers use bundled motion only when not explicitly requested',()=>{
 const report=normalize({},system,{},[]);for(const id of ['remotion','hyperframes']){const p={required:['direction',id],optional:[]};assert.ok(route(p,'Un film',report).required.includes('motion-playbook'));assert.ok(route(p,id,report).required.includes(id));}
});
test('plain words and negations do not select a named engine',()=>{
 const report=normalize({},system,{},[]),p={required:[],optional:[]};for(const brief of ['sans Blender','pas de Remotion','ni HyperFrames','blenderisation'])assert.equal(route(p,brief,report).execution.engine,'native',brief);
});
test('assistant context includes limitations, not an assurance of a model or driver',()=>{
 assert.equal(context(null).status,'unknown');const r=normalize(runtime(),system,{},inventory);const c=context(r,'3D',{required:['blender'],optional:[]});assert.equal(c.execution.engine,'native');assert.ok(c.rules.some(x=>x.includes('Aucun modèle')));assert.ok(c.rules.some(x=>x.includes('choix manuels')));
});
async function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'motion-hardware-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;}
test('startup inventory and preference changes cannot make an unprobed GPU look cached',async t=>{
 const root=await fixture(t);let calls=0;const h=new Hardware(root,root,{inventory:()=>inventory,system:()=>system,probe:async()=>{calls++;return runtime();}});h.rebuild();h.setMode('auto');assert.equal(h.peek().checkedAt,null);await h.scan();assert.equal(calls,1);const checked=h.checked;h.setMode('cpu');assert.equal(h.checked,checked);assert.ok(h.peek().checkedAt);
});
test('one asynchronous probe is shared, cached and force-refreshed',async t=>{
 const root=await fixture(t);let calls=0,resolve;const h=new Hardware(root,root,{inventory:()=>inventory,system:()=>system,probe:async()=>{calls++;return new Promise(r=>resolve=r);}});
 const a=h.scan(),b=h.scan();assert.equal(calls,1);resolve(runtime());await Promise.all([a,b]);assert.equal((await h.scan()).profile.accelerated,true);assert.equal(calls,1);const c=h.scan(true);assert.equal(calls,2);resolve(runtime('rocm'));await c;assert.equal(h.peek().profile.comfyBackend,'rocm');
});
test('manual setting remains on this machine and survives a scan finishing later',async t=>{
 const root=await fixture(t);let resolve;const options={inventory:()=>inventory,system:()=>system,probe:()=>new Promise(r=>resolve=r)};const h=new Hardware(root,root,options);h.rebuild();const pending=h.scan(true);h.setMode('cpu');resolve(runtime());await pending;
 assert.equal(h.peek().profile.comfyBackend,'cpu');assert.equal(new Hardware(root,root,options).mode,'cpu');assert.deepEqual(fs.readdirSync(root),['hardware-settings.json']);assert.throws(()=>h.setMode('gpu; rm'),/invalide/);
});
test('failed probe recovers, and invalid preferences do not disable normal defaults',async t=>{
 const root=await fixture(t);fs.writeFileSync(path.join(root,'hardware-settings.json'),'invalid');let calls=0;
 const h=new Hardware(root,root,{inventory:()=>inventory,system:()=>system,probe:async()=>{if(!calls++)throw Error('offline');return runtime();}});assert.equal(h.mode,'auto');assert.equal((await h.scan()).warnings[0].id,'probe');assert.equal((await h.scan(true)).profile.accelerated,true);
});
