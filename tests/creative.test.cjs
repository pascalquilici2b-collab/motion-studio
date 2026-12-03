'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Creative=require('../creative.cjs'),{initial,validate,plan}=require('../core.cjs');
test('old projects keep their media, palette and module overrides when direction is introduced',()=>{
 const old=initial();old.modules=['sound'];old.moduleOverrides={'musical-motion':false};
 const p=validate(old);assert.deepEqual(p.creativeDirection,{styleId:'auto',notes:''});
 assert.deepEqual(p.modules,old.modules);assert.deepEqual(p.moduleOverrides,old.moduleOverrides);assert.equal(p.accent,old.accent);
 assert.equal(Object.hasOwn(old,'creativeDirection'),false);
});
test('manual art direction survives changed briefs and respects project colours',()=>{
 const p=validate({...initial(),brief:'Un film en papier',creativeDirection:{styleId:'blueprint',notes:'Traits larges et lisibles'}});
 const result=Creative.context(p);assert.equal(result.style.id,'blueprint');assert.equal(result.mode,'manual');assert.equal(result.notes,p.creativeDirection.notes);
 assert.deepEqual(result.palette,{accent:p.accent,background:p.background});
 p.brief='Animation pixel';assert.equal(Creative.context(p).style.id,'blueprint');
});
test('auto only suggests explicit visual vocabulary and respects simple exclusions',()=>{
 assert.equal(Creative.suggest('Un film'),'auto');assert.equal(Creative.suggest('Données et graphiques'),'data');
 assert.equal(Creative.suggest('personnage expressif'),'cartoon');assert.equal(Creative.suggest('sans pixel'),'auto');
 for(const brief of ['Remotion','pas d’émotion',"pas d'emotion",'sans émotion','pas de pixel'])assert.equal(Creative.suggest(brief),'auto',brief);
 assert.equal(Creative.suggest('Des émotions'),'cartoon');
 assert.equal(Creative.context({...initial(),brief:'papier découpé'}).style.id,'paper');
});
test('directions are bounded and invalid fields do not survive import or API edits',()=>{
 for(const d of [null,[],{styleId:'unknown'},{notes:'a'.repeat(3001)},{notes:42},{styleId:'paper',url:'file:///x'}])assert.throws(()=>validate({...initial(),creativeDirection:d}),/Direction visuelle/);
 const p=validate({...initial(),creativeDirection:{styleId:'pixel',notes:'a'.repeat(3000)}});assert.equal(p.creativeDirection.notes.length,3000);
});
test('reference navigation accepts only the eight fixed repository IDs',()=>{
 const data=Creative.catalog();assert.equal(data.styles.length,8);assert.equal(data.references.length,8);
 for(const r of data.references){assert.equal(new URL(Creative.reference(r.id).url).hostname,'github.com');}
 for(const id of ['javascript:alert(1)','file:///secret','https://github.com/other','__proto__'])assert.throws(()=>Creative.reference(id));
 data.styles[0].palette.accent='mutated';assert.notEqual(Creative.catalog().styles[0].palette.accent,'mutated');
});
test('character and musical skills are routed without overriding manual exceptions',()=>{
 const r=plan('Un personnage en musique à 120 BPM');assert.ok(r.required.includes('character-direction'));assert.ok(r.required.includes('musical-motion'));
 assert.ok(!plan('sans musique').required.includes('musical-motion'));
 assert.ok(!plan('Remotion').required.includes('character-direction'));
 assert.ok(!plan('Une ambiance contemporaine').required.includes('musical-motion'));
 assert.ok(!plan('Pas d’émotion').required.includes('character-direction'));
 assert.ok(plan('Accents musicaux et émotions').required.includes('musical-motion'));
 assert.ok(plan('Accents musicaux et émotions').required.includes('character-direction'));
 const p=validate({...initial(),modules:[],moduleOverrides:{'musical-motion':false}});assert.equal(p.moduleOverrides['musical-motion'],false);
});
