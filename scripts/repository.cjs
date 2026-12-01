'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..');
const read=n=>JSON.parse(fs.readFileSync(path.join(root,n),'utf8'));
const git=args=>cp.execFileSync('git',args,{cwd:root,encoding:'utf8',windowsHide:true,maxBuffer:16000000});
function versions(){const p=read('package.json'),lock=read('package-lock.json'),plugin=read('plugin/.claude-plugin/plugin.json'),market=read('.claude-plugin/marketplace.json');if(!/^\d+\.\d+\.\d+$/.test(p.version)||[lock.version,lock.packages[''].version,plugin.version,market.plugins.find(p=>p.name==='motion-studio').version].some(v=>v!==p.version))throw Error('Versions application/plugin incohérentes');return p.version}
function bump(next){const current=versions();if(!/^\d+\.\d+\.\d+$/.test(next))throw Error('Version attendue : 0.4.1');const a=next.split('.').map(Number),b=current.split('.').map(Number);let cmp=0;for(let i=0;i<3;i++){if(a[i]!==b[i]){cmp=a[i]-b[i];break}}if(cmp<=0)throw Error('La nouvelle version doit augmenter');for(const name of ['package.json','package-lock.json','plugin/.claude-plugin/plugin.json','.claude-plugin/marketplace.json']){const p=read(name);if(name.endsWith('marketplace.json'))p.plugins.find(p=>p.name==='motion-studio').version=next;else{p.version=next;if(p.packages)p.packages[''].version=next}fs.writeFileSync(path.join(root,name),JSON.stringify(p,null,2)+'\n')}return next}
function inspect(name,bytes){
 name=name.replaceAll('\\','/');
 if(/(^|\/)(\.env(?:\.|$)|\.mcp\.json$|bridge\.json$|credentials|\.claude\/|\.codex\/)|\.(exe|msi|dll|pdb|pem|key|onnx|safetensors|ckpt)$/i.test(name))throw Error('Fichier privé ou binaire de distribution exclu : '+name);
 if(bytes.length>50*1024**2)throw Error('Fichier trop volumineux pour les sources : '+name);
 const secret=/(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-(?:ant|proj)-[A-Za-z0-9_-]{30,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/;
 // Scan all bytes: binary containers and UTF-16 exports can also contain credentials.
 const candidates=[bytes.toString('utf8')];
 if(bytes.includes(0)){
  candidates.push(bytes.toString('utf16le'),bytes.subarray(1).toString('utf16le'));
  const swapped=Buffer.from(bytes.subarray(0,bytes.length-bytes.length%2));
  swapped.swap16();candidates.push(swapped.toString('utf16le'));
 }
 if(candidates.some(text=>secret.test(text)))throw Error('Secret potentiel détecté dans '+name);
}
function audit(){const names=[...new Set(git(['ls-files','--cached','--others','--exclude-standard','-z']).split('\0').filter(Boolean))];let count=0,size=0;for(const name of names){const file=path.join(root,name);if(!fs.existsSync(file))continue;const stat=fs.lstatSync(file);if(stat.isSymbolicLink())throw Error('Lien non portable : '+name);if(!stat.isFile())continue;const bytes=fs.readFileSync(file);inspect(name,bytes);count++;size+=bytes.length}return {files:count,bytes:size,version:versions()}}
module.exports={inspect,versions,bump,audit};
if(require.main===module){try{const mode=process.argv[2];if(mode==='versions')console.log(versions());else if(mode==='bump')console.log(bump(process.argv[3]));else if(mode==='audit')console.log(JSON.stringify(audit()));else throw Error('Commande : audit, versions, bump')}catch(e){console.error(e.message);process.exitCode=1}}
