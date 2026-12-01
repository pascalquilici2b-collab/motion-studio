'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const net = require('node:net');
const cp = require('node:child_process');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const toolbox = require('../toolbox.cjs');
const {processMedia} = require('../tool-actions.cjs');
function crc(bytes) { let c=0xffffffff;for (const b of bytes) {c^=b;for(let i=0;i<8;i++) c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0; }
function chunk(type,bytes) { const data=Buffer.concat([Buffer.from(type),bytes]),size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(bytes.length);sum.writeUInt32BE(crc(data));return Buffer.concat([size,data,sum]); }
function png(w=48,h=32,animated=false) {
  const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=6;
  const raw=Buffer.alloc((w*4+1)*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*(w*4+1)+1+x*4;const shape=(x-w/2)**2+(y-h/2)**2<(h/3)**2;raw[i]=shape?220:245;raw[i+1]=shape?70:245;raw[i+2]=shape?40:245;raw[i+3]=255;}
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),...(animated?[chunk('acTL',Buffer.from([0,0,0,2,0,0,0,0]))]:[]),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
async function put(file,content='test') {await fsp.mkdir(path.dirname(file),{recursive:true});await fsp.writeFile(file,content);}
async function fixture(t) {
  const root=await fsp.mkdtemp(path.join(os.tmpdir(),'motion-toolbox-'));
  t.after(()=>fsp.rm(root,{recursive:true,force:true}));
  const resources=path.join(root,'desktop'),localAppData=path.join(root,'local');
  const options={root,localAppData,vendorDir:path.join(resources,'vendor')};return {root,resources,options,p:toolbox.paths(resources,options)};
}
async function mediaFixture(t) {
  const f=await fixture(t),previous=process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA=f.options.localAppData;
  t.after(()=>{if(previous===undefined)delete process.env.LOCALAPPDATA;else process.env.LOCALAPPDATA=previous;});
  await put(f.p.realesrgan);for(const ext of ['bin','param'])await put(path.join(f.p.realesrganModels,'realesrgan-x4plus.'+ext));
  f.input=path.join(f.root,'original image é &.png');f.output=path.join(f.root,'output é &.png');await put(f.input,png());return f;
}
function fakeEngine(t,{mode='success',delay=0}={}) {
  const original=cp.spawn;
  t.mock.method(cp,'spawn',(exe,args,options)=>{
    assert.equal(options.shell,false);assert.equal(options.windowsHide,true);
    const out=args[args.indexOf('-o')+1];assert.ok(out);
    const code=`const fs=require('fs');const out=process.argv[1];${mode==='hang'?'setInterval(()=>{},1000);':`setTimeout(()=>{${mode==='failure'?'process.stderr.write("engine failed");process.exit(3);':`fs.writeFileSync(out,Buffer.from(${JSON.stringify((mode==='bad-output'?png(48,32):png(192,128)).toString('base64'))},'base64'));process.stderr.write('25%\\n100%\\n');`}},${delay});`}`;
    return original(process.execPath,['-e',code,out],options);
  });
}
test('inventory: empty folders/skills are not installed engines; manifests need their actual entry',async t=>{
  const f=await fixture(t);
  await fsp.mkdir(path.join(f.p.base,'blender'),{recursive:true});
  await put(path.join(f.resources,'plugin/library/anidoodle/SKILL.md'),'# guide');
  await put(path.join(f.resources,'plugin/library/hyperframes/SKILL.md'),'# CLI instructions');
  await put(path.join(f.root,'node_modules/three/package.json'),JSON.stringify({name:'three',version:'1',main:'build/three.cjs',license:'MIT'}));
  let list=toolbox.list(f.resources,f.options),by=id=>list.find(x=>x.id===id);
  assert.equal(by('blender').installed,false);assert.equal(by('three').installed,false);assert.equal(by('hyperframes').installed,false);
  assert.equal(by('anidoodle').installed,true);assert.equal(by('anidoodle').kind,'guide');
  await put(path.join(f.root,'node_modules/three/build/three.cjs'),'module.exports={}');
  list=toolbox.list(f.resources,f.options);assert.equal(by('three').installed,true);assert.equal(by('three').version,'1');
  assert.equal(new Set(list.map(x=>x.id)).size,list.length);
  for(const item of list){for(const key of ['id','name','installed','kind','detail','source'])assert.ok(key in item,key);assert.ok(['engine','guide'].includes(item.kind));}
});
test('inventory: dedicated HyperFrames install is found; unrelated cwd/global packages are not',async t=>{
  const f=await fixture(t);const pkg=path.join(f.root,'hyperframes/node_modules/hyperframes');
  await put(path.join(pkg,'package.json'),JSON.stringify({name:'hyperframes',version:'1',bin:{hyperframes:'cli.js'}}));await put(path.join(pkg,'cli.js'),'// cli');
  assert.equal(toolbox.list(f.resources,f.options).find(x=>x.id==='hyperframes').installed,true);
  assert.equal(toolbox.paths(f.resources,{...f.options,localAppData:''}).base,null);
});
test('packaged vendors in app.asar are independent of external resources; guides remain distinct',async t=>{
  const f=await fixture(t),vendorDir=path.join(f.root,'app.asar','vendor');
  for(const [name,body] of Object.entries({'three.module.js':"export {REVISION} from './three.core.js';",'three.core.js':"export const REVISION = '187';",'gsap.min.js':'/* GSAP 3.15.1 */ const gsap = {};','lottie.min.js':'const lottie={version:"5.13.0"};'}))await put(path.join(vendorDir,name),body);
  await put(path.join(f.resources,'plugin/library/remotion-best-practices/SKILL.md'),'reference');await put(path.join(f.resources,'plugin/library/hyperframes/SKILL.md'),'reference');
  const opts={...f.options,vendorDir},rows=toolbox.list(f.resources,opts);
  for(const id of ['three','gsap','lottie']){const item=rows.find(x=>x.id===id);assert.equal(item.installed,true);assert.equal(item.origin,'bundled');assert.ok(item.path.startsWith(vendorDir));}
  assert.equal(rows.find(x=>x.id==='three').version,'187');assert.equal(rows.find(x=>x.id==='gsap').version,'3.15.1');assert.equal(rows.find(x=>x.id==='lottie').version,'5.13.0');
  for(const id of ['remotion','hyperframes']){const item=rows.find(x=>x.id===id);assert.equal(item.installed,false);assert.equal(item.guideAvailable,true);}
  const checked=await toolbox.doctor(f.resources,{...opts,timeoutMs:1500,ports:{blender:0,comfy:0,excalidraw:0,'open-design':0}});
  for(const id of ['three','gsap','lottie'])assert.equal(checked.find(x=>x.id===id).state,'available');
  await fsp.unlink(path.join(vendorDir,'three.core.js'));assert.equal(toolbox.list(f.resources,opts).find(x=>x.id==='three').installed,false);
});
test('optional runtime install paths are explicit; isolated Remotion needs its CLI',async t=>{
  const f=await fixture(t);let rows=toolbox.list(f.resources,f.options);
  for(const id of ['remotion','hyperframes']){const item=rows.find(x=>x.id===id);assert.equal(item.installed,false);assert.equal(item.installComponent,id);assert.equal(item.installPath,path.join(f.p.base,'engines',id));}
  await put(path.join(f.p.remotionHome,'node_modules/remotion/package.json'),JSON.stringify({name:'remotion',version:'4.0.540',main:'index.js'}));await put(path.join(f.p.remotionHome,'node_modules/remotion/index.js'),'// remotion');
  assert.equal(toolbox.list(f.resources,f.options).find(x=>x.id==='remotion').installed,false);
  await put(path.join(f.p.remotionHome,'node_modules/@remotion/cli/package.json'),JSON.stringify({name:'@remotion/cli',version:'4.0.540',bin:{remotion:'cli.js'}}));await put(path.join(f.p.remotionHome,'node_modules/@remotion/cli/cli.js'),'// cli');
  await put(path.join(f.p.hyperframesHome,'node_modules/hyperframes/package.json'),JSON.stringify({name:'hyperframes',version:'0.10.4',bin:{hyperframes:'cli.mjs'}}));await put(path.join(f.p.hyperframesHome,'node_modules/hyperframes/cli.mjs'),'// cli');
  rows=toolbox.list(f.resources,f.options);for(const id of ['remotion','hyperframes']){const item=rows.find(x=>x.id===id);assert.equal(item.installed,true);assert.equal(item.origin,'isolated');}
});
test('npm validator handles empty root and scoped package keys; rejects unpinned or nonofficial artifacts',async t=>{
  const f=await fixture(t),source=fs.readFileSync(path.join(__dirname,'../provision.ps1'),'utf8');
  const validator=/\$lockValidatorSource=@'\r?\n([\s\S]*?)\r?\n'@/.exec(source)?.[1];assert.ok(validator,'embedded Node validator exists');
  const script=path.join(f.root,'validate-lock.cjs');await put(script,validator);
  const dependencies={'hyperframes':'0.10.4','@remotion/cli':'4.0.540'};
  const sri='sha512-'+Buffer.alloc(64,1).toString('base64');
  const valid={lockfileVersion:3,packages:{'':{dependencies},'node_modules/hyperframes':{version:'0.10.4',resolved:'https://registry.npmjs.org/hyperframes/-/hyperframes-0.10.4.tgz',integrity:sri},'node_modules/@remotion/cli':{version:'4.0.540',resolved:'https://registry.npmjs.org/@remotion/cli/-/cli-4.0.540.tgz',integrity:sri}}};
  await put(path.join(f.root,'package.json'),JSON.stringify({dependencies}));
  const check=async lock=>{await put(path.join(f.root,'package-lock.json'),JSON.stringify(lock));return cp.spawnSync(process.execPath,[script,f.root],{encoding:'utf8',windowsHide:true,timeout:10000});};
  const success=await check(valid);assert.equal(success.status,0,success.stderr);assert.deepEqual(JSON.parse(success.stdout),{lockfileVersion:3,packages:2,dependencies});
  for(const resolved of ['https://registry.npmjs.org.evil.example/a.tgz','https://registry.npmjs.org@evil.example/a.tgz','http://registry.npmjs.org/a.tgz','file:///local/a.tgz']){const bad=structuredClone(valid);bad.packages['node_modules/hyperframes'].resolved=resolved;assert.notEqual((await check(bad)).status,0,resolved);}
  for(const change of [p=>p.integrity='sha1-legacy',p=>p.version='0.9.16',p=>p.link=true]){const bad=structuredClone(valid);change(bad.packages['node_modules/hyperframes']);assert.notEqual((await check(bad)).status,0);}
});
test('all installer lists all eight components without running any installer',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../provision.ps1'),'utf8');
  const block=/if\(\$Component -eq 'all'\)\{([\s\S]*?)\r?\n  exit 0/.exec(source)?.[1];assert.ok(block);
  const parts=/foreach\(\$part in @\(([^)]+)\)\)/.exec(block)?.[1];assert.ok(parts);
  assert.deepEqual([...parts.matchAll(/'([^']+)'/g)].map(x=>x[1]),['blender','comfy','excalidraw','open-design','rembg','realesrgan','remotion','hyperframes']);
});
test('doctor verifies service responses, not just open ports, without launching services',async t=>{
  const f=await fixture(t), calls=[];
  await put(path.join(f.p.base,'blender/v-test/blender.exe'));
  await put(f.p.comfyPython);await put(f.p.comfyMain);
  const server=http.createServer((req,res)=>{res.setHeader('content-type','application/json');res.end(JSON.stringify(req.url==='/system_stats'?{system:{comfyui_version:'test'},devices:[]}:{ok:true,version:'test'}));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(r=>server.close(r)));
  const ping=net.createServer(socket=>socket.on('data',data=>{assert.equal(JSON.parse(data).type,'ping');socket.end(JSON.stringify({status:'success',result:{pong:true}}));}));
  await new Promise(resolve=>ping.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(r=>ping.close(r)));
  t.mock.method(cp,'execFile',(exe,args,opts,cb)=>{calls.push({exe,args});queueMicrotask(()=>cb(null,'test version',''));});
  const port=server.address().port;
  const rows=await toolbox.doctor(f.resources,{...f.options,timeoutMs:1000,ports:{blender:ping.address().port,comfy:port,excalidraw:port,'open-design':port}});
  assert.equal(rows.find(x=>x.id==='blender').state,'ready');assert.equal(rows.find(x=>x.id==='comfy').state,'ready');
  assert.equal(rows.find(x=>x.id==='open-design').checks.service.ok,true);
  assert.equal(rows.find(x=>x.id==='excalidraw').checks.service.ok,false,'unrelated HTTP 200 must not count');
  assert.ok(calls.every(x=>x.args.includes('--version') || x.args.includes('-c')));
});
test('doctor reports stopped service and broken executable separately',async t=>{
  const f=await fixture(t);await put(path.join(f.p.base,'blender/v-test/blender.exe'));
  // Port zero is never a listening application endpoint.
  t.mock.method(cp,'execFile',(exe,args,opts,cb)=>queueMicrotask(()=>cb(Object.assign(new Error('bad binary'),{code:'ENOEXEC'}),'','')));
  const rows=await toolbox.doctor(f.resources,{...f.options,timeoutMs:150,ports:{blender:0,comfy:0,excalidraw:0,'open-design':0}});
  const b=rows.find(x=>x.id==='blender');assert.equal(b.state,'broken');assert.equal(b.checks.service.ok,false);assert.equal(b.checks.executable.ok,false);
});
test('media: validated x4 output, exact paths, progress, no overwrite and no leaked staging',async t=>{
  const f=await mediaFixture(t),before=await fsp.readFile(f.input),events=[];fakeEngine(t);
  const r=await processMedia('upscale',f.input,f.output,{onProgress:x=>events.push(x)});
  assert.equal(r.width,192);assert.equal(r.height,128);assert.equal(r.output,await fsp.realpath(f.output));
  assert.deepEqual(await fsp.readFile(f.input),before);assert.equal(events.at(-1).progress,1);
  assert.equal((await fsp.readdir(f.root)).some(x=>x.startsWith('.motion-media-')),false);
  await assert.rejects(processMedia('upscale',f.input,f.output),{code:'EEXIST'});
  await assert.rejects(processMedia('upscale',f.input,f.input),{code:'EEXIST'});
});
test('media: animated/invalid/video inputs and missing/corrupt models fail before execution',async t=>{
  const f=await mediaFixture(t);t.mock.method(cp,'spawn',()=>assert.fail('must not launch'));
  await put(f.input,png(48,32,true));await assert.rejects(processMedia('upscale',f.input,f.output),{code:'UNSUPPORTED_MEDIA'});
  await put(f.input,Buffer.from('not an image'));await assert.rejects(processMedia('upscale',f.input,f.output),{code:'UNSUPPORTED_MEDIA'});
  await put(path.join(f.root,'clip.mp4'),'video');await assert.rejects(processMedia('upscale',path.join(f.root,'clip.mp4'),f.output),{code:'UNSUPPORTED_MEDIA'});
  await put(f.input,png());await assert.rejects(processMedia('remove-background',f.input,f.output),{code:'NOT_INSTALLED'});
  await put(f.p.rembgPython);await put(f.p.rembgModel,'broken');await assert.rejects(processMedia('remove-background',f.input,f.output),{code:'MODEL_INVALID'});
  await assert.rejects(processMedia('invented',f.input,f.output),{code:'UNSUPPORTED_ACTION'});
});
for(const mode of ['failure','bad-output'])test(`media: ${mode} leaves no output`,async t=>{
  const f=await mediaFixture(t);fakeEngine(t,{mode});await assert.rejects(processMedia('upscale',f.input,f.output),{code:mode==='failure'?'ENGINE_FAILED':'INVALID_OUTPUT'});
  assert.equal(fs.existsSync(f.output),false);assert.equal((await fsp.readdir(f.root)).some(x=>x.startsWith('.motion-media-')),false);
});
test('media: cancellation kills owned process and removes partial work',async t=>{
  const f=await mediaFixture(t);fakeEngine(t,{mode:'hang'});const controller=new AbortController();
  const task=processMedia('upscale',f.input,f.output,{signal:controller.signal});const timer=setTimeout(()=>controller.abort(),300);
  try {await assert.rejects(task,{name:'AbortError'});}finally{clearTimeout(timer);}
  assert.equal(fs.existsSync(f.output),false);assert.equal((await fsp.readdir(f.root)).some(x=>x.startsWith('.motion-media-')),false);
});
test('media: timeout and pre-abort; racing destination is preserved',async t=>{
  const f=await mediaFixture(t),controller=new AbortController();controller.abort();
  await assert.rejects(processMedia('upscale',f.input,f.output,{signal:controller.signal}),{name:'AbortError'});
  fakeEngine(t,{mode:'hang'});await assert.rejects(processMedia('upscale',f.input,f.output,{timeoutMs:100}),{code:'TIMEOUT'});
  t.mock.restoreAll();fakeEngine(t,{delay:100});
  await assert.rejects(processMedia('upscale',f.input,f.output,{onProgress:e=>{if(e.phase==='starting')fs.writeFileSync(f.output,'concurrent writer');}}),{code:'EEXIST'});
  assert.equal(await fsp.readFile(f.output,'utf8'),'concurrent writer');
});
test('real isolated npm runtimes: receipts, package detection, CLI and local bundling', {skip:process.env.MOTION_RUNTIME_SMOKE!=='1',timeout:240000}, async t=>{
  const f=await fixture(t),resources=path.resolve(__dirname,'..'),p=toolbox.paths();
  // Empty project root ensures this test cannot pass thanks to the pre-existing developer install.
  const items=toolbox.list(resources,{root:f.root});
  const results=[];
  const execute=(args,cwd)=>new Promise((resolve,reject)=>cp.execFile(process.execPath,args,{cwd,windowsHide:true,timeout:90000,maxBuffer:262144,env:{...process.env,HYPERFRAMES_PLUGIN_CWD:'',NODE_DISABLE_COMPILE_CACHE:'1',DO_NOT_TRACK:'1',DISABLE_TELEMETRY:'true'}},(error,stdout,stderr)=>error?reject(error):resolve({stdout,stderr})));
  for(const [id,version,argument] of [['remotion','4.0.540','--help'],['hyperframes','0.10.4','--version']]){
    const item=items.find(x=>x.id===id);assert.equal(item.installed,true);assert.equal(item.origin,'isolated');assert.equal(item.version,version);
    const receipt=JSON.parse(await fsp.readFile(path.join(item.installPath,'installation.json'),'utf8'));
    assert.equal(receipt.dependencies[id],version);assert.equal(receipt.scriptsExecuted,false);
    const lock=await execute([path.join(item.installPath,'validate-lock.cjs'),item.installPath],item.installPath);
    const summary=JSON.parse(lock.stdout);assert.ok(summary.packages>0);
    const cli=await execute([item.cli,argument],item.installPath);
    if(id==='hyperframes')assert.equal(cli.stdout.trim(),version);else assert.match(cli.stdout,/remotion[\s\S]*render/i);
    const modules=await execute(['-e',`const r=require('module').createRequire(process.cwd()+'/package.json'); const esbuild=r('esbuild'); const transformed=esbuild.transformSync('const count: number = 3;', {loader:'ts'}); if(!transformed.code.includes('count = 3'))throw Error('esbuild failed'); ${id==='remotion'?"const remotion=r('remotion'); if(remotion.interpolate(5,[0,10],[0,1])!==0.5)throw Error('Remotion calculation failed');":''} console.log(JSON.stringify({bundling:true,version:r('${id}/package.json').version}));`],item.installPath);
    assert.equal(JSON.parse(modules.stdout).version,version);
    results.push({id,version,origin:item.origin,path:item.path,cli:item.cli,lockPackages:summary.packages,cliProbe:argument,bundling:true,renderTested:false});
  }
  const report={checkedAt:new Date().toISOString(),results,modelCalls:0,allInstallerExecuted:false};
  const reportFile=path.join(p.base,'engines/runtime-smoke.json');await put(reportFile,JSON.stringify(report,null,2));
  t.diagnostic('Runtime evidence: '+reportFile);t.diagnostic(JSON.stringify(report));
});
test('real npm frame renders reuse existing Chrome or Edge without browser downloads', {skip:process.env.MOTION_RUNTIME_RENDER!=='1',timeout:300000}, async t=>{
  const p=toolbox.paths(),browser=[process.env.MOTION_TEST_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(x=>x && fs.existsSync(x));
  assert.ok(browser,'An existing browser is required; this test never installs one');
  const results=[];
  const env={...process.env,HYPERFRAMES_PLUGIN_CWD:'',HYPERFRAMES_BROWSER_PATH:browser,HYPERFRAMES_NO_UPDATE_CHECK:'1',HYPERFRAMES_NO_AUTO_INSTALL:'1',HYPERFRAMES_NO_TELEMETRY:'1',DO_NOT_TRACK:'1',NODE_DISABLE_COMPILE_CACHE:'1',PUPPETEER_SKIP_DOWNLOAD:'1'};
  const execute=(args,cwd)=>new Promise((resolve,reject)=>cp.execFile(process.execPath,args,{cwd,env,windowsHide:true,timeout:120000,maxBuffer:262144},(error,stdout,stderr)=>error?reject(Object.assign(error,{stdout,stderr})):resolve({stdout,stderr})));
  for(const id of ['remotion','hyperframes']){
    const root=id==='remotion'?p.remotionHome:p.hyperframesHome,dir=await fsp.mkdtemp(path.join(root,'frame-smoke-'));
    const cli=path.join(root,id==='remotion'?'node_modules/@remotion/cli/remotion-cli.js':'node_modules/hyperframes/bin/hyperframes.mjs');
    const help=await execute([cli,'--help'],dir);assert.match(help.stdout,new RegExp(id,'i'));
    let output,render;
    if(id==='remotion'){
      const entry=path.join(dir,'index.jsx');output=path.join(dir,'frame.png');
      await put(entry,`import React from 'react'; import {registerRoot,Composition,AbsoluteFill,useCurrentFrame} from 'remotion'; const Scene=()=>{const f=useCurrentFrame();return <AbsoluteFill style={{background:'#132b46'}}><div style={{position:'absolute',left:24,top:36,width:18,height:18,background:'#ff703b',transform:'translateX('+f*80/24+'px)'}}/></AbsoluteFill>};registerRoot(()=> <Composition id="Smoke" component={Scene} width={160} height={90} durationInFrames={24} fps={24}/>);`);
      render=await execute([cli,'still',entry,'Smoke',output,'--frame=12','--browser-executable='+browser,'--disable-ask-ai','--log=error'],dir);
    }else{
      await fsp.copyFile(path.join(p.vendorDir,'gsap.min.js'),path.join(dir,'gsap.min.js'));
      await put(path.join(dir,'index.html'),`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0}#main{position:relative;width:160px;height:90px;background:#132b46;overflow:hidden}#clip{position:absolute;inset:0;width:160px;height:90px}#box{position:absolute;left:24px;top:36px;width:18px;height:18px;background:#ff703b}</style></head><body><div id="main" data-composition-id="main" data-width="160" data-height="90" data-duration="1" data-fps="24"><div id="clip" class="clip" data-start="0" data-duration="1" data-track-index="0"><div id="box"></div></div></div><script src="gsap.min.js"></script><script>window.__timelines={main:gsap.timeline({paused:true}).to('#box',{x:80,duration:1,ease:'none'})};</script></body></html>`);
      const outputDir=path.join(dir,'frames');
      render=await execute([cli,'snapshot',dir,'--at','0.5','--no-end','--keep','--output',outputDir,'--json'],dir);
      const files=(await fsp.readdir(outputDir)).filter(x=>x.endsWith('.png'));assert.equal(files.length,1);output=path.join(outputDir,files[0]);
    }
    const bytes=await fsp.readFile(output);assert.deepEqual(bytes.subarray(0,8),Buffer.from([137,80,78,71,13,10,26,10]));assert.equal(bytes.readUInt32BE(16),160);assert.equal(bytes.readUInt32BE(20),90);
    const inspected=cp.spawnSync(p.rembgPython,['-I','-B','-c','from PIL import Image; import json,sys; im=Image.open(sys.argv[1]).convert("RGB"); points=[(x,y) for y in range(im.height) for x in range(im.width) if im.getpixel((x,y))[0]>220 and 70<im.getpixel((x,y))[1]<160 and im.getpixel((x,y))[2]<100]; print(json.dumps({"orangePixels":len(points),"left":min((x for x,y in points),default=-1),"top":min((y for x,y in points),default=-1)}))',output],{encoding:'utf8',windowsHide:true,timeout:15000});
    assert.equal(inspected.status,0,inspected.stderr);const pixels=JSON.parse(inspected.stdout);assert.ok(pixels.orangePixels>=300,JSON.stringify({id,output,pixels}));assert.equal(pixels.left,64);assert.equal(pixels.top,36);
    results.push({id,browser,output,width:160,height:90,time:0.5,pixels,helpPassed:true,renderPassed:true,stdout:render.stdout.slice(-2000),stderr:render.stderr.slice(-1000)});
  }
  const report={checkedAt:new Date().toISOString(),syntheticOnly:true,browserDownloaded:false,modelCalls:0,results};
  const reportFile=path.join(p.base,'engines/frame-smoke.json');await put(reportFile,JSON.stringify(report,null,2));
  t.diagnostic('Frame evidence: '+reportFile);t.diagnostic(JSON.stringify(report));
});
test('real Windows CPU/Vulkan smoke on synthetic thumbnails only', {skip:process.env.MOTION_TOOLBOX_SMOKE!=='1',timeout:240000}, async t=>{
  assert.equal(process.platform,'win32');const p=toolbox.paths();
  const dir=await fsp.mkdtemp(path.join(p.base,'toolbox-smoke-'));
  const input=path.join(dir,'synthetic.png');await put(input,png(96,64));const before=crypto.createHash('sha256').update(await fsp.readFile(input)).digest('hex');
  const results=[];
  for(const kind of ['remove-background','upscale']){
    const events=[];const result=await processMedia(kind,input,path.join(dir,kind+'.png'),{onProgress:e=>events.push(e)});
    assert.equal(result.width,kind==='upscale'?384:96);assert.equal(result.height,kind==='upscale'?256:64);assert.equal(events.at(-1).progress,1);results.push(result);
  }
  const inspect=cp.spawnSync(p.rembgPython,['-I','-B','-c','from PIL import Image; import json,sys; im=Image.open(sys.argv[1]); im.load(); up=Image.open(sys.argv[2]).convert("RGB"); up.load(); print(json.dumps({"mode":im.mode,"alpha":im.getchannel("A").getextrema(),"upscaleRGB":up.getextrema()}))',results[0].output,results[1].output],{encoding:'utf8',windowsHide:true});
  assert.equal(inspect.status,0,inspect.stderr);const alpha=JSON.parse(inspect.stdout);assert.equal(alpha.mode,'RGBA');assert.ok(alpha.alpha[0]<alpha.alpha[1],'mask must contain distinct alpha values');assert.ok(alpha.upscaleRGB.some(([a,b])=>b-a>50),'upscale must not be black/constant');
  assert.equal(crypto.createHash('sha256').update(await fsp.readFile(input)).digest('hex'),before);
  // Exercise an actual running Vulkan invocation, not merely a pre-aborted request.
  for(const kind of ['remove-background','upscale']){
    const controller=new AbortController(),cancelOutput=path.join(dir,kind+'-cancelled.png');let timer;
    const task=processMedia(kind,input,cancelOutput,{signal:controller.signal,onProgress:e=>{if(e.phase==='processing' && !timer)timer=setTimeout(()=>controller.abort(),100);}});
    try{await assert.rejects(task,{name:'AbortError'});}finally{clearTimeout(timer);}
    assert.equal(fs.existsSync(cancelOutput),false);assert.equal((await fsp.readdir(dir)).some(x=>x.startsWith('.motion-media-')),false);
  }
  const report={checkedAt:new Date().toISOString(),syntheticOnly:true,inputSHA256:before,alpha,results,cancellation:'passed'};
  await put(path.join(dir,'results.json'),JSON.stringify(report,null,2));t.diagnostic('Synthetic artifacts: '+dir);t.diagnostic(JSON.stringify(report));
});
