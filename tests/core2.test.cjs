'use strict';

// Independent model tests: no Electron, media process, network or filesystem writes.
// Stable v2 contract: source end is derived from in + duration * speed;
// out is not a stored field. Failing regressions remain enabled.
const {test, describe}=require('node:test');
const assert=require('node:assert/strict');
const {initial, migrate, validate, validateMedia, sceneFromMedia, splitScene}=require('../core.cjs');

const VIDEO='a'.repeat(64), IMAGE='b'.repeat(64), AUDIO='c'.repeat(64), SILENT='d'.repeat(64), MISSING='e'.repeat(64);
const assets=[
  {id:VIDEO,name:'video.mp4',kind:'video',duration:12,audio:'audio.wav'},
  {id:IMAGE,name:'image.png',kind:'image',duration:0,audio:null},
  {id:AUDIO,name:'voice.wav',kind:'audio',duration:20,audio:'audio.wav'},
  {id:SILENT,name:'silent.mp4',kind:'video',duration:12,audio:null}
];
const storeOf=(items=assets)=>({get(id){const a=items.find(x=>x.id===id);if(!a)throw Error('Unknown asset '+id);return structuredClone(a)}});
const store=storeOf();
const near=(actual,expected,message)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<1e-9,`${message||'value'}: ${actual} != ${expected}`);
const invalidNumbers=[NaN,Infinity,-Infinity,'1'];
function rejectsEach(values,check,label){
  const accepted=[];
  for(const v of values){try{check(v);accepted.push(String(v))}catch{}}
  assert.deepEqual(accepted,[],`${label}: invalid values accepted`);
}

// A genuine v1-shaped fixture, matching the previous three-scene project.
// Deliberately not constructed from initial(), which now returns version 2.
function legacy(){return {
  version:1,revision:7,name:'Nouveau regard',format:'16:9',fps:30,
  accent:'#c1e5d2',background:'#102c25',brief:'Papier sans son',
  scenes:[
    {id:'7f396226-3250-4f29-9ef1-9151ebadb990',title:'Un nouveau\nregard.',subtitle:'L’essentiel, en mouvement.',duration:4,style:'editorial'},
    {id:'860d0bb7-31e7-4c7f-b7d0-6c98402928a9',title:'Place aux\nidées.',subtitle:'Dessiner. Ajuster. Partager.',duration:4,style:'orbit'},
    {id:'4019e4b9-fd15-48fd-97c1-635ec05fcb38',title:'À vous\nde jouer.',subtitle:'MOTION STUDIO',duration:3,style:'paper'}
  ],modules:['quality','papercraft','gsap-core'],moduleOverrides:{sound:false,'gsap-core':true}
}}
function audioTrack(overrides={}){return {id:'audio-1',sourceId:AUDIO,start:1,in:2,duration:3,speed:2,volume:1,muted:false,fadeIn:0,fadeOut:0,...overrides}}
function layer(type,overrides={}){return {id:'layer-'+type,type,start:0,duration:2,x:10,y:20,size:.1,opacity:1,animation:'none',
  ...(type==='text'?{text:'Overlay',color:'#ffffff'}:type==='image'?{sourceId:IMAGE}:{shape:'rectangle',color:'#ffffff'}),...overrides}}
function project(){const p=initial();p.media=[VIDEO,IMAGE,AUDIO,SILENT];p.scenes=[{...sceneFromMedia(assets[0],30),id:'scene-video',in:2,speed:2,duration:3}];return p}
const checked=p=>validateMedia(validate(p),store);

