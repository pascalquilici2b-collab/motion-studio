'use strict';

const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const {FF, probe, run} = require('../media.cjs');
const {finishVideo, exportGif} = require('../delivery.cjs');
let root;
const file = name => path.join(root, name);
const lavfi = filter => ['-f', 'lavfi', '-i', filter];
async function fixture(name, sound, codec = 'libx264', video = 'testsrc2=s=160x90:r=20:d=2') {
  const args = ['-nostdin', '-v', 'error', ...lavfi(video)];
  if (sound) args.push(...lavfi(sound));
  args.push('-c:v', codec);
  if (codec === 'libx264') args.push('-profile:v', 'high', '-pix_fmt', 'yuv420p');
  args.push('-c:a', 'pcm_s16le', file(name));
  await run(FF(), args);
}
before(async () => {
  root = await fsp.mkdtemp(path.join(os.tmpdir(), 'motion-delivery-'));
  await fixture('source é &.mkv', 'sine=f=997:r=48000:d=2');
  await fixture('silent.mkv', 'anullsrc=r=48000:cl=stereo:d=1.2', 'libx264', 'testsrc2=s=160x90:r=20:d=1.2');
  await fixture('noaudio.mkv', null, 'mpeg4', 'testsrc2=s=160x90:r=20:d=1.2');
  await fixture('hot.mkv', 'aevalsrc=0.99*sin(2*PI*997*t):s=48000:d=2');
});
after(async () => {
  if (!root) return;
  assert.equal(path.dirname(root), os.tmpdir()); assert.ok(path.basename(root).startsWith('motion-delivery-'));
  await fsp.rm(root, {recursive: true, force: true, maxRetries: 3});
});
async function independentAudio(file) {
  const {stderr} = await run(FF(), ['-nostdin', '-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-']);
  const s = stderr.slice(stderr.lastIndexOf('Summary:'));
  return {lufs: Number(s.match(/I:\s*([-\d.]+) LUFS/)[1]), peak: Number(s.match(/Peak:\s*([-\d.]+) dBFS/)[1])};
}
async function packetHash(file) {
  return (await run(FF(), ['-nostdin', '-v', 'error', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'hash', '-'])).stdout.trim();
}
async function noPartials() { assert.ok(!(await fsp.readdir(root)).some(n => n.startsWith('.delivery-'))); }
function atoms(buffer) {
  const list = [];
  for (let offset = 0; offset + 8 <= buffer.length;) {
    let size = buffer.readUInt32BE(offset); const name = buffer.toString('ascii', offset + 4, offset + 8);
    if (size === 1) size = Number(buffer.readBigUInt64BE(offset + 8));
    list.push(name); if (!size) break; offset += size;
  }
  return list;
}

test('MP4 copies compatible H264, encodes AAC, faststart and measures final bytes', async t => {
  const r = await finishVideo(file('source é &.mkv'), file('finished é &.mp4'));
  const info = await probe(r.output), v = info.streams.find(s => s.codec_type === 'video'), a = info.streams.find(s => s.codec_type === 'audio');
  assert.equal(v.codec_name, 'h264'); assert.equal(v.profile, 'High'); assert.equal(v.pix_fmt, 'yuv420p'); assert.equal(a.codec_name, 'aac');
  assert.equal(r.video.copied, true); assert.equal(await packetHash(file('source é &.mkv')), await packetHash(r.output));
  assert.ok(Math.abs(Number(v.duration) - 2) < 0.02); assert.equal(Number(v.nb_frames), 40);
  const list = atoms(await fsp.readFile(r.output)); assert.ok(list.indexOf('moov') < list.indexOf('mdat'));
  const audio = await independentAudio(r.output); assert.equal(r.audio.integratedLufs, audio.lufs); assert.equal(r.audio.truePeakDbtp, audio.peak);
  assert.equal(r.normalization.applied, false); assert.equal(r.audio.measuredOn, 'final_aac');
  assert.equal(r.bytes, (await fsp.stat(r.output)).size); await noPartials();
  t.diagnostic(JSON.stringify({bytes: r.bytes, duration: r.durationSeconds, audio: r.audio}));
});

