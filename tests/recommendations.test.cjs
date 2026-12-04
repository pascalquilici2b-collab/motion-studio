'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {recommend}=require('../recommendations.cjs');
const {normalize}=require('../hardware.cjs');
const catalog=require('../plugin/catalog.json');
const source='a'.repeat(64),GB=1024**3;
const system={platform:'win32',arch:'x64',memory:{totalBytes:32*GB,freeBytes:20*GB}};
function hardware(installed=[],raw={},mode='auto'){
 return normalize(raw,system,{webgl:'enabled'},installed.map(id=>({id,installed:true})),mode);
}
function project(brief='',extra={}){return {brief,media:[],creativeDirection:{styleId:'auto',notes:''},modules:[],moduleOverrides:{},...extra}}
function scene(extra={}){return {title:'Ouverture',description:'Un fond uni et un titre.',motion:'Apparition progressive.',duration:2,screenText:'Bonjour',audio:'',sourceIds:[],...extra}}
function content(extra={}){return {reformulation:'Une courte présentation.',direction:'Une composition claire.',audio:'',scenes:[scene()],...extra}}
function run(brief='',extra={}){return recommend({project:project(brief),hardware:hardware(),catalog,...extra})}
function selected(result,...ids){for(const id of ids)assert.ok(result.required.includes(id),`${id} absent : ${result.required.join(', ')}`)}
function absent(result,...ids){for(const id of ids)assert.ok(![...result.required,...result.optional].includes(id),`${id} recommandé à tort`)}
function suggestion(result,id){return result.toolSuggestions.find(x=>x.id===id)}

test('pure public API handles an empty or old project without inventing catalog IDs',()=>{
 const result=recommend();assert.deepEqual(result.required,[]);assert.deepEqual(result.optional,[]);assert.equal(result.source,'brief');
 assert.equal(result.execution.engine,'native');assert.equal(suggestion(result,'native').status,'selected');
 const old=run('Une présentation');selected(old,'direction','timing','quality','motion-playbook');
 assert.equal(old.method,'deterministic-catalog-v1');
});

test('integrated HTML needs no optional external runtime, even when those programs are installed',()=>{
 const result=run('Un film HTML avec un cube 3D tournant.',{hardware:hardware(['blender','remotion','hyperframes'])});
 assert.equal(result.execution.engine,'native');selected(result,'motion-playbook');
 for(const id of ['blender','remotion','hyperframes'])assert.ok(!result.required.includes(id));
 assert.match(result.execution.detail,/aucun programme externe/);
});

test('the validated storyboard supersedes obsolete positive brief keywords',()=>{
 const result=run('Blender 3D avec musique et sous-titres.',{content:content({direction:'Papier découpé, sans 3D.',audio:'Silence',scenes:[scene({description:'Un dépliage en papier.',audio:'Silence'})]})});
 assert.equal(result.source,'storyboard');selected(result,'papercraft');absent(result,'blender','sound','captions','musical-motion');
 assert.equal(result.execution.engine,'native');
});

test('scene nouns, motion, audio, screen topics and sourceIds all contribute',()=>{
 const extra={id:'custom-astronomie',name:'Astronomie orbitale',description:'Trajectoires orbitales des planètes.'};
 const result=run('',{project:project('',{media:[source]}),catalog:[...catalog,extra],content:content({scenes:[scene({description:'Un renard prépare son saut.',motion:'Il rebondit en ressort.',audio:'Piano et percussions à 120 BPM.',screenText:'Astronomie orbitale',sourceIds:[source]})]})});
 selected(result,'character-direction','gsap-core','musical-motion','sound','media-use','custom-astronomie');
 assert.match(result.reasons['media-use'],/1 référence/);
});

test('unknown or unrelated project media do not fabricate storyboard source evidence',()=>{
 const result=run('Présentation',{project:project('Présentation',{media:[source]}),content:content({scenes:[scene({sourceIds:['b'.repeat(64)]})]})});
 absent(result,'media-use');
});