describe('v1 migration and v2 state',()=>{
  test('real v1 preserves scene IDs, content, order, timings and manual choices',()=>{
    const old=legacy(),before=structuredClone(old),p=validate(old);
    assert.equal(p.version,2);assert.equal(p.revision,7);assert.equal(p.resolution,720);
    for(const key of ['name','format','fps','accent','background','brief','modules','moduleOverrides'])assert.deepEqual(p[key],old[key]);
    p.scenes.forEach((s,i)=>{assert.equal(s.kind,'title');for(const key of Object.keys(old.scenes[i]))assert.deepEqual(s[key],old.scenes[i][key])});
    assert.deepEqual([p.media,p.audio,p.layers],[[],[],[]]);assert.deepEqual(old,before);
  });
  test('old project without moduleOverrides remains readable',()=>{const p=legacy();delete p.moduleOverrides;assert.deepEqual(validate(p).moduleOverrides,{})});
  test('migration is idempotent and independent of the input',()=>{const old=legacy(),p=migrate(old);assert.deepEqual(migrate(p),p);p.scenes[0].title='Changed';assert.notEqual(old.scenes[0].title,p.scenes[0].title)});
  test('v1 square retains its actual previous 1080x1080 export resolution',()=>{const p=legacy();p.format='1:1';assert.equal(validate(p).resolution,1080)});
  test('v1 portrait retains its previous 720 resolution',()=>{const p=legacy();p.format='9:16';assert.equal(validate(p).resolution,720)});
  test('v2 validation neither mutates nor aliases caller state',()=>{
    const input=project();input.audio=[audioTrack()];input.layers=[layer('text')];const before=structuredClone(input),p=checked(input);
    assert.deepEqual(input,before);p.scenes[0].transform.scale=2;p.audio[0].volume=0;p.layers[0].text='Changed';p.media.pop();assert.deepEqual(input,before);
  });
  test('normalization and JSON round trip are stable',()=>{const p=checked(project());assert.deepEqual(checked(p),p);assert.deepEqual(checked(JSON.parse(JSON.stringify(p))),p)});
  test('initial projects have independent arrays and scene IDs',()=>{const a=initial(),b=initial();assert.notEqual(a.scenes[0].id,b.scenes[0].id);a.media.push(VIDEO);a.scenes[0].title='Changed';assert.deepEqual(b.media,[]);assert.notEqual(a.scenes[0].title,b.scenes[0].title);validate(b)});
  test('invalid/future project versions are rejected',()=>rejectsEach([0,3,'2',null],v=>validate({...initial(),version:v}),'version'));
  test('revision must be a nonnegative safe integer',()=>rejectsEach([...invalidNumbers,-1,.5,null,Number.MAX_SAFE_INTEGER+1],v=>validate({...initial(),revision:v}),'revision'));
  test('empty timelines and aggregate duration beyond four hours are rejected',()=>{
    const p=initial();p.scenes=[];assert.throws(()=>validate(p));p.scenes=[{...initial().scenes[0],id:'a',duration:14400},{...initial().scenes[0],id:'b',duration:1}];assert.throws(()=>validate(p));
  });
  test('exactly four hours in integer frames is accepted despite fractional-second sums',()=>{
    for(const [fps,count,frames] of [[24,66,1001],[25,108,7],[30,99,1001],[50,140,7],[60,92,1001]]){
      const p=initial(),template=p.scenes[0];p.fps=fps;
      p.scenes=Array.from({length:count},(_,i)=>({...template,id:'boundary-'+i,
        duration:(i===count-1?14400*fps-(count-1)*frames:frames)/fps}));
      const normalized=validate(p);
      assert.equal(normalized.scenes.reduce((n,s)=>n+Math.round(s.duration*fps),0),14400*fps);
    }
  });
  test('four hours plus a single frame remains over the limit at every project fps',()=>{
    for(const fps of [24,25,30,50,60]){
      const p=initial(),template=p.scenes[0];p.fps=fps;
      p.scenes=[{...template,id:'long',duration:14400},{...template,id:'extra',duration:1/fps}];
      assert.throws(()=>validate(p));
    }
  });
  test('explicit zero opacity/volume/corrections survive defaults',()=>{const p=project(),s=p.scenes[0];s.volume=0;s.muted=true;s.transform={...s.transform,opacity:0,brightness:0,contrast:0,saturation:0};p.audio=[audioTrack({volume:0,muted:true})];const v=checked(p);assert.equal(v.scenes[0].volume,0);assert.equal(v.audio[0].volume,0);for(const k of ['opacity','brightness','contrast','saturation'])assert.equal(v.scenes[0].transform[k],0)});
});

