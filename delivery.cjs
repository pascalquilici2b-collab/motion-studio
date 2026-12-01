'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const {FF, probe, run} = require('./media.cjs');
const INPUT = ['-nostdin', '-hide_banner', '-nostats', '-xerror', '-protocol_whitelist', 'file,pipe'];
const finite = value => value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
function abort(signal) {
  if (signal?.aborted) throw Object.assign(Error('Opération annulée'), {name: 'AbortError'});
}
function localPath(value) {
  if (typeof value !== 'string' || !value || value.includes('\0') || /^[a-z]+:\/\//i.test(value)) throw Error('Chemin local requis');
  return path.resolve(value);
}
function targets(targetLufs, maxTruePeak) {
  if (!Number.isFinite(targetLufs) || targetLufs < -70 || targetLufs > -5 || !Number.isFinite(maxTruePeak) || maxTruePeak < -9 || maxTruePeak > 0) throw Error('Cibles audio invalides (LUFS -70 à -5, dBTP -9 à 0)');
}
async function exists(file) {
  return fsp.lstat(file).then(() => true, e => { if (e.code === 'ENOENT') return false; throw e; });
}
async function transaction(input, output, signal, action) {
  abort(signal);
  const source = localPath(input), destination = localPath(output);
  if (!(await fsp.stat(source)).isFile()) throw Error('Fichier média requis');
  if (source.toLowerCase() === destination.toLowerCase() || await exists(destination)) throw Error('Destination déjà présente ; choisir un nouveau fichier');
  const parent = path.dirname(destination);
  await fsp.mkdir(parent, {recursive: true});
  const scratch = await fsp.mkdtemp(path.join(parent, '.delivery-'));
  let published = false;
  try {
    const result = await action(source, scratch);
    abort(signal);
    await fsp.link(result.file, destination); published = true;
    abort(signal);
    const {file, ...details} = result;
    return {output: destination, ...details};
  } catch (e) {
    if (published) await fsp.unlink(destination);
    throw e;
  } finally {
    if (path.dirname(scratch) === parent && !(await fsp.lstat(scratch)).isSymbolicLink()) await fsp.rm(scratch, {recursive: true, force: true, maxRetries: 3});
  }
}
async function measureAac(file, audio, signal, targetLufs, maxTruePeak) {
  if (!audio) return {status: 'not_applicable', reason: 'Aucune piste audio', integratedLufs: null, truePeakDbtp: null};
  if (audio.codec_name !== 'aac') throw Error('La piste finale doit être AAC');
  const result = await run(FF(), [...INPUT, '-v', 'info', '-i', file, '-map', `0:${audio.index}`, '-vn', '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-'], {signal});
  const summary = result.stderr.slice(result.stderr.lastIndexOf('Summary:'));
  const rawLufs = summary.match(/\bI:\s*([^\s]+)\s+LUFS/)?.[1] ?? null;
  const rawPeak = summary.match(/Peak:\s*([^\s]+)\s+dBFS/)?.[1] ?? null;
  if (rawLufs === null || rawPeak === null) throw Error('Mesure ebur128 finale absente');
  const silent = rawPeak === '-inf';
  const integratedLufs = !silent && finite(rawLufs) !== null && Number(rawLufs) > -70 ? Number(rawLufs) : null;
  const truePeakDbtp = finite(rawPeak);
  return {status: integratedLufs !== null && truePeakDbtp !== null ? 'measured' : 'not_measured',
    state: silent ? 'silent' : integratedLufs === null ? 'below_gate_or_unmeasurable' : 'measured',
    method: 'ebur128=peak=true', measuredOn: 'final_aac', codec: 'aac', integratedLufs, truePeakDbtp, rawLufs, rawPeak, resolutionDb: 0.1,
    targetLufs, maxTruePeak,
    loudnessStatus: integratedLufs === null ? 'not_measured' : Math.abs(integratedLufs - targetLufs) <= 1 ? 'pass' : 'fail',
    truePeakStatus: truePeakDbtp === null ? 'not_measured' : truePeakDbtp <= maxTruePeak ? 'pass' : 'fail'};
}

async function finishVideo(input, output, {signal, normalizeAudio = false, targetLufs = -14, maxTruePeak = -2} = {}) {
  targets(targetLufs, maxTruePeak);
  if (typeof normalizeAudio !== 'boolean') throw Error('normalizeAudio doit être un booléen');
  return transaction(input, output, signal, async (source, scratch) => {
    const info = await probe(source, signal), v = info.streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic), a = info.streams.find(s => s.codec_type === 'audio');
    if (!v) throw Error('Une piste vidéo est requise');
    const file = path.join(scratch, 'final.mp4');
    const copyVideo = v.codec_name === 'h264' && v.profile === 'High' && v.pix_fmt === 'yuv420p' && v.width % 2 === 0 && v.height % 2 === 0;
    let audioFilter = '', attenuationDb = 0;
    const normalization = {requested: normalizeAudio, applied: false, passes: 0, correctionAttempts: 0, attenuationDb: 0, history: []};
    if (a && normalizeAudio) {
      const base = `loudnorm=I=${targetLufs}:TP=${maxTruePeak}:LRA=11`;
      const first = await run(FF(), [...INPUT, '-v', 'info', '-i', source, '-map', `0:${a.index}`, '-vn', '-af', `${base}:print_format=json`, '-f', 'null', '-'], {signal});
      const match = first.stderr.match(/\{\s*"input_i"[\s\S]*?\}/g)?.at(-1);
      if (!match) throw Error('Première passe loudnorm non mesurée');
      const stats = JSON.parse(match), keys = ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset'];
      normalization.firstPass = stats;
      if (keys.every(k => finite(stats[k]) !== null)) {
        audioFilter = `${base}:measured_I=${Number(stats.input_i)}:measured_TP=${Number(stats.input_tp)}:measured_LRA=${Number(stats.input_lra)}:measured_thresh=${Number(stats.input_thresh)}:offset=${Number(stats.target_offset)}:linear=true`;
        normalization.applied = true; normalization.passes = 2;
      } else {
        normalization.passes = 1;
        normalization.reason = 'Silence ou niveau hors mesure : normalisation non applicable';
      }
    } else normalization.reason = a ? 'Normalisation désactivée : gain conservé, cibles uniquement contrôlées' : 'Aucune piste audio';
    let finalInfo, audio;
    for (let attempt = 0; attempt < 5; attempt++) {
      abort(signal);
      const args = [...INPUT, '-y', '-v', 'error', '-i', source, '-map', `0:${v.index}`];
      if (a) args.push('-map', `0:${a.index}`);
      if (copyVideo) args.push('-c:v', 'copy');
      else args.push('-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p', '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-preset', 'fast', '-crf', '18', '-fps_mode', 'passthrough');
      if (a) {
        const filters = [audioFilter, attenuationDb > 0 ? `volume=-${attenuationDb}dB` : ''].filter(Boolean);
        if (filters.length) args.push('-af', filters.join(','));
        args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
      } else args.push('-an');
      // No -shortest/-t: retain the entire selected video and audio streams.
      args.push('-movflags', '+faststart', '-f', 'mp4', file);
      await run(FF(), args, {signal});
      finalInfo = await probe(file, signal);
      const finalVideo = finalInfo.streams.find(s => s.codec_type === 'video'), finalAudio = finalInfo.streams.find(s => s.codec_type === 'audio');
      if (!finalVideo || finalVideo.codec_name !== 'h264' || finalVideo.profile !== 'High' || finalVideo.pix_fmt !== 'yuv420p' || a && !finalAudio) throw Error('Encodage final non conforme au format demandé');
      audio = await measureAac(file, finalAudio, signal, targetLufs, maxTruePeak);
      normalization.history.push({attempt: attempt + 1, attenuationDb, integratedLufs: audio.integratedLufs, truePeakDbtp: audio.truePeakDbtp});
      if (!normalizeAudio || audio.truePeakDbtp === null || audio.truePeakDbtp <= maxTruePeak) break;
      if (attempt === 4) throw Error(`True peak AAC ${audio.truePeakDbtp} dBTP supérieur à ${maxTruePeak} après corrections`);
      // Re-encode from the ORIGINAL audio, never from a previous lossy AAC pass.
      // Leave 0.2 dB for the scanner's 0.1 dB printed precision and AAC overshoot.
      attenuationDb += audio.truePeakDbtp - maxTruePeak + 0.2;
      normalization.correctionAttempts++; normalization.attenuationDb = attenuationDb;
    }
    await run(FF(), [...INPUT, '-v', 'error', '-i', file, '-map', '0:v:0', '-an', '-f', 'null', '-'], {signal});
    return {file, bytes: (await fsp.stat(file)).size, durationSeconds: finite(finalInfo.format.duration),
      video: {codec: 'h264', profile: 'High', pixelFormat: 'yuv420p', copied: copyVideo, faststart: true}, audio, normalization,
      status: audio.loudnessStatus === 'fail' || audio.truePeakStatus === 'fail' ? 'review' : 'complete',
      note: 'Mesures propres à ce fichier ; aucune compatibilité ou conformité universelle garantie.'};
  });
}

