'use strict';
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const {paths, MODEL_SHA256} = require('./toolbox.cjs');
const MAX_BYTES = 64 * 1024 * 1024;
const PNG = Buffer.from([137,80,78,71,13,10,26,10]);
function failure(message, code) { return Object.assign(new Error(message), {code}); }
function abortError() { return Object.assign(new Error('Traitement annulé'), {name:'AbortError',code:'ABORT_ERR'}); }
function cancelled(signal) { if (signal?.aborted) throw abortError(); }
function notify(callback, event) { try { callback?.(event); } catch { /* Observers cannot corrupt or prevent cleanup. */ } }
function picture(buffer) {
  if (buffer.subarray(0,8).equals(PNG)) {
    let width, height, end=false;
    for (let at=8; at+12<=buffer.length;) {
      const length=buffer.readUInt32BE(at), type=buffer.toString('ascii',at+4,at+8);
      if (at+12+length>buffer.length) throw failure('PNG tronqué','INVALID_IMAGE');
      if (type==='acTL') throw failure('PNG animé non pris en charge; images fixes uniquement','UNSUPPORTED_MEDIA');
      if (type==='IHDR' && at===8 && length===13) { width=buffer.readUInt32BE(at+8);height=buffer.readUInt32BE(at+12); }
      if (type==='IEND') { end=true;break; }
      at+=length+12;
    }
    if (width && height && end) return {format:'png',width,height};
  } else if (buffer[0]===0xff && buffer[1]===0xd8) {
    let at=2;
    while (at+3<buffer.length) {
      if (buffer[at++]!==0xff) break;
      while (buffer[at]===0xff) at++;
      const marker=buffer[at++];
      if (marker===0xda || marker===0xd9) break;
      if (marker===0x01 || (marker>=0xd0 && marker<=0xd7)) continue;
      const length=buffer.readUInt16BE(at);
      if (length<2 || at+length>buffer.length) break;
      if ([0xc0,0xc1,0xc2].includes(marker) && length>=8) return {format:'jpeg',height:buffer.readUInt16BE(at+3),width:buffer.readUInt16BE(at+5)};
      at+=length;
    }
  }
  throw failure('Image fixe PNG ou JPEG requise; vidéos, GIF, WebP et fichiers invalides refusés','UNSUPPORTED_MEDIA');
}
async function readPicture(filename, limit=MAX_BYTES) {
  const stat=await fsp.stat(filename);
  if (!stat.isFile() || !stat.size || stat.size>limit) throw failure('Image vide, dossier ou fichier trop volumineux','INVALID_IMAGE');
  const bytes=await fsp.readFile(filename);
  if (bytes.length>limit) throw failure('Image trop volumineuse','INVALID_IMAGE');
  return picture(bytes);
}
// The session is forced to the verified local model: rembg cannot auto-download a model.
const REMOVE = String.raw`
import sys, hashlib
from pathlib import Path
from PIL import Image, ImageOps
from rembg import remove, new_session
from rembg.sessions.u2netp import U2netpSession
model = Path(sys.argv[3])
if hashlib.sha256(model.read_bytes()).hexdigest() != sys.argv[4]:
    raise RuntimeError('u2netp SHA256 mismatch; run provision -Component rembg')
U2netpSession.download_models = classmethod(lambda cls, *args, **kwargs: str(model))
session = new_session('u2netp', providers=['CPUExecutionProvider'])
with Image.open(sys.argv[1]) as image:
    if getattr(image, 'n_frames', 1) != 1:
        raise RuntimeError('Animated images are unsupported')
    image = ImageOps.exif_transpose(image).convert('RGBA')
    image.info.clear()
    result = remove(image, session=session)
    result.save(sys.argv[2], format='PNG')
`;
function run(executable, args, {signal,onProgress,env,cwd,timeoutMs}) {
  return new Promise((resolve,reject) => {
    let child, reason, tail='', progress=0, pending='';
    const stop = error => {
      if (reason) return;
      reason=error;
      if (!child || child.exitCode!==null) return;
      if (process.platform==='win32') {
        // Kill the owned process tree; never close another tool's running service.
        cp.execFile(path.join(process.env.SystemRoot || 'C:/Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:5000},error => { if (error && child.exitCode===null) child.kill(); });
      } else child.kill('SIGKILL');
    };
    const onAbort = () => stop(abortError());
    const timer=setTimeout(()=>stop(failure('Délai de traitement dépassé','TIMEOUT')),timeoutMs);
    const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener('abort',onAbort);};
    try { child=cp.spawn(executable,args,{windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'],env,cwd}); }
    catch(e) { cleanup();reject(e);return; }
    signal?.addEventListener('abort',onAbort,{once:true});
    const consume = chunk => {
      const text=chunk.toString();tail=(tail+text).slice(-8192);pending=(pending+text).slice(-16384);
      const lines=pending.split(/[\r\n]/);pending=lines.pop();
      for (const line of lines) for (const hit of line.matchAll(/(?:^|\s)(\d+(?:[.,]\d+)?)%/g)) {
        progress=Math.max(progress,Math.min(0.99,Number(hit[1].replace(',','.'))/100));
        notify(onProgress,{phase:'processing',progress,message:'Agrandissement en cours'});
      }
    };
    child.stdout.on('data',consume);child.stderr.on('data',consume);
    child.once('error',e=>{cleanup();reject(reason || e);});
    child.once('close',(code,terminationSignal)=>{
      cleanup();
      if (reason) reject(reason);
      else if (code!==0) reject(failure(`Moteur interrompu (${code ?? terminationSignal}): ${tail.trim()}`,'ENGINE_FAILED'));
      else resolve(tail.trim());
    });
    if (signal?.aborted) onAbort();
  });
}
/** Local still images only. Resolves only after an output has been validated and published. */
async function processMedia(kind, input, output, {signal,onProgress,timeoutMs=600000} = {}) {
  if (!['remove-background','upscale'].includes(kind)) throw failure('Traitement inconnu','UNSUPPORTED_ACTION');
  if (!Number.isFinite(timeoutMs) || timeoutMs<1 || timeoutMs>3600000) throw failure('Délai invalide','INVALID_OPTIONS');
  cancelled(signal);
  if (typeof input!=='string' || typeof output!=='string' || !input || !output || input.includes('\0') || output.includes('\0')) throw failure('Chemins locaux requis','INVALID_PATH');
  const source=await fsp.realpath(path.resolve(input)), destination=path.resolve(output);
  if (!['.png','.jpg','.jpeg'].includes(path.extname(source).toLowerCase()) || path.extname(destination).toLowerCase()!=='.png') throw failure('Entrée PNG/JPEG fixe et sortie .png requises; vidéo hors périmètre','UNSUPPORTED_MEDIA');
  try { await fsp.lstat(destination);throw failure('La destination existe déjà; choisir un nouveau fichier','EEXIST'); }
  catch(e) { if (e.code!=='ENOENT') throw e; }
  const parent=await fsp.realpath(path.dirname(destination));
  const resolvedOutput=path.join(parent,path.basename(destination));
  if (source.toLowerCase()===resolvedOutput.toLowerCase()) throw failure('L’original doit être conservé','INVALID_PATH');
  const dimensions=await readPicture(source);
  const pixels=dimensions.width*dimensions.height, maxPixels=kind==='upscale'?4000000:16000000;
  if (!pixels || pixels>maxPixels) throw failure(`Image limitée à ${maxPixels} pixels pour ce traitement`,'IMAGE_TOO_LARGE');
  const p=paths(), executable=kind==='remove-background'?p.rembgPython:p.realesrgan;
  const needed=kind==='remove-background'?[executable,p.rembgModel]:[executable,...['param','bin'].map(e=>p.realesrganModels && path.join(p.realesrganModels,`realesrgan-x4plus.${e}`))];
  for (const f of needed) {
    if (!f) throw failure('LOCALAPPDATA absent; installation introuvable','NOT_INSTALLED');
    try { const s=await fsp.stat(f);if (!s.isFile() || !s.size) throw Error(); }
    catch { throw failure(`Composant manquant : ${f}. Exécuter provision.ps1 -Component ${kind==='upscale'?'realesrgan':'rembg'}`,'NOT_INSTALLED'); }
  }
  if (kind==='remove-background' && crypto.createHash('sha256').update(await fsp.readFile(p.rembgModel)).digest('hex')!==MODEL_SHA256) throw failure('u2netp corrompu; réinstaller rembg','MODEL_INVALID');
  cancelled(signal);
  const temp=await fsp.mkdtemp(path.join(parent,'.motion-media-')), staged=path.join(temp,'output.png'), started=Date.now();
  try {
    notify(onProgress,{phase:'starting',progress:0,message:kind==='upscale'?'Real-ESRGAN Vulkan ×4':'Détourage CPU u2netp'});
    cancelled(signal);
    const env={...process.env,PYTHONIOENCODING:'utf-8',PYTHONNOUSERSITE:'1',NUMBA_DISABLE_JIT:'1',NUMBA_CACHE_DIR:path.join(temp,'numba'),OMP_NUM_THREADS:'2'};
    if (p.rembgHome) env.U2NET_HOME=path.join(p.rembgHome,'models');
    const args=kind==='remove-background'?['-I','-B','-c',REMOVE,source,staged,p.rembgModel,MODEL_SHA256]
      :['-i',source,'-o',staged,'-m',p.realesrganModels,'-n','realesrgan-x4plus','-s','4','-t','128','-j','1:1:1','-f','png'];
    notify(onProgress,{phase:'processing',progress:null,message:'Traitement local; estimation indisponible'});
    cancelled(signal);
    const log=await run(executable,args,{signal,onProgress,env,cwd:path.dirname(executable),timeoutMs});
    cancelled(signal);
    const result=await readPicture(staged,512*1024*1024), scale=kind==='upscale'?4:1;
    const expected=result.width===dimensions.width*scale && result.height===dimensions.height*scale;
    const rotated=kind==='remove-background' && dimensions.format==='jpeg' && result.width===dimensions.height && result.height===dimensions.width;
    if (result.format!=='png' || (!expected && !rotated)) throw failure('Dimensions ou format de sortie incorrects','INVALID_OUTPUT');
    cancelled(signal);
    // Same-directory hard link atomically publishes without overwriting a racing writer.
    // After this commit point, a later abort does not revoke a completed result.
    await fsp.link(staged,resolvedOutput);
    const report={kind,input:source,output:resolvedOutput,width:result.width,height:result.height,scale,engine:executable,model:kind==='upscale'?'realesrgan-x4plus':'u2netp',durationMs:Date.now()-started,log};
    notify(onProgress,{phase:'done',progress:1,message:'Image terminée'});
    return report;
  } catch(e) {
    notify(onProgress,{phase:e.name==='AbortError'?'cancelled':'error',progress:null,message:e.message});
    throw e;
  } finally { await fsp.rm(temp,{recursive:true,force:true}); }
}
module.exports={processMedia};