describe('numeric validation, transforms and identifiers',()=>{
  for(const field of ['duration','in','speed','volume','fadeIn','fadeOut'])test('scene rejects nonfinite/non-numeric '+field,()=>rejectsEach(invalidNumbers,v=>{const p=project();p.scenes[0][field]=v;validate(p)},field));
  for(const field of ['x','y','scale','rotation','opacity','brightness','contrast','saturation'])test('transform rejects nonfinite/non-numeric '+field,()=>rejectsEach(invalidNumbers,v=>{const p=project();p.scenes[0].transform[field]=v;validate(p)},field));
  test('transform bounds and fit are enforced',()=>{
    const bad={fit:['stretch'],x:[-201,201],y:[-201,201],scale:[0,-1,10.01],rotation:[-361,361],opacity:[-.01,1.01],brightness:[-.01,3.01],contrast:[-.01,3.01],saturation:[-.01,3.01]};
    for(const [key,values] of Object.entries(bad))rejectsEach(values,v=>{const p=project();p.scenes[0].transform[key]=v;validate(p)},key);
  });
  test('speed bounds reject zero, reverse and unsupported factors',()=>rejectsEach([0,-1,.249,4.001],v=>{const p=project();p.scenes[0].speed=v;validate(p)},'speed'));
  test('fades cannot be negative or longer than their clip',()=>{for(const field of ['fadeIn','fadeOut'])rejectsEach([-.01,3.01],v=>{const p=project();p.scenes[0][field]=v;validate(p)},field)});
  test('scene IDs cannot be empty, paths or oversized',()=>rejectsEach(['','../escape','a/b','a\\b','a'.repeat(101)],id=>{const p=project();p.scenes[0].id=id;validate(p)},'id'));
  test('all scene/audio/layer IDs share one uniqueness namespace',()=>{
    for(const variant of ['scene','audio','layer','audio-layer']){const p=project();if(variant==='scene')p.scenes.push(structuredClone(p.scenes[0]));if(variant==='audio')p.audio=[audioTrack({id:p.scenes[0].id})];if(variant==='layer')p.layers=[layer('text',{id:p.scenes[0].id})];if(variant==='audio-layer'){p.audio=[audioTrack()];p.layers=[layer('text',{id:p.audio[0].id})]}assert.throws(()=>validate(p),variant)}
  });
  test('media IDs reject URLs, traversal and invalid hashes',()=>{for(const id of ['../a','studio-media://asset/'+VIDEO+'/preview',VIDEO.toUpperCase(),'a'.repeat(63),'z'.repeat(64)]){const p=project();p.scenes[0].sourceId=id;assert.throws(()=>validate(p));p.scenes[0].sourceId=VIDEO;p.media=[id];assert.throws(()=>validate(p))}});
  test('repeated valid media IDs normalize to one entry',()=>{const p=project();p.media.push(VIDEO,IMAGE);assert.deepEqual(checked(p).media,[VIDEO,IMAGE,AUDIO,SILENT])});
  test('malformed audio/layer collections are not silently discarded',()=>{for(const field of ['audio','layers'])rejectsEach([false,0,''],v=>validate({...initial(),[field]:v}),field)});
});

