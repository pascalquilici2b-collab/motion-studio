'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const client=require('../local-assistant.cjs');
const LIMIT=10*1024*1024,model='local/model:9b',schema={type:'object',properties:{note:{type:'string'}},required:['note'],additionalProperties:false};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};
const json=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value))};
function listing(engine){return engine==='ollama'?{models:[{name:model}]}:{data:[{id:model}]}}
function completion(engine,value={note:'Bonjour'}){return engine==='ollama'?{done:true,done_reason:'stop',message:{role:'assistant',content:JSON.stringify(value)}}:{choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(value)}}]}}
async function fixture(t,engine,handler){
 const requests=[],server=http.createServer((req,res)=>{const chunks=[];req.on('data',b=>chunks.push(b));req.on('end',()=>{let body;try{body=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):null}catch{body='invalid'}const request={path:req.url,method:req.method,headers:req.headers,body};requests.push(request);handler?handler(request,res,req):json(res,req.method==='GET'?listing(engine):completion(engine));});});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)}));
 return {server,requests,config:{engine,url:`http://127.0.0.1:${server.address().port}`,model}};
}
const input=(config,extra={})=>({config,system:'Retourne le JSON demandé, sans outil.',context:{request:'Bonjour'},schema,...extra});
function clockClient(){
 const timers=[],module={exports:{}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../local-assistant.cjs'),'utf8'),{module,require,Buffer,URL,TextDecoder,AbortController,setTimeout(fn,ms){const timer={fn,ms};timers.push(timer);return timer},clearTimeout(t){if(t)t.cleared=true}},{filename:'local-assistant.cjs'});
 return {...module.exports,timers};
}

test('configuration allows only explicit engine and exact HTTP loopback origins',()=>{
 assert.deepEqual(client.normalizeConfig({engine:'ollama'}),{engine:'ollama',url:'http://127.0.0.1:11434',model:''});
 assert.equal(client.normalizeConfig({engine:'lmstudio'}).url,'http://127.0.0.1:1234');
 for(const url of ['http://localhost:11434/','http://127.0.0.1:1234','http://[::1]:11434'])assert.ok(client.normalizeConfig({engine:'ollama',url,model:' example '}).url);
 for(const url of ['https://localhost:11434','http://localhost:0','http://localhost:65536','http://127.1','http://2130706433','http://0x7f000001','http://127.0.0.2','http://localhost.evil','http://localhost.','http://[::ffff:127.0.0.1]','http://0.0.0.0','http://example.test','http://user:pass@localhost','http://@localhost','http://localhost/v1','http://localhost/.','http://localhost/?','http://localhost/#','http://localhost?x=1','http://localhost#x','http://localhost\\@example.test',' http://localhost','http://local%68ost','http://localhost\n'])assert.throws(()=>client.normalizeConfig({engine:'ollama',url}),e=>e.code==='LOCAL_CONFIG',url);
 for(const value of [null,{},[],{engine:'cloud'},{engine:'ollama',apiKey:'secret'},{engine:'ollama',model:12},{engine:'ollama',model:'x\n'},{engine:'ollama',model:'x'.repeat(513)}])assert.throws(()=>client.normalizeConfig(value),e=>e.code==='LOCAL_CONFIG');
});

for(const engine of ['ollama','lmstudio']){
 test(`${engine}: probes and generates real HTTP with exact schema, no credentials or tools`,async t=>{
  const f=await fixture(t,engine),config=Object.freeze({...f.config}),before=JSON.stringify(schema);
  const probed=await client.probe(config);assert.deepEqual(probed,{state:'connected',models:[{id:model,label:model}]});
  assert.deepEqual(await client.generate(input(config)),{note:'Bonjour'});
  assert.equal(f.requests.length,3);const r=f.requests[2];
  assert.equal(r.path,engine==='ollama'?'/api/chat':'/v1/chat/completions');assert.equal(r.method,'POST');assert.equal(r.headers.authorization,undefined);assert.equal(r.headers.cookie,undefined);
  assert.equal(r.body.stream,false);assert.equal(r.body.model,model);assert.equal(r.body.tools,undefined);assert.equal(r.body.messages[0].role,'system');assert.deepEqual(JSON.parse(r.body.messages[1].content),{request:'Bonjour'});
  if(engine==='ollama'){assert.deepEqual(r.body.format,schema);assert.equal(r.body.options.num_ctx,32768)}else assert.deepEqual(r.body.response_format,{type:'json_schema',json_schema:{name:'motion_studio_response',strict:true,schema}});
  assert.equal(JSON.stringify(schema),before);
 });
 test(`${engine}: existing JSON context is not double encoded and HTML remains inert data`,async t=>{
  const html='<html><script>throw new Error("must not execute")</script></html>',f=await fixture(t,engine,(r,res)=>json(res,r.method==='GET'?listing(engine):completion(engine,{html,note:'Créé'})));
  const context=JSON.stringify({mode:'html',approvedStoryboard:{scenes:[]}}),result=await client.generate(input(f.config,{context,schema:{type:'object',properties:{html:{type:'string'},note:{type:'string'}}}}));
  assert.equal(result.html,html);assert.equal(f.requests[1].body.messages[1].content,context);
 });
 test(`${engine}: no selected/available model cannot issue a generation request`,async t=>{
  const f=await fixture(t,engine);
  await assert.rejects(client.generate(input({...f.config,model:''})),e=>e.code==='LOCAL_MODEL');assert.equal(f.requests.length,0);
  await assert.rejects(client.generate(input({...f.config,model:'missing'})),e=>e.code==='LOCAL_MODEL');assert.equal(f.requests.length,1);assert.equal(f.requests[0].method,'GET');
 });
 test(`${engine}: refuses schema errors without retry or fallback`,async t=>{
  const f=await fixture(t,engine,(r,res)=>r.method==='GET'?json(res,listing(engine)):json(res,{error:{message:'json_schema unsupported'}},400));
  await assert.rejects(client.generate(input(f.config)),e=>e.code==='LOCAL_HTTP'&&/400.*json_schema unsupported/.test(e.message));assert.equal(f.requests.length,2);
 });
 test(`${engine}: cancellation closes the pending generation connection`,async t=>{
  const entered=deferred(),closed=deferred(),f=await fixture(t,engine,(r,res)=>{if(r.method==='GET')json(res,listing(engine));else{res.on('close',closed.resolve);entered.resolve()}}),controller=new AbortController();
  const result=client.generate(input(f.config,{signal:controller.signal})),rejection=assert.rejects(result,e=>e.code==='ABORT_ERR'&&e.name==='AbortError');await entered.promise;controller.abort();await rejection;await closed.promise;
  assert.equal(f.requests.length,2);
 });
 test(`${engine}: oversized streamed response is destroyed`,async t=>{
  const f=await fixture(t,engine,(r,res)=>{if(r.method==='GET')return json(res,listing(engine));res.writeHead(200,{'Content-Type':'application/json'});res.end('x'.repeat(LIMIT+1));});
  await assert.rejects(client.generate(input(f.config)),e=>e.code==='LOCAL_LIMIT');
 });
 for(const body of ['```json\n{"note":"x"}\n```','before {"note":"x"}','[1,2]','null','true','{"note":', '{"number":1e999}'])test(`${engine}: output is a strict JSON object: ${body.slice(0,20)}`,async t=>{
  const f=await fixture(t,engine,(r,res)=>{if(r.method==='GET')return json(res,listing(engine));const c=completion(engine);(engine==='ollama'?c.message:c.choices[0].message).content=body;json(res,c)});
  await assert.rejects(client.generate(input(f.config)),e=>e.code==='LOCAL_JSON');
 });
 test(`${engine}: incomplete response, refusal and tool calls never become accepted objects`,async t=>{
  let response;const f=await fixture(t,engine,(r,res)=>json(res,r.method==='GET'?listing(engine):response));
  response=completion(engine);if(engine==='ollama')response.done_reason='length';else response.choices[0].finish_reason='length';
  await assert.rejects(client.generate(input(f.config)),e=>e.code==='LOCAL_INCOMPLETE');
  response=completion(engine);(engine==='ollama'?response.message:response.choices[0].message).refusal='Demande refusée';
  await assert.rejects(client.generate(input(f.config)),e=>e.code==='LOCAL_REFUSAL');
  response=completion(engine);(engine==='ollama'?response.message:response.choices[0].message).tool_calls=[{function:{name:'exec',arguments:'{}'}}];
  await assert.rejects(client.generate(input(f.config)),e=>e.code==='LOCAL_TOOLS');
 });
}

test('loopback localhost is pinned directly and environment proxies/global agents are not used',async t=>{
 const f=await fixture(t,'ollama'),old=http.globalAgent;http.globalAgent={addRequest(){throw Error('global agent must not be used')}};t.after(()=>{http.globalAgent=old});
 const result=await client.probe({...f.config,url:f.config.url.replace('127.0.0.1','localhost')});assert.equal(result.state,'connected');assert.equal(f.requests.length,1);
});
test('probe differentiates empty connected server, offline server, HTTP error and wrong protocol',async t=>{
 let body={models:[]},status=200;const f=await fixture(t,'ollama',(r,res)=>json(res,body,status));
 assert.deepEqual(await client.probe(f.config),{state:'connected',models:[]});
 status=503;body={error:'Unavailable'};assert.equal((await client.probe(f.config)).state,'error');
 status=200;body={notModels:[]};assert.equal((await client.probe(f.config)).state,'error');
 await new Promise(resolve=>f.server.close(resolve));assert.equal((await client.probe(f.config)).state,'disconnected');
 assert.equal((await client.probe({engine:'ollama',url:'http://example.test'})).state,'error');
});
test('Ollama cloud models and remotely aliased models never enter the selectable list',async t=>{
 const f=await fixture(t,'ollama',(r,res)=>json(res,{models:[{name:model},{name:model},{name:'gpt:cloud'},{name:'gpt:120b-cloud'},{name:'friendly-alias',remote_host:'https://ollama.com'},{name:'hidden-remote',remote_model:'cloud-model'}]}));
 assert.deepEqual((await client.probe(f.config)).models,[{id:model,label:model}]);
 for(const id of ['gpt:cloud','friendly-alias'])await assert.rejects(client.generate(input({...f.config,model:id})),e=>e.code==='LOCAL_MODEL');
 assert.ok(f.requests.every(x=>x.method==='GET'));
});
test('redirects are rejected on probe and generation, including redirects to another loopback port',async t=>{
 let hits=0;const trap=await fixture(t,'ollama',(r,res)=>{hits++;json(res,{})});let redirectProbe=true;
 const f=await fixture(t,'ollama',(r,res)=>{if(r.method==='GET'&&!redirectProbe)return json(res,listing('ollama'));res.writeHead(307,{Location:trap.config.url+'/secret'});res.end()});
 assert.match((await client.probe(f.config)).error,/Redirection/);redirectProbe=false;
 await assert.rejects(client.generate(input(f.config)),e=>e.code==='LOCAL_REDIRECT');assert.equal(hits,0);
});
test('cancellation before request and during probe prevents all generation',async t=>{
 const entered=deferred(),closed=deferred(),f=await fixture(t,'ollama',(_r,res)=>{res.on('close',closed.resolve);entered.resolve()});
 const c=new AbortController();c.abort();await assert.rejects(client.probe(f.config,{signal:c.signal}),e=>e.code==='ABORT_ERR');await assert.rejects(client.generate(input(f.config,{signal:c.signal})),e=>e.code==='ABORT_ERR');assert.equal(f.requests.length,0);
 const live=new AbortController(),pending=client.generate(input(f.config,{signal:live.signal})),rejection=assert.rejects(pending,e=>e.code==='ABORT_ERR');await entered.promise;live.abort();await rejection;await closed.promise;assert.equal(f.requests.length,1);
});
test('declared oversize, invalid UTF-8, compressed and truncated HTTP responses fail explicitly',async t=>{
 let mode='large';const f=await fixture(t,'ollama',(_r,res)=>{if(mode==='large'){res.writeHead(200,{'Content-Length':LIMIT+1});res.flushHeaders()}else if(mode==='utf8')res.end(Buffer.from([0xff]));else if(mode==='compressed'){res.writeHead(200,{'Content-Encoding':'gzip'});res.end('x')}else{res.writeHead(200,{'Content-Length':100});res.write('{');res.socket.destroy()}});
 for(const next of ['large','utf8','compressed','truncated']){mode=next;const result=await client.probe(f.config);assert.notEqual(result.state,'connected',next);assert.ok(result.error);}
});
test('invalid input and explicit context budgets fail before any HTTP request',async t=>{
 const f=await fixture(t,'ollama');
 for(const extra of [{schema:null},{schema:{type:'array'}},{context:'not json'},{context:[]},{system:''}])await assert.rejects(client.generate(input(f.config,extra)));
 await assert.rejects(client.generate(input(f.config,{context:{text:'é'.repeat(50*1024)}})),e=>e.code==='LOCAL_CONTEXT');
 await assert.rejects(client.generate(input(f.config,{system:'x'.repeat(128*1024)})),e=>e.code==='LOCAL_CONTEXT');
 await assert.rejects(client.generate(input(f.config,{schema:{type:'object',description:'x'.repeat(LIMIT)}})),e=>e.code==='LOCAL_LIMIT');
 assert.equal(f.requests.length,0);
});
test('probe uses an absolute bounded deadline and generation allows ten cancellable minutes',async t=>{
 const ready=deferred(),f=await fixture(t,'ollama',(_r,res)=>{res.on('error',()=>{});ready.resolve()}),clock=clockClient();
 const pending=clock.probe(f.config);await ready.promise;assert.equal(clock.timers[0].ms,10000);clock.timers[0].fn();assert.equal((await pending).state,'disconnected');assert.ok(clock.timers.every(t=>t.cleared));
 const started=deferred(),g=await fixture(t,'ollama',(r,res)=>r.method==='GET'?json(res,listing('ollama')):started.resolve()),next=clockClient();
 const generating=next.generate(input(g.config)),rejection=assert.rejects(generating,e=>e.code==='LOCAL_TIMEOUT');await started.promise;
 assert.equal(next.timers[0].ms,600000);next.timers[0].fn();await rejection;assert.ok(next.timers.every(t=>t.cleared));
});
