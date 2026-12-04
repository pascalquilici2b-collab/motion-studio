'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {EventEmitter}=require('node:events'),{StringDecoder}=require('node:string_decoder');
const source=fs.readFileSync(path.join(__dirname,'../assistant-accounts.cjs'),'utf8'),clone=x=>JSON.parse(JSON.stringify(x));
const tick=async()=>{for(let i=0;i<16;i++)await Promise.resolve()};
function authorization(provider='claude',origin){const u=new URL(origin||(provider==='claude'?'https://claude.com/cai/oauth/authorize':'https://auth.openai.com/oauth/authorize'));for(const [k,v] of Object.entries({response_type:'code',client_id:'official-public-client',redirect_uri:'http://localhost:1455/'+(provider==='claude'?'callback':'auth/callback'),scope:'openid profile email',code_challenge:'a'.repeat(43),code_challenge_method:'S256',state:'b'.repeat(32)}))u.searchParams.set(k,v);if(provider==='claude')u.searchParams.set('code','true');return u.href}
function harness(options={}){
 const calls=[],children=[],events=[],opened=[],directories=[],timers=new Map();let now=0,id=0;
 const root=path.resolve('C:/accounts-fixture'),env={USERPROFILE:path.resolve('C:/accounts-user'),PERSONAL_AUTH:'SECRET_ENV',CODEX_HOME:'preserve-personal-config'};
 const fakeFs=new Proxy({mkdirSync(file){directories.push(file)}},{get(o,key){assert.ok(Object.hasOwn(o,key),'Forbidden filesystem access: '+String(key));return o[key]}});
 const spawn=(file,args,opts)=>{
  calls.push({file,args:clone(args),options:clone(opts)});if(options.spawnError)throw Object.assign(Error('SECRET_EXCEPTION'),{code:options.spawnError});
  const child=new EventEmitter();child.pid=100+children.length;child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdin=new EventEmitter();child.writes=[];child.kills=[];
  child.stdin.write=(text,callback)=>{child.writes.push(text);if(!options.blockWrite)callback(options.writeError?Error('SECRET_WRITE'):null);return true};
  child.kill=signal=>{child.kills.push(signal||'SIGTERM');if(options.killThrows)throw Error('SECRET_KILL');return !options.killFalse};children.push(child);return child;
 };
 const module={exports:{}},imports={'node:fs':fakeFs,'node:path':path,'node:child_process':{spawn},'node:string_decoder':{StringDecoder}};
 vm.runInNewContext(source,{module,exports:module.exports,require:n=>{assert.ok(Object.hasOwn(imports,n),'Forbidden import: '+n);return imports[n]},process:{platform:'win32',env},Buffer,URL,setTimeout(fn,ms){const timer=++id;timers.set(timer,{fn,at:now+ms});return timer},clearTimeout(timer){timers.delete(timer)}},{timeout:1000});
 const executable=provider=>{if(options.missing)throw Error('SECRET_DISCOVERY');return path.join(root,provider+(options.shim?'.cmd':'.exe'))};
 const accounts=new module.exports.Accounts(root,{executable,spawn,notify:e=>events.push(clone(e)),openExternal:async url=>{opened.push(url);if(options.browserError)throw Error('SECRET_BROWSER')}});
 const finish=(index=children.length-1,stdout='',stderr='',code=0)=>{const child=children[index];if(stdout)child.stdout.emit('data',Buffer.from(stdout));if(stderr)child.stderr.emit('data',Buffer.from(stderr));child.emit('close',code)};
 return {accounts,calls,children,events,opened,timers,env,directories,finish,
  data(text,index=children.length-1,stream='stdout'){children[index][stream].emit('data',Buffer.from(text))},
  async advance(ms){now+=ms;let steps=0;for(;;){const entry=[...timers].find(([,t])=>t.at<=now);if(!entry)break;assert.ok(++steps<100);timers.delete(entry[0]);entry[1].fn();await tick()}await tick()},
  async start(provider='claude'){await accounts.start(provider);await tick();return accounts.snapshot()[provider]},
  async confirmed(provider='claude'){finish();await tick();const stdout=provider==='claude'?JSON.stringify({loggedIn:true,authMethod:'claude.ai',email:'SECRET_EMAIL@example.com'}):'';finish(children.length-1,stdout,provider==='codex'?'Logged in using ChatGPT\n':'');await tick();return accounts.snapshot()[provider]}
 };
}
test('snapshot contract and CLI status parsing never expose identity, tokens or configuration',async()=>{
 for(const [provider,out,err,method] of [['claude',JSON.stringify({loggedIn:true,authMethod:'claude.ai',email:'SECRET_EMAIL',access_token:'SECRET_TOKEN',orgId:'SECRET_ORG'}),'','claude.ai'],['codex','','Logged in using ChatGPT\n','chatgpt'],['codex','','Logged in using an API key - SECRET_TOKEN\n','api_key']]){
  const h=harness();assert.deepEqual(clone(h.accounts.snapshot()),{claude:{provider:'claude',state:'unknown'},codex:{provider:'codex',state:'unknown'}});const pending=h.accounts.status(provider);await tick();h.finish(0,out,err);const state=await pending;assert.equal(state.state,'connected');assert.equal(state.method,method);assert.equal(h.calls[0].options.shell,false);assert.equal(h.calls[0].options.windowsHide,true);assert.equal(h.calls[0].options.env.PERSONAL_AUTH,'SECRET_ENV');assert.doesNotMatch(JSON.stringify({state,events:h.events}),/SECRET/);assert.equal(h.accounts.busy,false);await h.accounts.close();
 }
});
test('missing/native-only, disconnected, unknown and failed status remain distinct',async()=>{
 for(const provider of ['claude','codex']){
  for(const options of [{missing:true},{shim:true},{spawnError:'ENOENT'}]){const h=harness(options);assert.equal((await h.accounts.status(provider)).state,'missing');assert.doesNotMatch(JSON.stringify(h.accounts.snapshot()),/SECRET/)}
  for(const [code,out,err,expected] of provider==='claude'?[[1,'{"loggedIn":false}','','disconnected'],[0,'garbage SECRET','','unknown'],[1,'{"loggedIn":true}','','error']]:[[1,'','Not logged in\n','disconnected'],[0,'SECRET garbage','','unknown'],[2,'','SECRET failure','error']]){const h=harness(),p=h.accounts.status(provider);await tick();h.finish(0,out,err,code);assert.equal((await p).state,expected);assert.doesNotMatch(JSON.stringify(h.events),/SECRET/)}
 }
});
test('concurrent status calls coalesce and cannot replace a newer login state',async()=>{
 const h=harness(),one=h.accounts.status('claude'),two=h.accounts.status('claude');assert.equal(one,two);await tick();assert.equal(h.children.length,1);
 const start=h.accounts.start('claude');await tick();assert.deepEqual(h.children[0].kills,['SIGTERM']);h.finish(0,'{"loggedIn":true,"email":"SECRET"}');await start;await one;
 assert.equal(h.accounts.snapshot().claude.state,'connecting');assert.equal(h.children.length,2);const status=await h.accounts.status('claude');assert.equal(status.state,'connecting');assert.equal(h.children.length,2);
 const cancelled=h.accounts.cancel();h.finish(1);await cancelled;assert.equal(h.accounts.busy,false);
});
test('official login arguments and success require subsequent CLI status confirmation',async()=>{
 for(const provider of ['claude','codex']){
  const h=harness();await h.start(provider);assert.equal(h.accounts.busy,true);assert.deepEqual(h.calls[0].args,provider==='claude'?['auth','login','--claudeai']:['login']);
  h.data(authorization(provider)+'\nSuccessfully logged in SECRET_EMAIL\n');assert.equal(h.accounts.snapshot()[provider].state,'connecting');h.finish();await tick();assert.equal(h.accounts.snapshot()[provider].state,'connecting');assert.equal(h.accounts.snapshot()[provider].loginUrl,undefined);assert.equal(h.calls.length,2);assert.deepEqual(h.calls[1].args,provider==='claude'?['auth','status','--json']:['login','status']);
  h.finish(1,provider==='claude'?'{"loggedIn":false}':'',provider==='codex'?'Not logged in\n':'',1);await tick();assert.equal(h.accounts.snapshot()[provider].state,'disconnected');assert.equal(h.accounts.busy,false);
  await h.start(provider);assert.equal((await h.confirmed(provider)).state,'connected');assert.equal(h.accounts.busy,false);assert.doesNotMatch(JSON.stringify(h.events),/SECRET/);
 }
});
test('nonzero login, spawn errors and process error events never become connected',async()=>{
 const h=harness();await h.start();h.finish(0,'Logged in SECRET_EMAIL','SECRET_TOKEN',1);await tick();assert.equal(h.accounts.snapshot().claude.state,'error');assert.equal(h.calls.length,1);assert.doesNotMatch(JSON.stringify(h.events),/SECRET/);
 const failed=harness({spawnError:'EACCES'});await failed.start();await tick();assert.equal(failed.accounts.snapshot().claude.state,'error');assert.equal(failed.accounts.busy,false);
 const error=harness();await error.start();error.children[0].emit('error',Error('SECRET_CRASH'));await tick();assert.deepEqual(error.children[0].kills,['SIGTERM']);error.finish();await tick();assert.equal(error.accounts.snapshot().claude.state,'error');assert.doesNotMatch(JSON.stringify(error.events),/SECRET/);
});
test('only exact OAuth origins/paths/parameters reach UI or openExternal, including split chunks',async()=>{
 for(const provider of ['claude','codex']){
  const h=harness();await h.start(provider);const valid=authorization(provider);
  const bad=[valid.replace('https://','http://'),valid.replace('https://','https://user@'),valid.replace(provider==='claude'?'claude.com':'auth.openai.com','evil.example'),valid+'&access_token=SECRET',valid+'&login_hint=SECRET_EMAIL%40example.com',valid+'&code=SECRET',valid+'#SECRET',valid.replace('/oauth/authorize','/oauth/token'),valid+'&next=https%3A%2F%2Fevil.example',valid+'&state=duplicate'];
  for(const url of bad)h.data(url+'\n');assert.equal(h.accounts.snapshot()[provider].loginUrl,undefined);assert.deepEqual(h.opened,[]);
  h.data(valid.slice(0,40));assert.equal(h.accounts.snapshot()[provider].loginUrl,undefined);h.data(valid.slice(40)+'\n');assert.equal(h.accounts.snapshot()[provider].loginUrl,valid);
  await h.accounts.openLogin(provider);assert.deepEqual(h.opened,[valid]);assert.doesNotMatch(JSON.stringify(h.events),/SECRET/);
  const cancelled=h.accounts.cancel();assert.equal(h.accounts.snapshot()[provider].loginUrl,undefined);h.finish();await cancelled;await assert.rejects(h.accounts.openLogin(provider));
 }
});
test('Claude legacy subscription endpoint and official manual callback work, Console API endpoint is rejected',async()=>{
 const h=harness();await h.start();h.data(authorization('claude','https://platform.claude.com/oauth/authorize')+'\n');assert.equal(h.accounts.snapshot().claude.loginUrl,undefined);
 const url=new URL(authorization('claude','https://claude.ai/oauth/authorize'));url.searchParams.set('redirect_uri','https://platform.claude.com/oauth/code/callback');h.data(url.href+'\n');assert.equal(h.accounts.snapshot().claude.loginUrl,url.href);await h.accounts.openLogin('claude');assert.equal(h.opened[0],url.href);const cancel=h.accounts.cancel();h.finish();await cancel;
});
test('code input is enabled only by a real Claude prompt and never enters snapshots or events',async()=>{
 const h=harness();await h.start();await assert.rejects(h.accounts.submitCode('claude','SECRET_CODE'));h.data(authorization()+'\n');await assert.rejects(h.accounts.submitCode('claude','SECRET_CODE'));h.data('Paste code here if prompted > ');assert.equal(h.accounts.snapshot().claude.needsCode,true);
 await assert.rejects(h.accounts.submitCode('claude','SECRET\nINJECT'));await assert.rejects(h.accounts.submitCode('codex','SECRET_CODE'));await h.accounts.submitCode('claude','SECRET_CODE#state');assert.deepEqual(h.children[0].writes,['SECRET_CODE#state\n']);assert.equal(h.accounts.snapshot().claude.needsCode,undefined);await assert.rejects(h.accounts.submitCode('claude','SECOND_CODE'));
 h.data('\nSECRET_CODE#state\n');assert.equal(h.accounts.snapshot().claude.needsCode,undefined);assert.doesNotMatch(JSON.stringify({snapshot:h.accounts.snapshot(),events:h.events}),/SECRET_CODE|SECOND_CODE/);const cancel=h.accounts.cancel();h.finish();await cancel;
});
test('manual browser failure is sanitized and retryable; same-provider start never spawns another login',async()=>{
 const h=harness({browserError:true});await h.start();h.data(authorization()+'\n');await assert.rejects(h.accounts.openLogin('claude'),/navigateur/);await assert.rejects(h.accounts.openLogin('claude'),/navigateur/);assert.equal(h.opened.length,2);assert.doesNotMatch(JSON.stringify(h.events),/SECRET_BROWSER/);await h.accounts.start('claude');assert.equal(h.calls.length,1);await assert.rejects(h.accounts.start('codex'),/déjà/);const cancel=h.accounts.cancel();h.finish();await cancel;
});
test('explicit browser failure opens the validated URL once without leaking CLI output',async()=>{
 for(const message of ['Failed to open browser','Unable to open the browser','Could not open browser']){
  const h=harness();await h.start();h.data(authorization()+'\n'+message+' SECRET\n');await tick();assert.deepEqual(h.opened,[authorization()]);h.data(message+'\n');await tick();assert.equal(h.opened.length,1);assert.doesNotMatch(JSON.stringify(h.events),/SECRET/);const cancel=h.accounts.cancel();h.finish();await cancel;
 }
});
test('cancellation waits for close; late success cannot reconnect; stubborn child keeps a bounded busy lock',async()=>{
 const h=harness();await h.start();let done=false;const cancel=h.accounts.cancel().then(()=>done=true);await tick();assert.equal(done,false);assert.equal(h.accounts.busy,true);await h.advance(1000);assert.deepEqual(h.children[0].kills,['SIGTERM','SIGKILL']);h.finish(0,'success SECRET');await cancel;assert.equal(h.accounts.snapshot().claude.state,'unknown');assert.equal(h.accounts.busy,false);assert.equal(h.calls.length,1);
 const stuck=harness({killThrows:true});await stuck.start();const stopped=stuck.accounts.cancel();await stuck.advance(4000);await stopped;assert.equal(stuck.accounts.snapshot().claude.state,'error');assert.equal(stuck.accounts.busy,true);await assert.rejects(stuck.accounts.start('codex'),/déjà/);stuck.finish();await tick();assert.equal(stuck.accounts.busy,false);assert.notEqual(stuck.accounts.snapshot().claude.state,'connected');
});
test('status and login timeouts/output limits are bounded, sanitized, and retain no OAuth URL',async()=>{
 const h=harness(),status=h.accounts.status('codex');await tick();await h.advance(20000);assert.deepEqual(h.children[0].kills,['SIGTERM']);h.finish();assert.equal((await status).state,'error');
 for(const action of ['timeout','output']){const f=harness();await f.start();f.data(authorization()+'\n');if(action==='timeout')await f.advance(300000);else f.data('SECRET'.repeat(12000));f.finish();await tick();assert.equal(f.accounts.snapshot().claude.state,'error');assert.equal(f.accounts.snapshot().claude.loginUrl,undefined);assert.doesNotMatch(JSON.stringify(f.events),/SECRET/)}
});
test('close invalidates checks and login verification, kills only owned children and forbids new work',async()=>{
 const h=harness();const status=h.accounts.status('codex');await tick();await h.start('claude');h.finish(1);await tick();assert.equal(h.calls.length,3);const close=h.accounts.close();h.finish(0,'','Logged in using ChatGPT');h.finish(2,'{"loggedIn":true}');await close;await status;assert.notEqual(h.accounts.snapshot().claude.state,'connected');assert.notEqual(h.accounts.snapshot().codex.state,'connected');assert.equal(h.accounts.busy,false);assert.throws(()=>h.accounts.status('codex'),/fermée/);await assert.rejects(h.accounts.start('claude'),/fermée/);assert.ok(h.calls.every(c=>!c.args.includes('logout')));
});