describe('media/audio/layer references and source bounds',()=>{
  test('mixed project resolves video, image, audio and all overlay kinds',()=>{const p=project();p.scenes.push(sceneFromMedia(assets[1]));p.audio=[audioTrack(),audioTrack({id:'video-audio',sourceId:VIDEO})];p.layers=[layer('text'),layer('image'),layer('shape')];checked(p)});
  test('unresolved library entry is rejected even when unused',()=>{const p=project();p.media.push(MISSING);assert.throws(()=>checked(p))});
  test('references must exist both in the registry and project library',()=>{
    for(const target of ['scene','audio','layer'])for(const absence of ['registry','project']){const p=project();const id=target==='scene'?VIDEO:target==='audio'?AUDIO:IMAGE;let ref=p.scenes[0];if(target==='audio'){p.audio=[audioTrack()];ref=p.audio[0]}if(target==='layer'){p.layers=[layer('image')];ref=p.layers[0]}if(absence==='registry'){ref.sourceId=MISSING;p.media.push(MISSING)}else p.media=p.media.filter(x=>x!==id);assert.throws(()=>checked(p),target+'/'+absence)}
  });
  test('audio assets cannot be visual scenes; video cannot be an image overlay',()=>{const p=project();p.scenes[0].sourceId=AUDIO;assert.throws(()=>checked(p));p.scenes[0].sourceId=VIDEO;p.layers=[layer('image',{sourceId:VIDEO})];assert.throws(()=>checked(p));assert.throws(()=>sceneFromMedia(assets[2]))});
  test('audio tracks require an available audio stream',()=>{for(const id of [SILENT,IMAGE]){const p=project();p.audio=[audioTrack({sourceId:id})];assert.throws(()=>checked(p))}});
  test('valid speed-adjusted trims may end exactly at source end',()=>{for(const speed of [.25,.5,1,2,4]){const p=project();Object.assign(p.scenes[0],{in:2,speed,duration:10/speed});checked(p)}});
  test('video/audio source overshoot is rejected',()=>{const p=project();Object.assign(p.scenes[0],{in:10,duration:2,speed:2});assert.throws(()=>checked(p));p.scenes[0].in=0;p.audio=[audioTrack({in:19,duration:2,speed:2})];assert.throws(()=>checked(p))});
  test('video starting exactly at EOF has no playable source frame',()=>{const p=project();Object.assign(p.scenes[0],{in:12,duration:1/p.fps,speed:1});assert.throws(()=>checked(p))});
  test('audio starting exactly at EOF has no playable source sample',()=>{const p=project();p.audio=[audioTrack({in:20,duration:1/p.fps,speed:1})];assert.throws(()=>checked(p))});
  test('corrupt nonfinite registry duration cannot disable bounds checks',()=>{const p=validate(project());for(const duration of [NaN,Infinity])assert.throws(()=>validateMedia(p,storeOf(assets.map(a=>a.id===VIDEO?{...a,duration}:a))))});
  test('image duration is independent of zero source duration',()=>{const p=project();p.scenes=[{...sceneFromMedia(assets[1]),duration:17.5}];near(checked(p).scenes[0].duration,17.5)});
  test('factory creates unique independent clips and fits video to available frames',()=>{const a=sceneFromMedia({...assets[0],duration:12.01},30),b=sceneFromMedia(assets[0],30);assert.notEqual(a.id,b.id);near(a.duration,12);a.transform.scale=3;assert.equal(b.transform.scale,1);assert.equal(a.sourceId,VIDEO)});
  for(const field of ['start','in','duration','speed','volume','fadeIn','fadeOut'])test('audio rejects nonfinite/non-numeric '+field,()=>rejectsEach(invalidNumbers,v=>{const p=project();p.audio=[audioTrack({[field]:v})];validate(p)},field));
  for(const field of ['start','duration','x','y','size','opacity'])test('layer rejects nonfinite/non-numeric '+field,()=>rejectsEach(invalidNumbers,v=>{const p=project();p.layers=[layer('text',{[field]:v})];validate(p)},field));
  test('invalid overlay type, color, animation and shape are rejected',()=>{
    for(const bad of [layer('unknown'),layer('text',{color:'red'}),layer('text',{text:12}),layer('text',{animation:'javascript'}),layer('shape',{shape:'triangle'})]){const p=project();p.layers=[bad];assert.throws(()=>validate(p))}
  });
});

test('source end is derived for video/audio and split clips without storing out',()=>{
  const p=project();p.audio=[audioTrack()];const normalized=checked(p);
  for(const clip of [normalized.scenes[0],normalized.audio[0]]){
    assert.equal(Object.hasOwn(clip,'out'),false);
    near(clip.in+clip.duration*clip.speed,8,'derived source end');
  }
  const [left,right]=splitScene(normalized.scenes[0],1,30);
  near(left.in+left.duration*left.speed,right.in,'split source continuity');
  near(right.in+right.duration*right.speed,8,'preserved source end');
  assert.equal(Object.hasOwn(left,'out'),false);assert.equal(Object.hasOwn(right,'out'),false);
});

