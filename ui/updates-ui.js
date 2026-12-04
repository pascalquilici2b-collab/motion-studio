(() => {
 'use strict';
 const states=new Set(['idle','checking','available','downloading','ready','installing','up-to-date','error','unsupported']);
 const names={idle:'Non vérifiée',checking:'Vérification…',available:'Version disponible',downloading:'Téléchargement…',ready:'Prête à installer',installing:'Redémarrage…','up-to-date':'À jour',error:'Mise à jour interrompue',unsupported:'Mise à jour indisponible'};
 let status={state:'idle',currentVersion:'',version:null,progress:0,error:null,checkedAt:null};
 let started=false,sequence=0,command=0,pending=null,localError='',view=null,installLock=null;
 const make=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
 const live=v=>v&&v===view&&v.epoch===modalEpoch&&$('modal').open&&v.root.isConnected;
 const errorText=e=>typeof e?.message==='string'?e.message:typeof e==='string'?e:'Opération impossible.';
 const details=()=>{
  const date=status.checkedAt&&new Date(status.checkedAt);
  return 'Le téléchargement démarre sur demande. Le redémarrage enregistre le projet.'+(date&&Number.isFinite(date.getTime())?'\nDernière vérification : '+date.toLocaleString('fr-FR')+'.':'')+(status.state==='unsupported'?'\n'+(status.error||'Disponible dans l’application Windows installée.'):'');
 };
 function normalize(value){
  if(!value||!states.has(value.state))return null;
  return {state:value.state,currentVersion:typeof value.currentVersion==='string'?value.currentVersion:'',version:typeof value.version==='string'&&value.version.trim()?value.version:null,progress:typeof value.progress==='number'&&Number.isFinite(value.progress)?Math.max(0,Math.min(100,value.progress)):0,error:typeof value.error==='string'?value.error:null,checkedAt:typeof value.checkedAt==='string'?value.checkedAt:null};
 }
 function accept(value){
  const next=normalize(value);if(!next)return false;
  status=next;sequence++;localError='';
  if(pending==='cancel'&&status.state!=='downloading')pending=null;
  if(installLock&&status.state==='error'){
   command++;pending=null;localError=status.error||'Installation interrompue.';unlock();
  }
  render();return true;
 }
 function render(){
  const trigger=$('updatesBtn'),badge=$('updatesBadge');
  const offered=status.version&&!['idle','up-to-date','unsupported'].includes(status.state);
  if(trigger){
   trigger.dataset.updateState=status.state;
   trigger.setAttribute('aria-label','Mises à jour'+(offered?' : '+status.version+(status.state==='error'?'':' · '+names[status.state]):''));
   trigger.dataset.tip='Mises à jour'+(offered?' · '+status.version:'')+(status.state==='error'||localError?'':'\n'+names[status.state]);
   if(badge){badge.hidden=!offered;badge.textContent=offered?status.version:'';}
  }
  // Automatic failures remain silent outside the panel, including live regions.
  const notice=$('updatesNotice'),announcement=offered&&['available','ready'].includes(status.state)?status.version+' · '+names[status.state]:'';
  if(notice&&notice.textContent!==announcement)notice.textContent=announcement;
  if(!live(view))return;
  const v=view,busy=!!pending||status.state==='installing',active=document.activeElement;
  v.current.textContent=status.currentVersion||'—';v.version.textContent=status.version||'—';v.versionRow.hidden=!offered;
  const label=pending==='install'?(installLock?.phase==='saving'?'Enregistrement…':'Redémarrage…'):pending==='check'?'Vérification…':pending==='cancel'?'Annulation…':names[status.state];
  if(v.state.textContent!==label)v.state.textContent=label;
  const message=localError||(status.state==='error'?status.error||'Opération impossible.':'');
  v.error.hidden=!message;if(v.error.textContent!==message)v.error.textContent=message;
  v.progressRow.hidden=status.state!=='downloading';v.progress.value=status.progress;
  v.progress.setAttribute('aria-valuetext',Math.round(status.progress)+' %');v.percent.textContent=Math.round(status.progress)+' %';
  v.check.hidden=['downloading','ready','installing','unsupported'].includes(status.state);v.check.disabled=busy||status.state==='checking';
  v.download.hidden=status.state!=='available';v.download.disabled=busy;
  v.cancel.hidden=status.state!=='downloading';v.cancel.disabled=pending==='cancel'||pending==='install';
  v.install.hidden=status.state!=='ready';v.install.disabled=busy;
  v.help.dataset.tip=details();
  // An event may hide the focused action. Keep focus in this dialog only.
  if(!installLock&&[v.check,v.download,v.cancel,v.install].includes(active)&&(active.hidden||active.disabled)){
   const next=[v.install,v.cancel,v.download,v.check].find(node=>!node.hidden&&!node.disabled);
   if(next)next.focus();else{v.state.tabIndex=-1;v.state.focus();}
  }
 }
 async function readStatus(){
  const stamp=sequence;
  try{const value=await api.call('update-status');if(stamp===sequence&&!accept(value)){localError='État des mises à jour indisponible.';render();}}
  catch(e){if(stamp===sequence){localError=errorText(e);render();}}
 }
 async function run(action){
  const allowed=action==='cancel'?status.state==='downloading'&&pending!=='cancel'&&pending!=='install':!pending&&(action==='check'?!['checking','downloading','installing','unsupported'].includes(status.state):action==='download'&&status.state==='available');
  if(!allowed||installLock)return;
  const id=++command,stamp=++sequence;pending=action;localError='';render();
  try{
   const result=await api.call('update-'+action);
   if(id!==command)return;
   if(stamp===sequence){if(!accept(result))await readStatus();}
  }catch(e){if(id===command)localError=errorText(e);}
  finally{if(id===command){if(action!=='cancel'||status.state!=='downloading'||localError)pending=null;render();}}
 }
 function lock(v){
  const targets=[document.querySelector('main'),document.querySelector('header'),$('modalBody'),$('modalActions')].filter(Boolean);
  const previous=targets.map(node=>({node,inert:node.inert})),close=$('closeModal'),disabled=close.disabled,focus=document.activeElement;
  const notice=make('span','updates-lock-status','Enregistrement…');notice.id='updatesLockStatus';notice.setAttribute('role','status');
  $('modalTitle').parentElement.append(notice);
  const title=$('modalTitle'),described=title.getAttribute('aria-describedby');
  title.setAttribute('aria-describedby',((described||'')+' '+notice.id).trim());title.tabIndex=-1;title.focus();
  targets.forEach(node=>{node.inert=true;});close.disabled=true;UI.hideTooltip();
  const prevent=e=>e.preventDefault();$('modal').addEventListener('cancel',prevent);
  installLock={phase:'saving',notice,release(){
   previous.forEach(({node,inert})=>{node.inert=inert;});close.disabled=disabled;
   $('modal').removeEventListener('cancel',prevent);notice.remove();
   const ids=(title.getAttribute('aria-describedby')||'').split(/\s+/).filter(id=>id&&id!=='updatesLockStatus');
   if(ids.length)title.setAttribute('aria-describedby',ids.join(' '));else title.removeAttribute('aria-describedby');
   if(live(v)){const target=focus?.isConnected&&!focus.disabled&&!focus.hidden?focus:[v.install,v.cancel,v.download,v.check].find(node=>!node.hidden&&!node.disabled);target?.focus();}
  }};
 }
 function unlock(){const locked=installLock;installLock=null;render();locked?.release();}
 async function install(v){
  if(!live(v)||status.state!=='ready'||pending||installLock)return;
  const id=++command;sequence++;pending='install';localError='';
  const project=p,projectGeneration=generation;lock(v);render();
  try{
   await flush();
   if(window.StoryboardUI?.beforeClose)await StoryboardUI.beforeClose();
   if(id!==command)return;
   if(!live(v)||p!==project||generation!==projectGeneration||dirty||savePromise)throw Error('Le projet n’a pas été enregistré. Vérifiez-le avant de redémarrer.');
   if(status.state!=='ready')throw Error('La mise à jour n’est plus prête à installer.');
   installLock.phase='installing';installLock.notice.textContent='Redémarrage…';render();
   const result=await api.call('update-install',{revision:p.revision});
   if(id!==command)return;
   const reply=normalize(result);
   if(reply?.state==='error'){accept(reply);return;}
   if(reply&&reply.state!=='installing')throw Error(reply.error||'Installation non démarrée.');
   // Keep the editor locked after acceptance: the backend is about to restart.
   // A later error event unlocks it, without closing or replacing any dialog.
   accept(reply||{...status,state:'installing',error:null});
  }catch(e){if(id===command){pending=null;localError=errorText(e);unlock();render();}}
 }
 function action(label,icon,fn){const node=make('button','secondary compact',label);node.type='button';node.prepend(UI.icon(icon));node.onclick=fn;return node;}
 function open(){
  if(installLock)return;
  const body=modal('Mises à jour'),root=make('section','updates-panel');root.setAttribute('aria-label','Mises à jour');body.append(root);UI.setIcon($('modalTitle'),'refresh-cw');
  const v={root,epoch:modalEpoch};view=v;
  const currentRow=make('div','updates-version'),versionRow=make('div','updates-version');
  v.current=make('span','updates-version-value');v.version=make('span','updates-version-value');v.versionRow=versionRow;
  currentRow.append(make('span','','Version installée'),v.current);versionRow.append(make('span','','Version proposée'),v.version);root.append(currentRow,versionRow);
  v.state=make('p','updates-state');v.state.setAttribute('role','status');v.state.setAttribute('aria-live','polite');
  v.error=make('p','updates-error');v.error.setAttribute('role','alert');
  v.progressRow=make('div','updates-progress');v.progress=make('progress');v.progress.max=100;v.progress.setAttribute('aria-label','Téléchargement de la mise à jour');v.percent=make('output');v.percent.setAttribute('aria-hidden','true');v.progressRow.append(v.progress,v.percent);
  root.append(v.state,v.progressRow,v.error);
  const actions=make('div','modal-footer updates-actions');
  v.check=action('Vérifier','refresh-cw',()=>run('check'));v.download=action('Télécharger','download',()=>run('download'));v.cancel=action('Annuler','x',()=>run('cancel'));v.install=action('Enregistrer et redémarrer','refresh-cw',()=>install(v));
  v.install.classList.add('updates-install');actions.append(v.check,v.download,v.cancel,v.install);root.append(actions);
  v.help=UI.info('Mises à jour',details());$('modalActions').append(v.help);render();
  const first=[v.install,v.cancel,v.download,v.check].find(node=>!node.hidden&&!node.disabled);
  if(first)first.focus();else{v.state.tabIndex=-1;v.state.focus();}
  void setup();
 }
 async function setup(){
  if(started)return;started=true;
  const trigger=$('updatesBtn');if(trigger)trigger.onclick=open;
  api.on(event=>{if(event.type==='app-update')accept(event.update);});render();await readStatus();
 }
 window.setupUpdatesUI=setup;window.updatesView=open;
})();
