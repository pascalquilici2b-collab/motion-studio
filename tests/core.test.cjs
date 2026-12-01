const {test}=require('node:test'),assert=require('node:assert/strict');
const {initial,validate,plan}=require('../core.cjs');
test('projet initial valide et indépendant',()=>{const a=initial(),b=initial();assert.equal(validate(a).scenes.length,1);assert.notEqual(a.scenes[0].id,b.scenes[0].id)});
test('refuse les durées, couleurs, formats et identifiants invalides',()=>{for(const change of [p=>p.scenes[0].duration=NaN,p=>p.scenes[0].duration=14401,p=>p.background='url(file:///secret)',p=>p.format='4:3',p=>p.scenes.push({...p.scenes[0]}),p=>p.scenes=[]]){const p=initial();change(p);assert.throws(()=>validate(p))}});
test('limite la durée totale',()=>{const p=initial();p.scenes=Array.from({length:3},(_,i)=>({...p.scenes[0],id:String(i),duration:5000}));assert.throws(()=>validate(p))});
test('routage cohérent et sans doublons',()=>{assert.ok(plan('une mascotte en 3D').required.includes('blender'));assert.ok(plan('un livre en papier').required.includes('papercraft'));assert.ok(plan('animer un site HTML').required.includes('hyperframes'));for(const q of ['papier avec son','refaire une référence','vidéo']){const r=plan(q);assert.equal(new Set([...r.required,...r.optional]).size,r.required.length+r.optional.length)}});

test('demande vide et options explicitement demandées',()=>{assert.deepEqual(plan('').required,[]);const r=plan('Une animation en papier avec voix, sous-titres et notre logo');for(const id of ['papercraft','sound','captions','brand'])assert.ok(r.required.includes(id),id)});
test('négations et absence de faux positif audio',()=>{const r=plan('personnage en papier sans son ni sous-titres');assert.ok(!r.required.includes('sound'));assert.ok(!r.required.includes('captions'));assert.ok(!plan('un personnage').required.includes('sound'));assert.ok(!plan('pas de musique').required.includes('sound'))});
test('conserve les choix manuels et les sélections étendues',()=>{const p=initial();p.modules=Array.from({length:40},(_,i)=>'module-'+i);p.moduleOverrides={sound:false,'gsap-core':true,bad:'oui'};const v=validate(p);assert.equal(v.modules.length,40);assert.deepEqual(v.moduleOverrides,{sound:false,'gsap-core':true})});

test('styles précis présélectionnent les quinze références',()=>{for(const text of ['collage animé','Bauhaus','pixel art','synthwave'])assert.ok(plan(text).required.includes('mg-styles'),text)});