describe('optional input out is validated, then removed (never canonical)',()=>{
  test('coherent optional out is removed from video/audio without changing canonical fields',()=>{
    const p=project();p.scenes[0].out=8;p.audio=[audioTrack({out:8})];
    const before=structuredClone(p),normalized=checked(p);
    for(const clip of [normalized.scenes[0],normalized.audio[0]]){
      assert.equal(Object.hasOwn(clip,'out'),false);
      assert.deepEqual([clip.in,clip.duration,clip.speed],[2,3,2]);
      near(clip.in+clip.duration*clip.speed,8,'derived source end');
    }
    assert.deepEqual(p,before);
  });
  for(const target of ['video','audio']){
    test(target+' rejects an invalid optional out',()=>rejectsEach([...invalidNumbers,0,1,2],out=>{
      const p=project();if(target==='video')p.scenes[0].out=out;else p.audio=[audioTrack({out})];checked(p);
    },target+'.out'));
    test(target+' rejects optional out contradicting in/duration/speed',()=>{
      const p=project();if(target==='video')p.scenes[0].out=10;else p.audio=[audioTrack({out:10})];
      assert.throws(()=>checked(p));
    });
  }
  test('split removes optional out from both parts and conserves the derived endpoint',()=>{
    const s={...project().scenes[0],in:2,duration:4,speed:2,out:10},before=structuredClone(s);
    const [left,right]=splitScene(s,1,30);
    assert.equal(Object.hasOwn(left,'out'),false);assert.equal(Object.hasOwn(right,'out'),false);
    near(left.in+left.duration*left.speed,right.in,'source continuity');
    near(right.in+right.duration*right.speed,10,'preserved source end');assert.deepEqual(s,before);
  });
});

describe('split invariants',()=>{
  test('split conserves source interval, duration and identity across supported speeds/fps',()=>{
    for(const fps of [24,25,30,50,60])for(const speed of [.25,.5,1,2,4]){
      const s={...project().scenes[0],duration:4,in:1,speed,fadeIn:.2,fadeOut:.4},before=structuredClone(s),[a,b]=splitScene(s,1,fps);
      near(a.duration+b.duration,s.duration,'total');near(a.in,s.in,'left source start');near(b.in,s.in+a.duration*speed,'source continuity');near(b.in+b.duration*speed,s.in+s.duration*speed,'source end');
      assert.equal(a.id,s.id);assert.notEqual(b.id,s.id);assert.equal(a.sourceId,s.sourceId);assert.equal(b.sourceId,s.sourceId);assert.equal(a.fadeOut,0);assert.equal(b.fadeIn,0);assert.equal(b.transition,'cut');assert.deepEqual(s,before);
      a.transform.scale=2;assert.equal(b.transform.scale,s.transform.scale);assert.equal(s.transform.scale,before.transform.scale);
    }
  });
  test('split rejects endpoints and clips too short to split',()=>{const s=project().scenes[0];for(const t of [-1,0,s.duration,s.duration+1])assert.throws(()=>splitScene(s,t,30));assert.throws(()=>splitScene({...s,duration:1/30},1/60,30))});
  test('split rejects NaN time instead of creating two corrupt clips',()=>assert.throws(()=>splitScene(project().scenes[0],NaN,30)));
  test('every interior integer-frame cut remains valid despite floating point rounding',()=>{
    const failures=[];
    for(const fps of [24,25,30,50,60])for(let frames=2;frames<=120;frames++)for(const cut of new Set([1,frames-1,Math.floor(frames/2)])){
      const s={...project().scenes[0],in:0,speed:1,duration:frames/fps};
      try{const parts=splitScene(s,cut/fps,fps);const p=project();p.fps=fps;p.scenes=parts;const normalized=validate(p);near(normalized.scenes.reduce((n,x)=>n+x.duration,0),frames/fps,'split total')}
      catch(e){failures.push({fps,frames,cut,error:e.message})}
    }
    assert.equal(failures.length,0,JSON.stringify(failures.slice(0,8))+'; failures='+failures.length);
  });
  test('repeated splits preserve total frame count and original source endpoint',()=>{
    const fps=30,original={...project().scenes[0],duration:10,in:1,speed:.5};let tail=original;const parts=[];
    for(let i=0;i<19;i++){const [a,b]=splitScene(tail,.5,fps);parts.push(a);tail=b}parts.push(tail);
    assert.equal(new Set(parts.map(s=>s.id)).size,parts.length);assert.equal(parts.reduce((n,s)=>n+Math.round(s.duration*fps),0),300);near(tail.in+tail.duration*tail.speed,6);
  });
});