test('non-H264 input is encoded High/yuv420p, no audio remains not applicable', async () => {
  const r = await finishVideo(file('noaudio.mkv'), file('encoded.mp4'), {normalizeAudio: true});
  const info = await probe(r.output), v = info.streams[0];
  assert.equal(v.codec_name, 'h264'); assert.equal(v.profile, 'High'); assert.equal(v.pix_fmt, 'yuv420p');
  assert.equal(r.video.copied, false); assert.equal(Number(v.nb_frames), 24);
  assert.equal(r.audio.status, 'not_applicable'); assert.equal(info.streams.length, 1);
});

test('two-pass loudnorm reaches requested LUFS on real final AAC', async t => {
  const r = await finishVideo(file('source é &.mkv'), file('normalized.mp4'), {normalizeAudio: true});
  const actual = await independentAudio(r.output);
  assert.equal(r.normalization.passes, 2); assert.equal(r.normalization.applied, true);
  assert.ok(Math.abs(actual.lufs + 14) <= 1); assert.ok(actual.peak <= -2);
  assert.equal(r.audio.integratedLufs, actual.lufs); assert.equal(r.audio.truePeakDbtp, actual.peak);
  assert.ok(r.normalization.firstPass.input_i); await noPartials();
  t.diagnostic(JSON.stringify({audio: r.audio, normalization: r.normalization}));
});

test('post-AAC overshoot is corrected from original audio and measured again', async t => {
  // This strict peak target deterministically exposes AAC overshoot with 6.1.1;
  // default targets are tested separately.
  const r = await finishVideo(file('source é &.mkv'), file('limited.mp4'), {normalizeAudio: true, targetLufs: -13, maxTruePeak: -9});
  const actual = await independentAudio(r.output);
  assert.ok(actual.peak <= -9); assert.equal(r.audio.truePeakDbtp, actual.peak);
  assert.ok(r.normalization.correctionAttempts > 0, 'Fixture must exercise an AAC overshoot correction');
  assert.ok(r.normalization.history[0].truePeakDbtp > -9);
  assert.ok(r.normalization.attenuationDb > 0); assert.equal(r.normalization.history.length, r.normalization.correctionAttempts + 1);
  t.diagnostic(JSON.stringify(r.normalization));
});

test('normalization false preserves gain and reports a measured peak over the limit', async () => {
  const r = await finishVideo(file('hot.mkv'), file('hot.mp4'));
  assert.equal(r.normalization.applied, false); assert.equal(r.normalization.correctionAttempts, 0);
  assert.ok(r.audio.truePeakDbtp > -2); assert.equal(r.audio.truePeakStatus, 'fail'); assert.equal(r.status, 'review');
});

test('silent AAC never passes loudness checks and never sends infinity to loudnorm', async () => {
  const r = await finishVideo(file('silent.mkv'), file('silence.mp4'), {normalizeAudio: true});
  assert.equal(r.normalization.applied, false); assert.equal(r.audio.state, 'silent');
  assert.equal(r.audio.integratedLufs, null); assert.equal(r.audio.truePeakDbtp, null);
  assert.equal(r.audio.loudnessStatus, 'not_measured'); assert.equal(r.audio.truePeakStatus, 'not_measured');
  assert.doesNotMatch(JSON.stringify(r), /:NaN|:Infinity|:-Infinity/);
});

test('GIF palette preserves colors; actual size, count, pixels and duration are returned', async t => {
  const r = await exportGif(file('source é &.mkv'), file('animation.gif'), {fps: 20, width: 160});
  assert.equal(r.frames, 40); assert.equal(r.width, 160); assert.equal(r.height, 90); assert.equal(r.pixels, 40 * 160 * 90);
  assert.equal(r.bytes, (await fsp.stat(r.output)).size); assert.ok(Math.abs(r.durationSeconds - 2) < 0.02);
  const decode = source => execFileSync(FF(), ['-nostdin', '-v', 'error', '-i', source, '-frames:v', '1', '-vf', 'format=rgb24', '-f', 'rawvideo', '-'], {windowsHide: true});
  const source = decode(file('source é &.mkv')), gif = decode(r.output); assert.equal(gif.length, source.length);
  let error = 0; for (let i = 0; i < source.length; i++) error += Math.abs(source[i] - gif[i]);
  assert.ok(error / source.length < 8, `Palette color error ${error / source.length}`);
  await noPartials(); t.diagnostic(JSON.stringify({...r, meanColorError: error / source.length}));
});