test('last scene is inspected even after long valid earlier fields',()=>{
 const scenes=Array.from({length:40},()=>scene({description:'sobre '.repeat(1300),motion:'calme '.repeat(650),screenText:'texte '.repeat(650)}));
 scenes[39]={...scene(),description:'Une cartographie bathymétrique montre les profondeurs.',audio:'Piano à 90 BPM.'};
 const extra={id:'custom-bathymetrie',name:'Cartographie bathymétrique',description:'Tracer les profondeurs marines.'};
 const result=run('',{content:content({scenes}),catalog:[...catalog,extra]});
 selected(result,'custom-bathymetrie','sound','musical-motion');
});

for(const brief of ['sans3D, sans musique, no subtitles','Sans 3D. Silence. Aucun sous-titre.',"Pas de 3D. Pas d'audio. Pas de sous-titres."]){
 test(`negative constraints are not recommendations: ${brief}`,()=>{
  const result=run(brief,{hardware:hardware(['blender','comfy'])});
  absent(result,'blender','materials','captions','sound','musical-motion');
  assert.equal(result.execution.engine,'native');assert.equal(suggestion(result,'blender'),undefined);
 });
}

test('separate voice intent survives a music exclusion and captions remain complementary',()=>{
 const result=run('Sans musique mais une voix off raconte le film.');
 selected(result,'sound');absent(result,'musical-motion');assert.ok(result.optional.includes('captions'));
});

test('a silent scene does not erase the music in another scene',()=>{
 const result=run('',{content:content({scenes:[scene({audio:'Silence'}),scene({audio:'Musique au piano'})]})});
 selected(result,'sound','musical-motion');
});

test('global silence overrides scene sound instructions conservatively',()=>{
 const result=run('',{content:content({audio:'Silence',scenes:[scene({audio:'Musique et bruitages'})]})});
 absent(result,'sound','musical-motion');
});

test('word boundaries and accents avoid the historical Remotion/emotion and contemporain/tempo traps',()=>{
 const result=run('Remotion, une ambiance contemporaine, pas d’émotion.',{hardware:hardware(['remotion'])});
 assert.equal(result.execution.engine,'remotion');absent(result,'character-direction','musical-motion');
 selected(run('Des émotions et des accents musicaux.'),'character-direction','musical-motion');
});

test('manual art direction and visual notes are included without rewriting the project',()=>{
 const result=run('Papier et pixel art',{project:project('Papier et pixel art',{creativeDirection:{styleId:'blueprint',notes:'Sans 3D ; narration en voix off.'}})});
 absent(result,'papercraft','mg-styles','blender');selected(result,'sound');
 const paper=run('',{project:project('',{creativeDirection:{styleId:'paper',notes:''}})});
 selected(paper,'direction','timing','quality','papercraft');assert.match(paper.reasons.papercraft,/direction visuelle choisie/);
});

test('only actual catalog IDs are returned and legacy aliases win over duplicate underlying files',()=>{
 const result=run('Blender 3D, textures PBR et sous-titres',{hardware:hardware(['blender'])});
 selected(result,'blender','materials','captions');absent(result,'blender-core','blender-pbr-materials','remotion-captions');
 const ids=new Set(catalog.map(x=>x.id));for(const id of [...result.required,...result.optional])assert.ok(ids.has(id),id);
 assert.equal(new Set([...result.required,...result.optional]).size,result.required.length+result.optional.length);
 const noAliases=catalog.filter(x=>!['blender','materials','remotion','captions'].includes(x.id));
 const canonical=run('Blender 3D, textures PBR et sous-titres',{hardware:hardware(['blender']),catalog:noAliases});
 selected(canonical,'blender-core','blender-pbr-materials','remotion-captions');
});

test('a minimal supplied catalog does not acquire nonexistent built-in skills',()=>{
 const result=run('Un personnage de papier en musique',{catalog:[{id:'quality',name:'quality'}]});
 assert.deepEqual(result.required,['quality']);assert.deepEqual(result.optional,[]);
});

test('a 2D mascot or a photographed product does not imply Blender',()=>{
 for(const brief of ['Une mascotte dessinée salue.', 'Un produit sur une photographie.']){
  const result=run(brief,{hardware:hardware(['blender'])});assert.equal(result.execution.engine,'native');assert.equal(suggestion(result,'blender'),undefined);
 }
});

