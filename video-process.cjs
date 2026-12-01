'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const {spawn} = require('node:child_process');
const {FF, probe, run} = require('./media.cjs');
const {processMedia} = require('./tool-actions.cjs');
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const INPUT = ['-nostdin', '-hide_banner', '-nostats', '-v', 'error', '-xerror', '-protocol_whitelist', 'file,pipe'];
const error = (message, code) => Object.assign(Error(message), {code});
const aborted = () => Object.assign(error('Agrandissement vidéo annulé', 'ABORT_ERR'), {name: 'AbortError'});
function check(signal) { if (signal?.aborted) throw aborted(); }
function local(value) {
  if (typeof value !== 'string' || !value || value.includes('\0') || /^[a-z]+:\/\//i.test(value)) throw error('Chemin local requis', 'INVALID_PATH');
  return path.resolve(value);
}
const number = value => value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
const rate = value => { const [a, b = 1] = String(value).split('/').map(Number); return a / b; };
async function exists(file) { return fsp.lstat(file).then(() => true, e => { if (e.code === 'ENOENT') return false; throw e; }); }

// PNGs from image2pipe have no outer delimiter. Parse lengths incrementally,
// retaining ONE bounded frame plus the readable stream's bounded pipe buffer.
// The yielded view remains valid until next(), so consumers must await its use.
async function* pngFrames(stream, width, height, metrics) {
  const capacity = width * height * 4 + 1024 * 1024;
  const frame = Buffer.allocUnsafe(capacity);
  metrics.maxDecodedPngBytes = capacity; metrics.peakDecodedPngBytes = 0;
  let filled = 0, needed = 8, cursor = 8, stage = 'signature', type, length, hasHeader = false, hasData = false;
  for await (const chunk of stream) {
    let at = 0;
    while (at < chunk.length) {
      const take = Math.min(needed - filled, chunk.length - at);
      chunk.copy(frame, filled, at, at + take); filled += take; at += take;
      if (filled < needed) continue;
      if (stage === 'signature') {
        if (!frame.subarray(0, 8).equals(PNG)) throw error('Flux PNG invalide', 'INVALID_FRAME');
        stage = 'header'; needed = 16;
      } else if (stage === 'header') {
        length = frame.readUInt32BE(cursor); type = frame.toString('ascii', cursor + 4, cursor + 8);
        if (length > capacity - cursor - 12) throw error('Image décodée trop volumineuse', 'FRAME_TOO_LARGE');
        if (!hasHeader && (type !== 'IHDR' || length !== 13) || hasHeader && type === 'IHDR' || type === 'acTL') throw error('En-tête PNG invalide', 'INVALID_FRAME');
        needed = cursor + length + 12; stage = 'data';
      } else {
        if (type === 'IHDR') {
          if (frame.readUInt32BE(cursor + 8) !== width || frame.readUInt32BE(cursor + 12) !== height) throw error('Dimensions de vidéo variables ou inattendues', 'INVALID_FRAME');
          hasHeader = true;
        }
        if (type === 'IDAT') hasData = true;
        if (type === 'IEND') {
          if (length !== 0 || !hasData) throw error('Fin PNG invalide', 'INVALID_FRAME');
          metrics.peakDecodedPngBytes = Math.max(metrics.peakDecodedPngBytes, filled);
          yield frame.subarray(0, filled);
          filled = 0; needed = 8; cursor = 8; stage = 'signature'; hasHeader = false; hasData = false;
        } else {
          cursor = needed; needed = cursor + 8; stage = 'header';
          if (needed > capacity) throw error('Image décodée trop volumineuse', 'FRAME_TOO_LARGE');
        }
      }
    }
  }
  if (filled) throw error('Flux PNG tronqué', 'TRUNCATED_FRAME');
}

/** Local, normalized H264 MP4 preview -> exact x2, max long edge 3840. */
async function upscaleVideo(input, output, {fps = 30, signal, onProgress, audioInput} = {}) {
  check(signal);
  if (!Number.isFinite(fps) || fps < 1 || fps > 60 || onProgress !== undefined && typeof onProgress !== 'function') throw error('Cadence requise entre 1 et 60 images/s', 'INVALID_OPTIONS');
  const source = await fsp.realpath(local(input)), requested = local(output);
  if (path.extname(source).toLowerCase() !== '.mp4' || path.extname(requested).toLowerCase() !== '.mp4') throw error('Aperçu local .mp4 et sortie .mp4 requis', 'UNSUPPORTED_MEDIA');
  const sourceStat = await fsp.stat(source);
  if (!sourceStat.isFile() || sourceStat.size < 12) throw error('Aperçu vidéo invalide', 'INVALID_INPUT');
  if (await exists(requested)) throw error('La destination existe déjà ; choisir un nouveau fichier', 'EEXIST');
  // Check container magic before probing; decoding is then forced to MOV/MP4,
  // never autodetected as a playlist that could read external referenced media.
  const handle = await fsp.open(source, 'r');
  try {
    const header = Buffer.alloc(12); await handle.read(header, 0, 12, 0);
    if (header.toString('ascii', 4, 8) !== 'ftyp') throw error('Aperçu MP4 normalisé requis', 'UNSUPPORTED_MEDIA');
  } finally { await handle.close(); }
  const controller = new AbortController(), live = new Set(), completions = [];
  let failure, scratch, progress = 0, frames = 0;
  const stop = () => { controller.abort(); for (const child of live) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); };
  const fail = e => { failure ||= e; stop(); };
  signal?.addEventListener('abort', stop, {once: true});
  if (signal?.aborted) stop();
  const emit = (stage, value, extra = {}) => {
    progress = Math.max(progress, Math.min(1, value));
    try { onProgress?.({stage, progress, frame: frames, fps, ...extra}); } catch { /* Observers do not prevent cleanup. */ }
  };
  function childProcess(args, stdio) {
    check(controller.signal);
    const child = spawn(FF(), args, {windowsHide: true, shell: false, stdio}); live.add(child);
    let tail = '';
    child.stderr.on('data', data => { tail = (tail + data).slice(-8192); });
    const done = new Promise((resolve, reject) => {
      child.once('error', e => { fail(e); reject(e); });
      child.once('close', code => {
        live.delete(child);
        if (code !== 0 && !controller.signal.aborted) fail(error(tail || 'FFmpeg interrompu', 'ENCODER_FAILED'));
        if (failure) reject(failure);
        else if (controller.signal.aborted) reject(aborted());
        else resolve();
      });
    });
    done.catch(() => {}); completions.push(done);
    child.stdin?.on('error', e => fail(e));
    child.stdout?.on('error', e => fail(e));
    if (controller.signal.aborted) stop();
    return {child, done};
  }
  try {
    check(controller.signal); emit('probe', 0);
    const info = await probe(source, controller.signal);
    const videos = info.streams.filter(s => s.codec_type === 'video' && !s.disposition?.attached_pic), audio = info.streams.filter(s => s.codec_type === 'audio');
    let soundSource = source, soundFormat = 'mov', soundStat;
    if (audioInput !== undefined) {
      soundSource = await fsp.realpath(local(audioInput));
      soundStat = await fsp.stat(soundSource);
      if (!soundStat.isFile() || soundStat.size < 12 || path.extname(soundSource).toLowerCase() !== '.wav') throw error('Son WAV normalisé requis', 'UNSUPPORTED_AUDIO');
      const handle = await fsp.open(soundSource, 'r');
      try {const header = Buffer.alloc(12);await handle.read(header, 0, 12, 0);if (header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WAVE') throw error('Son WAV normalisé requis', 'UNSUPPORTED_AUDIO');} finally {await handle.close();}
      const sound = await probe(soundSource, controller.signal);
      if (sound.streams.length !== 1 || sound.streams[0].codec_type !== 'audio' || sound.streams[0].codec_name !== 'pcm_s16le' || Number(sound.streams[0].sample_rate) !== 48000 || sound.streams[0].channels !== 2) throw error('Son PCM 48 kHz stéréo requis', 'UNSUPPORTED_AUDIO');
      audio.splice(0, audio.length, ...sound.streams); soundFormat = 'wav';
    }
    const video = videos[0];
    if (videos.length !== 1 || video.codec_name !== 'h264' || video.pix_fmt !== 'yuv420p') throw error('Utiliser l’aperçu local H.264/yuv420p de Motion Studio', 'UNSUPPORTED_MEDIA');
    const width = Number(video.width), height = Number(video.height);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw error('Dimensions invalides', 'INVALID_INPUT');
    if (Math.max(width, height) > 1920) throw error('Agrandissement ×2 limité à 3840 pixels : source supérieure à 1920 pixels sur le grand côté', 'SOURCE_TOO_LARGE');
    const rotation = Number(video.side_data_list?.find(s => s.rotation !== undefined)?.rotation || video.tags?.rotate || 0);
    if (rotation !== 0 || !['1:1', '0:1', undefined].includes(video.sample_aspect_ratio) || Math.abs(number(video.start_time) || 0) > 0.001 || ['smpte2084', 'arib-std-b67'].includes(video.color_transfer)) throw error('Aperçu SDR normalisé, sans rotation, à pixels carrés et démarrant à zéro requis', 'UNSUPPORTED_MEDIA');
    const sourceDuration = number(video.duration) || number(info.format.duration);
    if (!sourceDuration || sourceDuration <= 0) throw error('Durée vidéo inconnue', 'INVALID_INPUT');
    const estimatedFrames = Math.max(1, Math.ceil(sourceDuration * fps));
    const parentPath = path.dirname(requested); await fsp.mkdir(parentPath, {recursive: true});
    const parent = await fsp.realpath(parentPath), destination = path.join(parent, path.basename(requested));
    if (destination.toLowerCase() === source.toLowerCase() || await exists(destination)) throw error('La destination existe déjà ; original conservé', 'EEXIST');
    scratch = await fsp.mkdtemp(path.join(parent, '.motion-video-'));
    const frameInput = path.join(scratch, 'frame.png'), frameOutput = path.join(scratch, 'upscaled.png');
    const encoded = path.join(scratch, 'video.mp4'), finalFile = path.join(scratch, 'final.mp4');
    const pipeline = {concurrency: 1, tempFrameSlots: 2};
    const encoder = childProcess(['-nostdin', '-hide_banner', '-nostats', '-v', 'error', '-xerror', '-protocol_whitelist', 'file,pipe',
      '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-threads', '1', '-i', 'pipe:0', '-an', '-filter_threads', '1',
      '-vf', `scale=${width * 2}:${height * 2}:flags=lanczos,setsar=1,format=yuv420p`,
      '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-preset', 'fast', '-tune', 'zerolatency', '-threads', '2', '-crf', '18',
      '-r', String(fps), '-fps_mode', 'cfr', '-movflags', '+faststart', '-f', 'mp4', encoded], ['pipe', 'ignore', 'pipe']);
    const decoder = childProcess([...INPUT, '-f', 'mov', '-threads', '1', '-i', source, '-map', `0:${video.index}`, '-an', '-sn', '-dn', '-filter_threads', '1',
      '-vf', `setpts=PTS-STARTPTS,fps=fps=${fps}:start_time=0,format=rgb24`, '-fps_mode', 'passthrough', '-c:v', 'png', '-threads', '1', '-f', 'image2pipe', 'pipe:1'], ['ignore', 'pipe', 'pipe']);
    for await (const png of pngFrames(decoder.child.stdout, width, height, pipeline)) {
      check(controller.signal);
      await fsp.writeFile(frameInput, png, {flag: 'wx'});
      emit('upscale', Math.min(0.9, 0.05 + 0.85 * frames / estimatedFrames), {framesEstimated: estimatedFrames});
      check(controller.signal);
      const imageResult = await processMedia('upscale', frameInput, frameOutput, {signal: controller.signal, onProgress: event => {
        if (Number.isFinite(event.progress)) emit('upscale', Math.min(0.9, 0.05 + 0.85 * (frames + event.progress) / estimatedFrames), {framesEstimated: estimatedFrames});
      }});
      check(controller.signal);
      if (imageResult.width !== width * 4 || imageResult.height !== height * 4) throw error('Real-ESRGAN doit produire une image ×4 avant la réduction ×2', 'INVALID_OUTPUT');
      // Do not load the potentially large x4 PNG into a JS Buffer. stdin write
      // callbacks impose backpressure; zerolatency disables encoder lookahead.
      const read = fs.createReadStream(frameOutput, {highWaterMark: 64 * 1024});
      try {
        for await (const chunk of read) {
          check(controller.signal);
          await new Promise((resolve, reject) => encoder.child.stdin.write(chunk, e => e ? reject(e) : resolve()));
        }
      } finally { read.destroy(); }
      frames++;
      await fsp.unlink(frameInput); await fsp.unlink(frameOutput);
    }
    await decoder.done; check(controller.signal);
    if (!frames) throw error('Aucune image décodée', 'INVALID_INPUT');
    encoder.child.stdin.end(); await encoder.done;
    check(controller.signal); emit('audio', 0.93, {frames});
    const mux = [...INPUT, '-f', 'mov', '-i', encoded, '-protocol_whitelist', 'file,pipe', '-f', soundFormat, '-i', soundSource, '-map', '0:v:0', '-c:v', 'copy'];
    audio.forEach((s, i) => {
      mux.push('-map', `1:${s.index}`, `-c:a:${i}`, s.codec_name === 'aac' ? 'copy' : 'aac');
      if (s.codec_name !== 'aac') mux.push(`-b:a:${i}`, '192k', `-ar:a:${i}`, '48000');
    });
    if (!audio.length) mux.push('-an');
    mux.push('-movflags', '+faststart', '-f', 'mp4', finalFile);
    await run(FF(), mux, {signal: controller.signal});
    check(controller.signal); emit('verify', 0.97, {frames});
    const finished = await probe(finalFile, controller.signal), fv = finished.streams.find(s => s.codec_type === 'video'), fa = finished.streams.filter(s => s.codec_type === 'audio');
    const actualFps = rate(fv?.avg_frame_rate), videoDuration = number(fv?.duration);
    if (!fv || fv.width !== width * 2 || fv.height !== height * 2 || fv.codec_name !== 'h264' || fv.profile !== 'High' || fv.pix_fmt !== 'yuv420p' ||
        number(fv.nb_frames) !== frames || !Number.isFinite(actualFps) || Math.abs(actualFps - fps) > 1e-4 || videoDuration === null || Math.abs(videoDuration - frames / fps) > Math.max(0.002, 0.01 / fps) ||
        fa.length !== audio.length || fa.some(s => s.codec_name !== 'aac')) throw error('Vidéo finale non conforme aux dimensions, images, cadence ou pistes audio attendues', 'INVALID_OUTPUT');
    await run(FF(), [...INPUT, '-f', 'mov', '-i', finalFile, '-map', '0', '-f', 'null', '-'], {signal: controller.signal});
    const after = await fsp.stat(source);
    if (after.size !== sourceStat.size || after.mtimeMs !== sourceStat.mtimeMs) throw error('L’aperçu source a changé pendant le traitement', 'SOURCE_CHANGED');
    if (soundStat) {const after = await fsp.stat(soundSource);if (after.size !== soundStat.size || after.mtimeMs !== soundStat.mtimeMs) throw error('Le son source a changé pendant le traitement', 'SOURCE_CHANGED');}
    const result = {kind: 'upscale', input: source, output: destination, sourceWidth: width, sourceHeight: height,
      width: fv.width, height: fv.height, scale: fv.width / width, scaleX: fv.width / width, scaleY: fv.height / height,
      model: 'realesrgan-x4plus', modelScale: 4, maxSourceLongEdge: 1920, maxOutputLongEdge: 3840,
      fps: actualFps, frames, durationSeconds: videoDuration, containerDurationSeconds: number(finished.format.duration),
      bytes: (await fsp.stat(finalFile)).size, audio: {streams: fa.length, copiedAac: audio.filter(s => s.codec_name === 'aac').length, transcodedAac: audio.filter(s => s.codec_name !== 'aac').length}, pipeline};
    emit('publish', 0.99, {frames}); check(controller.signal);
    await fsp.link(finalFile, destination); // Exclusive atomic commit, never overwrite.
    emit('done', 1, {frames}); // An abort after this commit does not revoke the file.
    return result;
  } catch (e) {
    fail(e); throw failure;
  } finally {
    stop(); await Promise.allSettled(completions);
    signal?.removeEventListener('abort', stop);
    if (scratch && path.basename(scratch).startsWith('.motion-video-') && !(await fsp.lstat(scratch)).isSymbolicLink()) await fsp.rm(scratch, {recursive: true, force: true, maxRetries: 3});
  }
}

module.exports = {upscaleVideo};
