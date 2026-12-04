'use strict';
// Device preferences belong to this machine, never to the shared project.
let machineReport=null;
const machineState={ready:'Prêt',available:'Disponible',limited:'Limité',unknown:'À vérifier',missing:'Absent',broken:'À réparer'};
const machineSize=n=>Number.isFinite(n)?(n/1024**3).toLocaleString('fr-FR',{maximumFractionDigits:1})+' Go':'Inconnue';
const machineCurrent=epoch=>$('modal').open&&modalEpoch===epoch;
function machineRow(name,value,icon,info){
 const line=el('div','machine-row'),title=el('div','machine-label'),result=el('span','machine-value',value);
 title.append(UI.icon(icon),el('span','',name));if(info)title.append(UI.info(name,info));line.append(title,result);return line;
}
async function hardwareView(refresh=false){
 const replacing=machineCurrent(modalEpoch)&&modalKind==='Configuration'&&$('modalBody').contains(document.activeElement);
 const body=modal('Configuration','Diagnostic local. Les programmes sont vérifiés séparément de la carte détectée. Aucune installation ni téléchargement de modèle.');
 if(replacing){$('modalTitle').tabIndex=-1;$('modalTitle').focus();}
 const epoch=modalEpoch,loading=el('p','machine-loading','Détection…');loading.setAttribute('role','status');body.append(loading);
 let report;try{report=await api.call('hardware-status',{refresh});}catch(e){if(machineCurrent(epoch)){const error=el('p','',e.message||'Diagnostic indisponible');error.setAttribute('role','alert');body.replaceChildren(error,button('Réessayer',()=>hardwareView(true),'secondary','refresh-cw'));}return;}
 if(refresh){await calculate();await flush();}if(!machineCurrent(epoch))return;machineReport=report;body.replaceChildren();body.classList.add('machine-panel');
 body.append(machineRow('Système',(report.platform==='win32'?'Windows':report.platform)+' · '+report.arch,'monitor','Distribution Windows x64.'),machineRow('Processeur',report.cpu.name||'Inconnu','cpu',report.cpu.logicalCores+' processeurs logiques.'),
  machineRow('Mémoire',machineSize(report.memory.totalBytes),'memory-stick',machineSize(report.memory.freeBytes)+' disponibles lors du diagnostic.'),
  machineRow('Stockage libre',machineSize(report.storage.freeBytes),'hard-drive','Espace du disque contenant les projets du studio. Les autres disques peuvent avoir une capacité différente.'));
 if(report.gpus.length)for(const card of report.gpus)body.append(machineRow('Graphique',card.name,'gpu',(card.driverVersion?'Pilote '+card.driverVersion+'. ':'')+'Mémoire dédiée : '+machineSize(card.dedicatedMemoryBytes)+'.'+(card.memorySource?' Source : '+card.memorySource+'.':' Valeur non confirmée.')));
 else body.append(machineRow('Graphique','Non identifiée','gpu','L’absence de résultat ne prouve pas l’absence de carte.'));
 body.append(machineRow('Aperçu 3D',({hardware:'Accéléré',software:'Logiciel',unavailable:'Indisponible',unknown:'À vérifier'})[report.graphics.webgl],'monitor','État du moteur WebGL de cette application. Il ne valide pas les moteurs IA.'));
 const select=document.createElement('select');select.id='machineMode';select.setAttribute('aria-label','Calcul ComfyUI');
 for(const [value,name] of [['auto','Automatique'],['cpu','Processeur']]){const option=el('option','',name);option.value=value;select.append(option);}select.value=report.settings.comfyMode;
 const mode=el('div','machine-row'),label=el('label','machine-label');label.htmlFor=select.id;label.append(UI.icon('settings-2'),el('span','','Calcul ComfyUI'),UI.info('Calcul ComfyUI','Automatique choisit CUDA, ROCm ou XPU après un essai réussi ; sinon CPU. Processeur force le CPU au prochain lancement de ComfyUI. Un service déjà ouvert reste inchangé.'));mode.append(label,select);body.append(mode);
 const modeError=el('p','machine-warning');modeError.id='machineModeError';modeError.hidden=true;modeError.setAttribute('role','alert');select.setAttribute('aria-describedby',modeError.id);body.append(modeError);
 select.onchange=async()=>{
  const focused=document.activeElement===select,canRestore=()=>focused&&(document.activeElement===document.body||document.activeElement===select);
  modeError.textContent='';modeError.hidden=true;select.disabled=true;
  try{
   machineReport=await api.call('hardware-settings',{comfyMode:select.value});
   await calculate();await flush();
   if(machineCurrent(epoch)){
    const restore=canRestore(),next=modalEpoch+1;await hardwareView();
    if(restore&&machineCurrent(next)&&document.activeElement===document.body){const target=$('machineMode');if(target)target.focus();else{$('modalTitle').tabIndex=-1;$('modalTitle').focus();}}
   }
  }catch(e){if(machineCurrent(epoch)){const restore=canRestore();select.value=report.settings.comfyMode;select.disabled=false;modeError.hidden=false;modeError.textContent=e.message||'Réglage indisponible';if(restore)select.focus();}}
 };
 const list=el('div','machine-recommendations');for(const item of report.recommendations){const line=row(item.label,item.detail,null,null,UI.toolIcon(item.id==='native'?'core':item.id));const state=el('span','check-status',machineState[item.state]||item.state);state.dataset.status=item.state;line.append(state);list.append(line);}body.append(list);
 for(const warning of report.warnings){const line=el('div','machine-warning');line.append(UI.icon('triangle-alert'),el('span','',warning.text));body.append(line);}
 const foot=el('div','modal-footer');foot.append(button('Atelier',hardwareTools,'secondary','box'),button('Actualiser',()=>hardwareView(true),'secondary','refresh-cw'),button('Terminé',()=>$('modal').close(),'primary','check'));body.append(foot);
}
async function hardwareTools(){
 const body=modal('Atelier','Le choix des outils dépend de la demande, des programmes installés et du matériel. Les cases de compétences restent modifiables.');const epoch=modalEpoch;
 const top=el('div','machine-toolbar');top.append(button('Configuration',()=>hardwareView(),'secondary','cpu'),button('Compétences',skills,'secondary','book-open'));if(typeof updatesView==='function')top.append(button('Mises à jour',updatesView,'secondary','refresh-cw'));body.append(top);
 let items;try{items=await api.call('tools');}catch(e){if(machineCurrent(epoch)){const error=el('p','',e.message||'Atelier indisponible');error.setAttribute('role','alert');body.append(error);}return;}if(!machineCurrent(epoch))return;
 const launchable=['blender','comfy','excalidraw','open-design'],installable=[...launchable,'rembg','realesrgan','remotion','hyperframes'];
 for(const item of items){
  const action=launchable.includes(item.id)&&item.installed?'Ouvrir':installable.includes(item.id)&&!item.installed?'Installer':null;
  const rec=machineReport?.recommendations.find(r=>r.id===item.id);
  const line=row(item.name,(item.installed?'Disponible. ':'Absent. ')+item.detail+(rec?'\n'+rec.detail:''),action,async()=>{
   const trigger=line.querySelector('.tool-action');if(trigger)trigger.disabled=true;
   try{await api.call(action==='Ouvrir'?'launch':'install',{id:item.id});if(action==='Ouvrir')message(item.name+' ouvert');}finally{if(trigger?.isConnected)trigger.disabled=false;}
  },UI.toolIcon(item.id));
  body.append(line);
 }
 const foot=el('div','modal-footer');foot.append(button('Vérifier les outils',async()=>{
  const area=modal('Disponibilité'),current=modalEpoch,loading=el('p','machine-loading','Vérification…');loading.setAttribute('role','status');area.append(loading);
  let checks;try{checks=await api.call('doctor');}catch(e){if(machineCurrent(current)){const error=el('p','',e.message||'Vérification indisponible');error.setAttribute('role','alert');area.replaceChildren(error);}return;}if(!machineCurrent(current))return;area.replaceChildren();for(const item of checks){const line=row(item.name,JSON.stringify(item.checks||{},null,2),null,null,UI.toolIcon(item.id));line.append(el('span','check-status',({ready:'Prêt',available:'Disponible',offline:'Arrêté',missing:'Absent',broken:'À réparer',guide:'Guide'})[item.state]||item.state));area.append(line);}
 },'secondary','check'));body.append(foot);
}
function setupHardwareUI(){void api.call('hardware-status').then(report=>{machineReport=report;}).catch(()=>{});}
