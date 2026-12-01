'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process');
const stable=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
function compare(a,b){
 if(!stable.test(a)||!stable.test(b))throw Error('Version de publication invalide');
 const x=a.split('.').map(BigInt),y=b.split('.').map(BigInt);
 for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]>y[i]?1:-1;
 return 0;
}
function plan({version,commit,release,tagCommit,publishedTags=[]}){
 if(!stable.test(version)||!/^[a-f0-9]{40}$/.test(commit))throw Error('Version ou commit invalide');
 if(release&&!release.draft)return {skip:true,latest:false};
 if(release&&(release.tag_name!==`v${version}`||release.target_commitish!==commit))throw Error('Le brouillon appartient à un autre commit');
 if(tagCommit&&tagCommit!==commit)throw Error('Le tag appartient à un autre commit');
 const versions=publishedTags.map(tag=>tag.replace(/^v/,''));
 if(versions.some(v=>!stable.test(v)))throw Error('Version publiée non reconnue : vérifier manuellement le dernier téléchargement');
 return {skip:false,latest:versions.every(v=>compare(version,v)>0)};
}
const assetNames=['Motion-Studio-Setup.exe','SHA256.txt','GUIDE.md','THIRD-PARTY-NOTICES.md','VIDEO-PROCESS.md','Papier-en-mouvement.motionpack','version.json'];
function bundle(dir,version,commit){
 const names=fs.readdirSync(dir).sort();
 if(JSON.stringify(names)!==JSON.stringify([...assetNames].sort()))throw Error('Liste des téléchargements inattendue');
 for(const name of names){const s=fs.lstatSync(path.join(dir,name));if(!s.isFile()||s.isSymbolicLink())throw Error('Fichier de distribution invalide');}
 const manifest=JSON.parse(fs.readFileSync(path.join(dir,'version.json'),'utf8').replace(/^\uFEFF/,''));
 const hash=crypto.createHash('sha256').update(fs.readFileSync(path.join(dir,'Motion-Studio-Setup.exe'))).digest('hex');
 if(manifest.version!==version||manifest.commit!==commit||manifest.sha256!==hash)throw Error('Installateur et version ne correspondent pas');
 if(fs.readFileSync(path.join(dir,'SHA256.txt'),'utf8').replace(/^\uFEFF/,'').trim()!==`${hash}  Motion-Studio-Setup.exe`)throw Error('Empreinte de distribution incorrecte');
 return {hash,names};
}
function gh(args){return cp.execFileSync('gh',args,{encoding:'utf8',windowsHide:true,maxBuffer:16000000,stdio:['ignore','pipe','pipe']}).trim();}
function api(endpoint,{missing=false,paginate=false,fields={}}={}){
 try{return JSON.parse(gh(['api',...(paginate?['--paginate','--slurp']:[]),endpoint,'-H','Cache-Control: no-cache',...Object.entries(fields).flatMap(([k,v])=>['--raw-field',`${k}=${v}`])]));}
 catch(e){
  if(missing){try{if(String(JSON.parse(String(e.stdout)).status)==='404')return null;}catch{}}
  // Never treat authentication, quota or transport failures as a missing release.
  throw Error(`Lecture GitHub impossible : ${endpoint}`);
 }
}
function resolveTag(repo,tag,readApi=api){
 let ref=readApi(`repos/${repo}/git/ref/tags/${tag}`,{missing:true});
 if(!ref)return null;
 let object=ref.object;
 for(let i=0;object.type==='tag'&&i<5;i++)object=readApi(`repos/${repo}/git/tags/${object.sha}`).object;
 if(object.type!=='commit')throw Error('Tag impossible à résoudre');
 return object.sha;
}
function findRelease(repo,tag,readApi=api){
 const published=readApi(`repos/${repo}/releases/tags/${tag}`,{missing:true});
 if(published)return published;
 // Match gh's draft lookup: query the pending tag directly, then reread by ID.
 // A release list immediately after creation can still omit the new draft.
 const [owner,name]=repo.split('/');
 const result=readApi('graphql',{fields:{query:'query($owner: String!, $name: String!, $tag: String!) { repository(owner: $owner, name: $name) { release(tagName: $tag) { databaseId } } }',owner,name,tag}});
 const repository=result?.data?.repository;
 if(!repository||!Object.hasOwn(repository,'release'))throw Error('Recherche du brouillon non vérifiée');
 if(repository.release===null)return null;
 const id=repository.release.databaseId;
 if(!Number.isSafeInteger(id)||id<=0)throw Error('Identifiant de version invalide');
 return readApi(`repos/${repo}/releases/${id}`);
}
function publish({readApi=api,call=gh,env=process.env,dir=path.resolve('release-files'),log=console.log}={}){
 const {GH_REPO:repo,VERSION:version,TARGET_COMMIT:commit}=env;
 if(repo!=='pascalquilici2b-collab/motion-studio')throw Error('Dépôt de publication inattendu');
 if(!stable.test(version||'')||!/^[a-f0-9]{40}$/.test(commit||''))throw Error('Version ou commit invalide');
 if(readApi(`repos/${repo}`).private!==false)throw Error('La publication attend le dépôt public autorisé');
 const files=bundle(dir,version,commit),tag=`v${version}`;
 const read=()=>findRelease(repo,tag,readApi),tagCommit=()=>resolveTag(repo,tag,readApi);
 const publishedTags=()=>readApi(`repos/${repo}/releases?per_page=100`,{paginate:true}).flat().filter(r=>!r.draft&&!r.prerelease).map(r=>r.tag_name);
 let release=read();
 let state=plan({version,commit,release,tagCommit:tagCommit(),publishedTags:publishedTags()});
 if(state.skip){log(`Version déjà publiée, conservée : ${tag}`);return;}
 if(!release){
  const notes=path.join(path.dirname(dir),'release-notes.md');
  fs.writeFileSync(notes,`Motion Studio ${version}\n\nTélécharger Motion-Studio-Setup.exe. Consulter GUIDE.md pour la configuration.\n\nSources : ${commit}\n`);
  call(['release','create',tag,'--repo',repo,'--target',commit,'--title',`Motion Studio ${version}`,'--draft','--notes-file',notes]);
 }
 // Recheck identity before replacing incomplete draft assets.
 release=read();
 if(!release)throw Error('Brouillon introuvable');
 state=plan({version,commit,release,tagCommit:tagCommit(),publishedTags:publishedTags()});
 if(state.skip){log(`Version déjà publiée, conservée : ${tag}`);return;}
 call(['release','upload',tag,...files.names.map(n=>path.join(dir,n)),'--repo',repo,'--clobber']);
 release=read();
 if(!release)throw Error('Brouillon introuvable après envoi');
 state=plan({version,commit,release,tagCommit:tagCommit(),publishedTags:publishedTags()});
 if(state.skip)throw Error('La version a été publiée pendant son envoi : vérifier manuellement');
 if(release.assets.length!==files.names.length||files.names.some(n=>!release.assets.some(a=>a.name===n&&a.state==='uploaded')))throw Error('Téléchargements incomplets');
 const exe=release.assets.find(a=>a.name==='Motion-Studio-Setup.exe');
 if(exe.digest!==`sha256:${files.hash}`)throw Error('Empreinte GitHub différente de l’installateur');
 call(['release','edit',tag,'--repo',repo,'--draft=false',`--latest=${state.latest}`]);
 const final=read();
 if(final?.draft!==false||tagCommit()!==commit)throw Error('Publication finale non vérifiée');
 if(state.latest&&readApi(`repos/${repo}/releases/latest`).tag_name!==tag)throw Error('Dernier téléchargement non vérifié');
 log(final.html_url);
}
module.exports={compare,plan,bundle,assetNames,findRelease,publish};
if(require.main===module){try{publish();}catch(e){console.error(e.message);process.exitCode=1;}}
