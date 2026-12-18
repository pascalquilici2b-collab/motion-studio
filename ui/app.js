const $=s=>document.getElementById(s),api=window.studio;
let p,labels,catalog=[],library=[],mediaMap=new Map(),selected=0,selection={type:'scene'},t=0,playing=false,clockStart=0,clockTime=0,timer,routeTimer,toastTimer,dirty=false,savePromise=null,editEpoch=0,generation=0,routeSerial=0,routePromise=Promise.resolve(),routing={required:[],optional:[]},player=new MediaPlayer(),drawing=false,drawWanted=false,audioBusy=false,modalKind='',modalEpoch=0,jobs={};
const descriptions={direction:'Cadre le récit, le style et les plans avant la création.',timing:'Organise le rythme, les transitions et la synchronisation.',quality:'Vérifie les mouvements, les raccords et le rendu final.',blender:'Blender · Crée des scènes, objets et personnages en 3D.',materials:'Blender · Définit les textures, les matières et leurs réactions à la lumière.',papercraft:'Papercraft · Compose des scènes en papier découpé et des dépliages.',anidoodle:'Anidoodle · Dessine et anime des traits à la main.',hyperframes:'HyperFrames · Compose des animations en HTML et les prépare pour le rendu.',remotion:'Remotion · Compose des vidéos à partir de scènes programmées.',motion2code:'Motion2code · Analyse une animation de référence et reconstruit son mouvement.',captions:'Remotion Captions · Prépare et synchronise les sous-titres.',sound:'Monte la musique, la voix et les bruitages, avec gains et fondus.',brand:'Applique les couleurs, la typographie et les règles de votre identité.'};

