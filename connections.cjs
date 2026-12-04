'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const PROVIDERS=new Set(['claude','codex','local']);
const DEFAULT_LOCAL={engine:'ollama',url:'http://127.0.0.1:11434',model:''};
class Connections{
 constructor(root,{cloud,local,notify=()=>{},busy=()=>false,install=null}={}){
  this.file=path.join(root,'assistant-settings.json');this.cloud=cloud;this.local=local;this.notify=notify;this.externalBusy=busy;this.installProvider=install;this.installing=null;this.localSerial=0;
  this.settings={version:1,selected:'claude',local:{...DEFAULT_LOCAL}};this.localStatus={provider:'local',state:'unknown',models:[]};
  try{const saved=JSON.parse(fs.readFileSync(this.file,'utf8'));if(saved.version===1&&PROVIDERS.has(saved.selected))this.settings={version:1,selected:saved.selected,local:local.normalizeConfig(saved.local)};}catch{/* Unusable preferences never affect projects or account credentials. */}
 }
 snapshot(){const cloud=this.cloud.snapshot();return {selected:this.settings.selected,providers:{claude:cloud.claude,codex:cloud.codex,local:{...this.localStatus},...(this.installError?{[this.installError.provider]:{provider:this.installError.provider,state:'missing',error:this.installError.error}}:{}),...(this.installing?{[this.installing.provider]:{provider:this.installing.provider,state:'installing',progress:this.installing.progress,...(this.installing.stopping?{error:'Arrêt demandé. En attente de la fermeture du programme.'}:{})}}:{})},local:{...this.settings.local},busy:this.busy()};}
 busy(){return !!(this.externalBusy()||this.installing||this.cloud.busy);}
 emit(){const status=this.snapshot();try{this.notify({type:'accounts',status});}catch{}return status;}
 persist(next){const tmp=this.file+'.'+crypto.randomUUID()+'.tmp';try{fs.writeFileSync(tmp,JSON.stringify(next,null,2),{flag:'wx',mode:0o600});fs.renameSync(tmp,this.file);this.settings=next;}finally{try{fs.unlinkSync(tmp)}catch{}}}
 provider(id){if(!PROVIDERS.has(id))throw Error('Assistant inconnu.');return id;}
 editable(){if(this.busy())throw Error('Terminez ou annulez l’opération en cours avant de changer d’assistant.');}
 select(id){this.provider(id);this.editable();this.persist({...this.settings,selected:id});return this.emit();}
 async status(refresh=false){if(refresh)await Promise.allSettled([this.cloud.status('claude'),this.cloud.status('codex'),this.refreshLocal()]);return this.emit();}
 async checkLocal(config){const serial=++this.localSerial;let result;
  try{result=await this.local.probe(config);}catch(e){result={state:'error',models:[],error:e.message};}
  if(result.state==='connected'&&(!config.model||!result.models?.some(m=>m.id===config.model)))result={...result,state:'disconnected',...(config.model?{error:'Le modèle choisi est indisponible.'}:{})};
  if(serial===this.localSerial){this.localStatus={...result,provider:'local'};this.emit();}return result;
 }
 async refreshLocal(){await this.checkLocal({...this.settings.local});return this.snapshot();}
 async configureLocal(value){this.editable();const config=this.local.normalizeConfig(value);this.persist({...this.settings,local:config});this.localStatus={provider:'local',state:'unknown',models:[]};this.emit();return this.refreshLocal();}
 async login(id){this.provider(id);this.editable();this.installError=null;if(id==='local')return this.refreshLocal();await this.cloud.start(id);return this.emit();}
 async cancel(id){if(id!==undefined)this.provider(id);if(this.installing){this.installing.stopping=true;this.installing.controller.abort();this.emit();let timer;try{await Promise.race([this.installTask,new Promise(resolve=>{timer=setTimeout(resolve,6000);})]);}finally{clearTimeout(timer);}}await this.cloud.cancel();return this.emit();}
 async reopen(id){this.provider(id);if(id==='local')return false;await this.cloud.openLogin(id);return true;}
 async submitCode(id,code){this.provider(id);if(id==='local')throw Error('Aucun code requis.');await this.cloud.submitCode(id,code);return this.emit();}
 async install(id){this.provider(id);if(id==='local'||!this.installProvider)throw Error('Installation indisponible.');this.editable();this.installError=null;const controller=new AbortController();this.installing={provider:id,progress:null,controller};this.emit();
  // Return immediately; installation and sign-in remain visible in the menu.
  this.installTask=(async()=>{try{await this.installProvider(id,value=>{if(this.installing?.provider===id){this.installing.progress=value;this.emit();}},controller.signal);if(controller.signal.aborted)throw Error('Installation annulée.');await this.cloud.status(id);if(!controller.signal.aborted)await this.cloud.start(id);}catch(e){this.installError=controller.signal.aborted?null:{provider:id,error:String(e.message||e)};try{await this.cloud.status(id)}catch{}}finally{this.installing=null;this.emit();}})();return this.snapshot();
 }
 async ready(id=this.settings.selected){this.provider(id);if(this.installing||this.cloud.busy)throw Error('Terminez la connexion avant de créer.');
  if(id==='local'){const config={...this.settings.local},result=await this.checkLocal(config);if(result.state!=='connected'||!config.model)throw Error(result.error||'Choisissez un modèle local disponible, puis connectez-le.');return {provider:id,localConfig:config};}
  const status=await this.cloud.status(id);
  if(status.state!=='connected')throw Error(status.error||'Connectez votre compte '+(id==='claude'?'Claude':'ChatGPT')+' depuis le menu en haut.');
  if(/api.?key|console|bedrock|vertex|foundry|third_party|workload_identity/i.test(status.method||''))throw Error('Utilisez la connexion à votre compte '+(id==='claude'?'Claude':'ChatGPT')+' dans le menu en haut.');
  return {provider:id};
 }
 async close(){++this.localSerial;this.installing?.controller.abort();await this.cloud.close();}
}
module.exports={Connections,DEFAULT_LOCAL};
