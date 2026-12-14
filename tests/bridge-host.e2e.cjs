'use strict';
// An MCP launch is not a request for an editor, even if a desktop host loses
// the Electron environment override. No user profile, account or model required.
const {spawn}=require('node:child_process'),{once}=require('node:events');
const fs=require('node:fs'),path=require('node:path'),readline=require('node:readline'),assert=require('node:assert/strict');
const exe=process.env.MOTION_EXE;
async function check(asNode){
 const home=path.resolve(__dirname,'..','qa','stdio-'+Date.now()+'-'+Number(asNode));
 fs.mkdirSync(home,{recursive:true});
 const env={...process.env,MOTION_TEST_HOME:home,MOTION_TEST_HIDE:'1'};
 if(asNode)env.ELECTRON_RUN_AS_NODE='1';else delete env.ELECTRON_RUN_AS_NODE;
 const child=spawn(exe,[path.join(path.dirname(exe),'resources','bridge.cjs')],{env,windowsHide:true,stdio:['pipe','pipe','pipe']});
 const exited=once(child,'exit'),lines=readline.createInterface({input:child.stdout})[Symbol.asyncIterator]();
 const deadline=setTimeout(()=>child.kill(),25000);
 child.stderr.resume();child.stdin.on('error',()=>{});
 try{
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05'}})+'\n');
  let reply;
  do{reply=await lines.next();assert.ok(!reply.done,'Connector closed without a response');}while(!reply.value.trim());
  const data=JSON.parse(reply.value);assert.equal(data.result.serverInfo.name,'motion-studio');
  child.stdin.end();assert.equal((await exited)[0],0);
  for(const name of ['project.json','bridge.json','studio-events.log'])assert.ok(!fs.existsSync(path.join(home,name)),name+' should belong to the editor only');
  console.log('OK · independent MCP handshake, ELECTRON_RUN_AS_NODE '+(asNode?'set':'absent'));
 }finally{
  clearTimeout(deadline);if(child.exitCode===null)child.kill();
 }
}
(async()=>{assert.ok(exe);await check(false);await check(true)})().catch(err=>{console.error(err);process.exitCode=1;});