test('Blender 3D can use CPU without claiming a GPU',()=>{
 const result=run('Une scène 3D, personnage avec squelette, fourrure et vêtements.',{hardware:hardware(['blender'])});
 assert.equal(result.execution.engine,'blender');assert.equal(result.execution.backend,'cpu');
 selected(result,'blender','blender-animation','blender-character-rigging','blender-hair-grooming','blender-clothing');
 assert.equal(suggestion(result,'blender').status,'selected');assert.match(result.execution.detail,/Aucun moteur Cycles GPU/);
});

for(const id of ['blender','comfy','remotion','hyperframes'])test(`missing explicit ${id} is not selected or silently installed`,()=>{
 const result=run(id==='comfy'?'ComfyUI':id);assert.equal(result.execution.engine,'native');assert.ok(!result.required.includes(id));
 assert.equal(suggestion(result,id).status,'unavailable');assert.equal(suggestion(result,id).installed,false);
 assert.match(suggestion(result,id).reason,/absent.*aucune installation automatique/);
});

test('unknown hardware is not treated as installed engines or a verified WebGL GPU',()=>{
 const result=run('Blender 3D',{hardware:null});assert.equal(result.execution.engine,'native');assert.equal(result.execution.state,'limited');
 assert.equal(suggestion(result,'blender').status,'unavailable');assert.equal(suggestion(result,'blender').installed,null);
});

test('NVIDIA metadata alone does not establish a working Comfy CUDA runtime',()=>{
 const result=run('ComfyUI CUDA',{hardware:hardware(['comfy'],{gpus:[{name:'NVIDIA RTX',vendor:'nvidia'}]})});
 assert.equal(result.execution.engine,'native');assert.equal(suggestion(result,'comfy').status,'unavailable');
 assert.equal(suggestion(result,'comfy').installed,true);
});

for(const backend of ['cuda','rocm','xpu','cpu'])test(`Comfy backend comes from its actual runtime report: ${backend}`,()=>{
 const raw={comfy:{checked:true,available:true,backend,devices:backend==='cpu'?[]:[{name:'Verified device',memoryBytes:12*GB}]}};
 const result=run('ComfyUI',{hardware:hardware(['comfy'],raw)});
 assert.equal(result.execution.engine,'comfy');assert.equal(result.execution.backend,backend);
 assert.equal(suggestion(result,'comfy').status,'selected');assert.match(result.execution.detail,/workflow restent à vérifier/);
 if(backend==='cpu'){assert.equal(result.execution.state,'limited');assert.match(result.execution.detail,/très lent/);}
});

test('forced CPU is respected, and cannot satisfy an explicit CUDA-only request',()=>{
 const raw={comfy:{checked:true,available:true,backend:'cuda',devices:[{name:'GPU',memoryBytes:12*GB}]}};
 const h=hardware(['comfy'],raw,'cpu');
 assert.equal(run('ComfyUI',{hardware:h}).execution.backend,'cpu');
 const result=run('ComfyUI CUDA uniquement',{hardware:h});assert.equal(result.execution.engine,'native');assert.equal(suggestion(result,'comfy').status,'unavailable');
});

test('a failed runtime and Blender GPU assumptions never become selected engines',()=>{
 const result=run('ComfyUI',{hardware:hardware(['comfy'],{comfy:{checked:true,available:false,backend:'cuda',devices:[{name:'GPU'}]}})});
 assert.equal(suggestion(result,'comfy').status,'unavailable');
 const blender=run('Blender Cycles GPU CUDA',{hardware:hardware(['blender'],{gpus:[{name:'NVIDIA'}]})});
 assert.equal(blender.execution.engine,'native');assert.equal(suggestion(blender,'blender').status,'unavailable');
});

