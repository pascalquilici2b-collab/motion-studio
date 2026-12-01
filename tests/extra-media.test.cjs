'use strict';

// Small real media tests. Only TEMP is written; no Electron/build/install/network.
// Run the whole file or individual tests: each case creates and imports its own media.
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {performance} = require('node:perf_hooks');
const exec = promisify(execFile);
const {MediaStore, FF, FP} = require('../media.cjs');

const watched = ['media.cjs', 'heic-worker.cjs'];
const sourceHashes = () => Object.fromEntries(watched.map(name => [name,
  crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', name))).digest('hex')]));
const report = {versions: {}, sourceHashesBefore: {}, cases: []};
let temp;
const number = value => Number(value);
function rate(value) { const [n, d = 1] = String(value).split('/').map(Number); return n / d; }
function near(actual, expected, tolerance, label) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `${label}: ${actual}, expected ${expected} +/- ${tolerance}`);
}
async function command(binary, args, binaryOutput = false) {
  return exec(binary, args, {encoding: binaryOutput ? 'buffer' : 'utf8', windowsHide: true,
    timeout: 30000, maxBuffer: 8 * 1024 * 1024});
}
async function generate(name, args, observation) {
  const file = path.join(temp, name), start = performance.now();
  const full = ['-nostdin', '-hide_banner', '-v', 'error', '-n', '-filter_threads', '1',
    ...args, '-map_metadata', '-1', '-threads', '1', file];
  await command(FF(), full);
  observation.generationMs = Math.round(performance.now() - start);
  observation.arguments = full.map(s => s.split(temp).join('{TEMP}'));
  observation.sourceBytes = (await fsp.stat(file)).size;
  assert.ok(observation.sourceBytes < 2 * 1024 * 1024, 'Synthetic source exceeded 2 MiB');
  return file;
}
async function inspect(file) {
  const {stdout} = await command(FP(), ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', file]);
  const info = JSON.parse(stdout);
  return {duration: Number(info.format.duration), bytes: Number(info.format.size), streams: info.streams.map(s => ({
    type: s.codec_type, codec: s.codec_name, profile: s.profile, width: s.width, height: s.height,
    pixelFormat: s.pix_fmt, primaries: s.color_primaries, transfer: s.color_transfer, matrix: s.color_space,
    range: s.color_range, fps: rate(s.avg_frame_rate), nominalFps: rate(s.r_frame_rate),
    timeBase: s.time_base, frames: Number(s.nb_read_frames), sampleRate: Number(s.sample_rate),
    channels: s.channels, duration: Number(s.duration)
  }))};
}
async function frames(file) {
  const {stdout} = await command(FP(), ['-v', 'error', '-select_streams', 'v:0', '-show_frames',
    '-show_entries', 'frame=best_effort_timestamp_time,pkt_duration_time,color_space,color_primaries,color_transfer:frame_side_data',
    '-of', 'json', file]);
  return JSON.parse(stdout).frames;
}
function intervals(frameList) {
  return frameList.slice(1).map((f, i) => Number(f.best_effort_timestamp_time) - Number(frameList[i].best_effort_timestamp_time));
}
async function decode(file) {
  await command(FF(), ['-nostdin', '-v', 'error', '-xerror', '-i', file, '-map', '0:v?', '-map', '0:a?', '-threads', '1', '-f', 'null', '-']);
}
async function importMedia(file, observation, t) {
  const store = new MediaStore(path.join(temp, 'store-' + observation.name));
  const abort = () => store.cancel(); t.signal.addEventListener('abort', abort, {once: true});
  const deadline = setTimeout(abort, 45000), start = performance.now();
  try {
    store.import([file]); const job = await store.promise;
    observation.importMs = Math.round(performance.now() - start);
    observation.job = {state: job.state, errors: job.errors};
    assert.equal(job.state, 'done', JSON.stringify(job.errors)); assert.equal(job.completed.length, 1);
    const asset = store.get(job.completed[0]), preview = store.file(asset.id);
    observation.asset = asset; observation.proxy = await inspect(preview);
    await decode(preview);
    return {store, asset, preview};
  } finally { clearTimeout(deadline); t.signal.removeEventListener('abort', abort); }
}
function sourceIsShort(info, maxFrames) {
  assert.ok(info.duration > 0 && info.duration <= 2, `Source exceeds 2 seconds: ${info.duration}`);
  const video = info.streams.find(s => s.type === 'video');
  if (video) assert.ok(video.frames > 0 && video.frames <= maxFrames, `Unexpected source frame count ${video.frames}`);
}
function videoProxy(observation) {
  const v = observation.proxy.streams.find(s => s.type === 'video');
  assert.equal(v.codec, 'h264'); assert.equal(v.pixelFormat, 'yuv420p');
  assert.ok(v.width > 0 && v.height > 0 && v.width <= 3840 && v.height <= 3840);
  assert.equal(v.width % 2, 0, 'Proxy width must be even'); assert.equal(v.height % 2, 0, 'Proxy height must be even');
  return v;
}
function check(name, body) {
  test(name, {timeout: 60000}, async t => {
    const observation = {name}; report.cases.push(observation);
    try { await body(observation, t); observation.status = 'passed'; }
    catch (e) { observation.status = 'failed'; observation.error = e.message; throw e; }
    finally { console.log('EXTRA_MEDIA_CASE=' + JSON.stringify({name, status: observation.status,
      generationMs: observation.generationMs, importMs: observation.importMs, sourceBytes: observation.sourceBytes,
      proxy: observation.proxy, error: observation.error})); }
  });
}

before(async () => {
  temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'motion-extra-media-qa-'));
  console.log('EXTRA_MEDIA_TEMP=' + temp);
  report.sourceHashesBefore = sourceHashes();
  for (const [key, binary] of [['ffmpeg', FF()], ['ffprobe', FP()]]) report.versions[key] = (await command(binary, ['-version'])).stdout.split(/\r?\n/)[0];
  report.versions.node = process.version;
  assert.match(report.versions.ffmpeg, /version 6\.1\.1\b/, 'This suite must use the bundled FFmpeg 6.1.1');
});
after(async () => {
  if (!temp) return;
  try {
    report.sourceHashesAfter = sourceHashes();
    report.sourcesUnchanged = JSON.stringify(report.sourceHashesAfter) === JSON.stringify(report.sourceHashesBefore);
    await fsp.writeFile(path.join(temp, 'observations.json'), JSON.stringify(report, null, 2));
    assert.ok(report.sourcesUnchanged, 'Source changed while the tests were running');
  } finally {
    if (process.env.EXTRA_MEDIA_QA_KEEP !== '1') {
      const root = await fsp.realpath(temp), parent = await fsp.realpath(os.tmpdir());
      assert.equal(path.dirname(root), parent); assert.ok(path.basename(root).startsWith('motion-extra-media-qa-'));
      await fsp.rm(root, {recursive: true, force: true});
    }
  }
});