const display=id=>labels[id]||catalog.find(x=>x.id===id)?.displayName||id,detail=id=>descriptions[id]||catalog.find(x=>x.id===id)?.description||id;
const timelineScale=()=>Math.max(2,($('timelineScroll').clientWidth-2)/Math.max(1,Math.min(length(),60)))*Number($('timelineZoom').value)/100;
const length=()=>Composition.total(p),start=i=>p.scenes.slice(0,i).reduce((n,s)=>n+s.duration,0),scene=()=>p.scenes[selected];
const stamp=(v,frames=false)=>{const frame=Math.round(v*p.fps),seconds=Math.floor(frame/p.fps),minutes=Math.floor(seconds/60);return String(minutes).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0')+(frames?'.'+String(frame%p.fps).padStart(2,'0'):'')};
function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=text;return e}
function button(text,fn,cls='secondary',icon){const b=el('button',cls,text),glyph=icon===undefined?UI.actionIcon?.(text):icon;b.type='button';if(glyph)b.prepend(UI.icon(glyph));b.onclick=()=>Promise.resolve().then(fn).catch(fail);return b}
function message(text){clearTimeout(toastTimer);$('status').textContent=text;$('status').hidden=false;toastTimer=setTimeout(()=>$('status').hidden=true,6000)}function fail(e){message(e.message||String(e))}
function saveState(state){const text={saved:'Enregistré',dirty:'Modifications en attente',saving:'Enregistrement…',error:'Projet rechargé'}[state];$('saved').dataset.state=state;$('saved').dataset.tip=text;$('saved').setAttribute('aria-label',text);UI.setIcon($('saved'),state==='saved'?'check':state==='saving'?'loader-circle':'circle')}
function changed(visual=true){dirty=true;editEpoch++;saveState('dirty');clearTimeout(timer);timer=setTimeout(()=>flush().catch(fail),700);if(visual){renderTimeline();renderScenes();draw()}}
async function flush(){clearTimeout(timer);if(routeTimer)await calculate();await routePromise;clearTimeout(timer);if(savePromise){await savePromise;if(dirty)return flush();return}if(!dirty)return;const snapshot=structuredClone(p),expected=p.revision,epoch=generation;dirty=false;saveState('saving');savePromise=(async()=>{try{const result=await api.call('save',{project:snapshot,revision:expected,importReceipt:importReceipt()});if(epoch===generation){p.revision=result.revision;saveState(dirty?'dirty':'saved')}}catch(e){clearTimeout(timer);const latest=structuredClone(p);try{await api.call('draft',{project:latest})}catch(draftError){dirty=true;saveState('dirty');throw Error('Brouillon encore dans l’éditeur : '+draftError.message)}dirty=false;generation++;await loadProject((await api.call('get')).project);fail(e);saveState('error')}})();try{await savePromise}finally{savePromise=null}if(dirty)return flush()}
function resolveModules(){const set=new Set(routing.required||[]);for(const [id,on] of Object.entries(p.moduleOverrides||{})){if(on)set.add(id);else set.delete(id)}p.modules=[...set]}
function syncChecks(){document.querySelectorAll('input[data-module]').forEach(c=>c.checked=p.modules.includes(c.dataset.module))}
function routeReason(id){const reason=routing.reasons?.[id];return Array.isArray(reason)?reason.join('\n'):typeof reason==='string'?reason:detail(id)}
function routeIds(){return [...new Set([...(p.modules||[]),...(routing.required||[]),...(routing.optional||[]),...Object.keys(p.moduleOverrides||{})])]}
function choice(id,cls){const optional=(routing.optional||[]).includes(id),wrap=el('div',cls+(optional?' skill-optional':'')),label=el('label','check-label'),check=document.createElement('input');check.type='checkbox';check.dataset.module=id;check.checked=p.modules.includes(id);label.append(check);const glyph=UI.skillIcon?.(id);if(glyph)label.append(UI.icon(glyph));label.append(document.createTextNode(display(id)));if(optional)label.append(el('span','optional-label','Optionnel'));wrap.append(label,UI.info(display(id),routeReason(id)));check.onchange=()=>{p.moduleOverrides[id]=check.checked;resolveModules();syncChecks();renderSelection();window.StoryboardUI?.routingChanged();changed(false)};return wrap}
function renderSelection(){const focused=$('routing').contains(document.activeElement)?document.activeElement.dataset.module:null;$('routing').replaceChildren(...routeIds().map(id=>choice(id,'skill-choice')));if(focused)$('routing').querySelector('[data-module="'+CSS.escape(focused)+'"]')?.focus({preventScroll:true})}
async function calculate(mark=true,content,guard=()=>true){clearTimeout(routeTimer);routeTimer=null;const serial=++routeSerial,text=p.brief,project=p,gen=generation;routePromise=api.call('plan',{text,...(content?{content:structuredClone(content)}:{})}).then(result=>{if(serial!==routeSerial||p!==project||generation!==gen||p.brief!==text||!guard())return;routing=result;const before=JSON.stringify(p.modules);resolveModules();renderSelection();syncChecks();window.StoryboardUI?.routingChanged();if(mark&&before!==JSON.stringify(p.modules))changed(false)});return routePromise}
let mediaReadSerial=0;
async function refreshMedia(ids){
 const serial=ids?mediaReadSerial:++mediaReadSerial;
 const items=await api.call('media-list',ids?{ids}:undefined);
 if(serial!==mediaReadSerial)return;
 if(!ids)mediaMap=new Map();
 for(const a of items)mediaMap.set(a.id,a);
 library=[...mediaMap.values()];player.setAssets(library);renderLibrary(!!ids);
}
async function loadProject(value){
 clearTimeout(routeTimer);routeTimer=null;const serial=++routeSerial;p=value;p.moduleOverrides=p.moduleOverrides||{};p.documents=p.documents||[];p.contextMedia=p.contextMedia||[];p.compositionDocuments=p.compositionDocuments||[];selected=Math.min(selected,p.scenes.length-1);selection={type:'scene'};t=Math.min(t,Math.max(0,length()-1/p.fps));const text=p.brief;$('prompt').value=text;
 const result=await api.call('plan',{text});if(p!==value)return;if(serial===routeSerial&&p.brief===text){routing=result;resolveModules();}
 await refreshMedia();if(p!==value)return;if(window.DocumentsUI)await DocumentsUI.refresh();if(p!==value)return;fields();renderScenes();renderTimeline();renderSelection();renderInspector();draw();
}
function fields(){for(const id of ['accent','background','format','fps','resolution'])$(id).value=p[id];$('projectName').value=p.name;$('scrub').max=Math.max(0,length()-1/p.fps);$('scrub').step=1/p.fps;$('total').textContent=stamp(length());$('remove')?.setAttribute('aria-disabled',p.scenes.length===1);CreativeUI.refresh()}
async function draw(){drawWanted=true;if(drawing)return;drawing=true;while(drawWanted){drawWanted=false;try{const [w,h]=Composition.dimensions(p),ratio=Math.min(1,1280/w,720/h),canvas=$('preview');const pw=Math.round(w*ratio),ph=Math.round(h*ratio);if(canvas.width!==pw)canvas.width=pw;if(canvas.height!==ph)canvas.height=ph;const info=await player.render(canvas,p,t,playing);$('previewError').hidden=true;$('sceneLabel').textContent='Plan '+(info.index+1);document.querySelectorAll('#timeline button').forEach((b,i)=>b.classList.toggle('active',i===info.index))}catch(e){$('previewError').textContent=e.message;$('previewError').hidden=false}updateTransport()}drawing=false}
function updateTransport(){$('time').textContent=stamp(t,true);$('scrub').value=t;$('playhead').style.left=t*timelineScale()+'px'}
function playback(value){playing=value;clockStart=performance.now();clockTime=t;UI.setIcon($('play'),value?'pause':'play');$('play').setAttribute('aria-label',value?'Pause':'Lire');if(!value)player.stop();else player.audioContext?.resume().catch(()=>{});draw()}
function seek(time){playback(false);t=Math.max(0,Math.min(length()-1/p.fps,Math.round(time*p.fps)/p.fps));draw();player.syncAudio(p,t,false).catch(fail)}
function select(i){selected=Math.max(0,Math.min(i,p.scenes.length-1));selection={type:'scene'};seek(start(selected));renderScenes();renderTimeline();renderInspector()}
function showTab(name){$('library').hidden=name!=='media';$('scenes').hidden=name!=='scenes';if($('documents'))$('documents').hidden=name!=='documents';for(const [id,value] of [['mediaTab','media'],['documentsTab','documents'],['scenesTab','scenes']]){if(!$(id))continue;$(id).setAttribute('aria-selected',name===value);$(id).tabIndex=name===value?0:-1}if(name==='documents')window.DocumentsUI?.render()}
function mediaInfo(a){return a.name+'\n'+(a.kind==='audio'?'Audio':a.width+' × '+a.height)+(a.duration?' · '+a.duration.toFixed(2)+' s':'')+'\n'+(a.codec||'')+(a.hdrConverted?' · HDR converti en SDR':'')}
function renderLibrary(append=false){
 const body=$('library'),assets=(p?.media||[]).map(id=>mediaMap.get(id)).filter(Boolean);
 // Keep mounted thumbnails, scroll position and drag targets during an import.
 const retained=append&&body.children.length<=assets.length&&Array.from(body.children).every((card,i)=>card.dataset.assetId===assets[i].id);
 const start=retained?body.children.length:0;
 if(!retained)body.replaceChildren();
 if(!assets.length){const empty=el('div','empty-library');empty.append(button('Importer',pickMedia,'quiet','import'));body.append(empty);return}for(const a of assets.slice(start)){const card=el('div','asset-card');card.dataset.assetId=a.id;card.draggable=true;card.ondragstart=e=>e.dataTransfer.setData('application/x-motion-media',a.id);if(a.thumbnailUrl){const img=el('img');img.loading='lazy';img.decoding='async';img.src=a.thumbnailUrl;img.alt='';card.append(img)}else{const wave=el('div','asset-audio');wave.append(UI.icon('music-2'));card.append(wave)}const caption=el('div','asset-caption'),name=el('span','asset-name',a.name),actions=el('div','asset-actions');actions.append(UI.info(a.name,mediaInfo(a)));const add=button('',()=>addMedia(a.id),'icon-button quiet','plus');add.setAttribute('aria-label','Ajouter '+a.name);actions.append(add);if(['image','video'].includes(a.kind)){const process=button('',()=>{const body=modal(a.name);if(a.kind==='image')body.append(button('Détourer',()=>processImage(a.id,'remove-background')));body.append(button(a.kind==='video'?'Agrandir ×2':'Agrandir ×4',()=>processImage(a.id,'upscale')))},'icon-button quiet','wand-sparkles');process.setAttribute('aria-label','Traiter '+a.name);actions.append(process)}caption.append(name,actions);card.append(caption);card.ondblclick=e=>{if(!e.target.closest('button'))addMedia(a.id).catch(fail)};body.append(card)}}
