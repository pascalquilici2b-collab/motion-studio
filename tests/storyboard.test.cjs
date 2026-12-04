'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Storyboards,validate}=require('../storyboard.cjs');
const {initial}=require('../core.cjs');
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
 for(const change of [p=>p.revision++,p=>p.brief='Autre projet, même révision',p=>p.media.push('new-media')]){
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
