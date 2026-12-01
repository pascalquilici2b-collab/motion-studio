const {_electron}=require('playwright'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 const root=path.resolve(__dirname,'..'),env={...process.env,MOTION_TEST_HOME:path.join(root,'qa','history-'+Date.now()),MOTION_TEST_HIDE:'1'};delete env.ELECTRON_RUN_AS_NODE;
 const app=await _electron.launch({executablePath:process.env.MOTION_EXE||require('electron'),args:process.env.MOTION_EXE?[]:[root],env});
 try{const page=await app.firstWindow();await page.waitForFunction(()=>window.studio&&document.querySelectorAll('#scenes button').length===3);
 const call=(name,data)=>page.evaluate(({name,data})=>window.studio.call(name,data),{name,data});
 const before=(await call('get')).project,next=structuredClone(before);next.scenes[0].title='Version de contrôle';await call('save',{project:next,revision:before.revision});
 await page.locator('#historyBtn').click();await page.locator('#modalBody').getByRole('button',{name:'Restaurer',exact:true}).first().click();
 const after=(await call('get')).project;assert.equal(after.scenes[0].title,before.scenes[0].title);assert.equal(after.revision,2);assert.equal((await call('history')).length,2);
 await app.close();console.log('Historique : restauration depuis l’interface réussie.');
 }catch(e){await app.evaluate(({app})=>app.exit(1)).catch(()=>{});throw e}
})().catch(e=>{console.error(e);process.exitCode=1});