async function addMedia(id,index=p.scenes.length){const a=mediaMap.get(id);if(!a)throw Error('Média introuvable');if(!p.media.includes(id))p.media.push(id);if(a.kind==='audio'){const track={id:crypto.randomUUID(),sourceId:id,start:Math.round(t*p.fps)/p.fps,in:0,duration:Math.floor(a.duration*p.fps)/p.fps,speed:1,volume:1,muted:false,fadeIn:0,fadeOut:0};p.audio.push(track);selection={type:'audio',id:track.id}}else{const s=await api.call('media-scene',{id});p.scenes.splice(index,0,s);selected=index;selection={type:'scene'};seek(start(index))}fields();renderLibrary();renderInspector();changed()}
function dragTarget(target,index){target.ondragover=e=>{if([...e.dataTransfer.types].some(x=>x.startsWith('application/x-motion-'))){e.preventDefault();e.dataTransfer.dropEffect='move'}};target.ondrop=e=>{const id=e.dataTransfer.getData('application/x-motion-scene'),media=e.dataTransfer.getData('application/x-motion-media');if(!id&&!media)return;e.preventDefault();e.stopPropagation();if(media){addMedia(media,index).catch(fail);return}const from=p.scenes.findIndex(s=>s.id===id);if(from<0||from===index)return;const [s]=p.scenes.splice(from,1);const to=Math.min(index,p.scenes.length);p.scenes.splice(to,0,s);selected=to;selection={type:'scene'};renderInspector();changed()}}
function renderScenes(){const body=$('scenes');body.replaceChildren();p.scenes.forEach((s,i)=>{const b=button('',()=>select(i),'scene'+(selected===i&&selection.type==='scene'?' selected':''));const a=mediaMap.get(s.sourceId);if(a?.thumbnailUrl){const img=el('img');img.src=a.thumbnailUrl;img.alt='';img.style.cssText='width:100%;aspect-ratio:16/9;object-fit:cover';b.append(img)}else{const c=el('canvas');c.setAttribute('aria-hidden','true');c.width=320;c.height=180;MotionFilm.draw(c,p,start(i)+Math.min(.8,s.duration/2));b.append(c)}const meta=el('div','scene-meta');meta.append(el('span','',(i+1)+' '+(s.title.replaceAll('\n',' ')||a?.name||'Plan')),el('span','',s.duration.toFixed(1)+' s'));b.append(meta);b.draggable=true;b.ondragstart=e=>e.dataTransfer.setData('application/x-motion-scene',s.id);dragTarget(b,i);body.append(b)})}
function renderTimeline(){const zoom=timelineScale(),duration=length(),width=Math.max($('timelineScroll').clientWidth-2,duration*zoom);$('timelineInner').style.width=width+'px';$('timeline').replaceChildren();$('ruler').replaceChildren();const step=zoom>=25?1:zoom>=10?5:10;for(let x=0;x<=duration;x+=step){const mark=el('span','',stamp(x));mark.style.left=x*zoom+'px';$('ruler').append(mark)}p.scenes.forEach((s,i)=>{const a=mediaMap.get(s.sourceId),b=button('',()=>select(i),(selected===i&&selection.type==='scene'?'selected':''));b.style.width=Math.max(2,s.duration*zoom-2)+'px';b.setAttribute('aria-label','Plan '+(i+1)+' '+(s.title||a?.name||''));if(a?.thumbnailUrl&&s.duration*zoom>70){const img=el('img');img.src=a.thumbnailUrl;img.alt='';b.append(img)}b.append(el('span','',s.title.replaceAll('\n',' ')||a?.name||'Plan '+(i+1)));b.draggable=true;b.ondragstart=e=>e.dataTransfer.setData('application/x-motion-scene',s.id);dragTarget(b,i);$('timeline').append(b)});dragTarget($('timelineScroll'),p.scenes.length);
 for(const [id,items,type] of [['audioTracks',p.audio,'audio'],['layerTracks',p.layers,'layer']]){$(id).replaceChildren();for(const item of items){const row=el('div','track-row '+type),name=type==='audio'?(mediaMap.get(item.sourceId)?.name||'Audio'):item.text||{image:'Image',shape:'Forme'}[item.type];const b=button(name,()=>{selection={type,id:item.id};renderTimeline();renderInspector()},selection.type===type&&selection.id===item.id?'selected':'',type==='audio'?'music-2':({text:'type',image:'image',shape:'shapes'}[item.type]||'layers'));b.setAttribute('aria-label',(type==='audio'?'Audio : ':'Calque : ')+name);b.dataset.tip=name;b.style.left=item.start*zoom+'px';b.style.width=Math.max(20,item.duration*zoom)+'px';row.append(b);$(id).append(row)}}
 fields();updateTransport();
}

