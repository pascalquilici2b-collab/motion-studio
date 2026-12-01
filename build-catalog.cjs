// Assemble locally installed public libraries without user projects or account settings.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const base=path.resolve(__dirname,'..'),dest=path.join(__dirname,'plugin');
const lock=JSON.parse(fs.readFileSync(path.join(base,'skills-lock.json'))).skills;
const registry=JSON.parse(fs.readFileSync(path.join(os.homedir(),'.claude/plugins/installed_plugins.json'))).plugins;
const sources=path.join(process.env.LOCALAPPDATA,'MotionStudio','skill-sources');
const sourceDirs={'greensock/gsap-skills':'gsap','remotion-dev/skills':'remotion','pbakaus/impeccable':'impeccable','LottieFiles/motion-design-skill':'motion-design','xikhar/papercraft':'papercraft'};
const catalog=[];
function copy(src,to){fs.mkdirSync(to,{recursive:true});for(const e of fs.readdirSync(src,{withFileTypes:true})){if(/^(node_modules|\.git|\.venv|__pycache__|\.DS_Store)$/.test(e.name))continue;const s=path.join(src,e.name),d=path.join(to,e.name);if(e.isDirectory())copy(s,d);else if(e.isFile()&&!/\.(exe|dll|pdb|pyc|log)$/i.test(e.name))fs.writeFileSync(d,fs.readFileSync(s))}}
function add(src,id,source,version){const to=path.join(dest,'library',id);copy(src,to);catalog.push({id,name:id,file:`library/${id}/SKILL.md`,source,version:version||'installed',location:'bundled'})}
for(const entry of fs.readdirSync(path.join(base,'.claude/skills'),{withFileTypes:true})){
 if(!entry.isDirectory()||['studio-local','motion-studio'].includes(entry.name))continue;
 const repo=lock[entry.name]?.source||'xikhar/papercraft';const sourceRoot=path.join(sources,sourceDirs[repo]);
 const relative=lock[entry.name]?.skillPath||'skills/papercraft/SKILL.md';const src=path.dirname(path.join(sourceRoot,relative));if(!fs.existsSync(path.join(src,'SKILL.md')))throw Error('Source manquante : '+src);
 const version=require('node:child_process').execFileSync('git',['-C',sourceRoot,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
 add(src,entry.name,'https://github.com/'+repo,version);
 const notice=path.join(dest,'licenses',sourceDirs[repo]);fs.mkdirSync(notice,{recursive:true});for(const f of fs.readdirSync(sourceRoot))if(/^(LICENSE|NOTICE|COPYING)/.test(f)&&fs.statSync(path.join(sourceRoot,f)).isFile())fs.copyFileSync(path.join(sourceRoot,f),path.join(notice,f));
}
for(const [key,entries] of Object.entries(registry)){
 if(!/^(anidoodle|unslop|hallmark|motion2code|hyperframes|blender-agent-skills)@/.test(key))continue;
 const pkg=entries[0],src=pkg.installPath;const skillRoot=fs.existsSync(path.join(src,'skills'))?path.join(src,'skills'):src;
 for(const e of fs.readdirSync(skillRoot,{withFileTypes:true}))if(e.isDirectory()&&fs.existsSync(path.join(skillRoot,e.name,'SKILL.md')))add(path.join(skillRoot,e.name),e.name,key,pkg.version);
 const notice=path.join(dest,'licenses',key.split('@')[0]);fs.mkdirSync(notice,{recursive:true});
 for(const f of fs.readdirSync(src))if(/^(LICENSE|NOTICE)/.test(f)&&fs.statSync(path.join(src,f)).isFile())fs.copyFileSync(path.join(src,f),path.join(notice,f));
}
const recipes={
 direction:'Lire le brief et le projet partagé. Définir le sujet, le format, la durée et une intention visuelle. Respecter les textes et la marque fournis. Ne pas ajouter de slogans. Charger une seule compétence de moteur, puis les options cochées. Les chiffres sont des choix artistiques à adapter, pas des lois universelles.',
 timing:'Une horloge commune en frames. Animation pure en fonction du temps : chercher une image doit donner le même résultat qu’une lecture séquentielle. Ajuster durées, anticipation, amortissement et contacts. Ne pas imposer un retard audio systématique. Ne pas promettre une boucle continue si la dernière pose ne rejoint pas la première.',
 quality:'Vérifier au moins une image par scène et la lecture réelle. Contrôler cadrage, lisibilité, contacts et absence de gels non intentionnels. Tester le seek déterministe, les dimensions, le nombre de frames et le MP4 final. Les exports de cet éditeur sont muets. Les 3 styles intégrés sont des modèles simples, pas le moteur Papercraft ou Blender.',
 sound:'Option choisie par l’utilisateur. Produire et mixer le son dans un moteur externe (Remotion/HyperFrames/Blender). L’éditeur 0.1 ne contient pas de piste audio. Ne pas dire qu’un son a été ajouté au projet intégré ; livrer un rendu externe et son projet source.',
 brand:'Réutiliser uniquement les couleurs, textes et assets fournis. Vérifier le contraste et la lisibilité à la taille de diffusion. Si aucune charte n’est disponible, utiliser une palette sobre et réversible sans inventer des règles de marque.'
};
for(const [id,text] of Object.entries(recipes)){fs.mkdirSync(path.join(dest,'recipes'),{recursive:true});fs.writeFileSync(path.join(dest,'recipes',id+'.md'),text+'\n');catalog.push({id,name:id,file:'recipes/'+id+'.md',source:'Motion Studio',version:'0.1.0',location:'bundled'})}
for(const [id,target] of Object.entries({blender:'blender-core',materials:'blender-pbr-materials',remotion:'remotion-best-practices',captions:'remotion-captions'})){const original=catalog.find(x=>x.id===target);if(original)catalog.push({...original,id,aliasOf:target})}
fs.writeFileSync(path.join(dest,'catalog.json'),JSON.stringify(catalog,null,2));
console.log(catalog.length+' entrées assemblées');
