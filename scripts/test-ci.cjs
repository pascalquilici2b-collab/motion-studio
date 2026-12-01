'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');const tests=fs.readdirSync(path.join(root,'tests')).filter(n=>n.endsWith('.test.cjs')).sort().map(n=>'tests/'+n);
const r=spawnSync(process.execPath,['--test','--test-concurrency=1',...tests],{cwd:root,env:{...process.env,MOTION_SKIP_NEURAL_SMOKE:'1'},stdio:'inherit',windowsHide:true});if(r.error)console.error(r.error.message);process.exitCode=r.status??1;