for (const [label, transfer] of [['HDR10', 'smpte2084'], ['HLG', 'arib-std-b67']]) {
  check(label + '-10bit-to-SDR', async (observation, t) => {
    // Actual transfer/gamut conversion from a known BT.709 pattern, not only retagging.
    const filter = 'zscale=pin=bt709:tin=bt709:min=bt709:rin=tv:p=bt2020:t=' + transfer + ':m=bt2020nc:r=tv:npl=100,format=yuv420p10le';
    const hdr10 = label === 'HDR10' ? ':hdr10=1:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1):max-cll=1000,400' : '';
    const input = await generate(label.toLowerCase() + '.mov', ['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=6:duration=1',
      '-vf', filter, '-frames:v', '6', '-c:v', 'libx265', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p10le',
      '-x265-params', 'pools=none:frame-threads=1:wpp=0:log-level=error' + hdr10,
      '-tag:v', 'hvc1', '-color_primaries', 'bt2020', '-color_trc', transfer, '-colorspace', 'bt2020nc', '-color_range', 'tv'], observation);
    observation.source = await inspect(input); sourceIsShort(observation.source, 6);
    const source = observation.source.streams[0];
    assert.equal(source.codec, 'hevc'); assert.equal(source.profile, 'Main 10'); assert.equal(source.pixelFormat, 'yuv420p10le');
    assert.equal(source.transfer, transfer); assert.equal(source.primaries, 'bt2020'); assert.equal(source.matrix, 'bt2020nc');
    observation.sourceFirstFrame = (await frames(input))[0];
    if (label === 'HDR10') {
      const side = observation.sourceFirstFrame.side_data_list || [];
      assert.ok(side.some(s => s.side_data_type === 'Mastering display metadata'), 'HDR10 mastering metadata missing');
      assert.ok(side.some(s => /Content light level/.test(s.side_data_type)), 'HDR10 MaxCLL metadata missing');
    }
    const {asset, preview} = await importMedia(input, observation, t);
    assert.equal(asset.hdrConverted, true); assert.equal(asset.kind, 'video');
    const v = videoProxy(observation); assert.deepEqual([v.width, v.height], [320, 180]);
    assert.equal(v.primaries, 'bt709'); assert.equal(v.transfer, 'bt709'); assert.equal(v.matrix, 'bt709'); assert.equal(v.range, 'tv');
    near(observation.proxy.duration, 1, 1 / 6, 'HDR proxy duration');
    observation.proxyFirstFrame = (await frames(preview))[0];
    const pixels = (await command(FF(), ['-nostdin', '-v', 'error', '-i', preview, '-frames:v', '1',
      '-vf', 'scale=64:36', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], true)).stdout;
    let min = 255, max = 0; for (const value of pixels) { min = Math.min(min, value); max = Math.max(max, value); }
    observation.rgbRange = {min, max}; assert.ok(max - min > 32, 'SDR image is flat/empty');
  });
}

