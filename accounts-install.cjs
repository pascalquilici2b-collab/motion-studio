'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const {reader}=require('./install-progress.cjs');
const INSTALL_MS=15*60*1000,COOPERATIVE_MS=3000,KILL_MS=5000;
function installAssistant(resources,provider,onProgress,signal){
 if(!['claude','codex'].includes(provider))return Promise.reject(Error('Assistant inconnu.'));
 if(signal?.aborted)return Promise.reject(Error('Installation annulée.'));
 return new Promise((resolve,reject)=>{
  let child,log='',failure,closed=false,exited=false,settled=false,code,dir,cancelFile,timer,grace,killer;
  const hasPid=process=>Number.isSafeInteger(process?.pid)&&process.pid>0;
  const append=text=>{log=(log+String(text)).slice(-3000);};
  const measured=reader(value=>{try{onProgress(value.progress??null)}catch{}},append);
  const cleanup=()=>{
   clearTimeout(timer);clearTimeout(grace);clearTimeout(killer?.timer);signal?.removeEventListener('abort',cancel);
   // Only these two owned paths; never recursively delete an install directory.
   if(cancelFile)try{fs.unlinkSync(cancelFile)}catch{}
   if(dir)try{fs.rmdirSync(dir)}catch{}
  };
  const finish=()=>{
   if(settled||!closed||killer&&!killer.closed)return;
   settled=true;cleanup();measured.end();failure?reject(failure):code===0?resolve():reject(Error(log.trim()||'Installation interrompue.'));
  };
  const forceTree=()=>{
   // An exit event invalidates the PID even if inherited pipes postpone close.
   if(closed||exited||!hasPid(child)||killer)return;
   const record=killer={child:null,closed:false,timer:null};
   const done=()=>{record.closed=true;clearTimeout(record.timer);finish();};
   try{
    record.child=spawn(path.join(process.env.SystemRoot||'C:\\Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{shell:false,windowsHide:true,stdio:'ignore'});
    record.child.once('close',done);
    record.child.once('error',()=>{if(!hasPid(record.child))done();});
    record.timer=setTimeout(()=>{if(!record.closed)try{record.child.kill('SIGKILL')}catch{}},KILL_MS);record.timer.unref?.();
   }catch{done();}
  };
  const stop=error=>{
   if(failure||closed)return;failure=error;clearTimeout(timer);
   // Keep PowerShell alive long enough to stop its children and run its finally.
   try{fs.writeFileSync(cancelFile,'cancel\n',{flag:'wx',mode:0o600});}catch{/* Force the owned tree if cooperative signalling fails. */}
   grace=setTimeout(forceTree,COOPERATIVE_MS);grace.unref?.();
  };
  const cancel=()=>stop(Error('Installation annulée.'));
  try{
   dir=fs.mkdtempSync(path.join(os.tmpdir(),'motion-assistant-install-'));cancelFile=path.join(dir,'cancel');
   child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(resources,'install-assistant.ps1'),'-Provider',provider,'-ProgressEvents','-CancelFile',cancelFile],{shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']});
   timer=setTimeout(()=>stop(Error('Délai maximal d’installation dépassé.')),INSTALL_MS);timer.unref?.();
   child.stdout.on('data',data=>measured.write(data));child.stderr.on('data',append);
   child.stdout.on('error',stop);child.stderr.on('error',stop);
   child.once('exit',()=>{exited=true;clearTimeout(grace);});
   child.on('error',error=>{if(hasPid(child)&&!closed){stop(error);return;}failure=failure||error;closed=true;finish();});
   child.once('close',value=>{closed=true;code=value;clearTimeout(timer);clearTimeout(grace);finish();});
   signal?.addEventListener('abort',cancel,{once:true});if(signal?.aborted)cancel();
  }catch(e){if(hasPid(child)&&!closed)stop(e);else{failure=e;closed=true;finish();}}
 });
}
module.exports={installAssistant};
