'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Storyboards,validate,fingerprint}=require('../storyboard.cjs');
const {initial,validate:validateProject}=require('../core.cjs');
const content=()=>({reformulation:'Une affiche animée pour notre exposition.',direction:'Fond sombre et lettres crème.',audio:'Piano discret.',scenes:[{title:'Ouverture',description:'Le nom apparaît.',motion:'Lettres qui glissent sur 12 images.',duration:2,screenText:'EXPOSITION',audio:'Une note.',sourceIds:[]},{title:'Invitation',description:'Date et lieu au centre.',motion:'Arrêt de lecture.',duration:3,screenText:'Vendredi',audio:'Accord final.',sourceIds:[]}]});
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'motion-storyboard-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const project=initial();return {root,project,store:new Storyboards(root)}}
test('preparing persists a separate proposal and survives restart without changing the project',t=>{
 const {root,project,store}=fixture(t),before=JSON.stringify(project),draft=store.create(content(),project,project,{provider:'codex',mode:'html'});
 assert.equal(JSON.stringify(project),before);assert.equal(draft.version,1);assert.equal(draft.options.provider,'codex');
 const reopened=new Storyboards(root).get(project);assert.deepEqual(reopened.draft,draft);assert.equal(reopened.stale,false);
 const approved=store.approve({storyboardId:draft.id,storyboardVersion:1,revision:project.revision},project);assert.equal(approved.settings.seconds,5);assert.deepEqual(approved.approvedStoryboard,content());
});
test('regeneration retains the previous proposal; failed and cancelled attempts do not replace it',t=>{
 const {project,store}=fixture(t),first=store.create(content(),project,project);
 const next=content();next.reformulation='Une autre proposition';const second=store.create(next,project,project);assert.equal(store.get(project).draft.id,second.id);assert.equal(store.get(project,first.id).draft.id,first.id);
 assert.throws(()=>store.create({...content(),scenes:[]},project,project));
 const controller=new AbortController();controller.abort();assert.throws(()=>store.create(content(),project,project,{},controller.signal),/annulée/);
 assert.equal(store.get(project).draft.id,second.id);assert.equal(store.get(project).history.length,2);
 assert.deepEqual(store.context(first.id,'Moins de texte'),{previous:content(),feedback:'Moins de texte'});
});
test('manual editing uses optimistic versions and approval cannot use an old version',t=>{
 const {project,store}=fixture(t),first=store.create(content(),project,project),edited=content();edited.scenes[0].duration=4;
 const saved=store.save({id:first.id,version:1,revision:project.revision,content:edited},project);assert.equal(saved.version,2);
 assert.throws(()=>store.save({id:first.id,version:1,revision:project.revision,content:content()},project),/ailleurs/);
 assert.throws(()=>store.approve({storyboardId:first.id,storyboardVersion:1,revision:project.revision},project),/changé/);
 assert.equal(store.approve({storyboardId:first.id,storyboardVersion:2,revision:project.revision},project).settings.seconds,7);
});
test('changed or replaced projects reject late preparation, draft edits and approval',t=>{
 const {project,store}=fixture(t),first=store.create(content(),project,project);
 for(const change of [p=>{p.revision++;p.accent='#ff0000'},p=>p.brief='Autre projet, même révision',p=>p.media.push('new-media')]){
  const current=structuredClone(project);change(current);assert.equal(store.get(current).stale,true);
  assert.throws(()=>store.create(content(),project,current),/projet a changé/);
  assert.throws(()=>store.save({id:first.id,version:1,revision:current.revision,content:content()},current),/projet a changé/);
  assert.throws(()=>store.approve({storyboardId:first.id,storyboardVersion:1,revision:current.revision},current),/projet a changé/);
 }
 assert.equal(store.get(project).history.length,1);
});
test('invalid model output never changes the stored draft',t=>{
 const {project,store}=fixture(t),first=store.create(content(),project,project);
 const mutations=[x=>x.reformulation='',x=>x.direction=null,x=>x.scenes[0].duration=NaN,x=>x.scenes[0].duration='2',x=>x.scenes[0].duration=181,x=>x.scenes[1].duration=179,x=>x.scenes[0].sourceIds=['unknown'],x=>x.scenes[0].description='x'.repeat(8001),x=>x.scenes[0].motion=''];
 for(const mutate of mutations){const input=content();mutate(input);assert.throws(()=>store.save({id:first.id,version:1,revision:project.revision,content:input},project));assert.equal(store.get(project).draft.version,1);}
 assert.throws(()=>store.create(content(),project,project,{provider:'unknown'}));assert.throws(()=>store.context(first.id,'x'.repeat(8001)));
});
test('durations are frame aligned, sources are limited to project media and returned objects are detached',t=>{
 const {project,store}=fixture(t);project.fps=30;project.media=['source-a'];const input=content();input.scenes[0].duration=1.234;input.scenes[0].sourceIds=['source-a','source-a'];
 const draft=store.create(input,project,project);assert.equal(draft.content.scenes[0].duration,37/30);assert.deepEqual(draft.content.scenes[0].sourceIds,['source-a']);draft.content.reformulation='tampered';assert.notEqual(store.get(project).draft.content.reformulation,'tampered');
 assert.equal(validate(input,project).scenes.length,2);
});
test('history is bounded and damaged archives are preserved for recovery',t=>{
 const {root,project,store}=fixture(t);for(let n=0;n<22;n++)store.create({...content(),reformulation:'Scénario '+n},project,project);assert.equal(store.get(project).history.length,20);
 fs.writeFileSync(store.file,'{broken');const recovered=new Storyboards(root);assert.equal(recovered.get(project).draft,null);assert.ok(fs.readdirSync(root).some(x=>x.startsWith('storyboards.json.recovery-')));
});

