'use strict';
// Machine data stays outside projects and archives. Probes never install or start services.
const os=require('node:os'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const GB=1024**3,MODES=['auto','cpu'];
const text=v=>typeof v==='string'?v.replace(/[\x00-\x1f]/g,' ').slice(0,200):'';
const bytes=v=>Number.isSafeInteger(v)&&v>0?v:null;
const finite=v=>Number.isFinite(v)&&v>=0?v:null;
function gpu(value={}) {
 const name=text(value.name)||'Carte graphique',known=['nvidia','amd','intel','microsoft'];
 const vendor=known.includes(value.vendor)?value.vendor:/nvidia/i.test(name)?'nvidia':/radeon|amd/i.test(name)?'amd':/intel/i.test(name)?'intel':/microsoft|basic|remote|swiftshader/i.test(name)?'microsoft':'unknown';
 // AdapterRAM is a 32-bit WMI field, not evidence of dedicated memory on modern cards.
 const memorySource=['torch','nvidia-smi','dxgi','registry-qword'].includes(value.memorySource)?value.memorySource:null;
 return {name,vendor,driverVersion:text(value.driverVersion),dedicatedMemoryBytes:memorySource?bytes(value.dedicatedMemoryBytes):null,memorySource};
}
function normalize(raw={},system={},graphics={},inventory=[],mode='auto') {
 raw=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{failed:true};
 const devices=(Array.isArray(raw.comfy?.devices)?raw.comfy.devices:[]).slice(0,16).map((d,i)=>({name:text(d.name),memoryBytes:bytes(d.memoryBytes),index:Number.isInteger(d.index)&&d.index>=0?d.index:i}));
 const backend=['cuda','rocm','xpu','cpu'].includes(raw.comfy?.backend)?raw.comfy.backend:'unknown';
 const comfyInstalled=inventory.some(x=>x.id==='comfy'&&x.installed);
 const timedOut=Array.isArray(raw.warnings)&&raw.warnings.includes('TORCH_TIMEOUT');
 const comfy={installed:comfyInstalled,checked:raw.comfy?.checked===true&&!timedOut,available:raw.comfy?.available===true,backend,devices};
 if(!comfyInstalled){comfy.available=false;comfy.backend='unknown';}
 if(!comfy.checked||!devices.length&&backend!=='cpu')comfy.available=false;
 const gpus=(Array.isArray(raw.gpus)?raw.gpus:[]).slice(0,16).map(gpu);
 for(const d of devices){const found=gpus.find(g=>g.name.toLowerCase()===d.name.toLowerCase());if(found&&d.memoryBytes){found.dedicatedMemoryBytes=d.memoryBytes;found.memorySource='torch';}}
 const feature=graphics.webgl2||graphics.webgl||'unknown';
 const webgl=/^enabled/.test(feature)?'hardware':/software/.test(feature)?'software':/disabled|unavailable/.test(feature)?'unavailable':'unknown';
 const memory={totalBytes:bytes(system.memory?.totalBytes),freeBytes:finite(system.memory?.freeBytes)};
 const storage={totalBytes:bytes(system.storage?.totalBytes),freeBytes:finite(system.storage?.freeBytes)};
 const effective=mode==='cpu'?'cpu':comfy.available?comfy.backend:'unknown';
 const accelerated=mode!=='cpu'&&comfy.available&&['cuda','rocm','xpu'].includes(backend);
 const vram=accelerated?Math.max(0,...devices.map(x=>x.memoryBytes||0)):0;
 const warnings=[];
 if((system.platform||process.platform)!=='win32'||(system.arch||process.arch)!=='x64')warnings.push({id:'platform',text:'Cette distribution et ses installateurs sont prévus pour Windows x64.'});
 if(memory.totalBytes!==null&&memory.totalBytes<8*GB)warnings.push({id:'memory',text:'Mémoire limitée : privilégier les scènes courtes et un aperçu 720p.'});
 if(memory.freeBytes!==null&&memory.freeBytes<2*GB)warnings.push({id:'memory-free',text:'Peu de mémoire libre. Fermer des applications avant un rendu lourd.'});
 if(storage.freeBytes!==null&&storage.freeBytes<5*GB)warnings.push({id:'storage',text:'Moins de 5 Go libres dans le stockage du studio.'});
 if(raw.failed||Array.isArray(raw.warnings)&&raw.warnings.includes('GPU_METADATA_UNAVAILABLE'))warnings.push({id:'probe',text:'Détection graphique incomplète. Les capacités non vérifiées restent inconnues.'});
 if(timedOut)warnings.push({id:'probe-timeout',text:'Le moteur de calcul a dépassé le délai du diagnostic. Sa disponibilité reste inconnue ; réessayer après les opérations en cours.'});
 if(Array.isArray(raw.warnings)&&raw.warnings.some(x=>['GPU_UNAVAILABLE','GPU_DEVICE_FAILED','GPU_RUNTIME_FAILED'].includes(x)))warnings.push({id:'gpu-runtime',text:'Un calcul graphique n’a pas abouti. Seuls les périphériques vérifiés sont proposés ; le CPU reste disponible si son essai réussit.'});
 if(comfyInstalled&&comfy.checked&&!comfy.available)warnings.push({id:'comfy',text:'Le moteur ComfyUI n’a pas réussi son essai de calcul. Vérifier son installation.'});
 const present=id=>inventory.some(x=>x.id===id&&x.installed);
 const recommendation=(id,label,state,detail)=>({id,label,state,detail});
 const recommendations=[
  recommendation('native','Montage et animation', 'ready','Moteur intégré ; encodage CPU. La 3D du navigateur dépend de WebGL.'),
  recommendation('blender','Blender',present('blender')?'available':'missing','Rendu CPU possible. Les moteurs Cycles GPU se vérifient dans Blender ; CUDA ComfyUI ne les valide pas.'),
  recommendation('comfy','ComfyUI',!comfyInstalled?'missing':!comfy.checked?'unknown':!comfy.available?'broken':accelerated?'ready':'limited',!comfyInstalled?'Installation adaptée au matériel. Un modèle reste nécessaire.':!comfy.checked?'Essai du moteur en attente.':!comfy.available?'Calcul non validé ; relancer le diagnostic.':accelerated?`${backend.toUpperCase()} vérifié ; ${vram?Math.round(vram/GB)+' Go de mémoire vidéo':'mémoire vidéo inconnue'}. Le modèle et le workflow restent à vérifier.`:'Calcul CPU ; génération potentiellement très lente. Un modèle reste nécessaire.'),
  recommendation('rembg','Détourage',present('rembg')?'available':'missing','Moteur CPU ONNX ; aucune carte dédiée nécessaire.'),
  recommendation('realesrgan','Agrandissement',!present('realesrgan')?'missing':gpus.some(g=>g.vendor!=='microsoft')?'unknown':'limited','Nécessite Vulkan et un essai d’image réussi. Le nom de la carte ne suffit pas.'),
  ...['remotion','hyperframes','excalidraw','open-design'].map(id=>recommendation(id,({remotion:'Remotion',hyperframes:'HyperFrames',excalidraw:'Excalidraw','open-design':'Open Design'})[id],present(id)?'available':'missing','Disponibilité du programme ; le compte, les dépendances et le service se vérifient séparément.'))
 ];
 return {version:1,checkedAt:new Date().toISOString(),platform:text(system.platform)||process.platform,arch:text(system.arch)||process.arch,
  supported:(system.platform||process.platform)==='win32'&&(system.arch||process.arch)==='x64',cpu:{name:text(system.cpu?.name),logicalCores:Math.max(1,Math.min(1024,Number(system.cpu?.logicalCores)||1))},memory,storage,gpus,
  graphics:{webgl,feature:text(feature)},comfy,settings:{comfyMode:MODES.includes(mode)?mode:'auto'},
  profile:{comfyBackend:effective,accelerated,lowVram:accelerated&&vram>0&&vram<8*GB,previewResolution:memory.totalBytes&&memory.totalBytes<16*GB||webgl==='software'?720:1080,renderConcurrency:1},recommendations,warnings};
}
function systemInfo(root) {
 let storage={};try{const s=fs.statfsSync(root);storage={totalBytes:s.blocks*s.bsize,freeBytes:s.bavail*s.bsize};}catch{}
 const processors=os.cpus();return {platform:process.platform,arch:process.arch,cpu:{name:processors[0]?.model||'',logicalCores:processors.length||1},memory:{totalBytes:os.totalmem(),freeBytes:os.freemem()},storage};
}
function nativeProbe(resources,python,timeoutMs=120000) {
 if(process.platform!=='win32')return Promise.resolve({failed:true});
 const script=path.join(resources,'hardware-probe.ps1');
 if(!fs.existsSync(script))return Promise.resolve({failed:true});
 return new Promise(resolve=>{
  const executable=path.join(process.env.SystemRoot||'C:/Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  cp.execFile(executable,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,...(python&&fs.existsSync(python)?['-ComfyPython',python,'-Runtime']:[])],{windowsHide:true,shell:false,timeout:timeoutMs,maxBuffer:131072,encoding:'utf8'},(error,stdout)=>{
   if(error)return resolve({failed:true});try{const raw=JSON.parse(stdout.replace(/^\uFEFF/,'').trim());resolve(raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{failed:true});}catch{resolve({failed:true});}
  });
 });
}
function route(plan,brief,report) {
 const result={...plan,required:[...plan.required],optional:[...plan.optional]};
 if(!report)return result;
 const q=String(brief||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 const explicit=term=>new RegExp('\\b'+term+'\\b').test(q)&&!new RegExp('(?:sans|pas de|ni)\\s+'+term+'\\b').test(q);
 const requested=['comfyui','blender','remotion','hyperframes'].find(explicit);
 let engine=requested==='comfyui'?'comfy':requested||'native';
 if(!requested&&result.required.includes('blender')){
  if(report.recommendations.find(x=>x.id==='blender')?.state==='available')engine='blender';
  else{result.required=result.required.filter(x=>x!=='blender');result.required.push('motion-playbook');result.optional.push('blender');}
 }
 if(!requested)for(const id of ['remotion','hyperframes']){
  if(result.required.includes(id)&&report.recommendations.find(x=>x.id===id)?.state==='missing'){
   result.required=result.required.filter(x=>x!==id);result.required.push('motion-playbook');result.optional.push(id);
  }
 }
 result.required=[...new Set(result.required)];result.optional=[...new Set(result.optional)].filter(id=>!result.required.includes(id));
 const recommendation=report.recommendations.find(x=>x.id===engine);
 result.execution={engine,state:recommendation?.state||'unknown',backend:engine==='comfy'?report.profile.comfyBackend:engine==='blender'?'cpu-or-verified-cycles':'browser-and-cpu',detail:recommendation?.detail||'',previewResolution:report.profile.previewResolution};
 return result;
}
function context(report,brief='',plan={required:[],optional:[]}) {
 if(!report)return {status:'unknown',instruction:'Matériel non vérifié. Utiliser le moteur intégré, sans supposer de GPU ni installer de modèle.'};
 return {platform:report.platform,arch:report.arch,cpu:report.cpu,memory:report.memory,storage:report.storage,gpus:report.gpus,graphics:report.graphics,
  profile:report.profile,execution:route(plan,brief,report).execution,tools:report.recommendations,warnings:report.warnings,
  rules:['Respecter les compétences et moteurs demandés, y compris les choix manuels.','La présence d’une carte ne prouve ni CUDA, ni Vulkan, ni Cycles.','Aucun modèle ComfyUI ni compte IA n’est fourni par ce diagnostic.','Le mode CPU concerne ComfyUI ; les autres moteurs gardent leur fonctionnement.','Claude et Codex utilisent les comptes connectés, indépendamment du GPU local.','Les dimensions finales du projet restent celles demandées. Adapter la complexité, pas la livraison.']};
}
class Hardware {
 constructor(root,resources,{graphics=()=>({}),inventory=()=>require('./toolbox.cjs').list(resources),probe=nativeProbe,system=()=>systemInfo(root),ttlMs=300000}={}){
  Object.assign(this,{root,resources,graphics,inventory,probe,system,ttlMs});this.file=path.join(root,'hardware-settings.json');this.mode='auto';
  try{const saved=JSON.parse(fs.readFileSync(this.file,'utf8'));if(MODES.includes(saved.comfyMode))this.mode=saved.comfyMode;}catch{}
  this.raw={};this.checked=0;this.pending=null;this.report=null;
 }
 peek(){return this.report;}
 async scan(force=false){
  if(this.pending)return this.pending;
  if(!force&&this.checked&&this.report&&Date.now()-this.checked<this.ttlMs)return this.report;
  this.pending=(async()=>{let raw;try{const paths=require('./toolbox.cjs').paths(this.resources);raw=await this.probe(this.resources,paths.comfyPython);}catch{raw={failed:true};}this.raw=raw;this.checked=Date.now();return this.rebuild();})();
  try{return await this.pending;}finally{this.pending=null;}
 }
 rebuild(){this.report=normalize(this.raw,this.system(),this.graphics(),this.inventory(),this.mode);this.report.checkedAt=this.checked?new Date(this.checked).toISOString():null;return this.report;}
 setMode(mode){
  if(!MODES.includes(mode))throw Error('Mode de calcul invalide');
  fs.mkdirSync(this.root,{recursive:true});const tmp=this.file+'.tmp';fs.writeFileSync(tmp,JSON.stringify({comfyMode:mode}));fs.renameSync(tmp,this.file);this.mode=mode;
  return this.rebuild();
 }
}
module.exports={Hardware,normalize,route,context,systemInfo,nativeProbe};
