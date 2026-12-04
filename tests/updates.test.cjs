'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {Updates}=require('../updates.cjs');
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
function setup(options={}){
 const engine=new EventEmitter(),events=[],installs=[];let checks=0,downloads=0,token;
 engine.checkForUpdates=async()=>{checks++;return {updateInfo:{version:'0.8.0'}}};
 engine.downloadUpdate=async t=>{downloads++;token=t;return ['verified-installer.exe']};
 engine.quitAndInstall=(...args)=>installs.push(args);
 const controller=new Updates({engine,currentVersion:'0.7.0',notify:s=>events.push(s),...options});
 return {engine,controller,events,installs,get checks(){return checks},get downloads(){return downloads},get token(){return token}};
}
test('checking only proposes a stable newer version; no download or installation',async()=>{
 const h=setup();assert.equal(h.engine.autoDownload,false);assert.equal(h.engine.autoInstallOnAppQuit,false);assert.equal(h.engine.allowDowngrade,false);assert.equal(h.engine.allowPrerelease,false);assert.equal(h.engine.disableWebInstaller,true);
 const result=await h.controller.check();assert.equal(result.state,'available');assert.equal(result.version,'0.8.0');assert.equal(h.downloads,0);assert.deepEqual(h.installs,[]);
 for(const version of ['0.7.0','0.6.9']){h.engine.checkForUpdates=async()=>({updateInfo:{version}});assert.equal((await h.controller.check()).state,'up-to-date');}
});
test('check failures clear an old offer, hide raw errors and allow recovery',async()=>{
 const h=setup();await h.controller.check();
 for(const bad of ['0.8.0-beta.1','latest','01.1.1','1.'.repeat(80)]){h.engine.checkForUpdates=async()=>({updateInfo:{version:bad}});const r=await h.controller.check();assert.equal(r.state,'error');assert.equal(r.version,null);await assert.rejects(h.controller.download(),/Vérifiez/);}
 h.engine.checkForUpdates=()=>{throw Error('https://secret.invalid/?token=PRIVATE')};assert.equal((await h.controller.check()).state,'error');assert.doesNotMatch(JSON.stringify(h.controller.status()),/PRIVATE|secret/);
 h.engine.checkForUpdates=async()=>({updateInfo:{version:'0.8.1'}});assert.equal((await h.controller.check()).state,'available');
});
test('simultaneous checks and downloads share the same operation',async()=>{
 const h=setup(),gate=deferred();h.engine.checkForUpdates=()=>{h.calls=(h.calls||0)+1;return gate.promise};const a=h.controller.check(),b=h.controller.check();await Promise.resolve();assert.equal(h.calls,1);await assert.rejects(h.controller.download(),/cours/);gate.resolve({updateInfo:{version:'0.8.0'}});await Promise.all([a,b]);
 const download=deferred();h.engine.downloadUpdate=()=>{h.dls=(h.dls||0)+1;return download.promise};const c=h.controller.download(),d=h.controller.download();await Promise.resolve();assert.equal(h.dls,1);h.engine.emit('download-progress',{percent:45.3});assert.equal(h.controller.status().progress,45.3);download.resolve(['ok']);await Promise.all([c,d]);assert.equal(h.controller.status().state,'ready');
});
test('cancelled downloads cannot become ready even if the transport resolves late',async()=>{
 const h=setup(),gate=deferred();await h.controller.check();let token;h.engine.downloadUpdate=t=>{token=t;return gate.promise};const pending=h.controller.download();await Promise.resolve();h.controller.cancel();assert.equal(token.cancelled,true);h.engine.emit('download-progress',{percent:90});gate.resolve(['late']);assert.equal((await pending).state,'available');assert.equal(h.controller.status().progress,0);assert.throws(()=>h.controller.install(),/Téléchargez/);
});
test('checksum errors cannot install and a retry is explicit',async()=>{
 const h=setup();await h.controller.check();h.engine.downloadUpdate=async()=>{throw Error('SHA512 checksum mismatch')};assert.equal((await h.controller.download()).state,'error');assert.match(h.controller.status().error,/vérifié/);assert.throws(()=>h.controller.install(),/Téléchargez/);assert.equal(h.installs.length,0);
 h.engine.downloadUpdate=async()=>['verified'];await h.controller.download();assert.equal(h.controller.status().state,'ready');assert.equal((await h.controller.check()).state,'ready');assert.equal(h.installs.length,0);
});
test('installation requires a verified download, idle work, and one explicit request',async()=>{
 let busy=true,approved=0;const h=setup({busy:()=>busy,beforeInstall:()=>{approved++}});assert.throws(()=>h.controller.install(),/Téléchargez/);await h.controller.check();await h.controller.download();assert.throws(()=>h.controller.install(),/opérations/);assert.equal(approved,0);assert.equal(h.controller.status().state,'ready');busy=false;
 const r=h.controller.install();assert.equal(r.state,'installing');assert.equal(h.controller.isInstalling,true);assert.equal(approved,1);assert.deepEqual(h.installs,[[false,true]]);assert.throws(()=>h.controller.install(),/déjà/);await assert.rejects(h.controller.check(),/Installation/);
});
test('synchronous and signalled installation errors release the app closing reservation',async()=>{
 let resets=0;const h=setup({installFailed:()=>resets++});await h.controller.check();await h.controller.download();h.engine.quitAndInstall=()=>{throw Error('failed')};assert.throws(()=>h.controller.install());assert.equal(h.controller.isInstalling,false);assert.equal(resets,1);
 await h.controller.download();h.engine.quitAndInstall=()=>h.engine.emit('error',Error('failed'));assert.equal(h.controller.install().state,'error');assert.equal(h.controller.isInstalling,false);assert.equal(resets,2);
});
test('checks begin in the background and recur, stopping cancels the timer',async()=>{
 const scheduled=[],cleared=[];const h=setup({schedule:(fn,delay)=>{const entry={fn,delay,unref(){}};scheduled.push(entry);return entry},unschedule:id=>cleared.push(id)});h.controller.start();h.controller.start();assert.equal(scheduled.length,1);assert.equal(scheduled[0].delay,15000);await scheduled[0].fn();assert.equal(h.checks,1);assert.equal(scheduled[1].delay,14400000);h.controller.stop();assert.equal(cleared.length,1);await scheduled[1].fn();assert.equal(h.checks,1);
});
test('development mode does not contact the feed',async()=>{const h=setup({enabled:false});h.controller.start();assert.equal(h.controller.status().state,'unsupported');await assert.rejects(h.controller.check());assert.equal(h.checks,0)});
test('download without an installer or synchronous failure cannot leave a permanent lock',async()=>{const h=setup();await h.controller.check();h.engine.downloadUpdate=()=>{throw Error('network')};assert.equal((await h.controller.download()).state,'error');h.engine.downloadUpdate=async()=>[];assert.equal((await h.controller.download()).state,'error');h.engine.downloadUpdate=async()=>['ok'];assert.equal((await h.controller.download()).state,'ready');});
