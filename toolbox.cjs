'use strict';
// Inventory never starts an app, downloads a package, selects a skill or edits a project.
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const MODEL_SHA256 = '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8';
const file = p => { try { const s = fs.statSync(p); return s.isFile() && s.size > 0; } catch { return false; } };
const json = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
function findFile(dir, name, depth = 2) {
  if (file(path.join(dir, name))) return path.join(dir, name);
  if (depth <= 0) return null;
  try {
    for (const e of fs.readdirSync(dir, {withFileTypes: true}).sort((a,b) => a.name.localeCompare(b.name))) {
      if (e.isDirectory() && !e.isSymbolicLink()) { const hit = findFile(path.join(dir, e.name), name, depth - 1); if (hit) return hit; }
    }
  } catch { /* Missing/unreadable is not installed. */ }
  return null;
}
function defaultResources() {
  return process.resourcesPath && fs.existsSync(path.join(process.resourcesPath,'plugin')) ? process.resourcesPath : __dirname;
}
function paths(resources = defaultResources(), options = {}) {
  const local = options.localAppData ?? process.env.LOCALAPPDATA;
  // Never interpret absent LOCALAPPDATA as a relative install in the current directory.
  const base = local ? path.resolve(local, 'MotionStudio') : null;
  const at = (...parts) => base ? path.join(base, ...parts) : null;
  return {
    resources: path.resolve(resources), root: path.resolve(options.root || path.join(resources, '..')), base,
    vendorDir: path.resolve(options.vendorDir || path.join(__dirname,'vendor')),
    remotionHome: at('engines','remotion'), hyperframesHome: at('engines','hyperframes'),
    rembgPython: at('rembg', 'venv', 'Scripts', 'python.exe'), rembgModel: at('rembg', 'models', 'u2netp.onnx'),
    rembgHome: at('rembg'), realesrgan: at('realesrgan', 'realesrgan-ncnn-vulkan.exe'),
    realesrganModels: at('realesrgan', 'models'),
    blender: base ? findFile(at('blender'), 'blender.exe') : null,
    comfyPython: at('comfy-venv', 'Scripts', 'python.exe'), comfyMain: at('ComfyUI', 'main.py'),
    excalidraw: at('excalidraw', 'node_modules', 'vite', 'bin', 'vite.js'),
    openDesign: local ? path.join(local, 'Programs', 'Open Design', 'Open Design.exe') : null
  };
}
const guides = [
  ['anidoodle', 'Anidoodle', 'anidoodle/SKILL.md', 'https://github.com/alexgreensh/anidoodle', 'Apache-2.0; médias soumis à leurs notices'],
  ['papercraft', 'Papercraft', 'papercraft/SKILL.md', 'https://github.com/xikhar/papercraft', 'MIT'],
  ['mg-styles', 'mg-styles-15', 'mg-styles-15/SKILL.md', 'https://github.com/Vincentwei1021/mg-styles-15', 'MIT · Vincentwei1021'],
  ['unslop', 'Unslop', 'unslop/SKILL.md', 'https://github.com/heydamir/unslop', 'CC-BY-4.0 · crédit Damir Sokolovsky'],
  ['hallmark', 'Hallmark', 'hallmark/SKILL.md', 'https://github.com/Nutlope/hallmark', 'MIT'],
  ['motion-playbook', 'Motion Playbook', 'motion-playbook/SKILL.md', 'Motion Studio · adaptation locale originale', 'Guide local; aucune relicence des sources citées']
];
const libraries = [
  ['three', 'Three.js', 'three', 'https://github.com/mrdoob/three.js'],
  ['gsap', 'GSAP', 'gsap', 'https://github.com/greensock/GSAP'],
  ['lottie', 'Lottie', 'lottie-web', 'https://github.com/airbnb/lottie-web'],
  ['remotion', 'Remotion', 'remotion', 'https://github.com/remotion-dev/remotion'],
  ['hyperframes', 'HyperFrames', 'hyperframes', 'https://github.com/heygen-com/hyperframes']
];
function packageInfo(root, name) {
  const manifest = path.join(root, 'node_modules', name, 'package.json'), data = json(manifest);
  // A package declaration/lockfile/skill or npx script is not an installed runtime.
  const bin = typeof data?.bin === 'string' ? data.bin : Object.values(data?.bin || {})[0];
  const entry = data && path.resolve(path.dirname(manifest), bin || data.main || 'index.js');
  const relative = entry && path.relative(path.dirname(manifest), entry);
  const valid = relative && !path.isAbsolute(relative) && !relative.startsWith('..' + path.sep) && relative !== '..';
  return {manifest, version: data?.version, license: data?.license, path: entry, installed: Boolean(data?.name === name && valid && file(entry))};
}
function bundledInfo(vendorDir, id) {
  const names={three:['three.module.js','three.core.js'],gsap:['gsap.min.js'],lottie:['lottie.min.js']}[id];
  if (!names) return null;
  const entries=names.map(name=>path.join(vendorDir,name));
  if (!entries.every(file)) return null;
  try {
    const text=fs.readFileSync(entries.at(-1),'utf8');
    const version=id==='three'?/REVISION\s*=\s*['"]([^'"]+)/.exec(text)?.[1]
      :id==='gsap'?/GSAP\s+([\d.]+)/.exec(text)?.[1]:/version\s*[:=]\s*['"]([\d.]+)/.exec(text)?.[1];
    return {installed:true,path:entries[0],requirements:entries,origin:'bundled',version:version || 'unknown',license:id==='gsap'?'GSAP standard license · https://gsap.com/standard-license':'MIT'};
  } catch { return null; }
}
function list(resources = defaultResources(), options = {}) {
  const p = paths(resources, options);
  const items = guides.map(([id,name,relative,source,license]) => {
    const location = path.join(p.resources, 'plugin', 'library', relative), installed = file(location);
    return {id,name,installed,kind:'guide',detail: installed
      ? id === 'mg-styles' ? 'Bibliothèque locale : 15 prompts, grille de revue et modèle de brief. Films et audio non inclus.' : 'Instructions lisibles du plugin; aucun moteur activé.'
      : 'Guide absent de la bibliothèque du plugin.',source,path:location,license};
  });
  const engine = (id,name,source,location,requirements,detail,license) => items.push({id,name,kind:'engine',installed:requirements.every(file),detail,source,path:location,requirements,license});
  engine('blender','Blender','https://projects.blender.org/blender/blender',p.blender,[p.blender], 'Exécutable local; connecteur 9876 vérifié séparément.', 'GPL-3.0-or-later');
  engine('comfy','ComfyUI','https://github.com/Comfy-Org/ComfyUI',p.comfyPython,[p.comfyPython,p.comfyMain], 'Python et main.py; API et modèles non déduits de leur présence.', 'GPL-3.0; modèles sous licences distinctes');
  engine('excalidraw','Excalidraw','https://github.com/excalidraw/excalidraw',p.excalidraw,[p.excalidraw,p.base && path.join(p.base,'excalidraw','node_modules','@excalidraw','excalidraw','dist','prod','index.js')], 'Application web locale; HTTP 5179, sans API health dédiée.', 'MIT');
  engine('open-design','Open Design','https://github.com/nexu-io/open-design',p.openDesign,[p.openDesign,p.openDesign && path.join(path.dirname(p.openDesign),'resources','app','prebundled','daemon','daemon-cli.mjs')], 'Application dans LocalAppData/Programs; données dans MotionStudio/open-design-data; API 7456.', 'Voir LICENSE de la distribution / du dépôt correspondant à la version');
  for (const [id,name,pkg,source] of libraries) {
    let found = bundledInfo(p.vendorDir,id) || {...packageInfo(p.root, pkg),origin:'node_modules'};
    if (id === 'hyperframes' && !found.installed) {
      const separate = packageInfo(path.join(p.root,'hyperframes'), pkg);
      if (separate.installed) found = {...separate,origin:'node_modules'};
    }
    const installPath=id==='remotion'?p.remotionHome:id==='hyperframes'?p.hyperframesHome:null;
    if (!found.installed && installPath) {
      const isolated=packageInfo(installPath,pkg);
      const cli=id==='remotion'?packageInfo(installPath,'@remotion/cli'):isolated;
      if (isolated.installed && cli.installed) found={...isolated,origin:'isolated',cli:cli.path,requirements:[isolated.path,cli.path]};
    }
    const guideName={remotion:'remotion-best-practices',hyperframes:'hyperframes'}[id];
    const guidePath=guideName && path.join(p.resources,'plugin','library',guideName,'SKILL.md');
    items.push({id,name,kind:'engine',...found,source,...(guidePath?{guidePath,guideAvailable:file(guidePath)}:{}),...(installPath?{installPath,installComponent:id}:{}),detail:found.installed
      ? `${found.origin==='bundled'?'Bibliothèque embarquée dans vendor':found.origin==='isolated'?'Runtime isolé LocalAppData':'Paquet local'} ${found.version}; rendu et navigateur non testés par cet inventaire.`
      : `Moteur absent.${file(guidePath)?' Guide du plugin disponible séparément.':''}${installPath?' Installation optionnelle : provision.ps1 -Component '+id+' dans '+installPath+'.':''} Une compétence ou une commande npx ne constitue pas une installation.`});
  }
  engine('rembg','rembg · détourage','https://github.com/danielgatis/rembg',p.rembgPython,[p.rembgPython,p.rembgModel], 'CPU ONNX, u2netp local; images fixes, sortie PNG alpha.', 'rembg MIT; U-2-Net Apache-2.0');
  engine('realesrgan','Real-ESRGAN ncnn Vulkan','https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan',p.realesrgan,[p.realesrgan,...['param','bin'].map(e => p.realesrganModels && path.join(p.realesrganModels,`realesrgan-x4plus.${e}`))], 'Windows Vulkan AMD/Intel/NVIDIA; x4plus ×4; images fixes. Pilote testé seulement par un traitement réel.', 'Wrapper MIT; Real-ESRGAN BSD-3-Clause; notices ncnn et dépendances');
  return items;
}
function execute(exe, args, timeout, env, input) {
  return new Promise(resolve => {
    const child=cp.execFile(exe,args,{timeout,windowsHide:true,maxBuffer:65536,env:env || process.env},(error,stdout,stderr) => resolve({ok:!error,code:error ? error.code ?? null : 0,timedOut:Boolean(error?.killed),text:(stdout+'\n'+stderr).trim(),error:error?.killed ? 'Délai de diagnostic dépassé; fonctionnement inconnu' : error?.message}));
    if (input!==undefined && child?.stdin) { child.stdin.on('error',()=>{});child.stdin.end(input); }
  });
}
function httpHealth(port, route, validate, timeout) {
  const endpoint = `http://127.0.0.1:${port}${route}`;
  return new Promise(resolve => {
    let settled = false;
    const finish = result => { if (!settled) { settled = true; clearTimeout(timer); resolve({endpoint,...result}); } };
    const req = http.get(endpoint,res => {
      let body = '', bytes = 0;
      res.on('data',chunk => { bytes += chunk.length; if (bytes > 131072) { finish({ok:false,detail:'Réponse trop volumineuse'}); req.destroy(); } else body += chunk; });
      res.on('error',e => finish({ok:false,detail:e.message}));
      res.on('end',() => {
        try { const valid = res.statusCode === 200 && validate(body); finish({ok:Boolean(valid),status:res.statusCode,detail:valid ? 'Réponse de service reconnue' : 'Réponse HTTP non reconnue'}); }
        catch { finish({ok:false,status:res.statusCode,detail:'Réponse de service invalide'}); }
      });
    });
    const timer = setTimeout(() => { finish({ok:false,detail:'Délai dépassé'}); req.destroy(); },timeout);
    req.on('error',e => finish({ok:false,detail:e.code || e.message}));
  });
}
function blenderHealth(port, timeout) {
  return new Promise(resolve => {
    let body = '', settled = false;
    const socket = net.createConnection({host:'127.0.0.1',port});
    const timer = setTimeout(() => finish(false,'Délai dépassé'),timeout);
    function finish(ok,detail) { if (!settled) { settled=true; clearTimeout(timer); socket.destroy(); resolve({ok,detail,endpoint:`tcp://127.0.0.1:${port}`,protocol:'blender-mcp ping'}); } }
    socket.on('connect',() => socket.write(JSON.stringify({type:'ping',params:{}})));
    socket.on('data',chunk => {
      body += chunk; if (body.length > 65536) return finish(false,'Réponse trop volumineuse');
      try { const r=JSON.parse(body); finish(r.status === 'success' && r.result?.pong === true,'Réponse ping du connecteur'); } catch { /* Wait for the complete JSON message. */ }
    });
    socket.on('error',e => finish(false,e.code || e.message));
    socket.on('end',() => finish(false,'Réponse ping incomplète'));
  });
}
async function doctor(resources = defaultResources(), options = {}) {
  const p=paths(resources,options), timeout=options.timeoutMs ?? 30000, ports={blender:9876,comfy:8188,excalidraw:5179,'open-design':7456,...options.ports};
  const node=options.node || process.execPath;
  const nodeEnv={...process.env,ELECTRON_RUN_AS_NODE:'1'};
  const items = await Promise.all(list(resources,options).map(async item => {
    const checks = {};
    if (item.kind === 'guide') return {...item,state:item.installed?'guide':'missing',checks};
    if (item.installed) {
      let probe;
      if (item.id === 'blender') probe = await execute(item.path,['--version'],timeout);
      else if (item.id === 'comfy') probe = await execute(item.path,['-I','-B','-c','import sys; print(sys.version)'],timeout);
      else if (item.id === 'rembg') {
        const valid = crypto.createHash('sha256').update(fs.readFileSync(p.rembgModel)).digest('hex') === MODEL_SHA256;
        checks.model={ok:valid,path:p.rembgModel,detail:valid?'SHA256 u2netp conforme':'SHA256 u2netp incorrect'};
        probe = await execute(item.path,['-I','-B','-c','import rembg, onnxruntime; from importlib.metadata import version; print(version("rembg"), onnxruntime.get_available_providers())'],timeout,{...process.env,NUMBA_DISABLE_JIT:'1',OMP_NUM_THREADS:'2'});
      } else if (item.id === 'realesrgan') {
        probe=await execute(item.path,['-h'],timeout);
        probe.ok=[0,1,-1,4294967295].includes(probe.code) && /Usage: realesrgan-ncnn-vulkan/.test(probe.text);
        checks.vulkan={ok:null,detail:'Aide seulement; pilote et inférence à vérifier sur une image synthétique.'};
      } else if (item.id === 'open-design') {
        probe=await execute(item.path,['-e','console.log(process.versions.electron || process.versions.node)'],timeout,nodeEnv);
      } else if (item.origin==='bundled') {
        // Read with Electron's asar-aware fs in the parent, then check stdin. No OS path into asar.
        const probes=await Promise.all(item.requirements.map(location=>execute(node,['--input-type=module','--check'],timeout,nodeEnv,fs.readFileSync(location,'utf8'))));
        probe=probes.find(p=>!p.ok) || probes[0];
        checks.render={ok:null,detail:'Sources vendor analysées (y compris Three core); rendu navigateur/GPU non exercé.'};
      } else {
        // Check the actual entry, without invoking npx or any CLI that may download/phone home.
        const probes=await Promise.all((item.requirements || [item.path]).map(location=>execute(node,['--check',location],timeout,nodeEnv)));
        probe=probes.find(p=>!p.ok) || probes[0];
        checks.render={ok:null,detail:'Entrée JavaScript vérifiée; DOM, dépendances et rendu non exercés.'};
      }
      checks.executable={ok:probe.timedOut?null:probe.ok,code:probe.code,timedOut:probe.timedOut,detail:(probe.ok ? probe.text || 'Entrée JavaScript analysée' : probe.error || probe.text).slice(0,1200)};
    }
    if (item.id === 'blender') checks.service=await blenderHealth(ports.blender,timeout);
    if (item.id === 'comfy') checks.service=await httpHealth(ports.comfy,'/system_stats',body=>{const r=JSON.parse(body);return typeof r.system?.comfyui_version === 'string' && Array.isArray(r.devices);},timeout);
    if (item.id === 'open-design') checks.service=await httpHealth(ports['open-design'],'/api/health',body=>{const r=JSON.parse(body);return r.ok === true && typeof r.version === 'string';},timeout);
    if (item.id === 'excalidraw') checks.service={...await httpHealth(ports.excalidraw,'/',body=>/<title>[^<]*Excalidraw/i.test(body),timeout),protocol:'HTTP UI (pas une API health)'};
    const broken=Object.values(checks).some(c=>c.ok === false && c !== checks.service);
    const state=!item.installed?'missing':broken?'broken':checks.executable?.timedOut?'unknown':checks.service?.ok === false?'offline':checks.render?'available':'ready';
    return {...item,state,checks,checkedAt:new Date().toISOString()};
  }));
  return items;
}
module.exports={list,doctor,paths,MODEL_SHA256};