test('tool selection can change after preparation without invalidating the creative plan',t=>{
 const {project,store}=fixture(t),draft=store.create(content(),project,project);const current=structuredClone(project);current.revision++;current.modules=['anidoodle'];current.moduleOverrides={sound:false};
 assert.equal(store.get(current).stale,false);assert.throws(()=>store.approve({storyboardId:draft.id,storyboardVersion:1,revision:0},current),/projet a changé/);
 assert.equal(store.approve({storyboardId:draft.id,storyboardVersion:1,revision:current.revision},current).approvedStoryboard.scenes.length,2);
 const changed=structuredClone(current);changed.documents=['a'.repeat(64)];assert.equal(store.get(changed).stale,true);
 assert.throws(()=>store.create(content(),project,current),/projet a changé/);
});
test('legacy proposals migrate only with an exact matching creative project',t=>{
 const {root,project,store}=fixture(t),draft=store.create(content(),project,project);const old=structuredClone(project);delete old.documents;delete old.contextMedia;delete old.compositionDocuments;delete draft.fingerprintVersion;draft.fingerprint=require('node:crypto').createHash('sha256').update(JSON.stringify(old)).digest('hex');store.persist([draft]);
 const migrated=new Storyboards(root);assert.equal(migrated.get(project).draft.fingerprintVersion,3);const current={...project,revision:1,modules:['brand']};assert.equal(migrated.get(current).stale,false);assert.equal(migrated.get({...current,brief:'different'}).stale,true);
});

function reverseKeys(value){
 if(Array.isArray(value))return value.map(reverseKeys);
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).reverse().map(([key,v])=>[key,reverseKeys(v)]));
 return value;
}
function creativeProject(){
 const p=initial(),a='a'.repeat(64),b='b'.repeat(64);
 p.brief='Une présentation';p.media=[a,b];p.documents=[a,b];
 p.scenes.push({...structuredClone(p.scenes[0]),id:'second-scene',title:'Deuxième plan'});
 p.audio=[{id:'audio-a',sourceId:a,start:0,in:0,duration:1},{id:'audio-b',sourceId:b,start:1,in:0,duration:1}];
 p.layers=[{id:'layer-a',type:'shape',shape:'circle',color:'#ffffff',start:0,duration:1,x:0,y:0,size:.1},{id:'layer-b',type:'shape',shape:'rectangle',color:'#ffffff',start:1,duration:1,x:20,y:10,size:.2}];
 p.creativeDirection={styleId:'editorial',notes:'Garder les titres.'};
 p.productionDocument={html:'<html></html>',settings:{seconds:4},score:[{midi:60,frame:0,durationFrames:15,gain:.5},{midi:67,frame:15,durationFrames:15,gain:.5}]};
 return validateProject(p);
}
function legacyDraft(store,project,version=2){
 const draft=store.create(content(),project,project);let value=structuredClone(project);
 for(const field of ['contextMedia','compositionDocuments'])if(!value[field]?.length)delete value[field];
 if(version===2){delete value.revision;delete value.modules;delete value.moduleOverrides;if(!value.documents?.length)delete value.documents;}
 if(version===undefined)delete draft.fingerprintVersion;else draft.fingerprintVersion=version;
 draft.fingerprint=require('node:crypto').createHash('sha256').update(JSON.stringify(value)).digest('hex');store.persist([draft]);return draft;
}