test('GIF default fps/width produce a complete 60-frame film, with quantized timing', async () => {
  const r = await exportGif(file('source é &.mkv'), file('default.gif'));
  assert.equal(r.frames, 60); assert.equal(r.width, 960); assert.ok(r.bytes <= 15000000);
  assert.ok(Math.abs(r.durationSeconds - 2) <= 0.02); assert.ok(r.pixels <= 300000000);
});

test('GIF rejects measured byte/frame/pixel overflow, including one-frame-over boundary', async () => {
  for (const [name, options] of [['bytes', {maxBytes: 100}], ['frames', {maxFrames: 39}], ['pixels', {maxPixels: 39 * 160 * 90}], ['single', {maxPixels: 10}]]) {
    const output = file(name + '.gif');
    await assert.rejects(exportGif(file('source é &.mkv'), output, {width: 160, fps: 20, ...options}), /Limite/);
    assert.equal(fs.existsSync(output), false); await noPartials();
  }
  const exact = await exportGif(file('source é &.mkv'), file('exact.gif'), {width: 160, fps: 20, maxFrames: 40, maxPixels: 40 * 160 * 90});
  assert.equal(exact.frames, 40);
});

test('existing user files and sources are never replaced, and corrupt input cleans staging', async () => {
  await fsp.writeFile(file('sentinel.mp4'), 'keep');
  await assert.rejects(finishVideo(file('source é &.mkv'), file('sentinel.mp4')), /déjà présente/);
  await assert.rejects(exportGif(file('source é &.mkv'), file('source é &.mkv')), /déjà présente/);
  assert.equal(await fsp.readFile(file('sentinel.mp4'), 'utf8'), 'keep');
  await fsp.writeFile(file('broken.mp4'), 'not media');
  for (const fn of [finishVideo, exportGif]) await assert.rejects(fn(file('broken.mp4'), file('broken-output')));
  assert.equal(fs.existsSync(file('broken-output')), false); await noPartials();
});

test('cancellation during real MP4 and GIF work removes partials and preserves siblings', async () => {
  for (const [fn, name, marker] of [[finishVideo, 'cancel.mp4', 'final.mp4'], [exportGif, 'cancel.gif', 'palette.png']]) {
    const controller = new AbortController(); let staged = false;
    const poll = setInterval(() => {
      for (const dir of fs.readdirSync(root).filter(n => n.startsWith('.delivery-'))) if (fs.existsSync(path.join(root, dir, marker))) { staged = true; controller.abort(); }
    }, 5);
    const timeout = setTimeout(() => controller.abort(), 60000);
    try { await assert.rejects(fn(file('source é &.mkv'), file(name), {signal: controller.signal, width: 160, fps: 20}), /annulée/); }
    finally { clearInterval(poll); clearTimeout(timeout); }
    assert.equal(staged, true); assert.equal(fs.existsSync(file(name)), false); await noPartials();
  }
  assert.equal(await fsp.readFile(file('sentinel.mp4'), 'utf8'), 'keep');
});

test('pre-aborted requests, invalid bounds and remote paths fail without output', async () => {
  const controller = new AbortController(); controller.abort();
  for (const fn of [finishVideo, exportGif]) await assert.rejects(fn(file('source é &.mkv'), file('pre-aborted'), {signal: controller.signal}), /annulée/);
  await assert.rejects(finishVideo(file('source é &.mkv'), file('invalid'), {targetLufs: Infinity}), /Cibles/);
  for (const options of [{fps: 0}, {fps: 101}, {width: 1.5}, {maxFrames: 0}, {maxBytes: NaN}, {maxPixels: -1}]) await assert.rejects(exportGif(file('source é &.mkv'), file('invalid'), options));
  await assert.rejects(finishVideo('https://example.invalid/a.mp4', file('remote')), /local/);
  assert.equal(fs.existsSync(file('invalid')), false); await noPartials();
});

test('portrait GIF fits 1280x1080 without cutting frames',async()=>{await fixture('portrait.mkv',null,'libx264','testsrc2=s=90x160:r=4:d=0.5');const result=await exportGif(file('portrait.mkv'),file('portrait.gif'),{fps:4,width:960});assert.equal(result.frames,2);assert.ok(result.width<=960);assert.ok(result.height<=1080);assert.equal(result.limits.maxHeight,1080)});