function control(label,value,fn,{id,type='text',min,max,step,options,unit}={}){const wrap=el('label','field');const head=el('span','field-note'),caption=el('span','feature-label',label),glyph=UI.fieldIcon?.(label);if(glyph)caption.prepend(UI.icon(glyph));head.append(caption);wrap.append(head);const input=options?el('select'):type==='textarea'?el('textarea'):el('input');if(id)input.id=id;input.setAttribute('aria-label',label);if(options)for(const [v,name] of options){const o=el('option','',name);o.value=v;input.append(o)}else if(type!=='textarea')input.type=type;if(min!==undefined)input.min=min;if(max!==undefined)input.max=max;if(step!==undefined)input.step=step;if(type==='textarea')input.rows=2;input.value=value??'';if(type==='range'){const out=el('output','',String(value)+(unit||''));out.setAttribute('aria-hidden','true');head.append(out);input.setAttribute('aria-valuetext',String(value)+(unit||''));input.oninput=()=>{out.value=input.value+(unit||'');input.setAttribute('aria-valuetext',out.value);fn(Number(input.value));changed()}}else input.addEventListener(type==='number'||options?'change':'input',()=>{const val=type==='number'?Number(input.value):input.value;if(type==='number'&&(!Number.isFinite(val)||min!==undefined&&val<min||max!==undefined&&val>max))return;try{fn(val);changed()}catch(e){fail(e)}});wrap.append(input);return wrap}
function checkbox(label,value,fn){const l=el('label','check-field'),input=el('input');input.type='checkbox';input.checked=value;input.onchange=()=>{fn(input.checked);changed()};l.append(input);const glyph=UI.fieldIcon?.(label);if(glyph)l.append(UI.icon(glyph));l.append(document.createTextNode(label));return l}
function section(name,open=false){const d=el('details','inspector-section'),summary=el('summary','',name),glyph=UI.featureIcon?.(name);d.open=open;if(glyph)summary.prepend(UI.icon(glyph));d.append(summary);return d}
function pair(...controls){const d=el('div','control-pair');d.append(...controls);return d}
function clampFades(item){item.fadeIn=Math.min(item.fadeIn||0,item.duration);item.fadeOut=Math.min(item.fadeOut||0,item.duration)}
function sourceTiming(item,a,isAudio=false){const duration=item.duration,speed=item.speed||1,end=item.in+duration*speed;const group=el('div');const update=(begin,finish,newSpeed)=>{if(finish<=begin||finish>a.duration+.0001)throw Error('La sélection dépasse le média');item.in=begin;item.speed=newSpeed;item.duration=Math.max(1,Math.floor((finish-begin)/newSpeed*p.fps))/p.fps;clampFades(item);renderInspector()};group.append(pair(control('Entrée',item.in,v=>update(v,end,speed),{type:'number',min:0,max:Math.max(0,a.duration-1/p.fps),step:1/p.fps}),control('Sortie',Math.min(a.duration,end),v=>update(item.in,v,speed),{type:'number',min:1/p.fps,max:a.duration,step:1/p.fps})),control('Vitesse',speed,v=>update(item.in,end,Number(v)),{options:[['0.25','0,25×'],['0.5','0,5×'],['0.75','0,75×'],['1','1×'],['1.25','1,25×'],['1.5','1,5×'],['2','2×'],['4','4×']]}));return group}
function audioControls(item){const group=el('div');group.append(control('Volume',Math.round((item.volume??1)*100),v=>item.volume=v/100,{type:'range',min:0,max:400,step:1,unit:' %'}),checkbox('Muet',item.muted||false,v=>item.muted=v),pair(control('Fondu d’entrée',item.fadeIn||0,v=>item.fadeIn=v,{type:'number',min:0,max:item.duration,step:.1}),control('Fondu de sortie',item.fadeOut||0,v=>item.fadeOut=v,{type:'number',min:0,max:item.duration,step:.1})));return group}
function renderInspector(){const body=$('inspector');body.replaceChildren();$('number').textContent=selection.type==='scene'?selected+1:'';
 if(selection.type==='audio'){const a=p.audio.find(a=>a.id===selection.id);if(!a){selection={type:'scene'};return renderInspector()}const media=mediaMap.get(a.sourceId);$('inspectorTitle').textContent='Audio';UI.setIcon($('inspectorTitle'),'music-2');body.append(control('Position',a.start,v=>a.start=Math.round(v*p.fps)/p.fps,{type:'number',min:0,max:14400,step:1/p.fps}));if(media)body.append(sourceTiming(a,media,true));body.append(audioControls(a),button('Supprimer',()=>{p.audio=p.audio.filter(x=>x.id!==a.id);selection={type:'scene'};renderInspector();player.stop();changed()},'quiet','trash-2'));return}
 if(selection.type==='layer'){const l=p.layers.find(x=>x.id===selection.id);if(!l){selection={type:'scene'};return renderInspector()}$('inspectorTitle').textContent='Calque';UI.setIcon($('inspectorTitle'),'layers');if(l.type==='text')body.append(control('Texte',l.text,v=>l.text=v,{type:'textarea'}));if(l.type!=='image')body.append(control('Couleur',l.color,v=>l.color=v,{type:'color'}));body.append(pair(control('Position',l.start,v=>l.start=Math.round(v*p.fps)/p.fps,{type:'number',min:0,max:14400,step:1/p.fps}),control('Durée',l.duration,v=>l.duration=Math.max(1,Math.round(v*p.fps))/p.fps,{type:'number',min:1/p.fps,max:14400,step:1/p.fps})),pair(control('Horizontal',l.x,v=>l.x=v,{type:'number',min:-100,max:200,step:1}),control('Vertical',l.y,v=>l.y=v,{type:'number',min:-100,max:200,step:1})),control('Taille',Math.round(l.size*100),v=>l.size=v/100,{type:'range',min:1,max:l.type==='text'?30:100,step:1,unit:' %'}),control('Opacité',Math.round((l.opacity??1)*100),v=>l.opacity=v/100,{type:'range',min:0,max:100,step:1,unit:' %'}),control('Animation',l.animation||'none',v=>l.animation=v,{options:[['none','Aucune'],['fade','Fondu'],['rise','Apparition'],['pop','Rebond'],['type','Écriture']]}));if(l.type==='text')body.append(checkbox('Fond du texte',l.box||false,v=>l.box=v));body.append(button('Supprimer',()=>{p.layers=p.layers.filter(x=>x.id!==l.id);selection={type:'scene'};renderInspector();changed()},'quiet','trash-2'));return}
 const s=scene(),a=mediaMap.get(s.sourceId);$('inspectorTitle').textContent='Plan';UI.setIcon($('inspectorTitle'),'film');
 if(s.kind==='media'&&a?.kind==='video')body.append(sourceTiming(s,a));else body.append(control('Durée',s.duration,v=>{s.duration=Math.max(1,Math.round(v*p.fps))/p.fps;clampFades(s)},{id:'duration',type:'number',min:1/p.fps,max:14400,step:.1}));
 const textGroup=section('Texte',true);textGroup.append(control('Titre',s.title,v=>s.title=v,{id:'title',type:'textarea'}),control('Légende',s.subtitle,v=>s.subtitle=v,{id:'subtitle'}));if(s.kind==='title')textGroup.append(control('Style',s.style,v=>s.style=v,{id:'style',options:[['editorial','Éditorial'],['paper','Papier'],['orbit','Orbites']]}));else textGroup.append(control('Placement',s.text.position,v=>s.text.position=v,{options:[['bottom-left','Bas gauche'],['bottom-center','Bas centré'],['center','Centre'],['top-left','Haut gauche']]}),control('Animation du titre',s.text.animation,v=>s.text.animation=v,{options:[['none','Aucune'],['rise','Apparition'],['fade','Fondu'],['type','Écriture']]}),control('Taille du titre',Math.round(s.text.size*100),v=>s.text.size=v/100,{type:'range',min:2,max:30,step:1,unit:' %'}),control('Couleur du titre',s.text.color,v=>s.text.color=v,{type:'color'}),checkbox('Fond du titre',s.text.box,v=>s.text.box=v));body.append(textGroup);
 if(s.kind==='media'){
 const tf=s.transform,image=section('Image');image.append(control('Cadrage',tf.fit,v=>tf.fit=v,{options:[['cover','Remplir'],['contain','Ajuster']]}),control('Zoom',Math.round(tf.scale*100),v=>tf.scale=v/100,{type:'range',min:5,max:400,step:1,unit:' %'}),pair(control('Horizontal',tf.x,v=>tf.x=v,{type:'number',min:-200,max:200,step:1}),control('Vertical',tf.y,v=>tf.y=v,{type:'number',min:-200,max:200,step:1})),control('Rotation',tf.rotation,v=>tf.rotation=v,{type:'range',min:-180,max:180,step:1,unit:'°'}),control('Opacité',Math.round(tf.opacity*100),v=>tf.opacity=v/100,{type:'range',min:0,max:100,step:1,unit:' %'}));for(const [key,label] of [['brightness','Luminosité'],['contrast','Contraste'],['saturation','Saturation']])image.append(control(label,Math.round(tf[key]*100),v=>tf[key]=v/100,{type:'range',min:0,max:300,step:1,unit:' %'}));body.append(image);
 }
 const motion=section('Mouvement');motion.append(control('Animation du plan',s.motion||'none',v=>s.motion=v,{options:[['none','Aucune'],['zoom-in','Zoom avant'],['zoom-out','Zoom arrière'],['pan-left','Vers la gauche'],['pan-right','Vers la droite']]}),control('Transition',s.transition||'cut',v=>s.transition=v,{options:[['cut','Coupe'],['fade','Fondu au fond']]}));body.append(motion);
 if(a?.audio){const audio=section('Son du clip');audio.append(audioControls(s));body.append(audio)}
 const actions=el('div','inspector-buttons');actions.append(button('Avant',()=>moveScene(-1),'quiet','arrow-left'),button('Après',()=>moveScene(1),'quiet','arrow-right'),button('Dupliquer',()=>{p.scenes.splice(selected+1,0,{...structuredClone(s),id:crypto.randomUUID()});select(selected+1);changed()},'quiet','copy'));const remove=button('Supprimer',()=>{if(p.scenes.length>1){p.scenes.splice(selected,1);select(Math.max(0,selected-1));changed()}},'quiet','trash-2');remove.id='remove';remove.disabled=p.scenes.length===1;actions.append(remove);body.append(actions);
}
function moveScene(delta){const target=selected+delta;if(target<0||target>=p.scenes.length)return;const [s]=p.scenes.splice(selected,1);p.scenes.splice(target,0,s);select(target);changed()}
async function addLayer(){const body=modal('Ajouter un calque');const grid=el('div','radio-grid');function add(type,extra={}){const layer={id:crypto.randomUUID(),type,start:Math.round(t*p.fps)/p.fps,duration:Math.max(1/p.fps,Math.min(4,length()-t)),x:50,y:50,size:type==='text'?.08:.2,opacity:1,animation:'rise',...extra};p.layers.push(layer);selection={type:'layer',id:layer.id};$('modal').close();renderInspector();changed()}
 grid.append(button('Texte',()=>add('text',{text:'Votre texte',color:'#ffffff',box:false}),'secondary','type'),button('Rectangle',()=>add('shape',{shape:'rectangle',color:p.accent}),'secondary','square'),button('Cercle',()=>add('shape',{shape:'circle',color:p.accent}),'secondary','circle'));body.append(grid);const images=p.media.map(id=>mediaMap.get(id)).filter(a=>a?.kind==='image');for(const a of images)body.append(row(a.name,mediaInfo(a),'Ajouter',()=>add('image',{sourceId:a.id}),'image'));}