function positiveInteger(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) throw Error(`${name} doit être un entier positif sûr`);
}
async function countedFrames(file, map, filter, cap, signal) {
  const args = [...INPUT, '-v', 'error', '-i', file, '-map', map, '-an'];
  if (filter) args.push('-vf', filter);
  // One extra frame detects overflow. This cap is ONLY a preflight/verification
  // scan, never applied to the delivered GIF.
  args.push('-fps_mode', 'passthrough', '-frames:v', String(cap + 1), '-progress', 'pipe:1', '-f', 'null', '-');
  const result = await run(FF(), args, {signal, maxOutput: 16 * 1024 * 1024});
  const matches = [...result.stdout.matchAll(/^frame=(\d+)\s*$/gm)];
  const count = matches.length ? Number(matches.at(-1)[1]) : 0;
  if (!count) throw Error('Aucune image GIF mesurée');
  if (count > cap) throw Error(`Limite GIF dépassée : au moins ${count} images (maximum ${cap}, bornes images/pixels)`);
  return count;
}
async function exportGif(input, output, {fps = 30, width = 960, maxBytes = 15000000, maxFrames = 350, maxPixels = 300000000, signal} = {}) {
  if (!Number.isFinite(fps) || fps <= 0 || fps > 100) throw Error('fps doit être supérieur à 0 et inférieur ou égal à 100 (résolution GIF 10 ms)');
  for (const [name, value] of Object.entries({width, maxBytes, maxFrames, maxPixels})) positiveInteger(value, name);
  return transaction(input, output, signal, async (source, scratch) => {
    const info = await probe(source, signal), v = info.streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
    if (!v) throw Error('Une piste vidéo est requise pour le GIF');
    // Bound a single scaled frame before allocating it, including autorotation.
    const sarParts = String(v.sample_aspect_ratio || '1:1').split(':').map(Number);
    const sar = sarParts[0] > 0 && sarParts[1] > 0 ? sarParts[0] / sarParts[1] : 1;
    let dar = v.width * sar / v.height;
    const rotation = Number(v.side_data_list?.find(s => s.rotation !== undefined)?.rotation || v.tags?.rotate || 0);
    if (Math.abs(rotation) % 180 === 90) dar = 1 / dar;
    if(width>1280)throw Error('Limite GIF de dimensions : largeur maximale 1280 pixels');
    width=Math.min(width,Math.floor(1080*dar));
    const estimatedHeight = Math.round(width / dar);
    if (width<1 || !Number.isSafeInteger(estimatedHeight) || estimatedHeight < 1 || width * estimatedHeight > maxPixels || width > 65535 || estimatedHeight > 65535) throw Error('Limite GIF de dimensions/pixels dépassée');
    const scale = `scale=${width}:round(ow/dar):flags=lanczos,setsar=1`, filter = `fps=${fps},${scale}`;
    const preview = path.join(scratch, 'dimensions.png');
    await run(FF(), [...INPUT, '-v', 'error', '-i', source, '-map', `0:${v.index}`, '-an', '-vf', scale, '-frames:v', '1', '-update', '1', preview], {signal});
    const dimensions = (await probe(preview, signal)).streams.find(s => s.codec_type === 'video');
    const pixelsPerFrame = dimensions.width * dimensions.height;
    const cap = Math.min(maxFrames, Math.floor(maxPixels / pixelsPerFrame));
    if (cap < 1 || dimensions.width !== width) throw Error('Limite GIF de pixels dépassée');
    const expectedFrames = await countedFrames(source, `0:${v.index}`, filter, cap, signal);
    const palette = path.join(scratch, 'palette.png'), file = path.join(scratch, 'final.gif');
    await run(FF(), [...INPUT, '-v', 'error', '-i', source, '-map', `0:${v.index}`, '-an', '-vf', `${filter},palettegen=stats_mode=full`, '-frames:v', '1', '-update', '1', palette], {signal});
    await run(FF(), [...INPUT, '-v', 'error', '-i', source, '-protocol_whitelist', 'file,pipe', '-i', palette, '-filter_complex_threads', '1',
      '-filter_complex', `[0:${v.index}]${filter}[frames];[frames][1:v:0]paletteuse=dither=sierra2_4a[out]`, '-map', '[out]', '-an', '-fps_mode', 'passthrough', '-loop', '0', '-f', 'gif', file], {signal});
    const bytes = (await fsp.stat(file)).size;
    if (bytes > maxBytes) throw Error(`Limite GIF dépassée : ${bytes} octets (maximum ${maxBytes})`);
    const finalInfo = await probe(file, signal), finalVideo = finalInfo.streams.find(s => s.codec_type === 'video');
    if (!finalVideo || finalVideo.width !== dimensions.width || finalVideo.height !== dimensions.height) throw Error('Dimensions GIF finales incohérentes');
    const frames = await countedFrames(file, '0:v:0', null, cap, signal), pixels = frames * finalVideo.width * finalVideo.height;
    if (frames !== expectedFrames || frames > maxFrames || pixels > maxPixels) throw Error('Limites GIF dépassées ou nombre d’images final incohérent');
    const durationSeconds = finite(finalInfo.format.duration);
    if (durationSeconds === null || durationSeconds <= 0) throw Error('Durée GIF finale non mesurée');
    return {file, bytes, frames, pixels, width: finalVideo.width, height: finalVideo.height, durationSeconds, fpsRequested: fps,
      fpsMeasured: frames / durationSeconds, limits: {maxBytes, maxFrames, maxPixels,maxWidth:1280,maxHeight:1080}, palette: 'palettegen + paletteuse',
      status: 'complete', note: 'Durées GIF quantifiées à 10 ms ; aucune troncature appliquée.'};
  });
}

module.exports = {finishVideo, exportGif};