test('external programs and skill selection are distinct, including untested Vulkan',()=>{
 const result=run('Détourage rembg, agrandissement Real-ESRGAN.',{hardware:hardware(['rembg','realesrgan'],{gpus:[{name:'AMD Radeon',vendor:'amd'}]})});
 assert.equal(suggestion(result,'rembg').status,'optional');assert.equal(suggestion(result,'realesrgan').status,'unavailable');
 assert.equal(suggestion(result,'realesrgan').installed,true);assert.match(suggestion(result,'realesrgan').reason,/Vulkan.*vérifier/);
 assert.ok(!result.required.includes('rembg'));assert.ok(!result.required.includes('realesrgan'));
});

test('custom catalog names and descriptions provide bounded, explained lexical evidence',()=>{
 const additions=[{id:'custom-ocean',name:'Cartographie océanographique',description:'Tracer la bathymétrie et les courants marins.'},{id:'custom-garden',name:'Botanique florale',description:'Suivre la croissance des pétales.'}];
 const result=run('Cartographies océanographiques et courants marins.',{catalog:[...catalog,...additions]});
 selected(result,'custom-ocean');absent(result,'custom-garden');assert.match(result.reasons['custom-ocean'],/^Utile pour : .+Compétence repérée dans votre catalogue\./);
 assert.doesNotMatch(result.reasons['custom-ocean'],/score|déterministe|algorithme/i);assert.equal(result.method,'deterministic-catalog-v1');
});

test('weak custom matches are optional, repeated keywords do not increase the score',()=>{
 const custom=[{id:'custom-botanique',name:'Botanique florale',description:'Pétales et pollinisation.'}];
 const a=run('Botanique',{catalog:custom}),b=run('Botanique '.repeat(200),{catalog:custom});
 assert.deepEqual(a.required,[]);assert.deepEqual(a.optional,['custom-botanique']);assert.deepEqual(a,b);
});

test('a distinctive complete custom skill name is sufficient, unlike a partial generic word',()=>{
 const result=run('Aquarelle',{catalog:[{id:'custom-watercolour',name:'Aquarelle',description:'Lavis et pigments diffusés.'}]});
 selected(result,'custom-watercolour');
});

test('explicit no-audio and global silence also suppress custom audio recommendations',()=>{
 const extra={id:'custom-mixage',name:'Mixage sonore',description:'Montage des pistes sonores.'};
 for(const audio of ['Aucun','Silence']){
  const result=run('',{content:content({audio,scenes:[scene({audio:'Mixage sonore avec des pistes sonores'})]}),catalog:[...catalog,extra]});
  absent(result,'sound','musical-motion','custom-mixage');
 }
});

test('GPU-only exclusion remains unavailable after complementary specialized skills',()=>{
 const result=run('Blender 3D CUDA uniquement, matières PBR et fourrure.',{hardware:hardware(['blender'])});
 assert.equal(suggestion(result,'blender').status,'unavailable');
 assert.ok(!result.required.some(id=>id.startsWith('blender')||id==='materials'));
});

test('integrated HTML does not gain external CLI suggestions from that keyword alone',()=>{
 const result=run('HTML natif avec un renard, sans musique');
 assert.deepEqual(result.toolSuggestions.map(x=>x.id),['native']);
});

test('a 3D request cannot re-enable an explicitly excluded installed Blender',()=>{
 const result=run('Une scène 3D mais sans Blender.',{hardware:hardware(['blender'])});
 assert.equal(result.execution.engine,'native');assert.equal(suggestion(result,'blender'),undefined);
 assert.ok(!result.required.some(id=>id.startsWith('blender')));
});

test('generic video and animation words do not select the whole bank',()=>{
 const result=run('Créer une vidéo animée avec des images et un mouvement fluide.');
 assert.ok(result.required.length<=5,JSON.stringify(result.required));
 assert.ok(result.optional.length<=3,JSON.stringify(result.optional));
});

test('custom Blender and Comfy guides are not mistaken for installed programs',()=>{
 const additions=[{id:'custom-ocean3d',name:'Océan procédural',description:'Blender : vagues procédurales et embruns.'},{id:'custom-diffusion',name:'Portraits diffusés',description:'ComfyUI : portraits photographiques diffusés.'}];
 const result=run('Océan procédural et portraits diffusés',{catalog:additions});
 assert.deepEqual(result.required,[]);assert.ok(result.optional.includes('custom-ocean3d'));assert.ok(result.optional.includes('custom-diffusion'));
 assert.equal(suggestion(result,'blender').status,'unavailable');assert.equal(suggestion(result,'comfy').status,'unavailable');
});

