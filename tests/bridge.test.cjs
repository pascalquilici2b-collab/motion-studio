'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),cp=require('node:child_process'),path=require('node:path');
test('malformed MCP input returns errors and subsequent requests still work',()=>{
 const input=['null','[]','"text"','{',JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize'}),JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'studio_get_project',arguments:[]}}),JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'}),JSON.stringify({jsonrpc:'2.0',id:3,method:'ping'}),JSON.stringify({jsonrpc:'2.0',id:4,method:'tools/list'})].join('\n')+'\n';
 const result=cp.spawnSync(process.execPath,[path.join(__dirname,'..','bridge.cjs')],{input,encoding:'utf8',timeout:30000,windowsHide:true,env:{...process.env,MOTION_TEST_HOME:path.join(__dirname,'no-profile-required')}});
 assert.equal(result.status,0,result.stderr);assert.equal(result.stderr,'');const messages=result.stdout.trim().split('\n').map(JSON.parse);
 assert.equal(messages.length,8);assert.deepEqual(messages.slice(0,4).map(x=>x.error.code),[-32600,-32600,-32600,-32700]);assert.equal(messages.find(x=>x.id===1).error.code,-32602);assert.equal(messages.find(x=>x.id===2).error.code,-32602);assert.deepEqual(messages.find(x=>x.id===3).result,{});
 const names=messages.find(x=>x.id===4).result.tools.map(x=>x.name);assert.ok(names.includes('studio_machine'));assert.ok(names.includes('studio_execution_profile'));
});
