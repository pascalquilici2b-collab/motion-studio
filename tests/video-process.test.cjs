'use strict';

const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const {Readable} = require('node:stream');
const media = require('../media.cjs');
const {upscaleVideo} = require('../video-process.cjs');
const {FF, run, probe} = media;
const source = fs.readFileSync(path.join(__dirname, '../video-process.cjs'), 'utf8');
let root, input, png;
const file = name => path.join(root, name);
const hash = name => crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex');
function wrapper({processFrame, probeOverride} = {}) {
  const children = [], calls = [], module = {exports: {}};
  let active = 0, maximumActive = 0;
  const imports = {
    'node:fs': fs, 'node:path': path,
    'node:child_process': {spawn: (...args) => { const child = cp.spawn(...args); children.push(child); return child; }},
    './media.cjs': {...media, probe: probeOverride || probe},
    './tool-actions.cjs': {processMedia: async (kind, from, to, options) => {
      calls.push({kind, from, to, options}); active++; maximumActive = Math.max(maximumActive, active);
      try {
        if (processFrame) return await processFrame(kind, from, to, options);
        await run(FF(), ['-nostdin', '-v', 'error', '-i', from, '-vf', 'scale=iw*4:ih*4', '-frames:v', '1', '-update', '1', to], {signal: options.signal});
        const info = (await probe(to, options.signal)).streams[0]; return {width: info.width, height: info.height};
      } finally { active--; }
    }}
  };
  vm.runInNewContext(source + '\n;module.exports.pngFrames=pngFrames;', {module, exports: module.exports,
    require: name => { if (!Object.hasOwn(imports, name)) throw Error('Unexpected import: ' + name); return imports[name]; }, Buffer, AbortController}, {filename: 'video-process.cjs', timeout: 2000});
  return {...module.exports, children, calls, maximumActive: () => maximumActive};
}
async function clean() { assert.ok(!(await fsp.readdir(root)).some(name => name.startsWith('.motion-video-'))); }
before(async () => {
  root = await fsp.mkdtemp(path.join(os.tmpdir(), 'motion-video-process-')); input = file('preview é &.mp4');
  await run(FF(), ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=16x16:r=30:d=0.0666667',
    '-f', 'lavfi', '-i', 'sine=f=997:r=48000:d=0.0666667', '-frames:v', '2', '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', input]);
  await run(FF(), ['-nostdin', '-v', 'error', '-i', input, '-frames:v', '1', '-vf', 'format=rgb24', '-update', '1', file('frame.png')]);
  png = await fsp.readFile(file('frame.png'));
});
after(async () => {
  if (root && path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('motion-video-process-')) await fsp.rm(root, {recursive: true, force: true, maxRetries: 3});
});

test('real ncnn smoke: two 16x16 frames become 32x32 High/AAC at 30 fps; original AAC and source unchanged', {timeout: 180000, skip: process.env.MOTION_SKIP_NEURAL_SMOKE === '1' ? 'Inférence ncnn : poste Windows/Vulkan équipé requis' : false}, async t => {
  const before = hash(input), updates = [];
  const result = await upscaleVideo(input, file('real-ncnn.mp4'), {onProgress: event => updates.push(event)});
  const info = await probe(result.output), v = info.streams.find(s => s.codec_type === 'video'), a = info.streams.find(s => s.codec_type === 'audio');
  assert.equal(result.frames, 2); assert.equal(v.width, 32); assert.equal(v.height, 32);
  assert.equal(v.profile, 'High'); assert.equal(v.pix_fmt, 'yuv420p'); assert.equal(a.codec_name, 'aac');
  assert.equal(result.scale, 2); assert.equal(result.modelScale, 4); assert.equal(result.fps, 30);
  assert.equal(result.maxSourceLongEdge, 1920); assert.equal(result.maxOutputLongEdge, 3840);
  assert.equal(result.audio.copiedAac, 1); assert.equal(result.audio.transcodedAac, 0);
  const audioHash = async p => (await run(FF(), ['-nostdin', '-v', 'error', '-i', p, '-map', '0:a:0', '-c', 'copy', '-f', 'hash', '-'])).stdout.trim();
  assert.equal(await audioHash(result.output), await audioHash(input)); assert.equal(hash(input), before);
  const bytes = await fsp.readFile(result.output); assert.ok(bytes.indexOf(Buffer.from('moov')) < bytes.indexOf(Buffer.from('mdat')));
  assert.equal(updates.at(-1).progress, 1); assert.ok(updates.every((u, i) => !i || u.progress >= updates[i - 1].progress));
  assert.equal(result.pipeline.concurrency, 1); assert.ok(result.pipeline.peakDecodedPngBytes <= result.pipeline.maxDecodedPngBytes);
  await clean(); t.diagnostic(JSON.stringify(result));
});

