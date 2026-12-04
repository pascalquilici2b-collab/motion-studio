'use strict';

// Pure, deterministic recommendations. No I/O, model call, installation or project write.
// content is the validated storyboard content, not a stored draft envelope. Its freshness
// and manual module overrides belong to the caller. Scores are lexical evidence, not AI confidence.
const ALIASES = {blender:'blender-core', materials:'blender-pbr-materials', remotion:'remotion-best-practices', captions:'remotion-captions'};
const LEGACY = new Map(Object.entries(ALIASES).map(([id,target])=>[target,id]));
const clean = (value,max=16000)=>typeof value==='string'?value.slice(0,max).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[’‘]/g,"'").replace(/\bsans(?=3d\b)/g,'sans '):'';
const words = (value,max)=>clean(value,max).match(/[a-z0-9]+/g)||[];
const singular = word=>word.length>4&&/s$/.test(word)?word.slice(0,-1):word;
const STOP = new Set(words('a an and are as at avec aux au avec ce ces cet cette comme dans de des du de la le les en et est for from il ils it its leur leurs les mais ou par pas pour que qui se ses son sur the to un une vos votre with without sans aucun aucune ni no not d l s outils outil guide skill skills module animation animations anime animee animer animated motion video videos film films scene scenes projet projets project create creates cree creer creation prepare prepares permet utilise utiliser use using integre logiciel programme rendu render model modele objet objects objets element elements effets effet image images media medias web adapte adaptee graphique graphiques visuel visuelle').map(singular));
const terms = (value,max)=>new Set(words(value,max).map(singular).filter(x=>x.length>2&&!STOP.has(x)&&!/^\d+$/.test(x)));
const boundary = pattern=>new RegExp('\\b(?:'+pattern+')\\b');

