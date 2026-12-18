(() => {
 'use strict';
 const catalog=new Map(),mounted=new WeakMap();
 let error='',serial=0;
 const name=d=>d.name||d.filename||'Document';
 const ids=field=>[...new Set(p[field]||[])];
 const plural=(n,word)=>n+' '+word+(n>1?'s':'');
 function action(text,label,fn,icon='plus'){
  const b=button(text,fn,'quiet compact reference-action',icon);b.setAttribute('aria-label',label);b.dataset.referenceAction=label;return b;
 }
 function selectionAction(d,field,other,media=false){
  const project=p,context=field==='documents'||field==='contextMedia',actions=el('div','reference-actions');
  const promote=action(context?'Au montage':'Au contexte','Ajouter '+name(d)+(context?' au montage':' au contexte'),()=>{
   if(p!==project)return;
   if(!(p[other]||[]).includes(d.id)){(p[other]??=[]).push(d.id);changed(false);}
   if(media)renderLibrary();render();
  },context?'list-video':'book-open');
  promote.disabled=(p[other]||[]).includes(d.id);
  promote.dataset.tip=context?'Ajouter au montage en conservant la référence dans le contexte.':'Ajouter au contexte en conservant le document du montage.';
  const remove=action('','Retirer '+name(d)+(context?' du contexte':' du montage'),()=>{
   if(p!==project)return;p[field]=(p[field]||[]).filter(id=>id!==d.id);changed(false);render();
  },'x');remove.dataset.tip='Retirer la sélection. L’original est conservé.';
  actions.append(promote,remove);return actions;
 }
 // Keep a stable prefix only while the project, metadata and cross-list actions match.
 function pending(body,field,other,lookup,append){
  const list=ids(field),selected=new Set(p[other]),previous=mounted.get(body);
  const keep=append&&!error&&previous?.project===p&&previous.rows.length<=list.length&&
   previous.rows.every(({id,item,also},i)=>id===list[i]&&item===lookup.get(id)&&also===selected.has(id));
  const rows=keep?previous.rows:[];
  if(!keep)body.replaceChildren();
  const next=list.slice(rows.length);
  for(const id of next)rows.push({id,item:lookup.get(id),also:selected.has(id)});
  if(error)mounted.delete(body);else mounted.set(body,{project:p,rows});
  return next;
 }
 function renderDocuments(body,field,append){
  if(!body)return;
  const other=field==='documents'?'compositionDocuments':'documents';
  const next=pending(body,field,other,catalog,append);
  if(error){const notice=el('p','job-errors',error);notice.setAttribute('role','alert');body.append(notice);}
  for(const id of next){
   const known=catalog.get(id),d=known||{id,name:'Document indisponible'},card=el('div','document-card');card.dataset.documentId=id;
   const open=action(name(d),'Ouvrir '+name(d),()=>preview(d,field),'file-text');open.className='quiet document-name';open.disabled=!known;
   card.append(open);
   const status=d.status==='encrypted'?'Chiffré':d.status==='no-extracted-text'?'Sans texte':'';
   if(status)card.append(el('span','document-status',status));
   card.append(selectionAction(d,field,other));body.append(card);
  }
 }
 function renderMedia(append){
  const body=$('contextMedia');if(!body)return;
  for(const id of pending(body,'contextMedia','media',mediaMap,append)){
   const known=mediaMap.get(id),d=known||{id,name:'Média indisponible'},card=el('div','reference-card');card.dataset.mediaId=id;
   const open=action(name(d),'Ouvrir '+name(d),()=>previewMedia(d),d.kind==='audio'?'music-2':'images');open.className='quiet document-name';open.disabled=!known;
   card.append(open,selectionAction(d,'contextMedia','media',true));body.append(card);
  }
 }
 function render(append=false){
  if(!p)return;
  // Replacing a hovered card cannot leave a floating tooltip across the
  // neighbouring action. The detached node never gets a pointerout.
  window.UI?.hideTooltip?.();
  const active=document.activeElement,focus=active?.dataset?.referenceAction;
  renderDocuments($('contextDocuments'),'documents',append);renderDocuments($('documents'),'compositionDocuments',append);renderMedia(append);
  if($('contextCount'))$('contextCount').textContent=plural(ids('documents').length,'document')+' · '+plural(ids('contextMedia').length,'média');
  if(focus&&!active.isConnected){
   const next=document.querySelector('[data-reference-action="'+CSS.escape(focus)+'"]');
   (next&&!next.disabled?next:$('contextAdd'))?.focus({preventScroll:true});
  }
 }
 async function refresh(added){
  const request=added?serial:++serial;
  try{
   const result=await api.call('document-list',added?{ids:added}:undefined);
   if(request!==serial)return;
   if(!added)catalog.clear();
   for(const d of result||[])catalog.set(d.id,d);
   error='';
  }
  catch(e){if(request!==serial)return;error=e.message||String(e);}
  render(!!added);
 }
 function previewMedia(d){
  if(!(p.contextMedia||[]).includes(d.id))return;
  const body=modal(name(d)),view=el(d.kind==='image'?'img':d.kind==='audio'?'audio':'video','reference-preview');
  view.src=d.url||d.thumbnailUrl;if(d.kind==='image')view.alt=name(d);else view.controls=true;
  body.append(view,UI.info(name(d),mediaInfo(d)));
 }
 function field(label,type,value,maxLength){
  const wrap=el('label','field',label),input=el(type==='textarea'?'textarea':'input');
  if(type!=='textarea')input.type=type;input.value=value;input.setAttribute('aria-label',label);if(maxLength)input.maxLength=maxLength;
  wrap.append(input);return {wrap,input};
 }
 async function preview(d,membership){
  const project=p,gen=generation,revision=p.revision,edit=editEpoch,body=modal(name(d)),epoch=modalEpoch;body.append(el('p','','Chargement…'));
  const visible=()=>epoch===modalEpoch&&$('modal').open&&body.isConnected;
  const current=()=>p===project&&generation===gen&&(p[membership]||[]).includes(d.id);
  const sameSnapshot=()=>current()&&p.revision===revision&&editEpoch===edit;
  try{
   const value=await api.call('document-info',{id:d.id});if(!visible())return;
   body.replaceChildren();if(!sameSnapshot())throw Error('Le projet a changé. Rouvrez le document.');
   const text=el('pre','document-preview',value.textContent||(value.status==='encrypted'?'Document chiffré.':'Aucun texte extrait.'));text.tabIndex=0;text.setAttribute('aria-label','Texte extrait de '+name(d));body.append(text);
   if(value.truncated)body.append(UI.info('Texte limité','L’aperçu contient une partie du texte extrait. L’original est conservé.'));
   if(membership!=='compositionDocuments')return;
   const controls=el('div','document-insert'),notice=el('p','job-errors');notice.setAttribute('role','alert');notice.hidden=true;
   const report=e=>{if(visible()){notice.textContent=e.message||String(e);notice.hidden=false;}};
   const ensureCurrent=()=>{if(!visible()||!current())throw Error('Le projet a changé. Rouvrez le document.');};
   if((value.format||d.format)==='pdf'){
    const page=field('Page PDF','number','1');page.input.min=1;page.input.step=1;
    if(Number.isInteger(value.pages)&&value.pages>0)page.input.max=value.pages;
    let busy=false;
    const insert=button('Ajouter la page',async()=>{
     if(busy)return;notice.hidden=true;
     try{
      if(window.followImport?.('Terminez ou arrêtez l’import avant d’ajouter une page.'))return;
      ensureCurrent();const number=Number(page.input.value);
      if(!Number.isSafeInteger(number)||number<1||page.input.max&&number>Number(page.input.max))throw Error('Choisissez un numéro de page entier valide.');
      busy=true;insert.disabled=true;page.input.disabled=true;cancel.hidden=false;
      await flush();ensureCurrent();const edit=editEpoch;
      const result=await api.call('document-page',{id:d.id,page:number,expectedRevision:p.revision});
      // The server may also announce this revision. Never replace intervening edits.
      if(current()&&edit===editEpoch&&!dirty){
       await loadProject(result.project);
       if(p===result.project&&visible()){select(p.scenes.length-1);showTab('scenes');$('modal').close();}
      }else if(visible()){
       if(!dirty&&p.revision===result.project.revision&&p.media.includes(result.mediaId))$('modal').close();
       else report(Error('Le projet a changé pendant l’ajout. Vos modifications sont conservées.'));
      }
     }catch(e){report(e);}finally{busy=false;insert.disabled=value.status==='encrypted';page.input.disabled=false;cancel.hidden=true;}
    },'primary','plus');
    const cancel=button('Annuler',()=>api.call('work-cancel'),'quiet','x');cancel.hidden=true;
    insert.disabled=value.status==='encrypted';controls.append(page.wrap,insert,cancel);
   }else if(value.textContent?.trim()){
    const parts=value.textContent.trim().split(/\r?\n/),title=field('Titre','text',parts.shift().slice(0,500),500),excerpt=field('Extrait','textarea',parts.join('\n').trim().slice(0,1500),1500);
    const insert=button('Insérer le texte',()=>{
     notice.hidden=true;try{ensureCurrent();if(!sameSnapshot())throw Error('Le projet a changé. Rouvrez le document.');if(!title.input.value.trim()&&!excerpt.input.value.trim())throw Error('Saisissez un titre ou un extrait.');addTitleScene(title.input.value,excerpt.input.value);$('modal').close();}catch(e){report(e);}
    },'primary','type');controls.append(title.wrap,excerpt.wrap,insert);
   }
   controls.append(notice);body.append(controls);
  }catch(e){if(visible()){body.replaceChildren();const notice=el('p','job-errors',e.message||String(e));notice.setAttribute('role','alert');body.append(notice);}}
 }
 window.DocumentsUI={refresh,render};
})();
