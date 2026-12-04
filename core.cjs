'use strict';
const fs=require('node:fs'),crypto=require('node:crypto');
const Creative=require('./creative.cjs');
const styles=['editorial','paper','orbit','media'];
const transforms={fit:'cover',x:0,y:0,scale:1,rotation:0,opacity:1,brightness:1,contrast:1,saturation:1};
const textStyle={position:'bottom-left',size:.08,color:'#ffffff',animation:'rise',box:false};
const initial=()=>({version:2,revision:0,name:'Nouveau projet',format:'16:9',resolution:1080,fps:30,accent:'#f495ab',background:'#14151a',scenes:[{id:crypto.randomUUID(),kind:'title',title:'Nouvelle scène',subtitle:'',duration:4,style:'editorial'}],brief:'',modules:[],moduleOverrides:{},media:[],contextMedia:[],documents:[],compositionDocuments:[],audio:[],layers:[]});
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const color=v=>typeof v==='string'&&/^#[a-f\d]{6}$/i.test(v);
const ident=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(v);
const assetId=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function migrate(value){const p=structuredClone(value);if(p?.version===1){p.version=2;p.resolution=p.format==='1:1'?1080:720;p.media=[];p.audio=[];p.layers=[];p.scenes=p.scenes?.map(s=>({...s,kind:'title'}))}return p}
function validate(value){
 const p=migrate(value);if(!p||p.version!==2||!Array.isArray(p.scenes)||!p.scenes.length||p.scenes.length>500)throw Error('Projet invalide : 1 à 500 plans.');
 if(!['16:9','9:16','1:1'].includes(p.format)||![24,25,30,50,60].includes(p.fps)||![720,1080,2160].includes(p.resolution))throw Error('Format invalide.');
 if(!Number.isSafeInteger(p.revision)||p.revision<0)throw Error('Révision invalide');
 if(!color(p.accent)||!color(p.background))throw Error('Couleur invalide.');if(typeof p.name!=='string'||p.name.length>100)throw Error('Nom trop long.');
 const ids=new Set(),safeId=id=>{if(!ident(id)||ids.has(id))throw Error('Identifiant de plan ou piste invalide');ids.add(id)};
 for(const s of p.scenes){safeId(s.id);s.kind=s.kind||'title';if(!['title','media'].includes(s.kind)||!styles.includes(s.style)||typeof s.title!=='string'||s.title.length>500||typeof s.subtitle!=='string'||s.subtitle.length>1500)throw Error('Plan invalide');
  if(!finite(s.duration,1/p.fps-1e-9,14400))throw Error('Durée de plan invalide');s.duration=Math.max(1,Math.round(s.duration*p.fps))/p.fps;
  s.transform={...transforms,...s.transform};const tf=s.transform;if(!['cover','contain'].includes(tf.fit)||!finite(tf.x,-200,200)||!finite(tf.y,-200,200)||!finite(tf.scale,.05,10)||!finite(tf.rotation,-360,360)||!finite(tf.opacity,0,1)||!finite(tf.brightness,0,3)||!finite(tf.contrast,0,3)||!finite(tf.saturation,0,3))throw Error('Cadrage ou correction invalide');
  s.text={...textStyle,...s.text};if(!['bottom-left','center','top-left','bottom-center'].includes(s.text.position)||!finite(s.text.size,.015,.3)||!color(s.text.color)||!['none','fade','rise','type'].includes(s.text.animation)||typeof s.text.box!=='boolean')throw Error('Titre invalide');
  s.speed=s.speed??1;s.in=s.in??0;s.volume=s.volume??1;s.muted=s.muted??false;s.fadeIn=s.fadeIn??0;s.fadeOut=s.fadeOut??0;s.transition=s.transition||'cut';s.motion=s.motion||'none';
  if(!finite(s.speed,.25,4)||!finite(s.in,0,14400)||!finite(s.volume,0,4)||typeof s.muted!=='boolean'||!finite(s.fadeIn,0,s.duration)||!finite(s.fadeOut,0,s.duration)||!['cut','fade'].includes(s.transition)||!['none','zoom-in','zoom-out','pan-left','pan-right'].includes(s.motion))throw Error('Réglage de plan invalide');
  if(Object.hasOwn(s,'out')){if(!finite(s.out,0,14400)||s.out<=s.in||Math.abs(s.out-(s.in+s.duration*s.speed))>1e-6)throw Error('La sortie est dérivée de l’entrée, de la durée et de la vitesse');delete s.out}
  if(s.kind==='media'&&!assetId(s.sourceId))throw Error('Source du plan invalide');
 }
 const totalFrames=p.scenes.reduce((n,s)=>n+Math.round(s.duration*p.fps),0);if(totalFrames>14400*p.fps)throw Error('Montage supérieur à 4 heures');
 if(!Array.isArray(p.media)||p.media.length>1000||p.media.some(x=>!assetId(x)))throw Error('Bibliothèque invalide');p.media=[...new Set(p.media)];
 p.contextMedia=p.contextMedia===undefined?[]:p.contextMedia;if(!Array.isArray(p.contextMedia)||p.contextMedia.length>1000||p.contextMedia.some(x=>!assetId(x)))throw Error('Médias de contexte invalides');p.contextMedia=[...new Set(p.contextMedia)];
 p.documents=p.documents===undefined?[]:p.documents;if(!Array.isArray(p.documents)||p.documents.length>1000||p.documents.some(x=>!assetId(x)))throw Error('Documents invalides');p.documents=[...new Set(p.documents)];
 p.compositionDocuments=p.compositionDocuments===undefined?[]:p.compositionDocuments;if(!Array.isArray(p.compositionDocuments)||p.compositionDocuments.length>1000||p.compositionDocuments.some(x=>!assetId(x)))throw Error('Documents de composition invalides');p.compositionDocuments=[...new Set(p.compositionDocuments)];
 p.audio=p.audio===undefined?[]:p.audio;if(!Array.isArray(p.audio)||p.audio.length>100)throw Error('Trop de pistes audio');
 for(const a of p.audio){safeId(a.id);a.speed=a.speed??1;a.volume=a.volume??1;a.muted=a.muted??false;a.fadeIn=a.fadeIn??0;a.fadeOut=a.fadeOut??0;if(!assetId(a.sourceId)||!finite(a.start,0,14400)||!finite(a.in,0,14400)||!finite(a.duration,1/p.fps,14400)||!finite(a.speed,.25,4)||!finite(a.volume,0,4)||typeof a.muted!=='boolean'||!finite(a.fadeIn,0,a.duration)||!finite(a.fadeOut,0,a.duration))throw Error('Piste audio invalide');if(Object.hasOwn(a,'out')){if(!finite(a.out,0,14400)||a.out<=a.in||Math.abs(a.out-(a.in+a.duration*a.speed))>1e-6)throw Error('Sortie audio incohérente');delete a.out}}
 p.layers=p.layers===undefined?[]:p.layers;if(!Array.isArray(p.layers)||p.layers.length>500)throw Error('Trop de calques');
 for(const l of p.layers){safeId(l.id);if(!['text','image','shape'].includes(l.type)||!finite(l.start,0,14400)||!finite(l.duration,1/p.fps,14400)||!finite(l.x,-100,200)||!finite(l.y,-100,200)||!finite(l.size,.01,2)||!finite(l.opacity??1,0,1)||!['none','fade','rise','pop','type'].includes(l.animation||'none'))throw Error('Calque invalide');if(l.type==='image'&&!assetId(l.sourceId))throw Error('Image du calque invalide');if(l.type==='text'&&(typeof l.text!=='string'||l.text.length>2000||!color(l.color)))throw Error('Texte du calque invalide');if(l.type==='shape'&&(!['rectangle','circle'].includes(l.shape)||!color(l.color)))throw Error('Forme invalide')}
 if(p.productionDocument!==undefined){const d=p.productionDocument;if(!d||typeof d.html!=='string'||Buffer.byteLength(d.html)>2*1024**2||!Array.isArray(d.score)||d.score.length>4096)throw Error('Source de film invalide');d.settings=require('./timing.cjs').options(d.settings)}
 if(p.production!==undefined)p.production=require('./timing.cjs').options(p.production);
 return {...p,creativeDirection:Creative.selection(p.creativeDirection),brief:String(p.brief||'').slice(0,8000),modules:Array.isArray(p.modules)?[...new Set(p.modules.filter(x=>typeof x==='string'&&x.length<100))].slice(0,100):[],moduleOverrides:Object.fromEntries(Object.entries(p.moduleOverrides||{}).filter(([k,v])=>k.length<100&&typeof v==='boolean').slice(0,100))};
}
function validateMedia(p,store){
 // Context assets must exist, but only media grants montage eligibility.
 for(const id of new Set([...p.media,...(p.contextMedia||[])]))store.get(id);
 for(const s of p.scenes.filter(s=>s.kind==='media')){const a=store.get(s.sourceId);if(!p.media.includes(s.sourceId)||!['image','video'].includes(a.kind))throw Error('Média du plan absent de la bibliothèque');if(a.kind==='video'&&(!finite(a.duration,.000001,14400)||s.in>=a.duration||s.in+s.duration*s.speed>a.duration+s.speed/p.fps+.001))throw Error('Le plan dépasse la fin du média : '+a.name)}
 for(const s of p.audio){const a=store.get(s.sourceId);if(!p.media.includes(s.sourceId)||!a.audio||!finite(a.duration,.000001,14400)||s.in>=a.duration||s.in+s.duration*s.speed>a.duration+s.speed/p.fps+.001)throw Error('Piste audio hors du média : '+a.name)}
 for(const l of p.layers.filter(l=>l.type==='image')){if(!p.media.includes(l.sourceId)||store.get(l.sourceId).kind!=='image')throw Error('Image du calque indisponible')}
 return p;
}
function validateDocuments(p,documents){const ids=new Set([...(p.documents||[]),...(p.compositionDocuments||[])]);if(ids.size&&typeof documents?.get!=='function')throw Error('Bibliothèque de documents indisponible');for(const id of ids)documents.get(id);return p}
function sceneFromMedia(a,fps=30){if(a.kind==='audio')throw Error('Ce média est audio');return {id:crypto.randomUUID(),kind:'media',sourceId:a.id,title:'',subtitle:'',style:'media',duration:a.kind==='image'?4:Math.max(1,Math.floor(a.duration*fps))/fps,in:0,speed:1,transform:{...transforms},text:{...textStyle},volume:1,muted:false,fadeIn:0,fadeOut:0,transition:'cut',motion:'none'}}
function splitScene(scene,time,fps){if(![24,25,30,50,60].includes(fps)||!finite(time,0,14400)||!finite(scene?.duration,1/fps-1e-9,14400))throw Error('Position de scission invalide');const totalFrames=Math.round(scene.duration*fps),frame=Math.round(time*fps);if(frame<1||frame>=totalFrames)throw Error('Placez la tête de lecture à l’intérieur du plan');const at=frame/fps,left={...structuredClone(scene),duration:at,fadeOut:0},right={...structuredClone(scene),id:crypto.randomUUID(),duration:(totalFrames-frame)/fps,in:(scene.in||0)+at*(scene.speed||1),fadeIn:0,transition:'cut'};delete left.out;delete right.out;left.fadeIn=Math.min(left.fadeIn||0,left.duration);right.fadeOut=Math.min(right.fadeOut||0,right.duration);return [left,right]}
function plan(text){
 const q=String(text).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
 if(!q)return {required:[],optional:Object.keys(labels)};
 const required=['direction','timing','quality'],optional=[];
 const disabled=pattern=>new RegExp('(?:sans|pas de|pas d[’\u0027]|aucune?|ni)\\s*(?:de\\s+|d[’\u0027])?(?:'+pattern+')').test(q);
 const has=pattern=>new RegExp(pattern).test(q)&&!disabled(pattern);
 if(has('blender'))required.push('blender');
 else if(has('papier|pop.?up|decoup|paper'))required.push('papercraft');
 else if(has('remotion'))required.push('remotion');
 else if(has('3d|mascotte|objet|volume'))required.push('blender');
 else if(has('dessin|croquis|gribou|illustr'))required.push('anidoodle');
 else required.push(has('html|page|site|interface')?'hyperframes':'remotion');
 if(has('bauhaus|synthwave|vhs|pixel art|hud|isometr|line boil|flat vector|glassmorphism|collage|morph|mg.?styles'))required.push('mg-styles');
 if(has('reference|reprodu|refaire'))required.push('motion2code');
 if(has('\\b(?:personnages?|mascottes?|cartoons?|emotions?|dessins? animes?)\\b'))required.push('character-direction');
 if(has('\\b(?:musiques?|musical(?:e|es|s)?|musicaux|bpm|tempos?|beats?|karaokes?|paroles?)\\b'))required.push('musical-motion');
 for(const [id,pattern] of [['captions','sous[ -]?titres?|captions?'],['sound','\\bson\\b|audio|musique|bruitage|voix|parole'],['brand','\\bcharte\\b|\\blogo\\b|identite|\\bmarque\\b'],['materials','textures?|matieres?|materiaux']]){
  (has(pattern)?required:optional).push(id);
 }
 return {required:[...new Set(required)],optional:[...new Set(optional)].filter(x=>!required.includes(x))};
}
const labels={'character-direction':'Jeu du personnage','musical-motion':'Rythme musical','mg-styles':'Quinze styles',direction:'Direction',timing:'Mouvement',quality:'Vérification',blender:'3D',materials:'Matières',papercraft:'Papier découpé',anidoodle:'Dessin',hyperframes:'HTML',remotion:'Composition',motion2code:'Référence vidéo',captions:'Sous-titres',sound:'Son',brand:'Identité'};
function atomic(file,value){const tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify(value,null,2));fs.renameSync(tmp,file)}
module.exports={initial,validate,migrate,validateMedia,validateDocuments,sceneFromMedia,splitScene,plan,labels,atomic,transforms,textStyle};
