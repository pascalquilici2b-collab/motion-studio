'use strict';
// Run the loopback HTTP client outside Electron's main process. No prompt or
// account data on the command line, no model fallback and no deferred retries.
const {parentPort}=process;
if(parentPort){
 const {generate}=require('./local-assistant.cjs');
 parentPort.once('message',async({data})=>{
  try{parentPort.postMessage({result:await generate(data)});}
  catch(e){parentPort.postMessage({error:String(e.message||e).slice(0,1500),code:e.code});}
 });
}
function request({signal,...payload},spawn=()=>require('electron').utilityProcess.fork(__filename,[],{serviceName:'Motion Studio - IA locale',stdio:'ignore'})){
 return new Promise((resolve,reject)=>{
  const stopped=()=>Object.assign(Error('Génération locale annulée.'),{name:'AbortError'});
  if(signal.aborted)return reject(stopped());
  const child=spawn();
  let finished=false;
  function settle(error,result){
   if(finished)return;
   finished=true;
   signal.removeEventListener('abort',cancel);
   try{child.kill()}catch{}
   if(error)reject(error);else resolve(result);
  }
  const cancel=()=>settle(stopped());
  child.once('error',()=>settle(Error('Le processus de génération locale a rencontré une erreur. Relancez la préparation.')));
  child.once('exit',code=>settle(Error('La génération locale s’est arrêtée (code '+code+'). Le projet est conservé. Relancez la préparation.')));
  child.once('message',packet=>{
   if(packet?.error)return settle(Object.assign(Error(packet.error),{code:packet.code}));
   if(!packet?.result)return settle(Error('Réponse locale vide.'));
   settle(null,packet.result);
  });
  signal.addEventListener('abort',cancel,{once:true});
  if(signal.aborted)return cancel();
  try{child.postMessage(payload)}catch(e){settle(e)}
 });
}
module.exports={request};
