(() => {
 'use strict';
 let items=[],error='',serial=0;
 const name=d=>d.name||d.filename||'Document';
 function render(){
  const body=$('documents');if(!body||!p)return;const focused=body.contains(document.activeElement)?document.activeElement.dataset.documentId:null;body.replaceChildren();
  if(error){const notice=el('p','job-errors',error);notice.setAttribute('role','alert');body.append(notice);}
  if(!items.length&&!error){body.append(el('p','documents-empty','Aucun document.'));return;}
  for(const d of items){
   const card=el('div','document-card'),label=el('label','check-label'),check=el('input');check.type='checkbox';check.dataset.documentId=d.id;check.checked=(p.documents||[]).includes(d.id);check.setAttribute('aria-label','Inclure '+name(d));
   check.onchange=()=>{const ids=new Set(p.documents||[]);if(check.checked)ids.add(d.id);else ids.delete(d.id);p.documents=[...ids];changed(false);};
   label.append(check);const open=button(name(d),()=>preview(d),'quiet document-name','file-text');
   card.append(label,open);const status=d.status==='encrypted'?'Chiffré':d.status==='no-extracted-text'?'Sans texte':'';if(status)card.append(el('span','document-status',status));
   card.append(UI.info(name(d),(d.format?d.format.toUpperCase()+'. ':'')+(status?status+'. ':'')+(d.truncated?'Texte extrait limité. ':'')+'Inclus dans le contexte des assistants lorsque la case est cochée. Décocher conserve le document original dans la bibliothèque.'));body.append(card);
  }
  if(focused)body.querySelector?.('[data-document-id="'+CSS.escape(focused)+'"]')?.focus();
 }
 async function refresh(){
  const request=++serial;
  try{const result=await api.call('document-list');if(request!==serial)return;items=Array.isArray(result)?result:[];error='';}
  catch(e){if(request!==serial)return;error=e.message||String(e);}
  render();
 }
 async function preview(d){
  const body=modal(name(d)),epoch=modalEpoch;body.append(el('p','','Chargement…'));
  const live=()=>epoch===modalEpoch&&$('modal').open&&body.isConnected;
  try{
   const value=await api.call('document-info',{id:d.id});if(!live())return;body.replaceChildren();
   const text=el('pre','document-preview',value.textContent||(value.status==='encrypted'?'Document chiffré.':'Aucun texte extrait.'));text.tabIndex=0;text.setAttribute('aria-label','Texte extrait de '+name(d));body.append(text);
   if(value.truncated)body.append(UI.info('Texte limité','L’aperçu contient une partie du texte extrait. L’original est conservé.'));
  }catch(e){if(live()){body.replaceChildren();const notice=el('p','job-errors',e.message||String(e));notice.setAttribute('role','alert');body.append(notice);}}
 }
 window.DocumentsUI={refresh,render};
})();
