'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {initial,validate,validateMedia,validateDocuments,sceneFromMedia}=require('../core.cjs');
const IMAGE='a'.repeat(64),VIDEO='b'.repeat(64),AUDIO='c'.repeat(64),MISSING='d'.repeat(64);
const assets=[{id:IMAGE,kind:'image',name:'image.png',duration:0},{id:VIDEO,kind:'video',name:'video.mp4',duration:8,audio:'audio.wav'},{id:AUDIO,kind:'audio',name:'voice.wav',duration:8,audio:'audio.wav'}];
const store={get(id){const asset=assets.find(a=>a.id===id);if(!asset)throw Error('Missing media');return asset}};

test('new roles default to independent empty arrays in new, old v2 and migrated v1 projects',()=>{
 const first=initial(),second=initial();
 for(const field of ['contextMedia','compositionDocuments']){assert.deepEqual(first[field],[]);first[field].push(IMAGE);assert.deepEqual(second[field],[])}
 for(const version of [1,2]){
  const p={...initial(),version,media:version===2?[IMAGE]:[],documents:[VIDEO]};delete p.contextMedia;delete p.compositionDocuments;
  const before=structuredClone(p),normalized=validate(p);
  assert.deepEqual(normalized.contextMedia,[]);assert.deepEqual(normalized.compositionDocuments,[]);
  assert.deepEqual(normalized.media,p.media);assert.deepEqual(normalized.documents,p.documents);assert.deepEqual(p,before);
 }
});

test('normalization deduplicates within roles while preserving explicit overlap, order and caller state',()=>{
 const p={...initial(),media:[VIDEO,IMAGE,VIDEO],contextMedia:[IMAGE,AUDIO,IMAGE],documents:[VIDEO,IMAGE,VIDEO],compositionDocuments:[IMAGE,AUDIO,IMAGE]},before=structuredClone(p),normalized=validate(p);
 for(const field of ['media','documents'])assert.deepEqual(normalized[field],[VIDEO,IMAGE]);
 for(const field of ['contextMedia','compositionDocuments'])assert.deepEqual(normalized[field],[IMAGE,AUDIO]);
 assert.deepEqual(validate(JSON.parse(JSON.stringify(normalized))),normalized);
 normalized.contextMedia.pop();normalized.compositionDocuments.pop();assert.deepEqual(p,before);
});

for(const field of ['contextMedia','compositionDocuments'])test(field+' rejects malformed, non-SHA256 and oversized selections',()=>{
 for(const value of [null,false,0,'',{},[null],['../asset'],['a'.repeat(63)],['A'.repeat(64)],['z'.repeat(64)],Array(1001).fill(IMAGE)])assert.throws(()=>validate({...initial(),[field]:value}),field);
});

test('each role can hold 1000 IDs without sharing its limit or granting the other role',()=>{
 const ids=Array.from({length:2000},(_,i)=>i.toString(16).padStart(64,'0'));
 const p=validate({...initial(),media:ids.slice(0,1000),contextMedia:ids.slice(1000),documents:ids.slice(0,1000),compositionDocuments:ids.slice(1000)});
 assert.equal(new Set([...p.media,...p.contextMedia]).size,2000);assert.equal(new Set([...p.documents,...p.compositionDocuments]).size,2000);
 for(const field of ['media','contextMedia','documents','compositionDocuments'])assert.throws(()=>validate({...p,[field]:[...p[field],MISSING]}));
});

test('unused context media must exist in the store and do not become montage media',()=>{
 const p=validate({...initial(),contextMedia:[IMAGE,VIDEO,AUDIO]});assert.equal(validateMedia(p,store),p);assert.deepEqual(p.media,[]);
 assert.throws(()=>validateMedia(validate({...p,contextMedia:[...p.contextMedia,MISSING]}),store),/Missing media/);
});

for(const target of ['scene','audio','layer'])test('context-only media cannot be used by a '+target+' until explicitly selected for montage',()=>{
 const p=initial(),sourceId=target==='scene'?VIDEO:target==='audio'?AUDIO:IMAGE;p.contextMedia=[sourceId];
 if(target==='scene')p.scenes=[sceneFromMedia(store.get(sourceId))];
 if(target==='audio')p.audio=[{id:'audio',sourceId,start:0,in:0,duration:2}];
 if(target==='layer')p.layers=[{id:'image',sourceId,type:'image',start:0,duration:2,x:0,y:0,size:.2}];
 assert.throws(()=>validateMedia(validate(p),store),/bibliothèque|Piste audio|calque/);
 p.media=[sourceId];const normalized=validateMedia(validate(p),store);assert.deepEqual(normalized.media,[sourceId]);assert.deepEqual(normalized.contextMedia,[sourceId]);
});

test('document validation resolves both roles once, without changing either selection',()=>{
 const p=validate({...initial(),documents:[IMAGE,VIDEO],compositionDocuments:[VIDEO,AUDIO]}),before=structuredClone(p),visited=[];
 assert.equal(validateDocuments(p,{get(id){visited.push(id);return {id}}}),p);assert.deepEqual(visited,[IMAGE,VIDEO,AUDIO]);assert.deepEqual(p,before);
});

test('missing documents in either role and absent composition-document stores are rejected',()=>{
 const empty=validate(initial());assert.equal(validateDocuments(empty),empty);
 for(const field of ['documents','compositionDocuments']){
  const p=validate({...initial(),[field]:[MISSING]});assert.throws(()=>validateDocuments(p),/Bibliothèque de documents indisponible/);
  assert.throws(()=>validateDocuments(p,{get(){throw Error('Missing document')}}),/Missing document/);
 }
});