function modal(title,info){const navigate=$('modal').open&&modalKind!==title;modalEpoch++;modalKind=title;UI.hideTooltip();$('modalTitle').textContent=title;const glyph=UI.featureIcon?.(title);if(glyph)UI.setIcon($('modalTitle'),glyph);$('modalBody').replaceChildren();$('modalBody').className='';$('modalActions').replaceChildren();if(info)$('modalActions').append(UI.info(title,info));if(!$('modal').open)$('modal').showModal();else if(navigate){$('modalTitle').tabIndex=-1;$('modalTitle').focus()}return $('modalBody')}
function row(name,info,action,fn,icon){const row=el('div','tool-row'),title=el('div','tool-title',name);if(icon)title.prepend(UI.icon(icon));if(info)title.append(UI.info(name,info));row.append(title);if(action)row.append(button(action,fn,'secondary compact tool-action'));return row}
async function tools(){const body=modal('Atelier','Les logiciels sont téléchargés depuis leurs éditeurs. Certains nécessitent plusieurs Go. Les modèles de génération s’ajoutent séparément.');const items=await api.call('tools');for(const item of items)body.append(row(item.name,(item.installed?'Installé. ':'À installer. ')+item.detail,item.id==='core'?null:item.installed?'Ouvrir':'Installer',async()=>{await api.call(item.installed?'launch':'install',{id:item.id});if(item.installed)message('Ouverture de '+item.name)},UI.toolIcon?.(item.id)));const foot=el('div','modal-footer');foot.append(button('Compétences',skills));if(items.some(x=>!x.installed))foot.append(button('Tout installer',()=>api.call('install',{id:'all'}),'primary'));body.append(foot)}
async function skills(){const body=modal('Compétences','Les cases sont proposées selon votre demande. Vos choix manuels sont conservés. Le bouton de recalcul rétablit la sélection automatique.');const search=el('div','skill-search'),input=document.createElement('input');input.type='search';input.placeholder='Rechercher';input.setAttribute('aria-label','Rechercher une compétence');search.append(UI.icon('search'),input);const list=el('div','skill-list');body.append(search,list);const aliasFiles=new Set(catalog.filter(x=>labels[x.id]).map(x=>x.file));const items=catalog.filter(x=>labels[x.id]||!aliasFiles.has(x.file)).sort((a,b)=>display(a.id).localeCompare(display(b.id),'fr'));const paint=()=>{const q=input.value.toLowerCase();const filtered=items.filter(x=>(display(x.id)+' '+x.id+' '+detail(x.id)).toLowerCase().includes(q));list.replaceChildren(...filtered.map(x=>choice(x.id,'skill-option')));if(!filtered.length)list.append(el('p','','Aucune compétence trouvée.'))};input.oninput=paint;paint();const footer=el('div','modal-footer');footer.append(button('Importer une compétence',async()=>{await flush();const added=await api.call('add-skill');if(added){catalog=await api.call('catalog');await skills();message('Compétence ajoutée')}}));footer.append(button('Terminé',()=>$('modal').close(),'primary'));body.append(footer);input.focus()}
async function connect(){const data=await api.call('connect');const body=modal('Assistant','Claude Code et Codex partagent le même projet. Chaque personne utilise son compte. Le site web ChatGPT n’accède pas directement à cette application locale.');body.append(button('Configurer le dossier',async()=>{if(await api.call('setup-assistant'))message('Dossier configuré. Rouvrez votre assistant.')},'primary'));const details=el('details'),pre=el('pre','',JSON.stringify(data.config,null,2));const summary=el('summary','','Configuration');summary.prepend(UI.icon('settings'));details.append(summary,pre);body.append(details);const footer=el('div','modal-footer');footer.append(button('Copier',()=>navigator.clipboard.writeText(pre.textContent).then(()=>message('Configuration copiée'))));body.append(footer)}