// Negative clauses are kept separately: they can explain an exclusion, never a match.
// A contrast or a new sentence starts a fresh clause ("sans musique mais avec une voix").
function parse(value,max) {
 const positive=[],negative=[];
 for(const part of clean(value,max).split(/[.;:!?\n]+|\b(?:mais|but|however|cependant|puis|ensuite)\b/)){
  const clause=part.trim();if(!clause)continue;
  const neg=/\b(?:sans|without|no|not|ni|aucun(?:e|s|es)?|exclure|eviter|pas(?:\s+(?:de|d'))?)\b/.exec(clause);
  if(neg){positive.push(clause.slice(0,neg.index));negative.push(clause.slice(neg.index+neg[0].length));}
  else if(/\b(?:absent(?:e|s|es)?|interdit(?:e|s|es)?|exclu(?:e|s|es)?)\b/.test(clause))negative.push(clause);
  else positive.push(clause);
 }
 return {positive:positive.join(' ; '),negative:negative.join(' ; ')};
}
function merge(parts){return {positive:parts.map(x=>x.positive).join(' ; '),negative:parts.map(x=>x.negative).join(' ; ')}}
const PATTERNS = {
 three:'3d|tridimensionnel(?:le)?|modelisation|maillages?|mesh|sculpt(?:ure|er)|rigging',
 native:'html|canvas|svg|three(?:\\.js|js)?|navigateur|moteur integre',
 blender:'blender',comfy:'comfy(?:ui)?',remotion:'remotion',hyperframes:'hyperframes',
 paper:'papier|paper|papercraft|pop[ -]?up|decoup(?:age|e|es)|collages?',
 drawing:'dessin(?:s|e|ee|es|ees)?|croquis|gribouill(?:age|is)|illustrations?|doodle|anidoodle',
 character:'personnages?|mascottes?|cartoons?|emotions?|dessins? animes?|renards?|lapins?|chats?|chiens?|robots?|silhouettes? expressives?',
 music:'musiques?|musical(?:e|es|s)?|musicaux|music|bpm|tempos?|beats?|karaokes?|paroles?|pianos?|guitares?|percussions?|melodies?',
 voice:'voix|voix[ -]off|voice(?:over)?|narrat(?:ion|eur|rice)|dialogues?|paroles? parlees',
 sfx:'bruitages?|bruits?|sonores?|sfx|sound[ -]?effects?',
 audio:'audio|sons?|sound',captions:'sous[ -]?titres?|subtitles?|captions?',
 brand:'charte|logos?|identite|marques?|branding|brand',
 texture:'textures?|matieres?|materiaux|materials?|pbr',
 styles:'bauhaus|synthwave|vhs|pixel(?: art)?|hud|isometr(?:ie|ique)|line boil|flat vector|glassmorphism|collage|morphing|mg[ -]?styles',
 reference:'references?|reproduire|reproduction|refaire|reconstruire|reverse[ -]engineer',
 interface:'interfaces?|sites?|pages?|dashboard|tableau de bord',
 kinetic:'typograph(?:ie|ique)|kinetic|mots animes|textes? animes',
 timeline:'chevauchements?|stagger|encha[i]?nements?|sequences?|transitions?|synchronis(?:er|ation)',
 spring:'ressorts?|spring|rebonds?|rebondit|easing|interpolations?',
 scroll:'defilements?|scroll(?:trigger|ing)?',react:'react',framework:'frameworks?|vue|svelte|angular',
 maps:'cartes? geographiques?|cartographie|geograph(?:ie|ique)|itineraires?|maps?',
 slides:'diaporamas?|diapositives?|slideshow|slides?',
 product:'produits?|packshots?|product',data:'donnees|statistiques?|dataviz|infographie|graphiques?',
 rig:'articulations?|squelettes?|rigging|rig',hair:'cheveux|fourrure|hair|grooming',
 clothing:'vetements?|tissus?|clothing',face:'visages?|expressions? faciales?|shapekeys',
 weather:'meteo|pluie|neige|brouillard|weather',simulation:'simulations?|physique|fluides?|particules?',
 lighting:'eclairages?|lumieres?|reflets?|lighting',geometry:'geometrie procedurale|geometry nodes|noeuds',
 rembg:'detour(?:age|er)|retirer le fond|supprimer (?:le|l.arriere)[ -]?(?:plan|fond)|remove background|rembg',
 upscale:'agrandir|agrandissement|upscal(?:e|ing)|realesrgan|real[ -]?esrgan',
 excalidraw:'excalidraw',openDesign:'open[ -]design',cuda:'cuda',vulkan:'vulkan',cyclesGPU:'cycles gpu'
};
const MATCH = Object.fromEntries(Object.entries(PATTERNS).map(([id,pattern])=>[id,boundary(pattern)]));
const SILENT = /(?:^|;)\s*(?:silence(?: total)?|muet(?:te)?|silent|none|aucun son)\s*(?:;|$)|\b(?:film|video|animation) muet(?:te)?\b/;
function corpus(project,content) {
 const storyboard=!!content&&typeof content==='object'&&!Array.isArray(content);
 const root=storyboard?[parse(content.reformulation,16000),parse(content.direction,8000),parse(content.audio,8000)]:[parse(project.brief,16000)];
 root.push(parse(project.creativeDirection?.notes,3000));
 const global=merge(root),scenes=[];let sourceCount=0,hasAudio=false;
 const ids=new Set(Array.isArray(project.media)?project.media.slice(0,10000).filter(x=>typeof x==='string'):[]);
 for(const s of storyboard&&Array.isArray(content.scenes)?content.scenes.slice(0,40):[]){
  if(!s||typeof s!=='object')continue;
  const scene=merge([parse(s.title,300),parse(s.description,8000),parse(s.motion,4000),parse(s.audio,4000)]);
  // Display copy contributes topics but cannot request a program or negate scene instructions.
  scene.copy=clean(s.screenText,4000);scenes.push(scene);
  if(Array.isArray(s.sourceIds))sourceCount+=s.sourceIds.slice(0,100).filter(id=>ids.has(id)).length;
  const audio=parse(s.audio,4000);if(audio.positive.trim()&&!SILENT.test(audio.positive))hasAudio=true;
 }
 const silent=SILENT.test(global.positive)||MATCH.audio.test(global.negative)||storyboard&&/^(?:aucun|aucune|none|non)[ .]*$/.test(clean(content.audio,8000).trim());
 const blocked=key=>MATCH[key].test(global.negative);
 const hit=key=>!blocked(key)&&(MATCH[key].test(global.positive)||scenes.some(s=>!MATCH[key].test(s.negative)&&MATCH[key].test(s.positive)));
 const all=merge([global,...scenes]);
 // The validated schema fits below 1 MB. Do not truncate the aggregate at the
 // per-field limit, which would otherwise hide the last scenes from custom skills.
 const negativeTerms=terms(all.negative,1000000),positiveTerms=terms(all.positive+' '+scenes.map(s=>s.copy).join(' '),1000000);
 for(const word of negativeTerms)positiveTerms.delete(word);
 const topAudio=storyboard?parse(content.audio,8000):null;
 hasAudio=hasAudio||!!topAudio?.positive.trim()&&!SILENT.test(topAudio.positive);
 return {source:storyboard?'storyboard':'brief',hit,blocked,silent,hasAudio,positiveTerms,negativeTerms,
  active:!!all.positive.trim()||!!all.negative.trim()||scenes.length>0||!!project.creativeDirection?.styleId&&project.creativeDirection.styleId!=='auto',
  positive:all.positive,sourceCount,sceneCount:scenes.length,style:clean(project.creativeDirection?.styleId,40)};
}

function entriesOf(catalog) {
 const byId=new Map();
 for(const item of Array.isArray(catalog)?catalog:[]){
  if(!item||typeof item.id!=='string'||!/^[a-z0-9][a-z0-9-]{0,159}$/.test(item.id)||byId.has(item.id))continue;
  const alias=typeof item.aliasOf==='string'&&/^[a-z0-9][a-z0-9-]{0,159}$/.test(item.aliasOf)?item.aliasOf:null;
  byId.set(item.id,{id:item.id,key:ALIASES[item.id]||alias||item.id,name:clean(item.name,160),display:clean(item.displayName,200),description:clean(item.description,1200)});
 }
 const groups=new Map();
 for(const entry of [...byId.values()].sort((a,b)=>a.id<b.id?-1:1)){
  const old=groups.get(entry.key);
  if(!old||entry.id===LEGACY.get(entry.key)||old.id!==LEGACY.get(entry.key)&&entry.id===entry.key)groups.set(entry.key,entry);
 }
 return [...groups.values()];
}
function dependency(entry) {
 if(['remotion-captions','media-use','style-sampling','slideshow','reverse-any-video'].includes(entry.key))return null;
 for(const [id,re] of [['blender',/\bblender\b/],['comfy',/\bcomfy(?:ui)?\b/],['remotion',/\bremotion\b/],['hyperframes',/\bhyperframes\b/]]){
  if(re.test(entry.key+' '+entry.name+' '+entry.description))return id;
 }
 return null;
}
function gpuConstraint(entry,hardware) {
 const text=entry.name+' '+entry.display+' '+entry.description;
 if(!MATCH.cuda.test(text)&&!MATCH.vulkan.test(text)&&!MATCH.cyclesGPU.test(text))return '';
 // A tested Torch backend establishes Comfy's runtime, not an arbitrary custom
 // program's CUDA/Vulkan/Cycles dependencies. Leave such guides complementary.
 const comfy=dependency(entry)==='comfy',info=availability('comfy',hardware);
 if(comfy&&MATCH.cuda.test(text)&&!MATCH.vulkan.test(text)&&!MATCH.cyclesGPU.test(text)&&info.usable&&info.backend==='cuda')return '';
 return 'Cette compétence cite un backend GPU dont ses dépendances ne sont pas vérifiées. La présence d’une carte graphique ne suffit pas.';
}
function availability(id,hardware={}) {
 const rec=(Array.isArray(hardware?.recommendations)?hardware.recommendations:[]).find(x=>x?.id===id);
 let state=rec?.state||'unknown';
 let installed=['available','ready','limited','broken'].includes(state)?true:state==='missing'?false:null;
 let usable=['available','ready','limited'].includes(state),backend='browser-and-cpu',detail='';
 if(id==='native')return {state:'ready',installed:true,usable:true,backend,detail:'Rendu HTML et montage intégrés ; aucun programme externe nécessaire.'};
 if(id==='blender'){backend='cpu';detail='Blender présent ; rendu CPU. Aucun moteur Cycles GPU n’est validé par le nom de la carte.';}
 if(id==='comfy'){
  const c=hardware?.comfy;installed=typeof c?.installed==='boolean'?c.installed:installed;
  backend=hardware?.settings?.comfyMode==='cpu'?'cpu':hardware?.profile?.comfyBackend||c?.backend||'unknown';
  usable=installed===true&&c?.checked===true&&c?.available===true&&['cuda','rocm','xpu','cpu'].includes(backend);
  if(usable){state=backend==='cpu'?'limited':'ready';detail=backend==='cpu'?'Calcul CPU vérifié, potentiellement très lent. Modèle et workflow restent à vérifier.':`Calcul ${backend.toUpperCase()} vérifié ; modèle et workflow restent à vérifier.`;}
 }
 if(!usable)detail=installed===false?'Programme absent ; aucune installation automatique.':'Disponibilité du moteur non vérifiée ou essai de calcul en échec ; aucun lancement automatique.';
 else if(!detail)detail='Programme présent ; ses dépendances et son fonctionnement restent à vérifier.';
 if(id==='realesrgan'){
  // normalize() emits "unknown" here only for an installed binary whose GPU
  // runtime has not been exercised. It does not mean the binary is absent.
  if(rec?.state==='unknown')installed=true;
  usable=false;detail=installed===false?'Programme absent ; aucune installation automatique.':'Vulkan et un traitement réel restent à vérifier ; le nom de la carte ne suffit pas.';
 }
 return {state,installed,usable,backend,detail};
}

function recommend({project={},content=null,hardware=null,catalog=[]}={}) {
 project=project&&typeof project==='object'?project:{};
 const evidence=corpus(project,content),entries=entriesOf(catalog),byKey=new Map(entries.map(x=>[x.key,x]));
 const required=new Map(),optional=new Map(),tools=new Map();
 const origin=evidence.source==='storyboard'?'Le scénario':'Le brief';
 const tool=id=>availability(id,hardware);
 const requestTool=(id,reason,selected=false)=>{
  const info=tool(id),fit=id==='native'||eligible(id),status=selected&&fit?'selected':fit?'optional':'unavailable';
  const previous=tools.get(id);if(previous?.status==='selected')return;
  tools.set(id,{id,status,installed:info.installed,state:info.state,reason:reason+' '+(!fit&&info.usable?'Le backend explicitement demandé n’est pas vérifié pour ce moteur. Aucun basculement GPU supposé.':info.detail)});
 };
 const flags=Object.fromEntries(Object.keys(PATTERNS).map(key=>[key,evidence.hit(key)]));
 const style=evidence.style,manualStyle=!!style&&style!=='auto';
 const music=!evidence.silent&&flags.music,voice=!evidence.silent&&flags.voice;
 const audio=!evidence.silent&&(music||voice||flags.sfx||flags.audio||evidence.hasAudio);
 const three=flags.three&&!evidence.blocked('three');
 const native=flags.native;
 let engine='native';
 const requested=['blender','comfy','remotion','hyperframes'].filter(id=>flags[id]);
 const eligible=id=>{
  if(!tool(id).usable)return false;
  // No report here establishes Blender CUDA/Vulkan/Cycles capability.
  if(id==='blender'&&(flags.cuda||flags.vulkan||flags.cyclesGPU))return false;
  if(id==='comfy'&&flags.cuda&&tool(id).backend!=='cuda')return false;
  return true;
 };
 if(requested.length===1&&eligible(requested[0]))engine=requested[0];
 else if(!requested.length&&!native&&three&&!evidence.blocked('blender')&&eligible('blender'))engine='blender';
 for(const id of requested){
  requestTool(id,`${origin} cite ${id==='comfy'?'ComfyUI':id}.`,engine===id);
  if(!eligible(id)&&tool(id).usable)tools.set(id,{...tools.get(id),status:'unavailable',reason:'Le moteur demandé ne dispose pas du backend explicitement demandé et vérifié. Aucun basculement GPU supposé.'});
 }
 if(three&&!native&&!flags.blender&&!evidence.blocked('blender'))requestTool('blender','Une scène en trois dimensions peut utiliser Blender en CPU.',engine==='blender');
 requestTool('native',engine==='native'?'Moteur proposé pour cette création.':'Alternative intégrée pour le montage et les scènes HTML.',engine==='native');
 const execution={engine,state:tool(engine).state,backend:tool(engine).backend,detail:tool(engine).detail,previewResolution:[720,1080].includes(hardware?.profile?.previewResolution)?hardware.profile.previewResolution:720};
 if(engine==='native'&&three&&!['hardware','software'].includes(hardware?.graphics?.webgl)){
  execution.state='limited';execution.detail+=' La 3D WebGL n’est pas vérifiée ; sa disponibilité reste à contrôler.';
 }
 if(hardware?.profile?.lowVram&&engine==='comfy')execution.detail+=' Mémoire vidéo limitée : privilégier un workflow léger.';
 if(requested.some(id=>!eligible(id)))execution.detail+=' Le programme demandé est indisponible ou inadapté ; cette alternative ne reproduit pas toutes ses fonctions.';

 const add=(id,reason,kind='required',score=10)=>{
  const entry=byKey.get(ALIASES[id]||id);if(!entry)return;
  const dep=dependency(entry);
  if(dep&&(!eligible(dep)||engine!==dep)){
   kind='optional';reason+=' '+(!eligible(dep)?tool(dep).usable?'Le backend demandé n’est pas vérifié pour ce moteur.':tool(dep).detail:'Complément pour un autre moteur, non retenu pour cette création.');
   requestTool(dep,'Cette compétence concerne ce programme.');
  }
  const gpu=gpuConstraint(entry,hardware);if(gpu){kind='optional';reason+=' '+gpu;}
  const record={reason,score};
  if(kind==='required'){required.set(entry.id,record);optional.delete(entry.id);}
  else if(!required.has(entry.id))optional.set(entry.id,record);
 };
 if(evidence.active){
  add('direction','Cadrer les intentions, les plans et la lisibilité de la création.');
  add('timing','Organiser les durées, les transitions et la continuité du mouvement.');
  add('quality','Contrôler le rendu final ; la recommandation ne vaut pas mesure de qualité.');
  if(engine==='native')add('motion-playbook','Construire une animation déterministe avec le moteur intégré, sans programme externe.');
  else add(engine,`Moteur ${engine==='comfy'?'ComfyUI':engine} retenu après vérification de sa disponibilité.`);
 }
 const mark=(condition,id,why,kind)=>{if(condition)add(id,`${origin} ${why}`,kind)};
 if(style==='paper'&&!evidence.blocked('paper'))add('papercraft','La direction visuelle choisie est le papier découpé ; préparer les couches et dépliages.');
 else mark(!manualStyle&&flags.paper,'papercraft','demande du papier, des découpes ou des dépliages.');
 if(style==='cartoon'&&!evidence.blocked('character'))add('character-direction','La direction visuelle choisie met en scène un personnage ; préparer ses poses, contacts et réactions.');
 else mark(flags.character,'character-direction','contient un personnage : préparer ses poses, contacts et réactions.');
 mark(flags.drawing&&!evidence.blocked('drawing'),'anidoodle','décrit un dessin ou des traits à animer.');
 mark(music,'musical-motion','prévoit un rythme musical ; synchroniser les mouvements aux temps fournis.');
 mark(audio,'sound','prévoit du son : organiser voix, musique ou bruitages.');
 mark(flags.captions,'captions','demande des sous-titres synchronisés ; ce guide ne prouve pas une installation de Remotion.');
 mark(voice&&!flags.captions&&!evidence.blocked('captions'),'captions','contient une voix ; des sous-titres peuvent compléter la lecture.','optional');
 mark(flags.brand,'brand','cite une marque, un logo ou une charte à respecter.');
 if(style==='pixel'&&!evidence.blocked('styles'))add('mg-styles','La direction visuelle choisie est le pixel ; la bibliothèque contient des repères pour cette esthétique.');
 else mark(!manualStyle&&flags.styles,'mg-styles','cite une esthétique couverte par la bibliothèque de styles.');
 mark(flags.reference,'motion2code','demande de reconstruire ou étudier une référence.');
 mark(flags.reference,'style-sampling','peut bénéficier d’une lecture des couleurs et compositions de la référence.','optional');
 mark(evidence.sourceCount>0,'media-use',`réutilise ${evidence.sourceCount} référence(s) aux médias du projet ; conserver ces sources.`);
 mark(flags.slides,'slideshow','décrit un diaporama ou des diapositives.');
 mark(flags.interface,'impeccable','présente une interface dont la hiérarchie doit rester lisible.');
 if(style==='kinetic')add('gsap-core','La direction visuelle choisie anime la typographie ; coordonner ses courbes de mouvement.');
 else mark(flags.kinetic||flags.spring,'gsap-core','prévoit du texte animé ou des courbes de mouvement.');
 mark(flags.scroll,'gsap-scrolltrigger','demande une animation liée au défilement.');
 mark(flags.react,'gsap-react','cite des composants React animés.');
 mark(flags.framework,'gsap-frameworks','cite une intégration à un framework web.');
 mark(flags.timeline||evidence.sceneCount>1,'gsap-timeline','enchaîne des plans ou synchronise plusieurs mouvements.','optional');
 mark(flags.spring,'gsap-utils','peut utiliser des interpolations et décalages déterministes.','optional');
 mark(flags.maps,'remotion-maps','demande des cartes géographiques animées.');
 if(engine==='blender'){
  add('blender-animation','Animer la scène 3D avec le moteur Blender retenu.');
  add('blender-rendering','Préparer le rendu Blender en CPU, sans présumer de Cycles GPU.');
  for(const [key,id] of [['rig','blender-character-rigging'],['hair','blender-hair-grooming'],['clothing','blender-clothing'],['face','blender-facial-shapekeys'],['weather','blender-weather-fx'],['simulation','blender-simulation'],['lighting','blender-lighting-lookdev'],['geometry','blender-geometry-nodes'],['texture','materials']])mark(flags[key],id,'décrit un besoin spécialisé de la scène 3D.');
 }
 mark(flags.texture&&engine!=='blender'&&three,'materials','décrit des matières pour une scène 3D.','optional');
 if(evidence.active&&!audio&&!evidence.silent&&!evidence.blocked('music')&&!evidence.blocked('audio'))add('sound','Complément possible si une ambiance sonore est souhaitée ; aucun son n’est ajouté automatiquement.','optional');
 for(const id of ['rembg','upscale','excalidraw','openDesign'])if(flags[id])requestTool(({upscale:'realesrgan',openDesign:'open-design'})[id]||id,'Traitement ou programme complémentaire cité ; aucune action automatique.');

 // Search the whole supplied catalog, including imported skills, with distinctive
 // terms instead of a list of hard-coded IDs. Repetition never increases the score.
 const docs=entries.map(entry=>({entry,title:terms(entry.name+' '+entry.display),description:terms(entry.description)}));
 const frequency=new Map();for(const d of docs)for(const term of new Set([...d.title,...d.description]))frequency.set(term,(frequency.get(term)||0)+1);
 const ranked=[];
 const managed=new Set(['direction','timing','quality','sound','brand','motion-playbook','motion-design','papercraft','anidoodle','character-direction','musical-motion','remotion-captions','mg-styles','motion2code','style-sampling','media-use','slideshow','impeccable','gsap-core','gsap-scrolltrigger','gsap-react','gsap-frameworks','gsap-timeline','gsap-utils','remotion-maps','blender-core','blender-pbr-materials','remotion-best-practices','hyperframes']);
 for(const {entry,title,description} of docs){
  if(managed.has(entry.key)||required.has(entry.id)||optional.has(entry.id))continue;
  const dep=dependency(entry);
  if(dep&&(evidence.blocked(dep)||dep==='blender'&&evidence.blocked('three')))continue;
  if(!entry.id.startsWith('custom-')&&dep&&engine!==dep&&!flags[dep]&&!(dep==='blender'&&three))continue;
  const metadata=entry.name+' '+entry.display+' '+entry.description;
  if(evidence.silent&&['music','voice','sfx','audio'].some(key=>MATCH[key].test(metadata)))continue;
  if(['music','captions','character','paper'].some(key=>evidence.blocked(key)&&MATCH[key].test(metadata)))continue;
  const matches=[...new Set([...title,...description])].filter(term=>evidence.positiveTerms.has(term)&&!evidence.negativeTerms.has(term));
  const distinctive=matches.filter(term=>(frequency.get(term)||0)<=Math.max(3,entries.length*.12));
  if(!distinctive.length)continue;
  const named=words(entry.name),explicitName=named.length===1&&named[0].length>=5&&distinctive.includes(singular(named[0]));
  const score=Math.max(explicitName?8:0,distinctive.reduce((n,term)=>n+(title.has(term)?4:2),0));
  if(score<4)continue; // A single generic description keyword is not enough.
  ranked.push({entry,score,matches:distinctive.sort()});
 }
 ranked.sort((a,b)=>b.score-a.score||(a.entry.id<b.entry.id?-1:1));
 let selected=0,complementary=0;
 for(const item of ranked){
  const dep=dependency(item.entry),canSelect=(!dep||eligible(dep)&&engine===dep)&&!gpuConstraint(item.entry,hardware)&&item.score>=6&&selected<6;
  if(!canSelect&&complementary>=6)continue;
  const kind=canSelect?'required':'optional';
  if(canSelect)selected++;else complementary++;
  add(item.entry.key,`Utile pour : ${item.matches.slice(0,4).join(', ')}. Compétence repérée dans votre catalogue.`,kind,item.score);
 }
 const reasons=Object.fromEntries([...required,...optional].map(([id,item])=>[id,item.reason]));
 return {required:[...required.keys()],optional:[...optional.keys()],execution,reasons,source:evidence.source,
  toolSuggestions:[...tools.values()],method:'deterministic-catalog-v1'};
}

module.exports={recommend};