test('recursively reordered object keys keep approval valid across save and restart without mutating inputs',t=>{
 const {root,store}=fixture(t),project=creativeProject(),before=structuredClone(project),draft=store.create(content(),project,project);
 const current=reverseKeys(project);current.revision++;current.modules=['brand'];current.moduleOverrides={sound:false};
 assert.notEqual(JSON.stringify(current.productionDocument),JSON.stringify(project.productionDocument));
 assert.deepEqual(current.productionDocument,project.productionDocument);assert.equal(fingerprint(current),fingerprint(project));
 const freeze=value=>{if(value&&typeof value==='object'){Object.freeze(value);Object.values(value).forEach(freeze)}};freeze(current);
 const reopened=new Storyboards(root);assert.equal(reopened.get(current).stale,false);
 const request={storyboardId:draft.id,storyboardVersion:1,revision:current.revision};
 assert.throws(()=>reopened.approve({...request,revision:project.revision},current),/projet a changé/);
 assert.deepEqual(reopened.approve(request,current).approvedStoryboard,content());
 const saved=reopened.save({id:draft.id,version:1,revision:current.revision,content:content()},current);
 assert.equal(saved.version,2);assert.equal(saved.fingerprintVersion,3);assert.equal(new Storyboards(root).get(reverseKeys(current)).stale,false);
 assert.deepEqual(project,before);assert.equal(draft.fingerprintVersion,3);
});

for(const field of ['scenes','media','documents','audio','layers','productionDocument.score'])test('canonical hashing preserves array order: '+field,t=>{
 const {store}=fixture(t),project=creativeProject(),draft=store.create(content(),project,project),current=reverseKeys(project);
 const owner=field.includes('.')?current.productionDocument:current,key=field.split('.').at(-1);owner[key].reverse();
 assert.notEqual(fingerprint(current),fingerprint(project));assert.equal(store.get(current).stale,true);
 assert.throws(()=>store.approve({storyboardId:draft.id,storyboardVersion:1,revision:current.revision},current),/projet a changé/);
 assert.deepEqual(store.find(draft.id).content,content());
});

test('canonical ordering does not hide nested creative edits or drop nested revision/module fields',t=>{
 const {store}=fixture(t),project=creativeProject();project.productionDocument.metadata={revision:2,modules:['scene-a'],moduleOverrides:{label:true}};
 const draft=store.create(content(),project,project),before=structuredClone(project);
 for(const change of [p=>p.scenes[0].text.size=.2,p=>p.creativeDirection.notes='Autre consigne',p=>p.productionDocument.score[0].gain=.7,p=>p.productionDocument.metadata.revision++,p=>p.productionDocument.metadata.modules.push('scene-b'),p=>p.productionDocument.metadata.moduleOverrides.label=false]){
  const current=reverseKeys(project);change(current);assert.notEqual(fingerprint(current),fingerprint(project));assert.equal(store.get(current).stale,true);
  assert.throws(()=>store.approve({storyboardId:draft.id,storyboardVersion:1,revision:current.revision},current),/projet a changé/);
 }
 assert.deepEqual(project,before);
});

test('verified v2 hashes migrate without losing draft edits and then tolerate reordered keys after restart',t=>{
 const {root,store}=fixture(t),project=creativeProject(),draft=legacyDraft(store,project),current=structuredClone(project);
 draft.version=4;draft.content.scenes[0].screenText='Texte choisi';store.persist([draft]);
 current.revision+=3;current.modules=['quality'];current.moduleOverrides={sound:false};
 const old=fs.readFileSync(store.file,'utf8'),reopened=new Storyboards(root),result=reopened.get(current);
 assert.equal(result.stale,false);assert.equal(result.draft.fingerprintVersion,3);assert.equal(result.draft.version,4);
 assert.deepEqual(result.draft.content,draft.content);assert.equal(result.draft.id,draft.id);assert.equal(result.draft.createdAt,draft.createdAt);
 assert.notEqual(fs.readFileSync(store.file,'utf8'),old);
 const migrated=new Storyboards(root),reordered=reverseKeys(current);assert.equal(migrated.get(reordered).stale,false);
 assert.equal(migrated.approve({storyboardId:draft.id,storyboardVersion:4,revision:current.revision},reordered).approvedStoryboard.scenes[0].screenText,'Texte choisi');
});