test('PNG framing handles signatures, headers and data split across individual bytes and coalesced frames', async () => {
  const {pngFrames} = wrapper();
  for (const chunks of [[...png].map(b => Buffer.from([b])), [Buffer.concat([png, png, png])]]) {
    const metrics = {}, images = [];
    for await (const image of pngFrames(Readable.from(chunks), 16, 16, metrics)) images.push(Buffer.from(image));
    assert.equal(images.length, chunks.length === 1 ? 3 : 1); images.forEach(image => assert.deepEqual(image, png));
    assert.equal(metrics.peakDecodedPngBytes, png.length); assert.equal(metrics.maxDecodedPngBytes, 16 * 16 * 4 + 1024 * 1024);
  }
});

test('PNG framing rejects truncation, oversized chunks and changing dimensions with bounded memory', async () => {
  const {pngFrames} = wrapper();
  const collect = async (data, w = 16) => { for await (const _ of pngFrames(Readable.from([data]), w, 16, {})) {} };
  await assert.rejects(collect(png.subarray(0, png.length - 1)), /tronqué/);
  const oversized = Buffer.from(png.subarray(0, 16)); oversized.writeUInt32BE(0xffffffff, 8);
  await assert.rejects(collect(oversized), /volumineuse/);
  await assert.rejects(collect(png, 32), /Dimensions/);
  await assert.rejects(collect(Buffer.alloc(8)), /invalide/);
});

test('fixed-fps resampling is explicit, frame processing sequential and only two PNG slots are reused', async () => {
  const w = wrapper(), result = await w.upscaleVideo(input, file('resampled.mp4'), {fps: 60});
  assert.equal(result.fps, 60); assert.equal(result.frames, 4); assert.equal(w.calls.length, 4); assert.equal(w.maximumActive(), 1);
  assert.equal(new Set(w.calls.map(c => c.from)).size, 1); assert.equal(new Set(w.calls.map(c => c.to)).size, 1);
  assert.ok(w.calls.every(c => c.kind === 'upscale')); await clean();
});

