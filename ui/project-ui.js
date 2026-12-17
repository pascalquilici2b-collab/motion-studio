(() => {
 'use strict';
 let busy=false,pendingRevision=0;
 function defer(revision){pendingRevision=Math.max(pendingRevision,revision||0);}
 async function syncPending(){
  while(pendingRevision>p.revision&&!dirty&&!savePromise){
   pendingRevision=0;
   const fresh=(await api.call('get')).project;
   if(fresh.revision>p.revision&&!dirty&&!savePromise)await switchProject(fresh);
  }
 }
 async function run(command,options={},anchor=null){
  if(busy||followImport('Terminez ou arrêtez l’import avant cette opération sur le projet.'))return false;
  busy=true;
  const previous=p,gen=generation;
  const editor=document.querySelector('main'),wasInert=editor.inert;
  editor.inert=true;
  try{
   if(anchor&&(p!==anchor.project||gen!==anchor.gen||p.revision!==anchor.revision))throw Error('Le projet a changé. Vérifiez la sélection.');
   if(playing)playback(false);
   await flush();
   if(window.StoryboardUI?.hasChanges?.())await StoryboardUI.beforeClose();
   if(previous!==p||gen!==generation||dirty||savePromise)throw Error('Vérifiez la version du projet avant de continuer.');
   const result=await api.call(command,{expectedRevision:p.revision,storyboardId:window.StoryboardUI?.selectedId?.(),...options});
   if(!result)return false;
   if(command==='project-save'||command==='project-save-as'){
    message('Projet enregistré · '+result);return true;
   }
   if(previous!==p||gen!==generation||dirty)return false;
   await switchProject(result);
   if(command==='project-clear')message('Sélection vidée · Ctrl+Z pour restaurer');
   return true;
  }finally{
   try{await syncPending()}finally{busy=false;editor.inert=wasInert;}
  }
 }
 async function switchProject(result){
  const changedProject=p.studioId!==result.studioId;
  generation++;selected=0;t=0;selection={type:'scene'};
  player.dispose();player=new MediaPlayer();
  if(changedProject){jobs.assistant=null;window.StoryboardUI?.resetProject?.();}
  await loadProject(result);
  if(p!==result)return;
  select(0);saveState('saved');updateJobIndicator();
  if(changedProject){showTab('media');await window.StoryboardUI?.reloadProject?.();}
  else await window.StoryboardUI?.projectChanged?.();
 }
 async function confirmAction(clear){
  if(busy||$('modal').open||followImport('Terminez ou arrêtez l’import avant de changer de projet.'))return;
  const before=p;
  await flush();
  if(p!==before||busy||$('modal').open||dirty||savePromise)return;
  const anchor={project:p,gen:generation,revision:p.revision};
  const body=modal(clear?'Vider le projet':'Nouveau projet'),epoch=modalEpoch;
  const form=el('form','project-form'),error=el('p','job-errors'),foot=el('div','modal-footer');
  let media,context,input;
  if(clear){
   const check=(id,title,count)=>{
    const label=el('label','check-label'),box=el('input');box.type='checkbox';box.id=id;
    box.checked=!!count;box.disabled=!count;label.append(box,document.createTextNode(title+' · '+count));form.append(label);return box;
   };
   media=check('clearMedia','Médias et documents du montage',p.media.length+p.compositionDocuments.length);
   context=check('clearContext','Contexte',p.contextMedia.length+p.documents.length);
   const detail=el('p');form.append(detail);
   const refresh=()=>{
    submit.disabled=!media.checked&&!context.checked;
    detail.textContent=media.checked?'Les plans gardent leur durée et leurs titres. Les pistes audio et les calques image sont retirés. Le scénario reste dans l’historique. Les originaux sont conservés.':'Le scénario reste dans l’historique. Le montage et les originaux sont conservés.';
   };
   form.addEventListener('change',refresh);queueMicrotask(refresh);
  }else{
   const label=el('label','field','Nom du projet');input=el('input');input.id='newProjectName';input.maxLength=100;input.placeholder='Nouveau projet';label.append(input);
   form.append(label,el('p','','Une copie du projet actuel sera disponible dans « Ouvrir ».'));
  }
  error.setAttribute('role','alert');
  const cancel=button('Annuler',()=>$('modal').close(),'quiet','x'),submit=el('button','primary',clear?'Vider':'Créer');
  submit.type='submit';submit.prepend(UI.icon(clear?'trash-2':'plus'));
  foot.append(cancel,submit);form.append(error,foot);body.append(form);
  form.onsubmit=async e=>{
   e.preventDefault();if(busy||submit.disabled||epoch!==modalEpoch)return;
   submit.disabled=cancel.disabled=true;
   try{
    const ok=clear?await run('project-clear',{scope:media.checked?(context.checked?'all':'media'):'context'},anchor):await run('project-new',{name:input.value},anchor);
    if(ok&&epoch===modalEpoch)$('modal').close();
   }catch(e){error.textContent=e.message||String(e);}
   finally{submit.disabled=cancel.disabled=false;}
  };
  (input||cancel).focus();
 }
 function init(){
  const bind=(id,fn)=>{$(id).onclick=()=>fn().catch(fail);};
  bind('saveProject',()=>run('project-save'));bind('saveProjectAs',()=>run('project-save-as'));
  bind('importBtn',()=>run('import'));bind('newProject',()=>confirmAction(false));bind('clearProject',()=>confirmAction(true));
  document.addEventListener('keydown',e=>{
   if(!(e.ctrlKey||e.metaKey)||e.altKey||e.isComposing||$('modal').open)return;
   const key=e.key.toLowerCase(),id=key==='s'?(e.shiftKey?'saveProjectAs':'saveProject'):e.shiftKey?null:({o:'importBtn',n:'newProject'})[key];
   if(id){e.preventDefault();if(!busy&&!e.repeat)$(id).click();}
   if(key==='z'&&!e.shiftKey&&!e.target.closest('input,textarea,[contenteditable="true"]')){e.preventDefault();if(!busy&&!e.repeat)$('undo').click();}
  });
 }
 async function restore(revision,expectedRevision){
  if(await run('restore',{revision,expectedRevision}))$('modal').close();
 }
 window.ProjectUI={init,restore,switchProject,defer,get busy(){return busy}};
})();