test('an unverifiable old hash stays stale and unchanged until its exact old ordering is available',t=>{
 const {store}=fixture(t),project=creativeProject(),draft=legacyDraft(store,project),before=fs.readFileSync(store.file,'utf8');
 const current=reverseKeys(project);assert.equal(store.get(current).stale,true);
 assert.throws(()=>store.approve({storyboardId:draft.id,storyboardVersion:1,revision:current.revision},current),/projet a changé/);
 assert.throws(()=>store.save({id:draft.id,version:1,revision:current.revision,content:content()},current),/projet a changé/);
 assert.equal(fs.readFileSync(store.file,'utf8'),before);assert.deepEqual(store.find(draft.id),draft);
 assert.equal(store.get(project).draft.fingerprintVersion,3);assert.equal(store.get(current).stale,false);
});

test('legacy migration cannot bless changed creative values, old revisions or unknown hash versions',t=>{
 const {store}=fixture(t),project=creativeProject();
 for(const version of [1,2,99]){
  const draft=legacyDraft(store,project,version),before=fs.readFileSync(store.file,'utf8');
  const current=structuredClone(project);if(version===1)current.revision++;else if(version===2)current.creativeDirection.notes='Changement';
  assert.equal(store.get(current).stale,true);
  assert.throws(()=>store.approve({storyboardId:draft.id,storyboardVersion:1,revision:current.revision},current),/projet a changé/);
  assert.equal(fs.readFileSync(store.file,'utf8'),before);assert.deepEqual(store.find(draft.id),draft);
 }
});

test('direct approval migrates a verified old hash only after checking proposal version and content',t=>{
 const {root,store}=fixture(t),project=creativeProject(),draft=legacyDraft(store,project,1),before=fs.readFileSync(store.file,'utf8');
 assert.throws(()=>store.approve({storyboardId:draft.id,storyboardVersion:0,revision:project.revision},project),/scénario a changé/);
 assert.equal(fs.readFileSync(store.file,'utf8'),before);
 const approved=store.approve({storyboardId:draft.id,storyboardVersion:1,revision:project.revision},project);
 assert.deepEqual(approved.approvedStoryboard,content());assert.equal(new Storyboards(root).get(reverseKeys(project)).draft.fingerprintVersion,3);
 const invalid=legacyDraft(store,project,1);invalid.content.scenes[0].duration=200;store.persist([invalid]);const invalidBytes=fs.readFileSync(store.file,'utf8');
 assert.throws(()=>store.approve({storyboardId:invalid.id,storyboardVersion:1,revision:project.revision},project),/Durée invalide/);
 assert.equal(fs.readFileSync(store.file,'utf8'),invalidBytes);assert.equal(store.find(invalid.id).fingerprintVersion,1);
});

test('saving an edited v2 proposal writes the canonical fingerprint with its new version',t=>{
 const {root,store}=fixture(t),project=creativeProject(),draft=legacyDraft(store,project),edited=content();edited.direction='Conserver le choix manuel';
 const result=store.save({id:draft.id,version:1,revision:project.revision,content:edited},project);
 assert.equal(result.fingerprintVersion,3);assert.equal(result.version,2);
 const restored=new Storyboards(root).get(reverseKeys(project));assert.equal(restored.stale,false);assert.deepEqual(restored.draft.content,edited);
});

