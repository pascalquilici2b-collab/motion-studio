'use strict';
const {_electron}=require('playwright'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process'),{PNG}=require('pngjs'),{FF,probe}=require('../media.cjs');
(async()=>{
 const root=path.resolve(__dirname,'..'),data=path.join(root,'qa','production-size-'+Date.now());fs.mkdirSync(data,{recursive:true});
 const env={...process.env,MOTION_TEST_HOME:data,MOTION_TEST_HIDE:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const displayScale=Number(process.env.MOTION_TEST_SCALE||2);
 const app=await _electron.launch({executablePath:process.env.MOTION_EXE||require('electron'),args:[...(process.env.MOTION_EXE?[]:[root]),'--force-device-scale-factor='+displayScale],env,timeout:180000});
 try{
  const page=await app.firstWindow();await page.waitForFunction(()=>document.getElementById('projectName').value);
  const call=(name,data)=>page.evaluate(({name,data})=>studio.call(name,data),{name,data});
  const html=`<!doctype html><html><body style="margin:0;overflow:hidden"><canvas id="c"></canvas><script>
const c=document.getElementById('c'),x=c.getContext('2d');c.width=innerWidth;c.height=innerHeight;
window.renderAt=t=>{x.fillStyle='black';x.fillRect(0,0,c.width,c.height);for(const [color,l,top] of [['red',0,0],['lime',c.width-24,0],['blue',0,c.height-24],['yellow',c.width-24,c.height-24]]){x.fillStyle=color;x.fillRect(l,top,24,24)}x.fillStyle='white';x.fillRect(100+200*t,c.height/2,100,24)};window.__ready=true;
</script></body></html>`;
  const reports=[];
  for(const [format,resolution,width,height] of [['16:9',1080,1920,1080],['9:16',2160,2160,3840]]){
   let project=(await call('get')).project;project.format=format;project.resolution=resolution;project.fps=24;
   await call('save',{project,revision:project.revision});project=(await call('get')).project;
   const film=await call('production-create',{revision:project.revision,name:'Dimension '+width+'x'+height,html,settings:{seconds:.5,heroMinWidth:0}});
   await call('production-render',{id:film.id});let job;
   for(let i=0;i<1200;i++){job=await call('production-job');if(job.state!=='running')break;await page.waitForTimeout(250);}
   assert.equal(job.state,'done',job.error);assert.equal(job.report.seek.match,true);
   const info=await probe(job.output),video=info.streams.find(s=>s.codec_type==='video');
   assert.equal(video.width,width);assert.equal(video.height,height);assert.equal(video.nb_frames,'12');
   const decoded=spawnSync(FF(),['-v','error','-i',job.output,'-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1'],{maxBuffer:50*1024**2,windowsHide:true});
   assert.equal(decoded.status,0,String(decoded.stderr));const image=PNG.sync.read(decoded.stdout);
   for(const [x,y,rgb] of [[8,8,[255,0,0]],[width-9,8,[0,255,0]],[8,height-9,[0,0,255]],[width-9,height-9,[255,255,0]],[110,height/2+8,[255,255,255]],[210,height/2+8,[0,0,0]]]){
    const offset=(y*width+x)*4;for(let k=0;k<3;k++)assert.ok(Math.abs(image.data[offset+k]-rgb[k])<35,`Cropped or scaled ${width}x${height} at ${x},${y}`);
   }
   reports.push({width,height,frames:12,corners:true,fixedPixelGeometry:true,seek:true});
  }
  fs.writeFileSync(path.join(data,'result.json'),JSON.stringify({ok:true,displayScale,reports},null,2));
  await app.close();console.log(JSON.stringify({ok:true,data,reports}));
 }catch(e){await app.evaluate(({app})=>app.exit(1)).catch(()=>{});throw e;}
})().catch(e=>{console.error(e);process.exitCode=1;});
