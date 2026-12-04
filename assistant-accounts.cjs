'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawn:spawnProcess}=require('node:child_process'),{StringDecoder}=require('node:string_decoder');
const PROVIDERS=['claude','codex'],STATUS_MS=20000,LOGIN_MS=5*60*1000,MAX_OUTPUT=65536,MAX_LINE=8192;
const commands={claude:{status:['auth','status','--json'],login:['auth','login','--claudeai']},codex:{status:['login','status'],login:['login']}};
const messages={missing:'CLI absent. Installez cet assistant pour connecter votre compte.',spawn:'Impossible de démarrer le CLI.',timeout:'Le délai de connexion a expiré. Réessayez.',statusTimeout:'La vérification du compte a expiré.',output:'Le CLI a produit une réponse trop volumineuse.',cancelled:'Connexion annulée.',stop:'Le CLI ne confirme pas son arrêt. Attendez avant de réessayer.',login:'La connexion a échoué. Réessayez depuis votre navigateur.',status:'Impossible de vérifier le compte.',unknown:'Le statut renvoyé par le CLI n’est pas reconnu.',browser:'Impossible d’ouvrir le navigateur. Réessayez avec Ouvrir la connexion.',unconfirmed:'La connexion n’a pas été confirmée par le CLI.',input:'Impossible de transmettre le code au CLI.'};
function providerKey(provider){if(!PROVIDERS.includes(provider))throw Error('Fournisseur de compte invalide');return provider}
function stripAnsi(text){return text.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g,'').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'')}
function authorizationUrl(provider,candidate){
 if(typeof candidate!=='string'||candidate.length>MAX_LINE||/[\x00-\x20\x7f\\]/.test(candidate))return null;
 let url;try{url=new URL(candidate)}catch{return null}
 // Current Claude CLI uses claude.com/cai; older subscription CLIs use claude.ai.
 // Console/API authorization and arbitrary paths on these hosts are not allowed.
 const allowedEndpoint=provider==='claude'?(url.hostname==='claude.com'&&url.pathname==='/cai/oauth/authorize'||url.hostname==='claude.ai'&&url.pathname==='/oauth/authorize'):url.hostname==='auth.openai.com'&&url.pathname==='/oauth/authorize';
 if(url.protocol!=='https:'||!allowedEndpoint||url.port||url.username||url.password||url.hash)return null;
 const allowed=new Set(['response_type','client_id','redirect_uri','scope','code_challenge','code_challenge_method','state','code','originator','id_token_add_organizations','codex_cli_simplified_flow','prompt']);
 const seen=new Set();
 for(const [key,value] of url.searchParams){
  if(!allowed.has(key)||seen.has(key)||value.length>2048||/[\x00-\x1f\x7f@]/.test(value))return null;seen.add(key);
  if(key==='code'&&(provider!=='claude'||value!=='true'))return null;
  if(key==='response_type'&&value!=='code'||key==='code_challenge_method'&&value!=='S256')return null;
  if(['client_id','state','code_challenge','originator'].includes(key)&&! /^[a-zA-Z0-9_+\/=.-]{1,512}$/.test(value))return null;
  if(key==='scope'&&!/^[a-zA-Z0-9_:/. -]{1,1024}$/.test(value))return null;
  if(['id_token_add_organizations','codex_cli_simplified_flow'].includes(key)&&!['true','false'].includes(value))return null;
  if(key==='prompt'&&!['login','consent','select_account'].includes(value))return null;
  if(key==='redirect_uri'){
   let redirect;try{redirect=new URL(value)}catch{return null}
   if(redirect.username||redirect.password||redirect.hash||redirect.search)return null;
   const loopback=redirect.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(redirect.hostname)&&redirect.port&&['/callback','/auth/callback'].includes(redirect.pathname);
   const claudeCode=provider==='claude'&&redirect.protocol==='https:'&&!redirect.port&&['platform.claude.com','console.anthropic.com'].includes(redirect.hostname)&&redirect.pathname==='/oauth/code/callback';
   if(!loopback&&!claudeCode)return null;
  }
 }
 if(url.searchParams.get('response_type')!=='code'||!url.searchParams.get('client_id')||!url.searchParams.get('state')||!url.searchParams.get('code_challenge')||url.searchParams.get('code_challenge_method')!=='S256'||!url.searchParams.get('redirect_uri'))return null;
 return url.href;
}
function parseStatus(provider,result){
 if(result.issue)return {provider,state:result.issue==='missing'?'missing':'error',error:messages[result.issue]||messages.status};
 const text=stripAnsi(result.stdout+'\n'+result.stderr);
 if(provider==='claude'){
  let value;try{value=JSON.parse(stripAnsi(result.stdout).trim().replace(/^\uFEFF/,''))}catch{return {provider,state:result.code===0?'unknown':'error',error:result.code===0?messages.unknown:messages.status}}
  if(result.code===0&&value?.loggedIn===true){const known=['claude.ai','oauth_token','api_key','api_key_helper','third_party'];return {provider,state:'connected',...(known.includes(value.authMethod)?{method:value.authMethod}:{})}}
  if(result.code===1&&value?.loggedIn===false)return {provider,state:'disconnected'};
 }else{
  const methods=[[/^Logged in using ChatGPT(?:\s|$)/m,'chatgpt'],[/^Logged in using an API key(?:\s|$)/m,'api_key'],[/^Logged in using (?:a )?(?:ChatGPT )?access token(?:\s|$)/mi,'access_token'],[/^Logged in using workload identity(?:\s|$)/mi,'workload_identity']];
  if(result.code===0){const method=methods.find(([pattern])=>pattern.test(text))?.[1];return method?{provider,state:'connected',method}:{provider,state:'unknown',error:messages.unknown}}
  if(result.code===1&&/^Not logged in\.?\s*$/m.test(text))return {provider,state:'disconnected'};
 }
 return {provider,state:'error',error:messages.status};
}
class Accounts{
 constructor(root,{executable,openExternal,notify=()=>{},spawn=spawnProcess}={}){
  if(typeof executable!=='function')throw Error('Résolution du CLI requise');
  this.cwd=path.resolve(root,'assistant-accounts');this.executable=executable;this.openExternal=openExternal;this.notify=notify;this.spawn=spawn;
  this.states={claude:{provider:'claude',state:'unknown'},codex:{provider:'codex',state:'unknown'}};this.epochs={claude:0,codex:0};this.checks=new Map();this.children=new Set();this.active=null;this.closed=false;
 }
 get busy(){return this.active!==null}
 snapshot(){return {claude:{...this.states.claude},codex:{...this.states.codex}}}
 publish(provider,state){this.states[provider]={provider,...state};try{this.notify({type:'assistant-accounts',accounts:this.snapshot()})}catch{}return {...this.states[provider]}}
 ensureOpen(){if(this.closed)throw Error('La gestion des comptes est fermée')}
 async binary(provider){const file=await this.executable(provider);if(typeof file!=='string'||!path.isAbsolute(file)||process.platform==='win32'&&!/\.exe$/i.test(file))throw Error('CLI natif requis');return file}
 run(provider,binary,args,{login=false,onLine=()=>{}}={}){
  let resolve;const record={provider,login,child:null,closed:false,issue:null,stdout:'',stderr:'',size:0,decoders:{stdout:new StringDecoder('utf8'),stderr:new StringDecoder('utf8')},pending:{stdout:'',stderr:''},promise:new Promise(r=>resolve=r)};
  let settled=false,timeout,grace,hard;
  const finish=()=>{if(settled)return;settled=true;clearTimeout(timeout);clearTimeout(grace);clearTimeout(hard);const result={code:record.code,issue:record.issue,closed:record.closed,stdout:record.stdout,stderr:record.stderr};record.stdout='';record.stderr='';record.pending={stdout:'',stderr:''};resolve(result)};
  record.stop=issue=>{
   if(record.closed)return record.promise;
   if(record.stopping)return record.promise;
   record.stopping=true;record.issue=issue;
   try{record.child?.kill()}catch{}
   grace=setTimeout(()=>{if(!record.closed)try{record.child?.kill('SIGKILL')}catch{}},1000);
   hard=setTimeout(()=>{if(!record.closed){record.issue='stop';finish()}},4000);
   return record.promise;
  };
  const feed=(stream,chunk,final=false)=>{
   if(record.issue||record.closed)return;
   record.size+=chunk?.length||0;if(record.size>MAX_OUTPUT){record.stop('output');return}
   const value=final?record.decoders[stream].end():record.decoders[stream].write(chunk);
   if(!login){record[stream]+=value;return}
   record.pending[stream]+=value;
   const lines=record.pending[stream].split(/\r?\n/);record.pending[stream]=lines.pop();if(record.pending[stream].length>MAX_LINE||lines.some(line=>line.length>MAX_LINE)){record.stop('output');return}for(const line of lines)onLine(stripAnsi(line),true);
   if(final){onLine(stripAnsi(record.pending[stream]),true);record.pending[stream]=''}else onLine(stripAnsi(record.pending[stream]),false);
  };
  try{
   fs.mkdirSync(this.cwd,{recursive:true});
   record.child=this.spawn(binary,args,{cwd:this.cwd,env:{...process.env},shell:false,windowsHide:true,stdio:[login?'pipe':'ignore','pipe','pipe']});this.children.add(record);
   timeout=setTimeout(()=>record.stop(login?'timeout':'statusTimeout'),login?LOGIN_MS:STATUS_MS);
   record.child.stdout?.on('data',chunk=>feed('stdout',chunk));record.child.stderr?.on('data',chunk=>feed('stderr',chunk));
   record.child.stdin?.on('error',()=>record.stop('input'));
   record.child.once('error',error=>{record.issue=error.code==='ENOENT'?'missing':'spawn';if(!record.child.pid){record.closed=true;this.children.delete(record);finish()}else record.stop(record.issue)});
   record.child.once('close',code=>{
    if(!record.issue){feed('stdout',null,true);feed('stderr',null,true)}record.closed=true;record.code=code;this.children.delete(record);finish();
    if(this.active?.record===record&&this.active.unconfirmed){this.active=null;}
    if(this.checks.get(provider)?.record===record)this.checks.delete(provider);
   });
  }catch(error){record.closed=true;record.issue=error.code==='ENOENT'?'missing':'spawn';finish()}
  return record;
 }
 status(provider){
  providerKey(provider);this.ensureOpen();
  if(this.active?.provider===provider)return Promise.resolve({...this.states[provider]});
  if(this.checks.has(provider))return this.checks.get(provider).promise;
  const epoch=this.epochs[provider],check={record:null,promise:null};
  check.promise=(async()=>{
   let state;
   try{const binary=await this.binary(provider);if(this.closed||epoch!==this.epochs[provider])return {...this.states[provider]};check.record=this.run(provider,binary,commands[provider].status);state=parseStatus(provider,await check.record.promise)}catch{state={provider,state:'missing',error:messages.missing}}
   if(!this.closed&&epoch===this.epochs[provider]&&this.active?.provider!==provider)this.publish(provider,state);
   return {...this.states[provider]};
  })().finally(()=>{if(this.checks.get(provider)===check&&(!check.record||check.record.closed))this.checks.delete(provider)});
  this.checks.set(provider,check);return check.promise;
 }
 async start(provider){
  providerKey(provider);this.ensureOpen();if(this.active){if(this.active.provider===provider)return {...this.states[provider]};throw Error('Une connexion est déjà en cours')}
  const active={provider,epoch:++this.epochs[provider],record:null,verification:null,url:null,needsCode:false,cancelled:false,unconfirmed:false,task:null};this.active=active;
  this.publish(provider,{state:'connecting'});
  const check=this.checks.get(provider);if(check?.record){const stopped=await check.record.stop('cancelled');if(!stopped.closed){active.record=check.record;active.unconfirmed=true;return this.publish(provider,{state:'error',error:messages.stop})}}
  if(this.closed||active.cancelled){if(this.active===active)this.active=null;return {...this.states[provider]}}
  let binary;try{binary=await this.binary(provider)}catch{if(this.active===active){this.active=null;this.publish(provider,{state:'missing',error:messages.missing})}return {...this.states[provider]}}
  if(this.closed||active.cancelled){if(this.active===active)this.active=null;return {...this.states[provider]}}
  const onLine=(line,complete)=>{
   if(this.active!==active||active.cancelled)return;
   if(complete)for(const match of line.matchAll(/https:\/\/[^\s<>"']+/g)){
    const url=authorizationUrl(provider,match[0]);if(url&&!active.url){active.url=url;this.publish(provider,{state:'connecting',loginUrl:url,...(active.needsCode?{needsCode:true}:{})})}
   }
   if(provider==='claude'&&active.url&&/^(?:paste|enter)(?: the| your)? (?:authorization |authentication |oauth |login )?code(?: from (?:your|the) browser)?(?: here)?(?: if prompted)?\s*[:>]\s*$/i.test(line.trim())){
    active.needsCode=true;this.publish(provider,{state:'connecting',loginUrl:active.url,needsCode:true});
   }
   if(active.url&&!active.fallbackOpened&&/^(?:error: )?(?:failed to|unable to|could not) open (?:the )?browser/i.test(line.trim())){active.fallbackOpened=true;void this.openLogin(provider).catch(()=>{})}
  };
  active.record=this.run(provider,binary,commands[provider].login,{login:true,onLine});
  active.task=(async()=>{
   const result=await active.record.promise;
   if(this.active!==active)return;
   active.url=null;active.needsCode=false;
   if(!result.closed){active.unconfirmed=true;this.publish(provider,{state:'error',error:messages.stop});return}
   let state;
   if(active.cancelled||this.closed)state={state:'unknown',error:messages.cancelled};
   else if(result.issue||result.code!==0)state={state:result.issue==='missing'?'missing':'error',error:messages[result.issue]||messages.login};
   else{
    this.publish(provider,{state:'connecting'});
    active.verification=this.run(provider,binary,commands[provider].status);const checked=await active.verification.promise;
    if(!checked.closed){active.unconfirmed=true;active.record=active.verification;this.publish(provider,{state:'error',error:messages.stop});return}
    state=active.cancelled||this.closed?{state:'unknown',error:messages.cancelled}:parseStatus(provider,checked);
    if(state.state!=='connected'&&!state.error)state.error=messages.unconfirmed;
   }
   if(this.active===active){this.active=null;this.publish(provider,state)}
  })();
  return {...this.states[provider]};
 }
 async openLogin(provider){
  providerKey(provider);this.ensureOpen();const active=this.active;
  if(!active||active.provider!==provider||active.cancelled||!active.url||!authorizationUrl(provider,active.url))throw Error('Aucun lien de connexion actif');
  if(typeof this.openExternal!=='function')throw Error(messages.browser);
  if(active.opening)return active.opening;
  const url=active.url;
  active.opening=Promise.resolve().then(()=>this.openExternal(url)).then(()=>({...this.states[provider]}),()=>{if(this.active===active&&!active.cancelled)this.publish(provider,{state:'connecting',loginUrl:active.url,...(active.needsCode?{needsCode:true}:{}),error:messages.browser});throw Error(messages.browser)}).finally(()=>{active.opening=null});return active.opening;
 }
 async submitCode(provider,code){
  providerKey(provider);this.ensureOpen();const active=this.active;
  if(provider!=='claude'||active?.provider!==provider||active.cancelled||!active.needsCode||active.record?.closed)throw Error('Le CLI ne demande pas de code');
  if(typeof code!=='string'||code.length<6||code.length>4096||! /^[A-Za-z0-9._~+\/#=-]+$/.test(code))throw Error('Code de connexion invalide');
  active.needsCode=false;active.record.pending={stdout:'',stderr:''};this.publish(provider,{state:'connecting',...(active.url?{loginUrl:active.url}:{})});
  await new Promise((resolve,reject)=>{let done=false;const finish=error=>{if(done)return;done=true;clearTimeout(timer);error?reject(Error(messages.input)):resolve()};const timer=setTimeout(()=>{active.record.stop('input');finish(true)},3000);try{active.record.child.stdin.write(code+'\n',error=>finish(error))}catch{finish(true)}finally{code=null}});
  return {...this.states[provider]};
 }
 async cancel(){
  const active=this.active;if(!active)return this.snapshot();if(active.cancelPromise)return active.cancelPromise;
  active.cancelled=true;active.url=null;active.needsCode=false;this.epochs[active.provider]++;this.publish(active.provider,{state:'connecting'});
  active.cancelPromise=(async()=>{
   const record=active.verification||active.record;
   if(record)await record.stop('cancelled');
   if(active.task)await active.task;
   if(this.active===active&&!active.unconfirmed){this.active=null;this.publish(active.provider,{state:'unknown',error:messages.cancelled})}
   return this.snapshot();
  })();return active.cancelPromise;
 }
 async close(){
  this.closed=true;for(const provider of PROVIDERS)this.epochs[provider]++;
  const stops=[this.cancel(),...[...this.children].filter(record=>!record.login).map(record=>record.stop('cancelled'))];await Promise.all(stops);
  for(const provider of PROVIDERS){const state={...this.states[provider]};delete state.loginUrl;delete state.needsCode;this.states[provider]=state}
  return this.snapshot();
 }
}
module.exports={Accounts};