test('failed migration persistence leaves the original fingerprint and draft intact',t=>{
 const {root,store}=fixture(t),project=creativeProject(),draft=legacyDraft(store,project),before=fs.readFileSync(store.file,'utf8');
 store.persist=()=>{throw Object.assign(Error('disk full'),{code:'ENOSPC'})};
 assert.throws(()=>store.get(project),e=>e.code==='ENOSPC');assert.deepEqual(store.find(draft.id),draft);assert.equal(fs.readFileSync(store.file,'utf8'),before);
 assert.throws(()=>store.approve({storyboardId:draft.id,storyboardVersion:1,revision:project.revision},project),e=>e.code==='ENOSPC');
 assert.deepEqual(store.find(draft.id),draft);assert.equal(JSON.parse(fs.readFileSync(path.join(root,'storyboards.json'),'utf8')).items[0].fingerprintVersion,2);
});

test('empty new roles preserve the exact pre-separation canonical fingerprint without mutating input',()=>{
 const project=creativeProject();delete project.contextMedia;delete project.compositionDocuments;
 const oldCreative=structuredClone(project);delete oldCreative.revision;delete oldCreative.modules;delete oldCreative.moduleOverrides;
 const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
 const oldHash=require('node:crypto').createHash('sha256').update(JSON.stringify(canonical(oldCreative))).digest('hex'),before=structuredClone(project);
 for(const fields of [{},{contextMedia:[]},{compositionDocuments:[]},{contextMedia:[],compositionDocuments:[]}])assert.equal(fingerprint({...project,...fields}),oldHash);
 assert.deepEqual(project,before);
});

for(const version of [undefined,1,2,3])for(const selected of [undefined,[],['a'.repeat(64)]])test('pre-separation v'+(version??'unversioned')+' approval survives normalization with documents '+JSON.stringify(selected),t=>{
 const {root,store}=fixture(t),project=creativeProject();delete project.contextMedia;delete project.compositionDocuments;
 if(selected===undefined)delete project.documents;else project.documents=selected;
 let draft;
 if(version===3)draft=store.create(content(),project,project);
 else{draft=legacyDraft(store,project,version??1);if(version===undefined){delete draft.fingerprintVersion;store.persist([draft])}}
 const normalized=validateProject(project),reopened=new Storyboards(root),request={storyboardId:draft.id,storyboardVersion:1,revision:normalized.revision};
 assert.deepEqual(normalized.contextMedia,[]);assert.deepEqual(normalized.compositionDocuments,[]);
 assert.deepEqual(reopened.approve(request,normalized).approvedStoryboard,content());assert.equal(reopened.get(normalized).stale,false);
 assert.equal(new Storyboards(root).get(normalized).draft.fingerprintVersion,3);
});

for(const field of ['contextMedia','compositionDocuments'])test(field+' changes, order and role reassignment invalidate approval',t=>{
 const {store}=fixture(t),project=creativeProject(),a='a'.repeat(64),b='b'.repeat(64);project[field]=[a,b];
 const draft=store.create(content(),project,project),before=structuredClone(project);
 for(const change of [p=>p[field]=[],p=>p[field].reverse(),p=>p[field].push('c'.repeat(64)),p=>{delete p[field]},p=>{const target=field==='contextMedia'?'media':'documents';p[target]=p[field];p[field]=[]}]){
  const current=structuredClone(project);change(current);assert.notEqual(fingerprint(current),fingerprint(project));assert.equal(store.get(current).stale,true);
  assert.throws(()=>store.approve({storyboardId:draft.id,storyboardVersion:1,revision:current.revision},current),/projet a changé/);
 }
 assert.deepEqual(project,before);
});

test('adding a role to an old approval stays stale for every legacy fingerprint version',t=>{
 const {store}=fixture(t),project=creativeProject();delete project.contextMedia;delete project.compositionDocuments;
 for(const version of [1,2,3]){
  const draft=version===3?store.create(content(),project,project):legacyDraft(store,project,version);
  for(const field of ['contextMedia','compositionDocuments']){
   const current=validateProject({...project,[field]:['a'.repeat(64)]});assert.equal(store.get(current).stale,true);
   assert.throws(()=>store.approve({storyboardId:draft.id,storyboardVersion:1,revision:current.revision},current),/projet a changé/);
  }
 }
});

test('storyboard scenes require montage membership even when the asset is selected as context',()=>{
 const p=initial(),id='a'.repeat(64),input=content();p.contextMedia=[id];input.scenes[0].sourceIds=[id];
 assert.throws(()=>validate(input,p),/Média inconnu/);p.media=[id];assert.deepEqual(validate(input,p).scenes[0].sourceIds,[id]);
});