test('source over 1920 is rejected before any engine or output, never silently clamped', async () => {
  const w = wrapper({probeOverride: async () => ({format: {duration: '1'}, streams: [{index: 0, codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p', width: 1922, height: 1080}]})});
  await assert.rejects(w.upscaleVideo(input, file('over-limit.mp4')), e => e.code === 'SOURCE_TOO_LARGE' && /1920/.test(e.message) && /3840/.test(e.message));
  assert.equal(w.calls.length, 0); assert.equal(w.children.length, 0); assert.equal(fs.existsSync(file('over-limit.mp4')), false); await clean();
});

test('existing output, same input, remote path, disguised playlist and invalid fps are refused unchanged', async () => {
  const before = hash(input), target = file('user.mp4'); await fsp.writeFile(target, 'USER DATA');
  await assert.rejects(upscaleVideo(input, target), /destination existe/);
  await assert.rejects(upscaleVideo(input, input), /destination existe/);
  for (const fps of [0, 61, NaN]) await assert.rejects(upscaleVideo(input, file('bad.mp4'), {fps}), /Cadence/);
  await assert.rejects(upscaleVideo('https://example.invalid/video.mp4', file('bad.mp4')), /local/);
  const disguised = file('playlist.mp4'); await fsp.writeFile(disguised, '#EXTM3U\nhttps://example.invalid/video.ts\n');
  await assert.rejects(upscaleVideo(disguised, file('bad.mp4')), /MP4 normalisé/);
  assert.equal(await fsp.readFile(target, 'utf8'), 'USER DATA'); assert.equal(hash(input), before); await clean();
});

test('cancellation during an active frame aborts its model and closes both owned FFmpeg children', async () => {
  const controller = new AbortController(); let modelCancelled = false;
  const w = wrapper({processFrame: async (_kind, _from, _to, {signal}) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => { modelCancelled = true; reject(Object.assign(Error('Modèle annulé'), {name: 'AbortError'})); }, {once: true});
    controller.abort();
  })});
  const before = hash(input);
  await assert.rejects(w.upscaleVideo(input, file('cancelled.mp4'), {signal: controller.signal}), /annul/);
  assert.equal(modelCancelled, true); assert.equal(w.children.length, 2);
  assert.ok(w.children.every(c => c.exitCode !== null || c.signalCode !== null));
  assert.equal(fs.existsSync(file('cancelled.mp4')), false); assert.equal(hash(input), before); await clean();
});

test('model failure and malformed model result clean every partial without touching source', async () => {
  for (const processFrame of [async () => { throw Error('ncnn failure'); }, async () => ({width: 32, height: 32})]) {
    const w = wrapper({processFrame}); await assert.rejects(w.upscaleVideo(input, file('failed.mp4')), /ncnn failure|×4/);
    assert.equal(fs.existsSync(file('failed.mp4')), false);
    assert.ok(w.children.every(c => c.exitCode !== null || c.signalCode !== null)); await clean();
  }
});

test('pre-abort does no work; destination race cannot overwrite a concurrent user file', async () => {
  const controller = new AbortController(); controller.abort();
  const w = wrapper(); await assert.rejects(w.upscaleVideo(input, file('pre-abort.mp4'), {signal: controller.signal}), /annul/);
  assert.equal(w.children.length, 0);
  const target = file('race.mp4');
  await assert.rejects(w.upscaleVideo(input, target, {onProgress: e => { if (e.stage === 'publish') fs.writeFileSync(target, 'CONCURRENT USER'); }}), e => e.code === 'EEXIST');
  assert.equal(await fsp.readFile(target, 'utf8'), 'CONCURRENT USER'); await clean();
});

test('throwing progress observers cannot corrupt a completed video or leave staging behind', async () => {
  const w = wrapper(); const result = await w.upscaleVideo(input, file('observer.mp4'), {onProgress: () => { throw Error('observer'); }});
  assert.equal(result.frames, 2); assert.ok(fs.existsSync(result.output)); await clean();
});

test('normalized library video accepts its separate PCM soundtrack and preserves both source files', async () => {
 const silent=file('silent.mp4'),sound=file('sound.wav');
 await run(FF(),['-nostdin','-v','error','-i',input,'-an','-c:v','copy',silent]);
 await run(FF(),['-nostdin','-v','error','-i',input,'-vn','-c:a','pcm_s16le','-ar','48000','-ac','2',sound]);
 const before=[hash(silent),hash(sound)],w=wrapper();
 const r=await w.upscaleVideo(silent,file('sound-restored.mp4'),{audioInput:sound,fps:30});
 const info=await probe(r.output);assert.equal(r.audio.transcodedAac,1);assert.equal(r.audio.streams,1);assert.ok(info.streams.some(s=>s.codec_type==='audio'&&s.codec_name==='aac'));
 assert.deepEqual([hash(silent),hash(sound)],before);await clean();
 await assert.rejects(w.upscaleVideo(silent,file('bad-audio.mp4'),{audioInput:input}),/WAV/);await clean();
});
