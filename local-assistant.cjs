'use strict';
// Native HTTP only: no SDK, proxy, model download, credentials, tool or code execution.
// Protocols: docs.ollama.com/api/{tags,chat}; lmstudio.ai/docs/developer/openai-compat/{models,structured-output}.
const http=require('node:http');
const MAX_BYTES=10*1024*1024,PROBE_MS=10000,GENERATE_MS=10*60*1000;
// Byte budgets are explicit safeguards, not an assertion about a model's tokenizer.
const MAX_CONTEXT_BYTES=96*1024,MAX_PROMPT_BYTES=128*1024;
function contextBudget(system,schema){
 return Math.min(MAX_CONTEXT_BYTES,MAX_PROMPT_BYTES-Buffer.byteLength(system)-Buffer.byteLength(JSON.stringify(schema)));
}
const DEFAULTS={ollama:'http://127.0.0.1:11434',lmstudio:'http://127.0.0.1:1234'};
const object=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const problem=(code,message)=>Object.assign(new Error(message),{code});
const abortError=()=>Object.assign(problem('ABORT_ERR','Génération locale annulée.'),{name:'AbortError'});
function aborted(signal){if(signal?.aborted)throw abortError()}
function normalizeConfig(value){
 if(!object(value)||!Object.hasOwn(DEFAULTS,value.engine)||Object.keys(value).some(k=>!['engine','url','model'].includes(k)))throw problem('LOCAL_CONFIG','Configuration du moteur local invalide.');
 const url=value.url===undefined||value.url===''?DEFAULTS[value.engine]:value.url;
 // Validate spelling before URL parsing: WHATWG otherwise accepts integer/hex IPs,
 // abbreviated IPv4, credentials and normalized dot paths.
 const match=typeof url==='string'&&/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::([1-9][0-9]{0,4}))?\/?$/i.exec(url);
 if(!match||match[2]&&Number(match[2])>65535)throw problem('LOCAL_CONFIG','Utilisez une origine HTTP locale : localhost, 127.0.0.1 ou [::1], sans chemin ni identifiants.');
 if(value.model!==undefined&&typeof value.model!=='string')throw problem('LOCAL_CONFIG','Identifiant de modèle invalide.');
 const model=(value.model||'').trim();
 if(model.length>512||/[\x00-\x1f\x7f]/.test(value.model||''))throw problem('LOCAL_CONFIG','Identifiant de modèle invalide.');
 return {engine:value.engine,url:new URL(url).origin,model};
}
function stringify(value,label){
 let result;try{result=JSON.stringify(value)}catch{throw problem('LOCAL_INPUT',label+' doit être sérialisable en JSON.');}
 if(typeof result!=='string'||Buffer.byteLength(result)>MAX_BYTES)throw problem('LOCAL_LIMIT',label+' dépasse la limite de 10 Mio.');
 return result;
}
function parse(text,label){
 let value;try{value=JSON.parse(text,(_k,v)=>{if(typeof v==='number'&&!Number.isFinite(v))throw Error();return v})}catch{throw problem('LOCAL_JSON',label+' ne contient pas un JSON valide.');}
 if(!object(value))throw problem('LOCAL_JSON',label+' doit contenir un objet JSON.');return value;
}
const detail=value=>(typeof value==='string'?value:object(value)&&typeof value.message==='string'?value.message:'').replace(/[\x00-\x1f\x7f]/g,' ').slice(0,600);
function request(config,path,{body,signal,timeout=PROBE_MS}={}){
 aborted(signal);const endpoint=new URL(config.url),payload=body===undefined?undefined:Buffer.from(stringify(body,'La requête'));
 // Pin localhost without DNS resolution; never inherit a global/custom proxy agent.
 const hostname=endpoint.hostname==='[::1]'?'::1':'127.0.0.1';
 return new Promise((resolve,reject)=>{
  // Keep the response socket alive until it has drained, then destroy this private
  // agent. Connection: close can truncate large chunked loopback replies on Windows.
  let req,res,timer,settled=false;const agent=new http.Agent({keepAlive:true});
  const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);if(error){res?.destroy();req?.destroy();}agent.destroy();error?reject(error):resolve(value)};
  const cancel=()=>finish(abortError());
  timer=setTimeout(()=>finish(problem('LOCAL_TIMEOUT','Le serveur local a dépassé le délai autorisé.')),timeout);
  signal?.addEventListener('abort',cancel,{once:true});
  try{
   req=http.request({protocol:'http:',hostname,port:endpoint.port||80,path,method:payload?'POST':'GET',agent,maxHeaderSize:16384,
    headers:{Accept:'application/json','Accept-Encoding':'identity',...(payload?{'Content-Type':'application/json','Content-Length':payload.length}:{})}},response=>{
    res=response;
    if(settled){res.destroy();return;}
    const status=res.statusCode||0;
    if(status>=300&&status<400){finish(problem('LOCAL_REDIRECT','Redirection du serveur local refusée.'));return;}
    if(res.headers['content-encoding']&&res.headers['content-encoding']!=='identity'){finish(problem('LOCAL_RESPONSE','Réponse compressée du serveur local refusée.'));return;}
    if(Number(res.headers['content-length'])>MAX_BYTES){finish(problem('LOCAL_LIMIT','La réponse locale dépasse la limite de 10 Mio.'));return;}
    let bytes=0;const chunks=[];
    res.on('data',chunk=>{if(settled)return;bytes+=chunk.length;if(bytes>MAX_BYTES){finish(problem('LOCAL_LIMIT','La réponse locale dépasse la limite de 10 Mio.'));return;}chunks.push(chunk)});
    res.on('error',()=>finish(problem('LOCAL_CONNECTION','Connexion au serveur local interrompue.')));
    res.on('aborted',()=>finish(problem('LOCAL_CONNECTION','Réponse locale interrompue avant sa fin.')));
    res.on('end',()=>{
     if(settled)return;
     let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,bytes));}catch{finish(problem('LOCAL_JSON','Encodage de la réponse locale invalide.'));return;}
     if(status<200||status>=300){let message='';try{const data=JSON.parse(text);message=detail(data.error||data.message)}catch{}
      finish(problem('LOCAL_HTTP',`Le serveur local a refusé la requête (HTTP ${status}).${message?' '+message:''}`));return;}
     try{const data=parse(text,'La réponse du serveur');if(data.error)throw problem('LOCAL_RESPONSE',detail(data.error)||'Le serveur local a signalé une erreur.');finish(null,data)}catch(e){finish(e)}
    });
   });
   req.on('error',()=>finish(signal?.aborted?abortError():problem('LOCAL_CONNECTION','Serveur local inaccessible ou connexion interrompue.')));
   if(signal?.aborted){cancel();return;}
   req.end(payload);
  }catch(e){finish(e)}
 });
}
function remote(item,id){
 return !!(item.remote_host||item.remote_model||item.remoteHost||item.remoteModel||item.type==='remote'||item.type==='cloud')||/(?:[-:]cloud)(?::[^/]*)?$/i.test(id);
}
async function models(config,signal){
 const data=await request(config,config.engine==='ollama'?'/api/tags':'/v1/models',{signal});
 const list=config.engine==='ollama'?data.models:data.data;
 if(!Array.isArray(list))throw problem('LOCAL_RESPONSE','Le serveur n’a pas renvoyé une liste de modèles exploitable.');
 const result=new Map();
 for(const item of list){
  const id=config.engine==='ollama'?(item?.name||item?.model):item?.id;
  if(!object(item)||typeof id!=='string'||!id.trim()||id!==id.trim()||id.length>512||/[\x00-\x1f\x7f]/.test(id))throw problem('LOCAL_RESPONSE','La liste locale contient un identifiant de modèle invalide.');
  if(remote(item,id))continue;
  result.set(id,{id,label:id});
 }
 return [...result.values()];
}
async function probe(config,{signal}={}){
 aborted(signal);
 try{return {state:'connected',models:await models(normalizeConfig(config),signal)}}
 catch(e){if(signal?.aborted||e.code==='ABORT_ERR')throw abortError();return {state:['LOCAL_CONNECTION','LOCAL_TIMEOUT'].includes(e.code)?'disconnected':'error',models:[],error:e.message};}
}
async function generate({config,system,context,schema,signal}={}){
 aborted(signal);config=normalizeConfig(config);
 if(!config.model)throw problem('LOCAL_MODEL','Choisissez un modèle local avant de lancer la génération.');
 if(typeof system!=='string'||!system.trim())throw problem('LOCAL_INPUT','Les instructions du modèle local sont absentes.');
 if(!object(schema)||schema.type!=='object')throw problem('LOCAL_INPUT','Un schéma JSON de type objet est requis.');
 const schemaText=stringify(schema,'Le schéma'),schemaCopy=parse(schemaText,'Le schéma');
 const contextText=typeof context==='string'?context:stringify(context,'Le contexte');
 if(Buffer.byteLength(contextText)>MAX_CONTEXT_BYTES)throw problem('LOCAL_CONTEXT','Le contexte JSON dépasse 96 Kio. Réduisez les extraits ou les compétences sélectionnés.');
 if(Buffer.byteLength(system)+Buffer.byteLength(contextText)+Buffer.byteLength(schemaText)>MAX_PROMPT_BYTES)throw problem('LOCAL_CONTEXT','Instructions, contexte et schéma dépassent ensemble 128 Kio. Réduisez le contexte local.');
 parse(contextText,'Le contexte');
 const messages=[{role:'system',content:system},{role:'user',content:contextText}];
 const body=config.engine==='ollama'?{model:config.model,messages,format:schemaCopy,stream:false,options:{num_ctx:32768}}:{model:config.model,messages,response_format:{type:'json_schema',json_schema:{name:'motion_studio_response',strict:true,schema:schemaCopy}},stream:false};
 // Bound the wait for structured storyboards on local Qwen models. Other
 // providers, models and free-form creation keep their own generation defaults.
 if(config.engine==='ollama'&&/^qwen3(?:\.5)?(:|$)/i.test(config.model)&&schemaCopy.properties?.reformulation){
  body.think=false;
 }
 stringify(body,'La requête'); // Fail before even probing if the complete request is oversized.
 const controller=new AbortController();let timedOut=false;
 const cancel=()=>controller.abort(),timer=setTimeout(()=>{timedOut=true;controller.abort()},GENERATE_MS);
 signal?.addEventListener('abort',cancel,{once:true});
 try{
  if(signal?.aborted)cancel();aborted(controller.signal);
  const available=await models(config,controller.signal);aborted(controller.signal);
  if(!available.some(x=>x.id===config.model))throw problem('LOCAL_MODEL','Le modèle choisi est absent de la liste des modèles locaux disponibles.');
  const data=await request(config,config.engine==='ollama'?'/api/chat':'/v1/chat/completions',{body,signal:controller.signal,timeout:GENERATE_MS});
  aborted(controller.signal);
  let message;
  if(config.engine==='ollama'){
   if(data.done!==true||data.done_reason!==undefined&&data.done_reason!=='stop')throw problem('LOCAL_INCOMPLETE','La génération locale est incomplète ou interrompue.');
   message=data.message;
  }else{
   if(!Array.isArray(data.choices)||data.choices.length!==1)throw problem('LOCAL_RESPONSE','Réponse locale ambiguë ou sans proposition.');
   const choice=data.choices[0];message=choice?.message;
   if(message?.refusal)throw problem('LOCAL_REFUSAL','Le modèle local a refusé la demande. '+detail(message.refusal));
   if(choice?.finish_reason!=='stop')throw problem('LOCAL_INCOMPLETE','La génération locale est incomplète, refusée ou interrompue.');
  }
  if(message?.refusal)throw problem('LOCAL_REFUSAL','Le modèle local a refusé la demande. '+detail(message.refusal));
  if(message?.tool_calls?.length||message?.function_call)throw problem('LOCAL_TOOLS','Le modèle a demandé un outil ; aucun outil n’est exécuté par ce client.');
  if(!object(message)||message.role!=='assistant'||typeof message.content!=='string')throw problem('LOCAL_RESPONSE','Le modèle local n’a pas renvoyé de contenu JSON exploitable.');
  // No Markdown stripping, JSON repair, fallback model or silent schema downgrade.
  // The parent accept pipeline validates the returned object's application schema.
  return parse(message.content,'La sortie du modèle');
 }catch(e){if(timedOut&&!signal?.aborted)throw problem('LOCAL_TIMEOUT','La génération locale a dépassé dix minutes.');if(signal?.aborted)throw abortError();throw e;}
 finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel)}
}
module.exports={normalizeConfig,probe,generate,contextBudget};