test('custom CUDA requirements cannot be satisfied by GPU metadata or an unrelated Torch probe',()=>{
 const extra={id:'custom-rain',name:'Pluie volumétrique',description:'Un programme CUDA calcule les gouttes volumétriques.'};
 for(const raw of [{gpus:[{name:'NVIDIA RTX',vendor:'nvidia'}]},{comfy:{checked:true,available:true,backend:'cuda',devices:[{name:'GPU',memoryBytes:12*GB}]}}]){
  const result=run('Pluie volumétrique',{catalog:[extra],hardware:hardware(['comfy'],raw)});
  assert.deepEqual(result.required,[]);assert.deepEqual(result.optional,['custom-rain']);assert.match(result.reasons['custom-rain'],/dépendances ne sont pas vérifiées/);
 }
});

test('preview complexity follows the hardware profile without reducing requested output dimensions',()=>{
 const p=project('Film HTML',{resolution:2160,format:'9:16'}),h=hardware();h.profile.previewResolution=720;
 const result=run('',{project:p,hardware:h});assert.equal(result.execution.previewResolution,720);
 assert.equal(p.resolution,2160);assert.equal(p.format,'9:16');
});

test('negated custom topics and engines cannot be positively recommended',()=>{
 const additions=[{id:'custom-botanique',name:'Botanique florale',description:'Pétales et pollinisation.'},{id:'custom-blender',name:'Blender fourrure',description:'Fourrure douce dans Blender.'}];
 const result=run('Sans botanique florale. Sans Blender, une fourrure douce.',{catalog:additions,hardware:hardware(['blender'])});
 absent(result,'custom-botanique','custom-blender');
});

test('bounded metadata and fields do not read arbitrarily long strings or unknown objects',()=>{
 const custom=[{id:'custom-deep',name:'Botanique florale',description:'x'.repeat(1200)+' bathymétrie océanographique'}];
 const result=run('Bathymétrie océanographique',{catalog:custom});absent(result,'custom-deep');
 const value={toString(){throw Error('must not coerce objects')}};
 assert.doesNotThrow(()=>recommend({project:{brief:value},content:{reformulation:value},catalog:[{id:'x',description:value}]}));
});

test('literal on-screen program names do not request external engines',()=>{
 const result=run('',{content:content({scenes:[scene({screenText:'Blender et ComfyUI'})]}),hardware:hardware(['blender'])});
 assert.equal(result.execution.engine,'native');assert.equal(suggestion(result,'blender'),undefined);assert.equal(suggestion(result,'comfy'),undefined);
});

test('all recommendations carry French reasons and every selected skill comes from the catalog',()=>{
 const result=run('Un personnage papier, logo et voix off avec ressorts et diaporama.');
 for(const id of [...result.required,...result.optional])assert.equal(typeof result.reasons[id],'string',id);
 for(const item of result.toolSuggestions){assert.ok(['selected','optional','unavailable'].includes(item.status));assert.ok(item.reason.length>15);}
 assert.ok(result.optional.some(id=>!result.required.includes(id)));
});

test('routing is deterministic across catalog order and never mutates frozen inputs or overrides',()=>{
 const value={project:project('Personnage musical avec voix.',{modules:['brand'],moduleOverrides:{sound:false,brand:true}}),content:content({audio:'Piano',scenes:[scene({description:'Un renard saute.'})]}),hardware:hardware(),catalog:structuredClone(catalog)};
 const before=structuredClone(value);
 const freeze=o=>{if(o&&typeof o==='object'){Object.freeze(o);for(const v of Object.values(o))freeze(v)}};freeze(value);
 const a=recommend(value),b=recommend({...value,catalog:[...value.catalog].reverse()});
 assert.deepEqual(a,b);assert.deepEqual(value,before);selected(a,'sound');
 a.required.push('injected');assert.ok(!recommend(value).required.includes('injected'));
});