async function restore(revision,expectedRevision){if(followImport('Terminez ou arrêtez l’import avant de restaurer une version.'))return;if(window.ProjectUI)return ProjectUI.restore(revision,expectedRevision);const result=await api.call('restore',{revision,expectedRevision});await loadProject(result);generation++;select(0);saveState('saved');$('modal').close();}
async function history(){await flush();const expectedRevision=p.revision,body=modal('Historique'),hist=await api.call('history');if(!hist.length){body.textContent='Aucune version précédente.';return}for(const h of hist.slice(0,50))body.append(row(h.name,'Version '+h.revision+' · '+h.scenes+' plans','Restaurer',()=>restore(h.revision,expectedRevision),'history'))}
function followImport(reason=''){
 if(jobs.import?.state!=='running')return false;
 showJobs();
 if(reason)$('modalBody').prepend(el('p','import-notice',reason));
 return true;
}
async function startImport(name,data={}){
 if(followImport('Terminez ou arrêtez cet import avant d’ajouter un autre lot.'))return;
 const request={...data,destination:data.destination||'composition'},project=p,gen=generation;await flush();if(p!==project||generation!==gen)return;let job;
 try{job=await api.call(name,request)}
 catch(error){
  if(!/import est déjà en cours/i.test(error.message))throw error;
  job=await api.call('intake-job');if(!job)throw error;
 }
 if(job&&p===project&&generation===gen){await importUpdate(job,true);showJobs()}
}
async function pickMedia(destination='composition'){if(followImport())return;const project=p,gen=generation,body=modal(destination==='context'?'Ajouter au contexte':'Ajouter au montage','Fichiers, dossiers et ZIP. Les originaux sont conservés.');const pick=name=>{if(p!==project||generation!==gen)throw Error('Le projet a changé. Rouvrez l’import.');return startImport(name,{destination})};body.append(button('Fichiers',()=>pick('pick-media'),'secondary','file-text'),button('Dossier',()=>pick('pick-folder'),'secondary','folder-open'))}
function dropDestination(target){return target?.closest?.('[data-import-destination]')?.dataset.importDestination==='context'?'context':'composition'}
function setupImportControls(){
 for(const [id,destination] of [['pickMedia','composition'],['compositionAdd','composition'],['contextAdd','context']])if($(id))$(id).onclick=()=>pickMedia(destination).catch(fail);
 let dragDepth=0;
 const show=e=>{const destination=dropDestination(e.target);$('dropzone').hidden=false;$('dropzone').dataset.destination=destination;$('dropLabel').textContent=destination==='context'?'Ajouter au contexte':'Ajouter au montage'};
 document.addEventListener('dragenter',e=>{if([...e.dataTransfer.types].includes('Files')){e.preventDefault();dragDepth++;show(e)}});
 document.addEventListener('dragover',e=>{if([...e.dataTransfer.types].includes('Files')){e.preventDefault();show(e)}});
 document.addEventListener('dragleave',()=>{dragDepth=Math.max(0,dragDepth-1);if(!dragDepth)$('dropzone').hidden=true});
 document.addEventListener('drop',async e=>{const destination=dropDestination(e.target);dragDepth=0;$('dropzone').hidden=true;const files=[...e.dataTransfer.files];if(!files.length)return;e.preventDefault();try{await startImport('media-import',{paths:files.map(f=>api.filePath(f)),destination})}catch(error){fail(error)}});
}
function addTitleScene(title='Nouvelle scène',subtitle=''){
 if(title.length>500||subtitle.length>1500)throw Error('Titre : 500 caractères maximum. Extrait : 1 500.');
 p.scenes.push({id:crypto.randomUUID(),kind:'title',title,subtitle,duration:3,style:'editorial',in:0,speed:1,volume:1,muted:false,fadeIn:0,fadeOut:0,transition:'cut',motion:'none',transform:{fit:'cover',x:0,y:0,scale:1,rotation:0,opacity:1,brightness:1,contrast:1,saturation:1},text:{position:'bottom-left',size:.08,color:'#ffffff',animation:'rise',box:false}});select(p.scenes.length-1);showTab('scenes');changed();
}
function showJobs(){
 const body=modal('Opérations');
 const bytes=n=>{const units=['o','Ko','Mo','Go'],i=Math.min(3,Math.max(0,Math.floor(Math.log(Math.max(1,n))/Math.log(1024))));return (n/1024**i).toLocaleString('fr-FR',{maximumFractionDigits:i?1:0})+' '+units[i]};
 for(const [kind,job] of Object.entries(jobs)){
  if(!job)continue;const block=el('section','job-card');
  const title=kind==='assistant'&&job.mode==='storyboard'?'Scénario':{import:'Import',render:'Export',assistant:'Création',production:'Film',work:'Traitement',install:'Installation'}[kind],heading=el('h3','feature-label',title),glyph=kind==='install'?'download':title==='Scénario'?'list-video':UI.featureIcon?.(title);
  if(glyph)heading.prepend(UI.icon(glyph));block.append(heading);
  if(kind==='import'&&job.state==='running'){mountImport(block,job);body.append(block);continue}
  const current=kind==='install'?(job.stageLabel||job.current):job.current;if(current)block.append(el('div','',current));
  if(kind==='install'){
   if(Number.isInteger(job.completedComponents)&&Number.isInteger(job.totalComponents)&&job.totalComponents>0)block.append(el('div','','Outils : '+job.completedComponents+'/'+job.totalComponents));
   if(Number.isFinite(job.transferred)&&job.transferred>=0){const total=Number.isFinite(job.total)&&job.total>0?' / '+bytes(job.total):'';block.append(el('div','',bytes(job.transferred)+total));}
  }
  if(job.stopping)block.append(el('div','','Arrêt en cours'));else if(job.state==='running'){
   const progress=el('progress');progress.setAttribute('aria-label','Progression : '+title);progress.max=100;
   if(kind==='install'){if(typeof job.progress==='number'&&Number.isFinite(job.progress))progress.value=Math.max(0,Math.min(100,job.progress));}
   else if((kind!=='assistant'||job.mode!=='storyboard')&&typeof job.progress==='number'&&Number.isFinite(job.progress))progress.value=job.progress;
   block.append(progress);
  }else block.append(el('div','',job.state==='done'?'Terminé':job.state==='cancelled'?'Annulé':job.state==='partial'?'Import partiel':'Interrompu'));
  const errors=job.errors?.map(e=>e.name+' : '+e.error).join('\n')||job.error;if(errors)block.append(el('p','job-errors',errors));
  if(kind==='import'&&job.unattached)block.append(el('p','job-errors',job.unattached+' élément(s) conservé(s) dans la bibliothèque uniquement. Limite de 1 000 références par catégorie.'));
  if(kind==='import'&&job.completed?.length)block.append(el('div','',job.completed.length+' média'+(job.completed.length>1?'s':'')));
  if(kind==='import'&&job.documents?.length)block.append(el('div','',job.documents.length+' document'+(job.documents.length>1?'s':'')));
  if(kind==='install'&&job.log){const details=el('details'),summary=el('summary','','Journal');summary.prepend(UI.icon('file-text'));details.open=job.state==='error';details.append(summary,el('pre','',job.log));block.append(details);}
  const actions=el('div','job-actions');
  if(kind!=='install'&&job.state==='running')actions.append(button('Annuler',()=>api.call({render:'cancel',assistant:'assistant-cancel',production:'production-cancel',work:'work-cancel'}[kind])));
  if(kind==='production'&&job.state==='done')actions.append(button('Films',films,'primary'));
  if(kind==='assistant'&&job.mode==='storyboard'&&job.state==='done'&&job.storyboardId)actions.append(button('Scénario',()=>window.StoryboardUI?.open(),'primary','list-video'));
  if(kind==='assistant'&&job.state==='done'&&job.productionId)actions.append(button('Film',films,'primary'));
  if(kind==='work'&&job.state==='done'){if(job.report)actions.append(button('Contrôles',()=>qualityView(job.report),'primary'));if(job.output)actions.append(button('Afficher',()=>api.call('work-reveal')));}
  if(kind==='render'&&job.state==='done')actions.append(button('Afficher',()=>api.call('reveal'),'primary'));
  if(kind==='import'&&job.destination!=='context'&&job.state!=='running'&&job.completed?.length)actions.append(button('Ajouter au montage',async()=>{
   const ids=job.completed.filter(id=>p.media.includes(id));
   if(ids.some(id=>!mediaMap.has(id)))await refreshMedia();
   if(ids.some(id=>!mediaMap.has(id)))throw Error('Médias en cours de chargement.');
   const audio=ids.filter(id=>mediaMap.get(id).kind==='audio').length;
   if(audio+p.audio.length>100||p.scenes.length+ids.length-audio>500)throw Error('Ajoutez une sélection depuis Médias. Limite de 500 plans et 100 pistes audio.');
   for(const id of ids)await addMedia(id);
   $('modal').close();
  },'primary'));
  block.append(actions);body.append(block);
 }
 if(!Object.values(jobs).some(Boolean))body.textContent='Aucune opération.';
}
let importView;
function importStatus(job){
 const scan=job.phase==='scan'||!job.total,percent=Math.min(99,Math.max(0,Math.floor(job.progress||0)));
 const stage=job.stopping?'Arrêt en cours…':scan?'Analyse…':'Import en cours';
 const count=scan?(job.scanned||0)+(job.scanned===1?' élément examiné':' éléments examinés'):(job.processed||0)+' / '+job.total+(job.total===1?' fichier traité':' fichiers traités');
 const destination=job.destination==='context'?'Contexte':job.destination==='composition'?'Montage':'Bibliothèque';
 return {scan,percent,stage,count,destination};
}
function paintTrack(track,{scan,percent}){
 track.classList.toggle('scanning',scan);
 track.firstElementChild.style.minWidth=scan?'':'4px';
 track.firstElementChild.style.width=scan?'36%':percent+'%';
}
function updateImportButton(job){
 const trigger=$('pickMedia'),label=$('importLabel'),track=$('importTrack');
 const active=job?.state==='running';
 track.hidden=!active;
 if(!active){
  label.textContent='Importer';trigger.dataset.tip='Importer dans le montage';trigger.removeAttribute('aria-label');return;
 }
 const status=importStatus(job);
 label.textContent=job.stopping?'Arrêt…':status.scan?'Analyse…':'Import '+status.percent+' %';
 trigger.dataset.tip=status.destination+' · '+status.count+' · Suivre ou arrêter l’import';
 trigger.setAttribute('aria-label',label.textContent+' · Suivre ou arrêter l’import');
 paintTrack(track,status);
}
function mountImport(block,job){
 const row=el('div','import-row'),stage=el('strong'),percent=el('strong');
 const track=el('div','import-track'),file=el('div','import-file'),count=el('div','import-count');
 track.append(el('span'));track.setAttribute('role','progressbar');track.setAttribute('aria-label','Progression de l’import');
 stage.setAttribute('role','status');row.append(stage,percent);
 const actions=el('div','job-actions'),error=el('p','job-errors');error.setAttribute('role','alert');
 const stop=button('Arrêter l’import',async()=>{
  if(stop.disabled||jobs.import?.id!==job.id)return;
  stop.disabled=true;
  try{
   const accepted=await api.call('intake-cancel',{id:job.id});
   if(!accepted){
    const latest=await api.call('intake-job');
    if(latest)await importUpdate(latest,true);
   }
  }catch(e){stop.disabled=false;error.textContent='Arrêt impossible. Réessayez.'}
 },'quiet import-stop','x');
 stop.dataset.tip='Les fichiers déjà importés seront conservés.';
 actions.append(stop,button('Continuer en arrière-plan',()=>$('modal').close(),'primary'));
 block.append(row,track,file,count,error,actions);
 importView={id:job.id,block,update(snapshot){
  const status=importStatus(snapshot);
  const title=status.destination+' · '+status.stage;
  if(stage.textContent!==title)stage.textContent=title;
  percent.textContent=status.scan?'':status.percent+' %';
  paintTrack(track,status);
  if(status.scan)track.removeAttribute('aria-valuenow');else track.setAttribute('aria-valuenow',status.percent);
  const name=status.scan?'':snapshot.current||'';
  if(file.textContent!==name){file.textContent=name;file.title=name}
  if(count.textContent!==status.count)count.textContent=status.count;
  if(snapshot.stopping)stop.disabled=true;
 }};
 importView.update(job);
}
const importSeen=new Map();
// Each snapshot contains cumulative IDs. Only replay the unsaved tail after a renderer reload.
function importReceipt(){
 const job=jobs.import,seen=importSeen.get(job?.id);
 if(seen)return {id:job.id,media:seen.media.size,documents:seen.documents.size};
}
function resumeImport(job,receipt){
 if(!job||receipt?.id!==job.id)return false;
 importSeen.set(job.id,{
  media:new Set(job.completed.slice(0,receipt.media)),
  documents:new Set(job.documents.slice(0,receipt.documents)),destination:job.destination
 });
 return job.completed.length>receipt.media||job.documents.length>receipt.documents;
}
async function importUpdate(job,intake=false){
 if(!intake&&jobs.import?.intake&&jobs.import.state==='running'&&jobs.import.id!==job.id)return;
 if(jobs.import?.id===job.id&&jobs.import.state!=='running'&&job.state==='running')return;
 const previous=jobs.import;
 if(previous?.id===job.id&&previous.sequence>job.sequence)return;
 const current={...job,intake:intake||job.intake};jobs.import=current;
 let seen=importSeen.get(job.id);if(!seen){seen={media:new Set(),documents:new Set(),destination:job.destination};importSeen.set(job.id,seen);if(importSeen.size>20)importSeen.delete(importSeen.keys().next().value);}
 const mediaField=seen.destination==='context'?'contextMedia':'media',documentField=seen.destination==='composition'?'compositionDocuments':'documents';
 const additions={media:[],documents:[]};
 for(const [kind,field,ids] of [['media',mediaField,job.completed||[]],['documents',documentField,job.documents||[]]]){
  // The importer only appends unique IDs. Avoid walking the saved prefix on every tick.
  if(ids.length===seen[kind].size)continue;
  const attached=new Set(p[field]);
  for(const id of ids.slice(seen[kind].size)){
   if(seen[kind].has(id))continue;
   seen[kind].add(id);
   if(attached.has(id))continue;
   if(p[field]?.length>=1000){seen.unattached=(seen.unattached||0)+1;continue}
   (p[field]??=[]).push(id);additions[kind].push(id);
  }
 }
 // Merge only IDs, synchronously, before any asynchronous inventory read.
 current.unattached=seen.unattached||0;
 // Do not postpone a pending autosave on every progress event.
 if(additions.media.length||additions.documents.length){if(dirty)editEpoch++;else changed(false)}
 updateJobIndicator();
 if(modalKind==='Opérations'&&$('modal').open){
  if(job.state==='running'&&importView?.id===job.id&&importView.block.isConnected)importView.update(job);
  else showJobs();
 }else if(previous?.id===job.id&&previous.state==='running'&&job.state!=='running'){
  const status={done:'Import terminé',partial:'Import partiel',cancelled:'Import arrêté',error:'Import interrompu'};
  const n=(job.completed?.length||0)+(job.documents?.length||0)-current.unattached;
  const details=job.errors?.length||job.error||current.unattached?' · Détails dans Opérations':'';
  if(n||job.state!=='done'||details)message((status[job.state]||'Import')+' · '+n+(n===1?' élément':' éléments')+(current.unattached?' · Limite atteinte':'')+details);
 }
 if(additions.media.length)await refreshMedia(additions.media);
 if(additions.documents.length&&window.DocumentsUI)await DocumentsUI.refresh(additions.documents);
 else if(additions.media.length)window.DocumentsUI?.render(true);
}
function updateJobIndicator(){const running=Object.values(jobs).some(j=>j?.state==='running'||j?.stopping);$('jobsBtn').classList.toggle('busy',running);UI.setIcon($('jobsBtn'),running?'loader-circle':'activity');updateImportButton(jobs.import);$('exportBtn').disabled=jobs.render?.state==='running'||!!jobs.render?.stopping;$('generateBtn').disabled=jobs.assistant?.state==='running'||jobs.assistant?.stopping}
async function init(){await Promise.all([document.fonts.load('400 16px "Source Sans 3"'),document.fonts.load('600 16px "Source Sans 3"')]);const state=await api.call('get');labels=state.labels;catalog=await api.call('catalog');jobs={import:state.intakeJob?{...state.intakeJob,intake:true}:state.importJob,render:state.job,assistant:state.assistantJob,production:state.productionJob,work:state.workJob,install:state.installJob};const pendingImport=resumeImport(jobs.import,state.importReceipt);await loadProject(state.project);updateJobIndicator();
 for(const id of ['accent','background','format','fps','resolution'])$(id).oninput=()=>{p[id]=['fps','resolution'].includes(id)?Number($(id).value):$(id).value;if(id==='fps')p.scenes.forEach(s=>s.duration=Math.max(1,Math.round(s.duration*p.fps))/p.fps);changed()};$('projectName').oninput=()=>{p.name=$('projectName').value;changed(false)};
 $('prompt').oninput=()=>{p.brief=$('prompt').value;changed(false);clearTimeout(routeTimer);routeTimer=setTimeout(()=>calculate().catch(fail),300)};$('planBtn').onclick=async()=>{p.moduleOverrides={};await calculate();changed(false)};
 const tabs=[['mediaTab','media'],['documentsTab','documents'],['scenesTab','scenes']];for(const [index,[id,name]] of tabs.entries()){if(!$(id))continue;$(id).onclick=()=>showTab(name);$(id).addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(index+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;showTab(tabs[next][1]);$(tabs[next][0]).focus()});}$('skillsBtn').onclick=()=>skills().catch(fail);$('settingsBtn').onclick=()=>tools().catch(fail);$('connectBtn').onclick=()=>connect().catch(fail);$('closeModal').onclick=()=>$('modal').close();$('modal').addEventListener('close',()=>modalKind='');setupImportControls();$('jobsBtn').onclick=showJobs;
 $('play').onclick=()=>{if(t>=length()-1/p.fps)t=0;playback(!playing)};$('prevFrame').onclick=()=>seek(t-1/p.fps);$('nextFrame').onclick=()=>seek(t+1/p.fps);$('scrub').oninput=()=>seek(Number($('scrub').value));$('timelineZoom').oninput=renderTimeline;$('ruler').onclick=e=>{const r=$('ruler').getBoundingClientRect();seek((e.clientX-r.left)/timelineScale())};
 $('addScene').onclick=()=>addTitleScene();
 $('split').onclick=async()=>{try{const info=Composition.at(p,t),parts=await api.call('split-scene',{scene:info.scene,time:t-info.start});p.scenes.splice(info.index,1,...parts);selected=info.index+1;selection={type:'scene'};renderInspector();changed()}catch(e){fail(e)}};$('addLayer').onclick=()=>addLayer().catch(fail);
 $('shareBtn').onclick=async()=>{try{await flush();if(await api.call('share'))message('Projet partagé')}catch(e){fail(e)}};window.ProjectUI?.init();
 $('undo').onclick=async()=>{try{const before=p;await flush();if(before!==p||dirty||savePromise)return;const expected=p.revision,hist=await api.call('history');if(hist.length)await restore(hist[0].revision,expected)}catch(e){fail(e)}};$('historyBtn').onclick=()=>history().catch(fail);
 $('exportBtn').onclick=async()=>{try{await flush();const job=await api.call('export');if(job)showJobs()}catch(e){fail(e)}};
 $('generateBtn').onclick=async()=>{try{if(window.followImport?.('Terminez ou arrêtez l’import avant de préparer le scénario.'))return;if(!window.StoryboardUI)throw Error('Préparation indisponible.');if(playing)playback(false);await StoryboardUI.prepare()}catch(e){fail(e)}};
 document.addEventListener('keydown',e=>{if($('modal').open||e.target.closest('input,textarea,select,button,a[href],summary,[contenteditable="true"],[role="button"],[role="slider"]'))return;if(e.code==='Space'){e.preventDefault();playback(!playing)}if(e.code==='ArrowLeft'){e.preventDefault();seek(t-1/p.fps)}if(e.code==='ArrowRight'){e.preventDefault();seek(t+1/p.fps)}});
 api.on(async event=>{try{if(event.type==='storyboard')window.StoryboardUI?.proposed(event.id);if(event.type==='closing'){playback(false);await flush();if(window.StoryboardUI?.beforeClose)await StoryboardUI.beforeClose();await api.call('close-ready');return}if(event.type==='project'&&window.ProjectUI?.busy){ProjectUI.defer(event.revision);return;}if(event.type==='project'&&!dirty){if(savePromise)await savePromise;if(!dirty&&(!Number.isInteger(event.revision)||event.revision>p.revision)){const gen=generation,fresh=(await api.call('get')).project;if(!dirty&&gen===generation&&fresh.revision>p.revision){generation++;await loadProject(fresh)}}}if(event.type==='project')void window.StoryboardUI?.projectChanged();if(event.type==='media-import'||event.type==='intake')await importUpdate(event.job,event.type==='intake');if(['job','assistant','production','work'].includes(event.type)){jobs[event.type==='job'?'render':event.type]=event.job;updateJobIndicator();if(event.type==='assistant')void window.StoryboardUI?.onJob(event.job);if(modalKind==='Opérations'&&$('modal').open)showJobs();if(event.job.state==='error'&&event.job.mode!=='storyboard')message(event.job.error||'Opération interrompue')}
 if(event.type==='install'){jobs.install=event.job;updateJobIndicator();if(modalKind==='Opérations'&&$('modal').open)showJobs();}}catch(e){fail(e)}});
 // Catch an import which advanced or finished while the renderer was loading.
 const latestImport=await api.call('intake-job');
 if(latestImport&&(pendingImport||jobs.import?.state==='running'||jobs.import?.id!==latestImport.id))await importUpdate(latestImport,true);
 if(typeof setupUpdatesUI==='function')setupUpdatesUI();setupProductionUI();if(typeof setupHardwareUI==='function')Promise.resolve().then(()=>setupHardwareUI()).catch(fail);if(typeof setupAccountsUI==='function')void setupAccountsUI();CreativeUI.init();if(window.StoryboardUI)void StoryboardUI.init();
 if(window.location?.search?.includes('recovered=1')){
  message('Éditeur restauré depuis la dernière sauvegarde.');
  if(jobs.assistant?.mode==='storyboard')void window.StoryboardUI?.open();
 }
 function tick(ms){if(playing){t=clockTime+(ms-clockStart)/1000;if(t>=length()){if(p.production?.loop){t=t%length();clockTime=t;clockStart=ms;player.stop()}else{t=length()-1/p.fps;playback(false)}}draw();if(!audioBusy){audioBusy=true;player.syncAudio(p,t,playing).catch(fail).finally(()=>audioBusy=false)}}requestAnimationFrame(tick)}requestAnimationFrame(tick);
}init().catch(fail);
