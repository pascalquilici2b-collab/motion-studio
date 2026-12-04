'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto'),zlib=require('node:zlib'),http=require('node:http');
const root=path.resolve(__dirname,'..'),script=path.join(root,'install-assistant.ps1'),ps=path.join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
const q=s=>"'"+s.replaceAll("'","''")+"'",sha=b=>'sha512-'+crypto.createHash('sha512').update(b).digest('base64');
const cases={claude:{name:'@anthropic-ai/claude-code-win32-x64',version:'2.1.332',executable:'package/claude.exe'},codex:{name:'@openai/codex',version:'0.172.0-win32-x64',executable:'package/vendor/x86_64-pc-windows-msvc/bin/codex.exe'}};
function tar(entries){
 const parts=[];
 for(const {name,data='',type='0',link=''} of entries){
  const b=Buffer.from(data),h=Buffer.alloc(512);h.write(name,0,100);h.write('0000644\0',100);h.write('0000000\0',108);h.write('0000000\0',116);h.write(b.length.toString(8).padStart(11,'0')+'\0',124);h.write('00000000000\0',136);h.fill(32,148,156);h.write(type,156);h.write(link,157,100);h.write('ustar\0',257);h.write('00',263);h.write('test',265);h.write('test',297);h.write([...h].reduce((a,v)=>a+v,0).toString(8).padStart(6,'0')+'\0 ',148);parts.push(h,b,Buffer.alloc((512-b.length%512)%512));
 }
 return zlib.gzipSync(Buffer.concat([...parts,Buffer.alloc(1024)]));
}
function fixture(t,provider='claude',extra=[]){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'motion assistant test-')),base=path.join(dir,'isolated'),spec={...cases[provider]};
 const entries=[{name:'package/package.json',data:JSON.stringify({name:spec.name,version:spec.version})},{name:spec.executable,data:'MZ synthetic binary never executed'},{name:'package/README.md',data:'Preserve the complete package'},...extra];
 const archive=tar(entries);spec.integrity=sha(archive);
 const metadata={name:spec.name,version:spec.version,os:['win32'],cpu:['x64'],dist:{integrity:spec.integrity,tarball:`https://registry.npmjs.org/${spec.name}/-/${spec.name.split('/').at(-1)}-${spec.version}.tgz`,unpackedSize:entries.reduce((n,e)=>n+Buffer.byteLength(e.data||''),0),fileCount:entries.length}};
 fs.writeFileSync(path.join(dir,'fixture.tgz'),archive);fs.writeFileSync(path.join(dir,'metadata.json'),JSON.stringify(metadata));fs.writeFileSync(path.join(dir,'spec.json'),JSON.stringify(spec));
 t.after(()=>{assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(dir,{recursive:true,force:true})});
 return {dir,base,spec,metadata,provider,receipt:path.join(base,provider,'installation.json')};
}
function harness(f,body,{mock=true}={}){
 const file=path.join(f.dir,'run-'+crypto.randomUUID()+'.ps1');
 fs.writeFileSync(file,`$ErrorActionPreference='Stop'\n. ${q(script)}\nInitialize-MotionProgress -Component ${q(f.provider)} -ProgressEvents\n${mock?`function Get-AssistantPackage {param($Name) return ([IO.File]::ReadAllText(${q(path.join(f.dir,'spec.json'))}) | ConvertFrom-Json)}\nfunction Receive-AssistantFile {param($Url,$File,$Limit) $source=if($Url.EndsWith('.tgz')){${q(path.join(f.dir,'fixture.tgz'))}}else{${q(path.join(f.dir,'metadata.json'))}};[IO.File]::Copy($source,$File)}\n`:''}try{\n${body}\n}catch{[Console]::Error.WriteLine($_.Exception.Message);exit 1}\n`);
 return file;
}
async function run(file,args=[]){
 return new Promise(resolve=>cp.execFile(ps,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',file,...args],{windowsHide:true,timeout:60000,maxBuffer:3*1024*1024},(error,stdout,stderr)=>resolve({status:error?.code??0,stdout,stderr})));
}
const psTest=(name,fn)=>test(name,{skip:process.platform!=='win32',timeout:90000},fn),ok=r=>assert.equal(r.status,0,r.stderr+'\n'+r.stdout),install=f=>`$null=Install-Assistant ${q(f.provider)} ${q(f.base)}`;
function clean(f){assert.equal(fs.readdirSync(f.base).some(x=>x.startsWith('.stage-')),false)}

for(const provider of Object.keys(cases))psTest(`${provider}: verified native package is complete, receipt relative and progress compatible`,async t=>{
 const f=fixture(t,provider),before=process.env.PATH,r=await run(harness(f,install(f)));ok(r);
 const receipt=JSON.parse(fs.readFileSync(f.receipt,'utf8'));assert.equal(receipt.provider,provider);assert.equal(receipt.version,f.spec.version);assert.equal(receipt.integrity,f.spec.integrity);
 assert.equal(path.isAbsolute(receipt.executable),false);const binary=path.resolve(path.dirname(f.receipt),receipt.executable);assert.ok(binary.startsWith(path.dirname(f.receipt)+path.sep));
 assert.equal(crypto.createHash('sha256').update(fs.readFileSync(binary)).digest('hex'),receipt.sha256);
 const release=receipt.executable.split('/').slice(0,2).join('/');assert.equal(fs.readFileSync(path.join(path.dirname(f.receipt),release,'package/README.md'),'utf8'),'Preserve the complete package');
 assert.equal(process.env.PATH,before);const events=r.stdout.split(/\r?\n/).filter(s=>s.startsWith('MOTION_INSTALL_PROGRESS '));assert.ok(events.length>=3);const {progress}=require('../install-progress.cjs');for(const e of events)assert.ok(progress(e),e);assert.equal(JSON.parse(events.at(-1).slice(24)).state,'done');clean(f);
});
psTest('reinstallation switches the receipt atomically and preserves the previous complete release',async t=>{
 const f=fixture(t);ok(await run(harness(f,install(f))));const old=JSON.parse(fs.readFileSync(f.receipt));ok(await run(harness(f,install(f))));const next=JSON.parse(fs.readFileSync(f.receipt));
 assert.notEqual(next.executable,old.executable);assert.ok(fs.existsSync(path.join(path.dirname(f.receipt),old.executable)));assert.equal(fs.readdirSync(path.join(path.dirname(f.receipt),'releases')).length,2);clean(f);
});
psTest('failed receipt publication preserves the original and removes only its owned new release',async t=>{
 const f=fixture(t);ok(await run(harness(f,install(f))));const old=fs.readFileSync(f.receipt);
 const r=await run(harness(f,`function Publish-AssistantReceipt {throw [OperationCanceledException]::new('cancel before commit')}\n${install(f)}`));assert.notEqual(r.status,0);assert.match(r.stderr,/cancel before commit/);assert.deepEqual(fs.readFileSync(f.receipt),old);assert.equal(fs.readdirSync(path.join(path.dirname(f.receipt),'releases')).length,1);clean(f);
});
psTest('corrupt package fails SHA512 before tar or publication and cleans its stage',async t=>{
 const f=fixture(t);fs.appendFileSync(path.join(f.dir,'fixture.tgz'),'corrupt');
 const r=await run(harness(f,`function Invoke-AssistantTar {throw 'tar must not run'}\n${install(f)}`));assert.notEqual(r.status,0);assert.match(r.stderr,/SHA512/);assert.equal(fs.existsSync(f.receipt),false);clean(f);
});
for(const [label,entry] of [
 ['traversal',{name:'package/../escape.txt',data:'unsafe'}],
 ['absolute',{name:'/absolute.txt',data:'unsafe'}],
 ['ADS',{name:'package/x:stream',data:'unsafe'}],
 ['reserved device',{name:'package/CON.txt',data:'unsafe'}],
 ['symbolic link',{name:'package/link',type:'2',link:'../../outside'}],
 ['hard link',{name:'package/hard',type:'1',link:'package/claude.exe'}],
 ['case collision',{name:'package/CLAUDE.exe',data:'MZ unsafe'}]
])psTest(`archive rejects ${label} before extraction`,async t=>{
 const f=fixture(t,'claude',[entry]),r=await run(harness(f,install(f)));assert.notEqual(r.status,0,r.stdout);assert.match(r.stderr,/archive|Chemin|Entree|Lien/);assert.equal(fs.existsSync(f.receipt),false);assert.equal(fs.existsSync(path.join(f.dir,'escape.txt')),false);clean(f);
});
psTest('concurrent installation cannot acquire the provider lock',async t=>{
 const f=fixture(t),target=path.join(f.base,'claude');
 const r=await run(harness(f,`$null=[IO.Directory]::CreateDirectory(${q(target)})\n$lock=[IO.File]::Open(${q(path.join(target,'.install.lock'))},[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)\ntry{${install(f)}}finally{$lock.Dispose()}`));assert.notEqual(r.status,0);assert.equal(fs.existsSync(f.receipt),false);clean(f);
});
psTest('junction destination is rejected without touching the outside target',async t=>{
 const f=fixture(t),outside=path.join(f.dir,'outside');fs.mkdirSync(f.base);fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'keep'),'original');fs.symlinkSync(outside,path.join(f.base,'claude'),'junction');
 const r=await run(harness(f,install(f)));assert.notEqual(r.status,0);assert.match(r.stderr,/Lien de destination/);assert.deepEqual(fs.readdirSync(outside),['keep']);
});
psTest('download byte limits apply to unknown lengths and short transfers',async t=>{
 const f=fixture(t),r=await run(harness(f,`foreach($total in @($null,10,2)){
 $source=New-Object IO.MemoryStream(,[byte[]](1,2,3));$target=New-Object IO.MemoryStream
 try{$failed=$false;try{$null=Copy-AssistantBounded $source $target 2 $total}catch{$failed=$true};if(-not $failed){throw 'bound missed'};if($target.Length -gt 2){throw 'oversize write'}}finally{$source.Dispose();$target.Dispose()}
 }
 $source=New-Object IO.MemoryStream(,[byte[]](1,2));$target=New-Object IO.MemoryStream
 try{$failed=$false;try{$null=Copy-AssistantBounded $source $target 5 4}catch{$failed=$true};if(-not $failed){throw 'short transfer accepted'}}finally{$source.Dispose();$target.Dispose()}`));ok(r);
});
psTest('registry identity, origin, integrity and compressed size metadata fail closed',async t=>{
 const f=fixture(t),r=await run(harness(f,`$spec=Get-AssistantPackage 'claude';$text=[IO.File]::ReadAllText(${q(path.join(f.dir,'metadata.json'))})
 foreach($kind in @('name','version','hash','url','size','cpu')){
 $m=$text | ConvertFrom-Json
 switch($kind){name{$m.name='other'} version{$m.version='latest'} hash{$m.dist.integrity='sha1-bad'} url{$m.dist.tarball='https://evil.test/file.tgz'} size{$m.dist.unpackedSize=2147483648} cpu{$m.cpu=@('arm64')}}
 $failed=$false;try{Assert-AssistantMetadata $m $spec}catch{$failed=$true};if(-not $failed){throw ('metadata accepted '+$kind)}
 }
 foreach($url in @('http://registry.npmjs.org/a','https://registry.npmjs.org.evil/a','https://user@registry.npmjs.org/a','https://registry.npmjs.org/a?x=1','https://registry.npmjs.org:444/a')){$failed=$false;try{$null=Assert-AssistantUrl $url}catch{$failed=$true};if(-not $failed){throw 'origin accepted'}}`));ok(r);
});
psTest('real HTTP download rejects redirects, oversized and short bodies; cancellation sends nothing',async t=>{
 const f=fixture(t),hits=[];let origin;
 const server=http.createServer((req,res)=>{
  hits.push(req.url);
  if(req.url==='/redirect'){res.writeHead(302,{Location:origin+'/trap'});res.end()}
  else if(req.url==='/declared'){res.writeHead(200,{'Content-Length':99999});res.end('x')}
  else if(req.url==='/streamed'){res.writeHead(200,{'Content-Type':'application/octet-stream'});res.end('x'.repeat(4096))}
  else if(req.url==='/short'){res.writeHead(200,{'Content-Length':100});res.write('x');setTimeout(()=>res.destroy(),40)}
  else res.end('unexpected');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
 t.after(()=>{server.closeAllConnections();server.close()});
 // Only the origin check is replaced inside this test process; production exposes
 // no alternate registry option. All request/redirect/byte-limit logic is real.
 const r=await run(harness(f,`function Assert-AssistantUrl {param($Url) return [Uri]$Url}
 foreach($kind in @('redirect','declared','streamed','short')){
 $failed=$false;try{Receive-AssistantFile (${q(origin)}+'/'+$kind) (Join-Path ${q(f.dir)} ($kind+'.bin')) 128}catch{$failed=$true}
 if(-not $failed){throw ('download accepted '+$kind)}
 }
 $cancel=Join-Path ${q(f.dir)} 'cancel';[IO.File]::WriteAllText($cancel,'cancel')
 Initialize-MotionProgress -Component 'claude' -CancelFile $cancel
 $failed=$false;try{Receive-AssistantFile ${q(origin+'/cancelled')} (Join-Path ${q(f.dir)} 'cancelled.bin') 128}catch{$failed=$true};if(-not $failed){throw 'cancellation ignored'}`,{mock:false}));
 ok(r);assert.deepEqual(hits,['/redirect','/declared','/streamed','/short']);
 for(const name of ['redirect','declared','streamed','short']){const file=path.join(f.dir,name+'.bin');if(fs.existsSync(file))assert.ok(fs.statSync(file).size<=128)}
});
psTest('cooperative cancellation aborts a pending HTTP read and closes its socket',async t=>{
 const f=fixture(t),cancel=path.join(f.dir,'cancel');let closed=false;
 const server=http.createServer((req,res)=>{res.on('close',()=>{closed=true});res.writeHead(200,{'Content-Length':100});res.write('x');setTimeout(()=>fs.writeFileSync(cancel,'cancel'),700)});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close()});
 const url='http://127.0.0.1:'+server.address().port;
 const r=await run(harness(f,`function Assert-AssistantUrl {param($Url) return [Uri]$Url}
 Initialize-AssistantTransfer
 Initialize-MotionProgress -Component 'claude' -CancelFile ${q(cancel)}
 $watch=[Diagnostics.Stopwatch]::StartNew()
 $cancelled=$false;try{Receive-AssistantFile ${q(url)} ${q(path.join(f.dir,'pending.bin'))} 128}catch [OperationCanceledException]{$cancelled=$true}
 if($watch.ElapsedMilliseconds -gt 5000){throw 'cancellation did not interrupt native transfer promptly'}
 if(-not $cancelled){throw 'pending read not cancelled'}`,{mock:false}));ok(r);assert.equal(closed,true);
});
psTest('cooperative cancellation after extraction keeps the prior receipt and cleans the new stage',async t=>{
 const f=fixture(t);ok(await run(harness(f,install(f))));const old=fs.readFileSync(f.receipt),cancel=path.join(f.dir,'cancel');
 const r=await run(harness(f,`$script:realExpand=\${function:Expand-AssistantPackage}
 function Expand-AssistantPackage {param($Archive,$Destination,$ExpectedBytes,$ExpectedFiles) & $script:realExpand $Archive $Destination $ExpectedBytes $ExpectedFiles;[IO.File]::WriteAllText(${q(cancel)},'cancel')}
 Initialize-MotionProgress -Component 'claude' -CancelFile ${q(cancel)}
 ${install(f)}`));assert.notEqual(r.status,0);assert.match(r.stderr,/annulee/);assert.deepEqual(fs.readFileSync(f.receipt),old);assert.equal(fs.readdirSync(path.join(path.dirname(f.receipt),'releases')).length,1);clean(f);
});
psTest('public CancelFile argument prevents even the first download and reports cancellation',async t=>{
 const f=fixture(t),cancel=path.join(f.dir,'cancel');fs.writeFileSync(cancel,'cancel');
 const r=await run(script,['-Provider','claude','-Root',f.base,'-CancelFile',cancel,'-ProgressEvents']);assert.notEqual(r.status,0);assert.equal(fs.existsSync(f.base),false);
 const events=r.stdout.split(/\r?\n/).filter(s=>s.startsWith('MOTION_INSTALL_PROGRESS ')).map(s=>JSON.parse(s.slice(24)));assert.equal(events.at(-1).state,'cancelled');
});
psTest('native transfer handles fragmented 16 MiB HTTP without a PowerShell wait per chunk',async t=>{
 const f=fixture(t),size=16*1024*1024,block=Buffer.alloc(16384,0x71),file=path.join(f.dir,'large.bin');
 const server=http.createServer((req,res)=>{
  res.writeHead(200,{'Content-Length':size});let sent=0;
  const pump=()=>{while(sent<size){sent+=block.length;if(!res.write(block)){res.once('drain',pump);return}}res.end()};pump();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close()});
 const r=await run(harness(f,`function Assert-AssistantUrl {param($Url) return [Uri]$Url}
 Initialize-AssistantTransfer
 $watch=[Diagnostics.Stopwatch]::StartNew()
 Receive-AssistantFile ${q('http://127.0.0.1:'+server.address().port)} ${q(file)} ${size}
 [Console]::Out.WriteLine('TRANSFER_MS '+$watch.ElapsedMilliseconds)
 if($watch.ElapsedMilliseconds -gt 20000){throw 'native transfer too slow'}`,{mock:false}));ok(r);
 const actual=fs.readFileSync(file);assert.equal(actual.length,size);assert.equal(crypto.createHash('sha256').update(actual).digest('hex'),crypto.createHash('sha256').update(Buffer.alloc(size,0x71)).digest('hex'));
 const events=r.stdout.split(/\r?\n/).filter(s=>s.startsWith('MOTION_INSTALL_PROGRESS ')).map(s=>JSON.parse(s.slice(24))).filter(e=>e.stage==='download');assert.ok(events.length>=2&&events.length<110,'progress is sampled, not emitted per chunk');assert.equal(events.at(-1).completed,size);assert.equal(events.at(-1).total,size);
 t.diagnostic(r.stdout.match(/TRANSFER_MS \d+/)?.[0]||'missing transfer timing');
});
