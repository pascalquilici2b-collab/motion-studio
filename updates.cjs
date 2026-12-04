'use strict';
function compare(a,b){const x=a.split('.').map(BigInt),y=b.split('.').map(BigInt);for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i]?1:-1;return 0;}

// The feed is packaged by electron-builder. No renderer-supplied URL or installer path.
function configure(engine){
 engine.autoDownload=false;engine.autoInstallOnAppQuit=false;
 engine.allowDowngrade=false;engine.allowPrerelease=false;
 engine.disableDifferentialDownload=true;engine.disableWebInstaller=true;
 engine.logger=null;
 return engine;
}
function createElectronUpdater(){return configure(require('electron-updater').autoUpdater)}
function stable(version){return typeof version==='string'&&version.length<=64&&/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)}
function friendly(error){
 const text=String(error?.message||error||'');
 if(/sha512|checksum|signature|digest/i.test(text))return 'Le fichier reçu n’a pas pu être vérifié. Réessayez le téléchargement.';
 if(/404|ENOENT|no published|no latest/i.test(text))return 'La mise à jour n’est pas encore disponible. Réessayez plus tard.';
 return 'Connexion ou mise à jour indisponible. Réessayez plus tard.';
}
class Updates {
 constructor({engine=null,currentVersion,enabled=true,notify=()=>{},busy=()=>false,beforeInstall=()=>{},installFailed=()=>{},clock=()=>new Date().toISOString(),schedule=setTimeout,unschedule=clearTimeout}={}){
  Object.assign(this,{engine,currentVersion,enabled,notify,busy,beforeInstall,installFailed,clock,schedule,unschedule});
  this.value={state:enabled?'idle':'unsupported',currentVersion,version:null,progress:0,error:null,checkedAt:null};
  this.pending=null;this.token=null;this.cancelled=false;this.isInstalling=false;this.timer=null;this.started=false;
  if(engine){configure(engine);engine.on('error',error=>{
   if(this.isInstalling){this.isInstalling=false;this.installFailed();this.set({state:'error',error:friendly(error)});}
   // check/download promises own their errors; this listener prevents unhandled events.
  });engine.on('download-progress',progress=>{if(this.value.state==='downloading'&&!this.cancelled)this.set({progress:Math.min(99,Math.max(0,Number(progress.percent)||0))});});}
 }
 status(){return {...this.value}}
 set(patch){Object.assign(this.value,patch);try{this.notify(this.status())}catch{}return this.status()}
 available(){if(!this.enabled||!this.engine)throw Error('Mises à jour disponibles dans l’application Windows installée.');}
 async check(){
  this.available();if(this.isInstalling)throw Error('Installation en cours.');
  if(this.pending)return this.pending;
  if(this.value.state==='ready')return this.status();
  this.set({state:'checking',error:null,progress:0});
  this.pending=Promise.resolve().then(async()=>{try{
   const result=await this.engine.checkForUpdates();const info=result?.updateInfo;
   if(!info||!stable(info.version))throw Error('Invalid update metadata');
   const newer=compare(info.version,this.currentVersion)>0;
   return this.set({state:newer?'available':'up-to-date',version:newer?info.version:null,checkedAt:this.clock(),error:null});
  }catch(error){return this.set({state:'error',version:null,error:friendly(error)});}finally{this.pending=null;}});
  return this.pending;
 }
 async download(){
  this.available();if(this.isInstalling)throw Error('Installation en cours.');
  if(this.value.state==='downloading'&&this.pending)return this.pending;
  if(this.pending)throw Error('Vérification en cours.');
  if(this.value.state==='ready')return this.status();
  if(!this.value.version||!['available','error'].includes(this.value.state))throw Error('Vérifiez les mises à jour avant de télécharger.');
  const {CancellationToken}=require('builder-util-runtime');this.token=new CancellationToken();this.cancelled=false;
  this.set({state:'downloading',progress:0,error:null});
  this.pending=Promise.resolve().then(async()=>{try{
   const files=await this.engine.downloadUpdate(this.token);
   if(this.cancelled)return this.set({state:'available',progress:0,error:null});
   if(!Array.isArray(files)||files.length===0)throw Error('No verified installer');
   return this.set({state:'ready',progress:100,error:null});
  }catch(error){return this.set({state:this.cancelled?'available':'error',progress:0,error:this.cancelled?null:friendly(error)});}
  finally{this.pending=null;this.token=null;}});
  return this.pending;
 }
 cancel(){if(this.value.state==='downloading'){this.cancelled=true;this.token?.cancel();}return this.status()}
 install(){
  this.available();if(this.isInstalling)throw Error('Installation déjà en cours.');
  if(this.pending||this.value.state!=='ready')throw Error('Téléchargez la mise à jour avant de l’installer.');
  if(this.busy())throw Error('Attendez la fin des opérations avant de mettre à jour.');
  this.isInstalling=true;this.set({state:'installing',error:null});
  try{this.beforeInstall();this.engine.quitAndInstall(false,true);}
  catch(error){this.isInstalling=false;this.installFailed();this.set({state:'error',error:friendly(error)});throw Error(this.value.error);}
  return this.status();
 }
 start(){
  if(this.started||!this.enabled)return;this.started=true;
  const tick=async()=>{this.timer=null;if(!this.started)return;try{if(!this.pending&&!this.isInstalling&&this.value.state!=='ready')await this.check();}catch{}if(this.started){this.timer=this.schedule(tick,4*60*60*1000);this.timer?.unref?.();}};
  this.timer=this.schedule(tick,15000);this.timer?.unref?.();
 }
 stop(){this.started=false;if(this.timer!==null)this.unschedule(this.timer);this.timer=null;this.cancel();}
}
module.exports={Updates,configure,createElectronUpdater,stable,friendly};
