(() => {
 'use strict';
 const copies=new Map(),obsolete=Symbol('obsolete');
 let view=null,operation=null,known=false,started=false,jobEvents=0,readSerial=0,routeEpoch=0,recommendTimer=null,cancelling=false,closing=false,closePromise=null;
 const make=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
 const live=v=>!!v&&v===view&&v.epoch===modalEpoch&&$('modal').open&&v.root.isConnected;
 const assistantBusy=()=>jobs.assistant?.state==='running'||jobs.assistant?.stopping;
 const planning=()=>jobs.assistant?.mode==='storyboard'&&assistantBusy();
 const hasEdits=w=>w&&w.edits!==w.saved;
 const textError=e=>e?.message||String(e);
 function entry(){const b=$('storyboardBtn');if(b)b.hidden=!known&&jobs.assistant?.mode!=='storyboard';if($('generateBtn'))$('generateBtn').disabled=closing||!!operation||!!assistantBusy();}
 function assertLive(v){if(!live(v)||closing)throw obsolete;}
 function assertProject(a){if(p!==a.project||generation!==a.generation||p.revision!==a.revision||dirty||savePromise)throw Error('Le projet a changé ou n’a pas été enregistré. Rouvrez le scénario.');}
 async function checkpoint(v){if(window.AccountsUI)await AccountsUI.ready();const project=p,gen=generation;await refreshRouting(v);await flush();assertLive(v);if(p!==project||generation!==gen||dirty||savePromise)throw Error('Le projet n’a pas été enregistré. Vérifiez-le avant de continuer.');return {project,generation:gen,revision:p.revision};}
 function adopt(packet){
  if(!packet||!Object.hasOwn(packet,'draft'))throw Error('Scénario indisponible.');
  const draft=packet.draft;known=known||!!draft;entry();if(!draft)return null;
  if(typeof draft.id!=='string'||!Number.isInteger(draft.version)||!draft.content||!Array.isArray(draft.content.scenes))throw Error('Proposition invalide.');
  let w=copies.get(draft.id);
  if(!w||!hasEdits(w)){w={draft:structuredClone(draft),content:structuredClone(draft.content),edits:0,saved:0,conflict:false};copies.set(draft.id,w);}
  else w.conflict=w.draft.version!==draft.version;
  w.stale=!!packet.stale;
  return w;
 }
 function elapsed(v,preparing){
  if(!preparing){
   if(v.timer)clearInterval(v.timer);
   v.timer=null;v.since=0;v.time.textContent='';return;
  }
  if(!v.since)v.since=Date.now();
  if(!v.timer&&typeof setInterval==='function')v.timer=setInterval(()=>{
   if(!live(v)){clearInterval(v.timer);v.timer=null;return;}
   const seconds=Math.floor((Date.now()-v.since)/1000);
   v.time.textContent=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  },1000);
 }
 function update(v=view){
  entry();if(!live(v))return;
  const w=v.work,busy=closing||!!operation||!!assistantBusy()||!!v.reading,preparing=planning()||operation?.label==='preparation';
  v.editor.hidden=!w;v.editor.disabled=busy||!!w?.stale||!!w?.conflict;
  v.stale.hidden=!w?.stale;v.conflict.hidden=!w?.conflict;
  v.stale.textContent=hasEdits(w)?'Le projet a changé. Les modifications non enregistrées restent dans ce panneau. Régénérer utilise la version enregistrée et les modifications demandées.':'Le projet a changé. Régénérez le scénario avant de créer la vidéo.';
  v.progress.hidden=!preparing;v.progress.removeAttribute('value');
  elapsed(v,preparing);
  const job=jobs.assistant;
  const step=!planning()?'Préparation du scénario…':job.stage==='hardware'?'Vérification du PC et de l’assistant…':job.provider==='local'?'Génération du scénario · '+job.model:'Génération du scénario…';
  const state=cancelling||jobs.assistant?.stopping?'Arrêt en cours…':preparing?step:operation?.label==='save'?'Enregistrement…':operation?.label==='create'?'Création…':operation?.label==='load'?'Chargement…':v.message|| (hasEdits(w)?'Modifications non enregistrées':'');
  if(v.status.textContent!==state)v.status.textContent=state;
  v.error.hidden=!v.errorMessage;v.error.textContent=v.errorMessage||'';
  v.regenerate.disabled=busy;v.feedback.disabled=busy;v.create.disabled=busy||!w||w.stale||w.conflict||!!w.checking||!!w.checkError;
  if(v.skills)v.skills.disabled=busy||!w||w.stale||w.conflict;
  v.historySelect.disabled=busy;v.conflict.disabled=busy;
  v.discardBox.hidden=![...copies.values()].some(copy=>hasEdits(copy)&&(copy.stale||copy.conflict||copy.saveError));v.discard.disabled=busy;
  v.cancel.hidden=!planning();v.cancel.disabled=cancelling||!!jobs.assistant?.stopping;
  if(w){const frames=w.content.scenes.reduce((n,s)=>n+(Number(s.duration)>0?Math.max(Math.ceil(.1*p.fps),Math.round(s.duration*p.fps)):0),0);v.summary.textContent=w.content.scenes.length+' plans · '+(frames/p.fps).toLocaleString('fr-FR',{maximumFractionDigits:3})+' s';}
 }
 async function task(v,label,fn){
  if(closing||operation||!live(v))return;
  const token={v,label};operation=token;v.errorMessage='';v.message='';update(v);
  token.promise=(async()=>{try{await fn();}catch(e){if(e!==obsolete&&live(v)){if(jobs.assistant?.mode==='storyboard'&&jobs.assistant.state==='cancelled')v.message='Préparation annulée.';else v.errorMessage=textError(e);}}finally{if(operation===token)operation=null;update();}})();
  return token.promise;
 }
 function action(name,icon,fn,cls='secondary compact'){const b=make('button',cls,name);b.type='button';b.prepend(UI.icon(icon));b.onclick=fn;return b;}
 function change(v){v.work.edits++;v.message='';++routeEpoch;if(typeof calculate==='function'){clearTimeout(recommendTimer);recommendTimer=setTimeout(()=>{if(!operation&&!closing)void refreshRouting(v).catch(e=>{if(live(v)){v.errorMessage=textError(e);update(v);}});},300);}update(v);}
 async function refreshRouting(v){
  const w=v?.work;if(!live(v)||!w||w.stale||w.conflict||typeof calculate!=='function')return;clearTimeout(recommendTimer);recommendTimer=null;
  const serial=++routeEpoch,edits=w.edits;
  await calculate(true,w.content,()=>live(v)&&v.work===w&&w.edits===edits&&serial===routeEpoch&&!w.stale);
 }
 function routingChanged(){
  const v=view;if(!live(v)||!v.skills||typeof choice!=='function')return;
  const focused=document.activeElement,scope=v.skills.contains(focused)?focused.dataset.module:null,inBank=v.skillList.contains(focused);
  v.recommended.replaceChildren(...routeIds().map(id=>choice(id,'skill-choice')));
  v.tools.replaceChildren();for(const tool of routing.toolSuggestions||[]){const names={native:'Moteur intégré',blender:'Blender',comfy:'ComfyUI',remotion:'Remotion',hyperframes:'HyperFrames',rembg:'Détourage',realesrgan:'Agrandissement',excalidraw:'Excalidraw','open-design':'Open Design'},name=names[tool.id]||tool.id,line=make('div','storyboard-tool');line.append(UI.icon(UI.toolIcon?.(tool.id==='native'?'core':tool.id)||'box'),make('span','',name),make('span',tool.status==='selected'?'':'optional-label',tool.status==='selected'?'Proposé':tool.status==='optional'?'Optionnel':'À vérifier'),UI.info(name,tool.reason||''));v.tools.append(line);}
  if(v.bank.open)paintBank(v);if(scope)(inBank?v.skillList:v.recommended).querySelector?.('[data-module="'+CSS.escape(scope)+'"]')?.focus({preventScroll:true});
 }
 function paintBank(v){
  const q=v.skillSearch.value.trim().toLocaleLowerCase('fr');
  const items=catalog.filter(x=>(display(x.id)+' '+x.id+' '+detail(x.id)).toLocaleLowerCase('fr').includes(q));
  v.skillList.replaceChildren(...items.map(x=>choice(x.id,'skill-option')));
  if(!items.length)v.skillList.append(make('p','','Aucune compétence trouvée.'));
 }
 async function checkCurrent(w){
  const anchor={project:p,generation,revision:p.revision,version:w.draft.version};
  const same=a=>a&&a.project===anchor.project&&a.generation===anchor.generation&&a.revision===anchor.revision&&a.version===anchor.version;
  if(!dirty&&!savePromise&&!w.checkError&&same(w.checked))return;
  if(same(w.pendingCheck?.anchor))return w.pendingCheck.promise;
  const serial=w.statusRead=(w.statusRead||0)+1,pending={anchor};w.pendingCheck=pending;w.checking=true;update();
  pending.promise=(async()=>{
   try{
    const packet=await api.call('storyboard-get',{id:w.draft.id});if(serial!==w.statusRead||anchor.version!==w.draft.version)return;
    if(p!==anchor.project||generation!==anchor.generation||p.revision!==anchor.revision){await checkCurrent(w);return;}
    w.stale=!!packet.stale;w.conflict=packet.draft?.version!==w.draft.version;w.checkError=false;
    if(!dirty&&!savePromise)w.checked=anchor;
   }catch(e){if(serial===w.statusRead){w.checkError=true;w.saveError=true;}throw e;}
   finally{if(w.pendingCheck===pending)w.pendingCheck=null;if(serial===w.statusRead)w.checking=false;update();}
  })();return pending.promise;
 }
 function field(v,parent,label,value,fn,{type='textarea',max=8000,required=false,min,step}={}){
  const wrap=make('label','field storyboard-field'),caption=make('span','feature-label',label),n=make(type==='textarea'?'textarea':'input');
  n.setAttribute('aria-label',label);if(type==='textarea'){n.rows=3;n.maxLength=max;}else{n.type=type;if(type==='text')n.maxLength=max;if(min!==undefined)n.min=min;if(step!==undefined)n.step=step;}
  n.required=required;n.value=value??'';n.oninput=()=>{fn(type==='number'?Number(n.value):n.value);change(v);};wrap.append(caption,n);parent.append(wrap);return n;
 }
 function validate(v){
  const c=v.work.content,check=(text,name,max,required=false)=>{if(typeof text!=='string'||text.length>max||text.includes('\0')||(required&&!text.trim()))throw Error('Vérifiez le champ « '+name+' ».');};
  // The fieldset is disabled during saving, so native constraint validation
  // alone would skip its controls. Validate the working copy as well.
  check(c.reformulation,'Reformulation complète',16000,true);check(c.direction,'Direction visuelle',8000,true);check(c.audio,'Son',8000);
  if(c.scenes.length<1||c.scenes.length>40)throw Error('Le scénario doit contenir de 1 à 40 plans.');
  for(const [i,s] of c.scenes.entries()){
   check(s.title,'Titre du plan '+(i+1),300,true);check(s.description,'Description du plan '+(i+1),8000,true);check(s.motion,'Mouvement du plan '+(i+1),4000,true);check(s.screenText,'Texte à l’écran · plan '+(i+1),4000);check(s.audio,'Son du plan '+(i+1),4000);
   if(!Number.isFinite(s.duration)||s.duration<.1||s.duration>180)throw Error('Vérifiez la durée du plan '+(i+1)+'.');
   if(!Array.isArray(s.sourceIds)||s.sourceIds.length>100||s.sourceIds.some(id=>!p.media.includes(id)))throw Error('Vérifiez les médias du plan '+(i+1)+'.');
  }
  const duration=c.scenes.reduce((n,s)=>n+Math.max(Math.ceil(.1*p.fps),Math.round(s.duration*p.fps)),0)/p.fps;if(duration<.5||duration>180)throw Error('La durée totale doit être comprise entre 0,5 et 180 secondes.');
 }
 function sources(v,scene,index,parent){
  const details=make('details','storyboard-sources'),summary=make('summary','','Médias · '+scene.sourceIds.length);summary.prepend(UI.icon('images'));details.append(summary);parent.append(details);
  let filled=false;details.addEventListener('toggle',()=>{
   if(!details.open||filled)return;filled=true;const group=make('div','storyboard-source-list');
   const ids=[...new Set([...(p.media||[]),...scene.sourceIds])];
   for(const id of ids){const media=mediaMap.get(id),name=media?.name||'Média indisponible · '+id.slice(0,12),label=make('label','check-label'),check=make('input');check.type='checkbox';check.checked=scene.sourceIds.includes(id);check.setAttribute('aria-label','Plan '+(index+1)+' · '+name);check.onchange=()=>{scene.sourceIds=check.checked?[...new Set([...scene.sourceIds,id])]:scene.sourceIds.filter(x=>x!==id);summary.textContent='Médias · '+scene.sourceIds.length;summary.prepend(UI.icon('images'));change(v);};label.append(check,make('span','',name));group.append(label);}
   if(!ids.length)group.append(make('p','storyboard-muted','Aucun média dans le projet.'));details.append(group);
  });
 }
 function scenes(v,focusIndex){
  v.list.replaceChildren();const values=v.work.content.scenes;
  values.forEach((s,i)=>{
   const item=make('li','storyboard-scene'),head=make('div','storyboard-scene-head'),title=make('h3','feature-label','Plan '+(i+1));title.prepend(UI.icon('film'));head.append(title);
   const actions=make('div','storyboard-scene-actions');
   const move=delta=>{const target=i+delta;if(target<0||target>=values.length)return;[values[i],values[target]]=[values[target],values[i]];change(v);scenes(v,target);};
   for(const [name,icon,fn,disabled] of [['Monter','arrow-left',()=>move(-1),i===0],['Descendre','arrow-right',()=>move(1),i===values.length-1],['Supprimer','trash-2',()=>{values.splice(i,1);change(v);scenes(v,Math.min(i,values.length-1));},values.length===1]]){const b=action('',icon,fn,'quiet icon-button');b.setAttribute('aria-label',name+' le plan '+(i+1));b.dataset.tip=name+' le plan '+(i+1);b.disabled=disabled;actions.append(b);}
   head.append(actions);item.append(head);const pair=make('div','storyboard-scene-top');item.append(pair);
   const first=field(v,pair,'Titre du plan '+(i+1),s.title,x=>s.title=x,{type:'text',required:true,max:300});
   field(v,pair,'Durée du plan '+(i+1)+' · s',s.duration,x=>s.duration=x,{type:'number',required:true,min:.1,step:'any'}).max=180;
   field(v,item,'Description du plan '+(i+1),s.description,x=>s.description=x,{required:true});
   field(v,item,'Mouvement du plan '+(i+1),s.motion,x=>s.motion=x,{max:4000,required:true});
   const copy=make('div','storyboard-pair');item.append(copy);
   field(v,copy,'Texte à l’écran · plan '+(i+1),s.screenText,x=>s.screenText=x,{max:4000});field(v,copy,'Son du plan '+(i+1),s.audio,x=>s.audio=x,{max:4000});
   sources(v,s,i,item);v.list.append(item);if(i===focusIndex)first.focus();
  });v.add.disabled=values.length>=40;
 }
 function paint(v){
  if(!live(v))return;v.editor.replaceChildren();const w=v.work;if(!w){update(v);return;}
  const c=w.content;field(v,v.editor,'Reformulation complète',c.reformulation,x=>c.reformulation=x,{max:16000,required:true});
  const pair=make('div','storyboard-pair');v.editor.append(pair);field(v,pair,'Direction visuelle',c.direction,x=>c.direction=x,{required:true});field(v,pair,'Son',c.audio,x=>c.audio=x);
  const heading=make('div','storyboard-scene-head'),title=make('h3','feature-label','Plans');title.prepend(UI.icon('list-video'));v.summary=make('span','storyboard-summary');heading.append(title,v.summary);v.editor.append(heading);
  v.list=make('ol','storyboard-scenes');v.editor.append(v.list);v.add=action('Ajouter un plan','plus',()=>{if(c.scenes.length>=40)return;c.scenes.push({title:'Nouveau plan',description:'',motion:'',duration:2,screenText:'',audio:'',sourceIds:[]});change(v);scenes(v,c.scenes.length-1);});v.editor.append(v.add);scenes(v);update(v);
 }
 async function fetchDraft(v,anchor,id){
  const serial=++readSerial;v.reading=true;update(v);
  try{const packet=await api.call('storyboard-get',id?{id}:{});assertLive(v);if(serial!==readSerial)throw obsolete;assertProject(anchor);
  v.work=adopt(packet);v.history=packet.history||[];paint(v);
  v.historySelect.replaceChildren();for(const h of v.history){const o=make('option','',h.reformulation.slice(0,65)+' · v'+h.version);o.value=h.id;v.historySelect.append(o);}v.historySelect.value=v.work?.draft.id||'';v.historyLabel.hidden=v.history.length<2;
  if(v.work?.conflict)v.errorMessage='Ce scénario a été modifié ailleurs. Vos modifications sont conservées dans ce panneau.';
  await refreshRouting(v);await flush();assertLive(v);if(p!==anchor.project||generation!==anchor.generation||dirty||savePromise)throw obsolete;
  // Keep the new proposal busy until its routing save has also been checked.
  // A later echo of that same project revision then reuses this validation.
  if(v.work)await checkCurrent(v.work);assertLive(v);
  update(v);return packet;
  }finally{if(serial===readSerial){v.reading=false;update(v);}}
 }
 async function save(v,anchor){
  const w=v.work;if(!hasEdits(w))return;
  await checkCurrent(w);assertLive(v);assertProject(anchor);
  if(w.stale||w.conflict)throw Error('Le scénario a changé. Régénérez-le ou rechargez la version enregistrée.');
  validate(v);assertProject(anchor);assertLive(v);
  const edits=w.edits;let draft;
  try{draft=await api.call('storyboard-save',{id:w.draft.id,version:w.draft.version,content:structuredClone(w.content),revision:p.revision});}catch(e){w.saveError=true;throw e;}
  w.draft=structuredClone(draft);w.saved=edits;w.saveError=false;w.conflict=false;if(w.edits===edits)w.content=structuredClone(draft.content);assertProject(anchor);assertLive(v);paint(v);
 }
 async function plan(v,anchor){
  if(jobs.import?.state==='running')throw Error('Fermez le scénario et ouvrez Opérations pour suivre ou arrêter l’import.');
  if(assistantBusy())throw Error('Attendez la fin de l’opération en cours.');
  if(v.work&&!v.work.stale)await save(v,anchor);
  anchor=await checkpoint(v);
  assertProject(anchor);assertLive(v);if(!p.brief.trim())throw Error('Décrivez votre vidéo dans Demande.');
  operation.label='preparation';update(v);const event=jobEvents;
  const data={revision:p.revision,provider:$('provider').value,mode:$('creationMode').value,effort:$('effort').value,settings:structuredClone(p.production||{})};
  if(v.work)data.previousId=v.work.draft.id;if(v.feedback.value.trim())data.feedback=v.feedback.value.trim();
  const job=await api.call('assistant-plan',data);
  if(event===jobEvents){jobs.assistant=job;updateJobIndicator();await onJob(job);}
 }
 async function regenerate(v){return task(v,'preparation',async()=>{const anchor=await checkpoint(v);await plan(v,anchor);});}
 async function create(v){
  if(jobs.import?.state==='running'){v.errorMessage='Fermez le scénario et ouvrez Opérations pour suivre ou arrêter l’import.';update(v);return;}
  if(!v.work||v.work.stale||v.work.conflict||assistantBusy())return;
  return task(v,'create',async()=>{
   let anchor=await checkpoint(v);await save(v,anchor);anchor=await checkpoint(v);assertLive(v);assertProject(anchor);
   const w=v.work,packet=await api.call('storyboard-get',{id:w.draft.id});assertLive(v);assertProject(anchor);
   if(packet.stale){w.stale=true;throw Error('Le projet a changé. Régénérez le scénario avant de créer la vidéo.');}
   if(packet.draft?.version!==w.draft.version){w.conflict=true;throw Error('Le scénario a changé. Relisez sa dernière version.');}
   const event=jobEvents,job=await api.call('assistant-run',{revision:p.revision,storyboardId:w.draft.id,storyboardVersion:w.draft.version,provider:$('provider').value});
   if(event===jobEvents)jobs.assistant=job;updateJobIndicator();if(live(v))showJobs();
  });
 }
 async function close(v){
  if(!live(v))return;
  if(operation||planning()||!hasEdits(v.work)||v.work.stale){$('modal').close();return;}
  return task(v,'save',async()=>{const anchor=await checkpoint(v);await save(v,anchor);await checkpoint(v);assertLive(v);$('modal').close();});
 }
 async function cancel(v){
  if(cancelling||!planning())return;cancelling=true;update(v);
  try{await api.call('assistant-cancel');}catch(e){cancelling=false;if(live(v))v.errorMessage=textError(e);update(v);}
 }
 function shell(){
  const body=modal('Scénario','Relisez la proposition avant de créer la vidéo. Les modifications du scénario sont enregistrées séparément du montage. Une régénération utilise le scénario enregistré et vos ajustements.'),root=make('section','storyboard-panel');body.append(root);UI.setIcon($('modalTitle'),'list-video');
  const v={root,epoch:modalEpoch,work:null,message:'',errorMessage:'',history:[]};view=v;
  v.status=make('p','storyboard-status');v.status.setAttribute('role','status');v.time=make('span','storyboard-time');v.time.setAttribute('role','timer');
  const statusRow=make('div','storyboard-step');statusRow.append(v.status,v.time);
  v.progress=make('progress');v.progress.setAttribute('aria-label','Préparation du scénario');
  v.error=make('p','storyboard-error');v.error.setAttribute('role','alert');
  v.stale=make('p','storyboard-warning','Le projet a changé. Régénérez le scénario avant de créer la vidéo.');v.stale.setAttribute('role','status');
  v.conflict=action('Recharger la version enregistrée','refresh-cw',()=>task(v,'load',async()=>{const anchor=await checkpoint(v);const id=v.work.draft.id;copies.delete(id);await fetchDraft(v,anchor,id);}));v.conflict.dataset.tip='Remplace les modifications de ce panneau par la version enregistrée.';
  v.discardBox=make('div','storyboard-recovery');v.discard=action('Abandonner les modifications non enregistrées','x',()=>{if(operation||closing||assistantBusy())return;for(const w of copies.values())if(hasEdits(w)){w.content=structuredClone(w.draft.content);w.saved=w.edits;w.saveError=false;}v.errorMessage='';v.message='';paint(v);});v.discardBox.append(v.discard,UI.info('Abandonner les modifications','Abandonne les modifications non enregistrées de toutes les propositions de cette session. Les versions enregistrées restent conservées.'));
  v.historyLabel=make('label','field');v.historyLabel.hidden=true;v.historyLabel.append(make('span','','Propositions'));v.historySelect=make('select');v.historySelect.setAttribute('aria-label','Propositions');v.historyLabel.append(v.historySelect);
  v.historySelect.onchange=()=>task(v,'load',async()=>{const id=v.historySelect.value,anchor=await checkpoint(v);if(v.work&&!v.work.stale)await save(v,anchor);await fetchDraft(v,anchor,id);});
  v.editor=make('fieldset','storyboard-editor');v.editor.setAttribute('aria-label','Scénario proposé');
  v.skills=make('fieldset','storyboard-skills');v.skills.append(make('legend','','Compétences'));v.recommended=make('div','storyboard-recommended');v.tools=make('div','storyboard-tools');
  v.bank=make('details');v.bank.append(make('summary','','Toutes les compétences'));v.skillSearch=make('input');v.skillSearch.type='search';v.skillSearch.setAttribute('aria-label','Rechercher une compétence');v.skillList=make('div','skill-list');v.bank.append(v.skillSearch,v.skillList);v.skills.append(v.recommended,v.tools,v.bank);
  v.skillSearch.oninput=()=>paintBank(v);v.bank.addEventListener('toggle',()=>{if(v.bank.open)paintBank(v);});
  const feedbackLabel=make('label','field storyboard-feedback');feedbackLabel.append(make('span','','Modifications demandées · facultatif'));v.feedback=make('textarea');v.feedback.rows=2;v.feedback.maxLength=8000;v.feedback.setAttribute('aria-label','Modifications demandées');feedbackLabel.append(v.feedback);
  const foot=make('div','modal-footer storyboard-footer');v.cancel=action('Annuler la préparation','x',()=>cancel(v));v.regenerate=action('Régénérer','refresh-cw',()=>regenerate(v));v.create=action('Créer la vidéo','clapperboard',()=>create(v),'primary compact');v.close=action('Fermer','x',()=>close(v));foot.append(v.cancel,v.close,v.regenerate,v.create);
  root.append(v.historyLabel,statusRow,v.progress,v.error,v.stale,v.conflict,v.discardBox,v.editor,v.skills,feedbackLabel,foot);routingChanged();update(v);return v;
 }
 async function open(prepare=false){
  if(closing)return;
  if(prepare&&!p.brief.trim()){$('prompt').focus();return;}
  const waiting=operation?.promise,v=shell();if(waiting)await waiting;if(!live(v))return;
  return task(v,'load',async()=>{const anchor=await checkpoint(v);await fetchDraft(v,anchor);if(prepare&&(!v.work||v.work.stale)&&!assistantBusy())await plan(v,anchor);});
 }
 async function onJob(job){
  jobEvents++;entry();const v=view;
  if(job?.mode!=='storyboard'){update(v);return;}
  if(!job.stopping&&job.state!=='running')cancelling=false;
  if(!live(v)){if(job.storyboardId){known=true;entry();}return;}
  if(job.state==='error')v.errorMessage=job.error||'Préparation interrompue.';
  if(job.state==='cancelled')v.message='Préparation annulée.';
  update(v);
  if(job.state==='done'&&job.storyboardId){
   const anchor={project:p,generation,revision:p.revision};
   try{await fetchDraft(v,anchor,job.storyboardId);if(live(v)){v.message='';v.errorMessage='';v.feedback.value='';update(v);}}
   catch(e){if(e!==obsolete&&live(v)){v.errorMessage=textError(e);update(v);}}
  }
 }
 async function projectChanged(){
  const targets=[...copies.values()].filter(w=>hasEdits(w)||live(view)&&view.work===w);
  for(const w of targets)try{await checkCurrent(w);}catch(e){if(live(view)&&view.work===w){view.errorMessage=textError(e);update(view);}}
 }
 async function init(){
  if(started)return;started=true;entry();$('storyboardBtn').onclick=()=>open();
  $('closeModal').addEventListener('click',e=>{if(live(view)){e.preventDefault();e.stopImmediatePropagation();void close(view);}},true);
  $('modal').addEventListener('cancel',e=>{if(live(view)){e.preventDefault();void close(view);}});
  const project=p,gen=generation;
  try{const packet=await api.call('storyboard-get',{});if(p===project&&generation===gen){known=known||!!packet?.draft;entry();}}catch{/* Older hosts have no planning API. Never auto-start an assistant. */}
 }
 function proposed(){known=true;entry();}
 function beforeClose(){
  if(closePromise)return closePromise;const waiting=operation?.promise;closing=true;update();
  closePromise=(async()=>{
   try{
    if(waiting)await waiting;
    const project=p,gen=generation;await refreshRouting(view);await flush();
    if(p!==project||generation!==gen||dirty||savePromise)throw Error('Le projet n’a pas été enregistré. Fermeture interrompue.');
    const anchor={project,generation:gen,revision:p.revision};
    for(const w of copies.values()){
     if(!hasEdits(w))continue;
     await checkCurrent(w);assertProject(anchor);
     if(w.stale||w.conflict)throw Error('Des modifications de scénario sont périmées ou en conflit. Rouvrez Scénario pour les traiter ou les abandonner explicitement.');
     validate({work:w});assertProject(anchor);const edits=w.edits;let draft;
     try{draft=await api.call('storyboard-save',{id:w.draft.id,version:w.draft.version,content:structuredClone(w.content),revision:p.revision});}catch(e){w.saveError=true;throw e;}
     w.draft=structuredClone(draft);w.saved=edits;w.saveError=false;if(w.edits===edits)w.content=structuredClone(draft.content);assertProject(anchor);
    }
    if([...copies.values()].some(hasEdits))throw Error('Le scénario a changé pendant l’enregistrement. Réessayez de fermer.');
   }finally{closing=false;closePromise=null;update();}
  })();return closePromise;
 }
 function resetProject(){
  ++readSerial;++routeEpoch;clearTimeout(recommendTimer);copies.clear();view=null;known=false;cancelling=false;entry();
 }
 async function reloadProject(){
  const project=p,gen=generation,packet=await api.call('storyboard-get',{});
  if(p===project&&generation===gen){known=!!packet.draft;entry();}
 }
 window.StoryboardUI={init,selectedId:()=>view?.work?.draft.id,resetProject,reloadProject,hasChanges:()=>[...copies.values()].some(hasEdits),prepare:()=>open(true),open:()=>open(false),onJob,projectChanged,proposed,entry,beforeClose,routingChanged,refreshRouting:()=>refreshRouting(view)};
})();
