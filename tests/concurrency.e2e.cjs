'use strict';

// Opt-in only: do not overlap the import/media E2E or use the normal user profile.
// Once other Electron tests are finished, set MOTION_RUN_CONCURRENCY_E2E=1 and
// NODE_PATH to the existing desktop-build/node_modules and MOTION_APP_ROOT to
// that desktop-build directory (or omit it to use the source directory), then run:
// node --test --test-reporter=spec tests/concurrency.e2e.cjs
// No build, install, assistant/account call or media conversion is performed.
// Disk writes are confined to a fresh OS temp directory, retained for diagnosis.
const {describe,test,beforeEach,afterEach}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const root=path.resolve(process.env.MOTION_APP_ROOT||path.join(__dirname,'..'));
const {initial}=require(path.join(root,'core.cjs'));
let app,page,data;
const call=(name,value)=>page.evaluate(({name,value})=>studio.call(name,value),{name,value});
async function until(fn){const deadline=Date.now()+5000;while(!await fn()){if(Date.now()>deadline)throw Error('Test barrier not reached');await new Promise(r=>setTimeout(r,10))}}

async function conflictDuringTyping(){
  return page.evaluate(async()=>{
    await flush();
    p.scenes[0].title='LOCAL BEFORE SEND';changed(false);clearTimeout(timer);
    const remote=structuredClone(p);remote.scenes[0].title='REMOTE MUST SURVIVE';
    await api.call('save',{project:remote,revision:p.revision});
    // Dirty UI ignores the remote notification. The local revision is now stale.
    const first=flush();
    // flush awaits the already settled routePromise before capturing its snapshot.
    // Yield one microtask, but not an IPC/event-loop turn, so the edit happens
    // after snapshot capture and before the main-process conflict reply.
    await Promise.resolve();
    if(!savePromise)throw Error('Save was not in flight at the test barrier');
    p.scenes[0].title='LOCAL TYPED WHILE SAVING';changed(false);clearTimeout(timer);
    const second=flush();
    await Promise.all([first,second]);
    const saved=(await api.call('get')).project;
    return {saved,visible:p.scenes[0].title};
  });
}

describe('UI/main concurrency using real IPC',{
  skip:process.env.MOTION_RUN_CONCURRENCY_E2E!=='1',concurrency:false,timeout:120000
},()=>{
  beforeEach(async t=>{
    const {_electron}=require('playwright');
    data=fs.mkdtempSync(path.join(os.tmpdir(),'motion-concurrency-'));
    const env={...process.env,MOTION_TEST_HOME:data,MOTION_TEST_HIDE:'1'};
    delete env.ELECTRON_RUN_AS_NODE;delete env.MOTION_SMOKE;
    t.diagnostic('Isolated profile: '+data);
    for(const file of ['main.cjs','core.cjs','ui/app.js'])t.diagnostic(file+' sha256: '+crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex'));
    app=await _electron.launch({executablePath:require('electron'),args:[root],env,timeout:60000});
    page=await app.firstWindow();page.setDefaultTimeout(10000);
    await page.locator('#title').waitFor();
    await page.evaluate(async()=>{await routePromise;await flush()});
  });
  afterEach(async()=>{
    if(app)await app.evaluate(({app})=>app.exit(0)).catch(()=>{});
    app=null;page=null;
  });

  test('two overlapping flush calls save the latest edit at the next revision',async()=>{
    const result=await page.evaluate(async()=>{
      const revision=p.revision;
      p.scenes[0].title='FIRST';changed(false);clearTimeout(timer);
      const first=flush();await Promise.resolve();
      if(!savePromise)throw Error('First save was not in flight');
      p.scenes[0].title='SECOND';changed(false);clearTimeout(timer);
      const second=flush();await Promise.all([first,second]);
      return {before:revision,after:(await api.call('get')).project,uiRevision:p.revision};
    });
    assert.equal(result.after.scenes[0].title,'SECOND');
    assert.equal(result.after.revision,result.before+2);
    assert.equal(result.uiRevision,result.after.revision);
  });

  test('queued local edits never overwrite a remote revision after a conflict',async()=>{
    const result=await conflictDuringTyping();
    assert.equal(result.saved.scenes[0].title,'REMOTE MUST SURVIVE');
  });

  test('conflict recovery preserves text typed after the submitted snapshot',async()=>{
    const result=await conflictDuringTyping();
    assert.equal(result.saved.scenes[0].title,'REMOTE MUST SURVIVE');
    const dir=path.join(data,'conflicts');
    const drafts=fs.existsSync(dir)?fs.readdirSync(dir).filter(n=>n.endsWith('.motion')).map(n=>JSON.parse(fs.readFileSync(path.join(dir,n),'utf8'))):[];
    assert.ok(result.visible==='LOCAL TYPED WHILE SAVING'||drafts.some(p=>p.scenes.some(s=>s.title==='LOCAL TYPED WHILE SAVING')),
      'The latest local text must remain visible or recoverable in a conflict draft');
  });

  test('restore rejects the revision captured before another writer saves',async()=>{
    const original=(await call('get')).project;
    const first=structuredClone(original);first.scenes[0].title='FIRST SAVE';
    const savedFirst=await call('save',{project:first,revision:original.revision});
    const latest=structuredClone(savedFirst);latest.scenes[0].title='REMOTE LATEST';
    const savedLatest=await call('save',{project:latest,revision:savedFirst.revision});
    await assert.rejects(call('restore',{revision:original.revision,expectedRevision:savedFirst.revision}),/chang|conflit/i);
    const actual=(await call('get')).project;
    assert.equal(actual.revision,savedLatest.revision);
    assert.equal(actual.scenes[0].title,'REMOTE LATEST');
  });

  test('import rejects a change made while the file dialog was open',async()=>{
    const incoming=initial();incoming.scenes[0].title='IMPORTED MUST NOT WIN';
    const file=path.join(data,'incoming.motion');fs.writeFileSync(file,JSON.stringify(incoming));
    await app.evaluate(({dialog})=>{
      // Replace only the native chooser in this isolated process. Save, import,
      // validation and expectedRevision checks remain the actual application code.
      globalThis.__motionTestDialogEntered=false;
      dialog.showOpenDialog=()=>new Promise(resolve=>{
        globalThis.__motionTestDialogEntered=true;
        globalThis.__motionTestReleaseDialog=resolve;
      });
    });
    await page.evaluate(()=>{
      globalThis.__motionTestImport=api.call('import',{expectedRevision:p.revision})
        .then(value=>({ok:true,value}),error=>({ok:false,error:error.message}));
    });
    await until(()=>app.evaluate(()=>globalThis.__motionTestDialogEntered));
    const before=(await call('get')).project,remote=structuredClone(before);
    remote.scenes[0].title='EDIT DURING DIALOG';
    const saved=await call('save',{project:remote,revision:before.revision});
    await app.evaluate((_,file)=>globalThis.__motionTestReleaseDialog({canceled:false,filePaths:[file]}),file);
    const response=await page.evaluate(()=>globalThis.__motionTestImport);
    assert.equal(response.ok,false);assert.match(response.error,/chang|conflit/i);
    const actual=(await call('get')).project;
    assert.equal(actual.revision,saved.revision);
    assert.equal(actual.scenes[0].title,'EDIT DURING DIALOG');
  });
});