check('VFR-to-CFR', async (observation, t) => {
  const selection = "select='eq(n,0)+eq(n,1)+eq(n,3)+eq(n,4)+eq(n,8)+eq(n,9)+eq(n,14)+eq(n,18)+eq(n,23)'";
  const input = await generate('variable-framerate.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=160x96:rate=20:duration=1.2',
    '-vf', selection, '-fps_mode', 'vfr', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-bf', '0',
    '-pix_fmt', 'yuv420p', '-video_track_timescale', '1000'], observation);
  observation.source = await inspect(input); sourceIsShort(observation.source, 9);
  const sourceFrames = await frames(input); observation.sourceIntervals = intervals(sourceFrames);
  assert.equal(sourceFrames.length, 9); assert.ok(new Set(observation.sourceIntervals.map(x => x.toFixed(5))).size >= 3, 'Input is not genuinely VFR');
  const {asset, preview} = await importMedia(input, observation, t);
  const v = videoProxy(observation), normalized = await frames(preview); observation.proxyIntervals = intervals(normalized);
  assert.ok(normalized.length >= 2); assert.equal(asset.hdrConverted, false);
  near(v.fps, v.nominalFps, .0001, 'CFR stream rates'); near(asset.fps, v.fps, .0001, 'Registry fps');
  for (const interval of observation.proxyIntervals) near(interval, 1 / v.fps, .00001, 'CFR decoded PTS spacing');
  near(asset.duration, observation.source.duration, .001, 'VFR registry duration');
  near(observation.proxy.duration, observation.source.duration, 1 / v.fps + .01, 'VFR/CFR duration');
  near(Number(normalized[0].best_effort_timestamp_time), 0, .001, 'Proxy start timestamp');
});

check('WAV-44100-to-48000', async (observation, t) => {
  const input = await generate('tone-44100.wav', ['-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=44100:duration=1',
    '-c:a', 'pcm_s16le', '-ac', '1'], observation);
  observation.source = await inspect(input); sourceIsShort(observation.source);
  assert.equal(observation.source.streams[0].sampleRate, 44100); assert.equal(observation.source.streams[0].channels, 1);
  const {asset, preview} = await importMedia(input, observation, t), a = observation.proxy.streams[0];
  assert.equal(asset.kind, 'audio'); assert.equal(asset.hdrConverted, false);
  assert.equal(a.codec, 'pcm_s16le'); assert.equal(a.sampleRate, 48000); assert.equal(a.channels, 2);
  near(asset.duration, 1, 1 / 44100, 'Source audio duration'); near(observation.proxy.duration, 1, 1 / 48000, 'Resampled duration');
  const samples = (await command(FF(), ['-nostdin', '-v', 'error', '-i', preview, '-ac', '1', '-f', 's16le', 'pipe:1'], true)).stdout;
  observation.decodedSamples = samples.length / 2; assert.equal(observation.decodedSamples, 48000);
  let sum = 0; for (let i = 0; i < samples.length; i += 2) sum += samples.readInt16LE(i) ** 2;
  observation.rms = Math.sqrt(sum / observation.decodedSamples); assert.ok(observation.rms > 500);
});

for (const [label, width, height, expectedWidth, expectedHeight] of [
  ['UHD-4K-two-frames', 3840, 2160, 3840, 2160],
  ['above-3840-two-frames', 3842, 2162, 3840, 2160],
  ['odd-dimensions-two-frames', 161, 91, 160, 90]
]) {
  check(label, async (observation, t) => {
    const odd = width % 2 !== 0;
    const input = await generate(label + '.mp4', ['-f', 'lavfi', '-i', `${odd ? 'testsrc' : 'testsrc2'}=size=${width}x${height}:rate=2:duration=1`,
      '-frames:v', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '35', '-pix_fmt', odd ? 'yuv444p' : 'yuv420p', '-bf', '0'], observation);
    observation.source = await inspect(input); sourceIsShort(observation.source, 2);
    assert.deepEqual([observation.source.streams[0].width, observation.source.streams[0].height], [width, height]);
    assert.equal(observation.source.streams[0].frames, 2);
    const {asset} = await importMedia(input, observation, t), v = videoProxy(observation);
    assert.deepEqual([v.width, v.height], [expectedWidth, expectedHeight]);
    assert.deepEqual([asset.sourceWidth, asset.sourceHeight], [width, height]);
    assert.deepEqual([asset.width, asset.height], [v.width, v.height]);
    assert.equal(v.frames, 2); assert.equal(asset.hdrConverted, false);
    near(observation.proxy.duration, 1, .01, 'Two-frame proxy duration');
    near(v.width / v.height, width / height, .01, 'Aspect ratio after even rounding');
  });
}
