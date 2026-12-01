'use strict';

// Real MediaStore -> preview WAV -> audioRender.mix regression tests; no Electron.
// NODE_PATH must point to desktop-build/node_modules (FFmpeg 6.1.1).
// node --test tests/source-audio-sync.test.cjs
// SOURCE_AUDIO_QA_KEEP=1 retains the synthetic inputs and observations.json in TEMP.
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), fsp = fs.promises;
const path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const exec = promisify(execFile);
const watched = ['media.cjs', 'audio-render.cjs', 'core.cjs'];
const hashes = () => Object.fromEntries(watched.map(name => [name,
  crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname, '..', name))).digest('hex')]));
const report = {sourceHashesBefore: hashes(), versions: {}, cases: []};
const {MediaStore, FF, FP} = require('../media.cjs');
const {mix} = require('../audio-render.cjs');
const {initial, validate, validateMedia, sceneFromMedia} = require('../core.cjs');
const sampleRate = 48000, clipDuration = 1.5;
let temp;

function near(actual, expected, tolerance, label) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance + 1e-9,
    `${label}: ${actual}, expected ${expected} +/- ${tolerance}`);
}
async function command(binary, args, binaryOutput = false) {
  return exec(binary, args, {encoding: binaryOutput ? 'buffer' : 'utf8',
    windowsHide: true, timeout: 20000, maxBuffer: 8 * 1024 * 1024});
}
async function inspect(file) {
  const {stdout} = await command(FP(), ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', file]);
  const info = JSON.parse(stdout);
  return {duration: Number(info.format.duration), bytes: Number(info.format.size), streams: info.streams.map(s => ({
    type: s.codec_type, codec: s.codec_name, start: Number(s.start_time), duration: Number(s.duration),
    sampleRate: s.sample_rate && Number(s.sample_rate), channels: s.channels, width: s.width, height: s.height,
    frames: Number(s.nb_read_frames), fps: s.avg_frame_rate
  }))};
}
async function pcm(file) {
  // No timing correction here: measure exactly what a preview/export consumer decodes.
  return (await command(FF(), ['-nostdin', '-v', 'error', '-xerror', '-i', file,
    '-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(sampleRate), '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'], true)).stdout;
}
function rms(buffer, start, end) {
  const from = Math.round(start * sampleRate), to = Math.round(end * sampleRate);
  assert.ok(from >= 0 && to > from && to * 2 <= buffer.length, `Missing samples in RMS window ${start}-${end}s`);
  let sum = 0;
  for (let i = from; i < to; i++) sum += buffer.readInt16LE(i * 2) ** 2;
  return Math.sqrt(sum / (to - from));
}
function measure(buffer, windows) {
  const samples = buffer.length / 2, duration = samples / sampleRate;
  const values = windows.map(([start, end, expected]) => ({start, end, expected, rms: rms(buffer, start, end)}));
  // Five-millisecond RMS bins locate audible edges independently of container metadata.
  const audible = [];
  for (let i = 0; i + 240 <= samples; i += 240) {
    if (rms(buffer, i / sampleRate, (i + 240) / sampleRate) > 128) audible.push(i / sampleRate);
  }
  return {samples, duration, windows: values, audibleStart: audible[0] ?? null,
    audibleEnd: audible.length ? audible.at(-1) + .005 : null};
}
function assertWindows(measurement, label) {
  for (const w of measurement.windows) {
    if (w.expected === 'silence') assert.ok(w.rms < 32, `${label} ${w.start}-${w.end}s: expected silence, RMS=${w.rms}`);
    else assert.ok(w.rms > 1000, `${label} ${w.start}-${w.end}s: expected tone, RMS=${w.rms}`);
  }
}
const cases = [
  {name: 'delay-plus-400ms', videoStart: 0, audioStart: .4, audioDuration: .6, sourceDuration: 1.5,
    audio: 'sine=frequency=660:sample_rate=48000:duration=0.6',
    sourceWindows: [[.05, .15, 'tone'], [.45, .55, 'tone']],
    windows: [[.05, .15, 'silence'], [.25, .35, 'silence'], [.37, .39, 'silence'], [.45, .55, 'tone'], [.85, .95, 'tone'],
      [1.05, 1.15, 'silence'], [1.3, 1.4, 'silence']], audibleStart: .4, audibleEnd: 1},
  {name: 'advance-minus-200ms-video-starts-later', videoStart: .2, audioStart: 0, audioDuration: .8, sourceDuration: 1.7,
    // The initial 200ms tone precedes the video and must disappear. A following 200ms
    // silence makes a missing trim observable at the very beginning of the preview.
    audio: "aevalsrc='if(between(t,0.2,0.4),0,0.125*sin(2*PI*660*t))':s=48000:d=0.8",
    sourceWindows: [[.05, .15, 'tone'], [.25, .35, 'silence'], [.45, .55, 'tone']],
    windows: [[.04, .14, 'silence'], [.17, .19, 'silence'], [.24, .34, 'tone'], [.44, .54, 'tone'], [.66, .76, 'silence'],
      [1.3, 1.4, 'silence']], audibleStart: .2, audibleEnd: .6}
];

before(async () => {
  temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'motion-source-audio-sync-'));
  console.log('SOURCE_AUDIO_QA_TEMP=' + temp);
  for (const [key, binary] of [['ffmpeg', FF()], ['ffprobe', FP()]]) {
    report.versions[key] = (await command(binary, ['-version'])).stdout.split(/\r?\n/)[0];
  }
  report.versions.node = process.version;
  assert.match(report.versions.ffmpeg, /version 6\.1\.1\b/);
});
after(async () => {
  if (!temp) return;
  try {
    report.sourceHashesAfter = hashes();
    await fsp.writeFile(path.join(temp, 'observations.json'), JSON.stringify(report, null, 2));
    assert.deepEqual(report.sourceHashesAfter, report.sourceHashesBefore, 'Sources changed during this run; results need a stable revision');
  } finally {
    if (process.env.SOURCE_AUDIO_QA_KEEP !== '1') {
      const root = await fsp.realpath(temp), parent = await fsp.realpath(os.tmpdir());
      assert.equal(path.dirname(root), parent);
      assert.ok(path.basename(root).startsWith('motion-source-audio-sync-'));
      assert.ok(!fs.lstatSync(temp).isSymbolicLink());
      await fsp.rm(root, {recursive: true, force: true});
    }
  }
});

for (const c of cases) test(c.name + ': preview WAV and AAC mix retain source A/V sync', {timeout: 60000}, async t => {
  const observation = {name: c.name}; report.cases.push(observation);
  const dir = path.join(temp, c.name); await fsp.mkdir(dir);
  const input = path.join(dir, 'source.mov'), output = path.join(dir, 'mixed.mp4');
  const controller = new AbortController(), abort = () => controller.abort();
  t.signal.addEventListener('abort', abort, {once: true});
  const deadline = setTimeout(abort, 45000);
  let store;
  try {
    // PCM avoids AAC encoder priming in the fixture; the final mix still exercises AAC.
    // Ten fps gives exact .2/.4s offsets and just 15 synthetic frames per source.
    const args = ['-nostdin', '-hide_banner', '-v', 'error', '-n', '-copyts', '-filter_threads', '1',
      '-itsoffset', String(c.videoStart), '-f', 'lavfi', '-i', 'testsrc2=size=160x96:rate=10:duration=1.5',
      '-itsoffset', String(c.audioStart), '-f', 'lavfi', '-i', c.audio,
      '-map', '0:v:0', '-map', '1:a:0', '-map_metadata', '-1', '-c:v', 'libx264', '-preset', 'ultrafast',
      '-threads', '1', '-bf', '0', '-pix_fmt', 'yuv420p', '-fps_mode', 'passthrough', '-video_track_timescale', '10000',
      '-c:a', 'pcm_s16le', '-ar', String(sampleRate), '-ac', '1', input];
    observation.generationArguments = args.map(a => a.split(temp).join('{TEMP}'));
    await command(FF(), args);
    observation.source = await inspect(input);
    const v = observation.source.streams.find(s => s.type === 'video');
    const a = observation.source.streams.find(s => s.type === 'audio');
    assert.equal(v.codec, 'h264'); assert.equal(a.codec, 'pcm_s16le');
    near(v.start, c.videoStart, .001, 'Fixture video start');
    near(a.start, c.audioStart, .001, 'Fixture audio start');
    near(a.start - v.start, c.audioStart - c.videoStart, .001, 'Fixture relative A/V offset');
    near(v.duration, clipDuration, .001, 'Fixture video duration');
    near(a.duration, c.audioDuration, .001, 'Fixture audio duration');
    near(observation.source.duration, c.sourceDuration, .001, 'Fixture container duration');
    assert.equal(v.frames, 15); assert.ok(observation.source.duration <= 2);
    assert.ok(observation.source.bytes < 256 * 1024, 'Synthetic source exceeds 256 KiB');
    observation.sourceAudio = measure(await pcm(input), c.sourceWindows);
    assertWindows(observation.sourceAudio, 'Fixture audio');

    store = new MediaStore(path.join(dir, 'library'));
    const cancelImport = () => store.cancel(); controller.signal.addEventListener('abort', cancelImport, {once: true});
    try {
      controller.signal.throwIfAborted(); store.import([input]);
      const job = await store.promise;
      observation.import = {state: job.state, errors: job.errors};
      assert.equal(job.state, 'done', JSON.stringify(job.errors)); assert.equal(job.completed.length, 1);
      observation.asset = store.get(job.completed[0]);
    } finally { controller.signal.removeEventListener('abort', cancelImport); }
    const asset = observation.asset, preview = store.file(asset.id), wav = store.file(asset.id, 'audio');
    observation.proxy = await inspect(preview); observation.wav = await inspect(wav);
    observation.previewAudio = measure(await pcm(wav), c.windows);
    const project = validateMedia(validate({...initial(), media: [asset.id],
      scenes: [{...sceneFromMedia(asset), duration: clipDuration}]}), store);
    await mix(preview, output, project, store, {signal: controller.signal});
    observation.mix = await inspect(output);
    observation.mixedAudio = measure(await pcm(output), c.windows);
    // Decode the complete export as well as its audio: corrupt/partial video must fail.
    await command(FF(), ['-nostdin', '-v', 'error', '-xerror', '-i', output, '-f', 'null', '-']);

    assert.equal(asset.kind, 'video'); near(asset.duration, clipDuration, .001, 'Asset uses video stream duration');
    const pv = observation.proxy.streams.find(s => s.type === 'video');
    assert.equal(pv.codec, 'h264'); assert.equal(pv.frames, 15);
    near(pv.start, 0, .001, 'Proxy video begins at zero'); near(pv.duration, clipDuration, .001, 'Proxy duration');
    assert.ok(!observation.proxy.streams.some(s => s.type === 'audio'), 'Proxy must be silent; mix uses the normalized WAV');
    const wa = observation.wav.streams.find(s => s.type === 'audio');
    assert.equal(wa.codec, 'pcm_s16le'); assert.equal(wa.sampleRate, sampleRate); assert.equal(wa.channels, 2);
    assert.equal(observation.previewAudio.samples, clipDuration * sampleRate, 'WAV must be padded/trimmed to exactly the video duration');
    const mv = observation.mix.streams.find(s => s.type === 'video'), ma = observation.mix.streams.find(s => s.type === 'audio');
    assert.equal(mv.codec, 'h264'); assert.equal(ma.codec, 'aac'); assert.equal(ma.sampleRate, sampleRate); assert.equal(ma.channels, 2);
    near(mv.start, 0, .001, 'Mixed video origin'); near(ma.start, 0, .001, 'Mixed audio origin');
    near(mv.duration, clipDuration, .001, 'Mixed video duration'); near(ma.duration, clipDuration, .001, 'Mixed audio duration');
    near(observation.mix.duration, clipDuration, .001, 'Mixed container duration');
    // Raw AAC decode can include the final padded 1024-sample codec frame.
    near(observation.mixedAudio.duration, clipDuration, 1024 / sampleRate, 'Decoded AAC duration');
    for (const [label, value] of [['Preview WAV', observation.previewAudio], ['AAC mix', observation.mixedAudio]]) {
      assertWindows(value, label);
      near(value.audibleStart, c.audibleStart, .015, label + ' audible start');
      near(value.audibleEnd, c.audibleEnd, .015, label + ' audible end');
    }
    near(observation.mixedAudio.audibleStart, observation.previewAudio.audibleStart, .015, 'Preview/mix onset alignment');
    near(observation.mixedAudio.audibleEnd, observation.previewAudio.audibleEnd, .015, 'Preview/mix ending alignment');
    observation.status = 'passed';
  } catch (e) { observation.status = 'failed'; observation.error = e.message; throw e; }
  finally {
    clearTimeout(deadline); t.signal.removeEventListener('abort', abort);
    if (store?.job?.state === 'running') { store.cancel(); await store.promise; }
    console.log('SOURCE_AUDIO_QA_CASE=' + JSON.stringify({name: c.name, status: observation.status,
      source: observation.source, preview: observation.previewAudio, mixed: observation.mixedAudio, error: observation.error}));
  }
});
