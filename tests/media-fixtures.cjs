#!/usr/bin/env node
'use strict';

// Standalone: Node built-ins only. Never launches Motion Studio or installs tools.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const assert = require('node:assert/strict');

const UPSTREAM = path.join(__dirname, 'fixtures', 'upstream');
const HEIC_SHA256 = '4b2ce727f093944975f143ba2b39c4c64511b766d94552f8d51a755916e7f983';
const LICENSE_SHA256 = 'fa81ce652315b013359d6e8e4744335f31a50c7c192907176d3632f78a3b4596';
const WIDTH = 160, HEIGHT = 96, FPS = 12, DURATION = 1;
const FIXTURES = [
  {file: 'h264-aac.mp4', kind: 'video', video: 'h264', audio: 'aac'},
  {file: 'hevc-aac-rotate90.mov', kind: 'video', video: 'hevc', audio: 'aac', rotation: 90},
  {file: 'vp9-opus.webm', kind: 'video', video: 'vp9', audio: 'opus'},
  {file: 'mpeg4-pcm.avi', kind: 'video', video: 'mpeg4', audio: 'pcm_s16le'},
  {file: 'tone-pcm.wav', kind: 'audio', audio: 'pcm_s16le'},
  {file: 'tone.mp3', kind: 'audio', audio: 'mp3'},
  {file: 'pattern-alpha.png', kind: 'image', video: 'png'},
  {file: 'pattern.jpg', kind: 'image', video: 'mjpeg'},
  {file: 'pattern-alpha.webp', kind: 'image', video: 'webp'},
  {file: 'pattern.tiff', kind: 'image', video: 'tiff'},
  {file: 'animated.gif', kind: 'animation', video: 'gif'},
  {file: 'libheif-rainbow.heic', kind: 'image', video: 'hevc', upstream: true}
];

const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';

function run(binary, args, {allowFailure = false, binaryOutput = false} = {}) {
  const result = spawnSync(binary, args, {
    encoding: binaryOutput ? null : 'utf8', windowsHide: true, shell: false,
    timeout: 60000, maxBuffer: 8 * 1024 * 1024
  });
  if (result.error) throw new Error(`${binary}: ${result.error.message}`);
  if (result.status !== 0 && !allowFailure) {
    throw new Error(`${path.basename(binary)} exited ${result.status}: ${String(result.stderr).slice(-6000)}`);
  }
  return result;
}

function tools(options = {}) {
  const ffmpeg = options.ffmpeg || process.env.FFMPEG_PATH || 'ffmpeg';
  const ffprobe = options.ffprobe || process.env.FFPROBE_PATH || 'ffprobe';
  const compatFfmpeg = options.compatFfmpeg || process.env.COMPAT_FFMPEG_PATH;
  const version = binary => run(binary, ['-version']).stdout.split(/\r?\n/)[0];
  return {ffmpeg, ffprobe, compatFfmpeg, versions: {
    ffmpeg: version(ffmpeg), ffprobe: version(ffprobe),
    ...(compatFfmpeg ? {compatFfmpeg: version(compatFfmpeg)} : {})
  }};
}

function inspect(file, ffprobe) {
  const args = ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', file];
  const result = run(ffprobe, args);
  assert.equal(result.stderr.trim(), '', `Probe errors: ${result.stderr}`);
  const info = JSON.parse(result.stdout);
  return {
    format: info.format.format_name,
    duration: info.format.duration === undefined ? null : Number(info.format.duration),
    brands: info.format.tags?.compatible_brands || null,
    streams: info.streams.map(s => ({
      type: s.codec_type, codec: s.codec_name, profile: s.profile || null,
      width: s.width || null, height: s.height || null, pixelFormat: s.pix_fmt || null,
      fps: s.avg_frame_rate || null, frames: s.nb_read_frames ? Number(s.nb_read_frames) : null,
      sampleRate: s.sample_rate ? Number(s.sample_rate) : null, channels: s.channels || null,
      duration: s.duration === undefined ? null : Number(s.duration),
      rotation: s.side_data_list?.find(x => x.rotation !== undefined)?.rotation || 0,
      cropping: s.side_data_list?.find(x => x.side_data_type === 'Frame Cropping') || null
    }))
  };
}

function decode(file, ffmpeg) {
  const args = ['-nostdin', '-hide_banner', '-v', 'error', '-xerror',
    '-i', file, '-map', '0:v?', '-map', '0:a?', '-threads', '1',
    '-progress', 'pipe:1', '-nostats', '-f', 'null', '-'];
  const result = run(ffmpeg, args, {allowFailure: true});
  const frameMatches = [...result.stdout.matchAll(/^frame=(\d+)/gm)];
  return {
    ok: result.status === 0 && !result.stderr.trim() && result.stdout.includes('progress=end'),
    exitCode: result.status,
    frames: frameMatches.length ? Number(frameMatches.at(-1)[1]) : null,
    ...(result.stderr.trim() ? {error: result.stderr.trim().slice(-2000).split(file).join(path.basename(file))} : {})
  };
}

function audioSignal(file, ffmpeg) {
  const pcm = run(ffmpeg, ['-nostdin', '-v', 'error', '-xerror', '-i', file,
    '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1'],
  {binaryOutput: true}).stdout;
  let sum = 0;
  for (let i = 0; i < pcm.length; i += 2) sum += pcm.readInt16LE(i) ** 2;
  const samples = pcm.length / 2;
  const rms = Math.sqrt(sum / samples);
  assert.ok(samples >= 47000 && samples <= 51000, `Unexpected audio length: ${samples}`);
  assert.ok(rms > 100 && rms < 10000, `Missing or clipped test tone: RMS ${rms}`);
  return {samples, rms: Math.round(rms * 100) / 100};
}

function validate(file, spec, observed, ffmpeg) {
  const v = observed.streams.find(s => s.type === 'video');
  const a = observed.streams.find(s => s.type === 'audio');
  assert.equal(observed.streams.length, Number(!!spec.video) + Number(!!spec.audio), `${spec.file}: stream count`);
  if (spec.video) {
    assert.equal(v?.codec, spec.video, `${spec.file}: video codec`);
    assert.equal(v.width, spec.upstream ? 452 : WIDTH, `${spec.file}: width`);
    assert.equal(v.height, spec.upstream ? 462 : HEIGHT, `${spec.file}: height`);
    assert.equal(v.frames, spec.kind === 'video' ? FPS : spec.kind === 'animation' ? 8 : 1, `${spec.file}: frames`);
    assert.equal(v.rotation, spec.rotation || 0, `${spec.file}: rotation`);
  }
  if (spec.kind === 'video' || spec.kind === 'audio' || spec.kind === 'animation') {
    assert.ok(Math.abs(observed.duration - DURATION) < 0.08, `${spec.file}: duration ${observed.duration}`);
  }
  const extra = {};
  if (spec.audio) {
    assert.equal(a?.codec, spec.audio, `${spec.file}: audio codec`);
    assert.equal(a.sampleRate, 48000, `${spec.file}: sample rate`);
    assert.equal(a.channels, 1, `${spec.file}: channels`);
    extra.audioSignal = audioSignal(file, ffmpeg);
  }
  if (spec.rotation || spec.upstream || spec.file.includes('alpha')) {
    const pam = run(ffmpeg, ['-nostdin', '-v', 'error', '-xerror', '-i', file,
      '-map', '0:v:0', '-frames:v', '1', '-pix_fmt', 'rgba', '-c:v', 'pam', '-f', 'image2pipe', 'pipe:1'],
    {binaryOutput: true}).stdout;
    const headerEnd = pam.indexOf('ENDHDR\n');
    assert.ok(headerEnd > 0, `${spec.file}: missing PAM header`);
    const header = pam.subarray(0, headerEnd).toString('ascii');
    const rgba = pam.subarray(headerEnd + 7);
    const width = Number(header.match(/^WIDTH (\d+)$/m)?.[1]);
    const height = Number(header.match(/^HEIGHT (\d+)$/m)?.[1]);
    if (spec.upstream) {
      // FFmpeg 9.1's default crop rounds this odd YUV420 clean aperture down.
      assert.ok((width === 451 && height === 461) || (width === 450 && height === 460),
        `${spec.file}: unexpected displayed dimensions ${width}x${height}`);
    } else {
      assert.equal(width, spec.rotation ? HEIGHT : WIDTH, `${spec.file}: displayed width`);
      assert.equal(height, spec.rotation ? WIDTH : HEIGHT, `${spec.file}: displayed height`);
    }
    assert.equal(rgba.length, width * height * 4, `${spec.file}: displayed frame dimensions`);
    extra.display = {width, height};
    if (spec.upstream) {
      extra.display.expectedFromUpstream = {width: 451, height: 461};
      extra.display.status = width === 451 ? 'exact' : 'chroma-aligned-crop-differs-from-libheif';
    }
    if (spec.file.includes('alpha')) {
      let min = 255, max = 0;
      for (let i = 3; i < rgba.length; i += 4) { min = Math.min(min, rgba[i]); max = Math.max(max, rgba[i]); }
      assert.ok(min > 0 && max < 255, `${spec.file}: expected partial transparency`);
      extra.alpha = {min, max};
    }
  }
  return extra;
}

function verifyFixtures(directory, options = {}) {
  const root = path.resolve(directory);
  const t = tools(options);
  const manifestPath = path.join(root, 'manifest.json');
  const previous = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null;
  const results = [];
  for (const spec of FIXTURES) {
    const file = path.join(root, spec.file);
    const bytes = fs.readFileSync(file);
    assert.ok(bytes.length > 0 && bytes.length < 256 * 1024, `${spec.file}: size limit`);
    const hash = sha256(bytes);
    if (spec.upstream) assert.equal(hash, HEIC_SHA256, 'Upstream HEIC was changed');
    const recorded = previous?.fixtures?.find(f => f.file === spec.file);
    if (recorded) assert.equal(hash, recorded.sha256, `${spec.file}: manifest hash mismatch`);
    const observed = inspect(file, t.ffprobe);
    const decoded = decode(file, t.ffmpeg);
    assert.ok(decoded.ok, `${spec.file}: primary decode failed: ${decoded.error}`);
    if (spec.video) assert.equal(decoded.frames, spec.kind === 'video' ? FPS : spec.kind === 'animation' ? 8 : 1);
    const extra = validate(file, spec, observed, t.ffmpeg);
    const result = {...spec, bytes: bytes.length, sha256: hash, observed, decode: decoded, ...extra};
    if (t.compatFfmpeg) {
      const compat = decode(file, t.compatFfmpeg);
      // Only this known HEIF demuxer limitation is an expected incompatibility.
      const knownHeicFailure = spec.upstream && /ffmpeg version 6\.1\.1\b/.test(t.versions.compatFfmpeg)
        && compat.exitCode !== 0 && compat.exitCode !== null && /moov atom not found/.test(compat.error || '');
      assert.ok(compat.ok || knownHeicFailure, `${spec.file}: unexpected compatibility failure: ${compat.error}`);
      if (compat.ok && spec.video) assert.equal(compat.frames, decoded.frames, `${spec.file}: compatibility frames`);
      result.compatibility = {...compat, status: compat.ok ? 'passed' : 'unsupported-heif-container'};
    }
    results.push(result);
  }
  const totalBytes = results.reduce((sum, r) => sum + r.bytes, 0);
  assert.ok(totalBytes < 1024 * 1024, 'Fixture suite exceeds 1 MiB');
  return {schemaVersion: 1, tools: t.versions, totalBytes, fixtures: results};
}

function generateFixtures(directory, options = {}) {
  if (!directory) throw new Error('An explicit output directory is required.');
  const output = path.resolve(directory);
  // Refuse symlinks/junctions and nonempty destinations, including our own previous output.
  if (fs.existsSync(output)) {
    const stat = fs.lstatSync(output);
    if (stat.isSymbolicLink() || !stat.isDirectory() || fs.readdirSync(output).length) {
      throw new Error('Output must be a new or empty directory; no existing files will be overwritten.');
    }
  }
  const t = tools(options);
  const heic = fs.readFileSync(path.join(UPSTREAM, 'libheif-rainbow.heic'));
  const license = fs.readFileSync(path.join(UPSTREAM, 'libheif-COPYING.txt'));
  const provenance = fs.readFileSync(path.join(UPSTREAM, 'PROVENANCE.md'));
  assert.equal(sha256(heic), HEIC_SHA256, 'Upstream HEIC checksum mismatch');
  assert.equal(sha256(license), LICENSE_SHA256, 'Upstream license checksum mismatch');
  fs.mkdirSync(output, {recursive: true});
  const commands = [];
  function encode(name, args) {
    const full = ['-nostdin', '-hide_banner', '-v', 'error', '-n', '-filter_threads', '1',
      ...args, '-map_metadata', '-1', '-fflags', '+bitexact', '-threads', '1', path.join(output, name)];
    run(t.ffmpeg, full);
    commands.push(full.map(arg => arg.split(output).join('{output}')));
  }
  const video = ['-f', 'lavfi', '-i', `testsrc2=size=${WIDTH}x${HEIGHT}:rate=${FPS}:duration=${DURATION}`];
  const sound = ['-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=1'];
  const av = [...video, ...sound, '-map', '0:v:0', '-map', '1:a:0', '-t', '1', '-pix_fmt', 'yuv420p'];
  const aac = ['-c:a', 'aac', '-b:a', '48k', '-ac', '1'];
  encode('h264-aac.mp4', [...av, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', ...aac, '-movflags', '+faststart']);
  const intermediate = '.hevc-unrotated.mov';
  encode(intermediate, [...av, '-c:v', 'libx265', '-preset', 'ultrafast', '-crf', '32',
    '-x265-params', 'pools=none:frame-threads=1:wpp=0:info=0:log-level=error', '-tag:v', 'hvc1', ...aac]);
  encode('hevc-aac-rotate90.mov', ['-display_rotation:v:0', '90', '-i', path.join(output, intermediate),
    '-map', '0', '-c', 'copy', '-movflags', '+faststart']);
  fs.unlinkSync(path.join(output, intermediate));
  encode('vp9-opus.webm', [...av, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '40',
    '-deadline', 'good', '-cpu-used', '4', '-row-mt', '0', '-c:a', 'libopus', '-b:a', '32k', '-ac', '1']);
  encode('mpeg4-pcm.avi', [...av, '-c:v', 'mpeg4', '-q:v', '8', '-c:a', 'pcm_s16le', '-ac', '1']);
  encode('tone-pcm.wav', [...sound, '-c:a', 'pcm_s16le', '-ac', '1']);
  encode('tone.mp3', [...sound, '-c:a', 'libmp3lame', '-b:a', '64k', '-ac', '1']);
  const still = [...video, '-frames:v', '1'];
  const alpha = ['-vf', 'format=rgba,colorchannelmixer=aa=0.6'];
  encode('pattern-alpha.png', [...still, ...alpha, '-c:v', 'png', '-update', '1']);
  encode('pattern.jpg', [...still, '-c:v', 'mjpeg', '-q:v', '4', '-pix_fmt', 'yuvj420p', '-update', '1']);
  encode('pattern-alpha.webp', [...still, ...alpha, '-c:v', 'libwebp', '-lossless', '1']);
  encode('pattern.tiff', [...still, '-c:v', 'tiff', '-pix_fmt', 'rgb24', '-compression_algo', 'deflate', '-update', '1']);
  encode('animated.gif', [...video, '-vf', 'fps=8', '-frames:v', '8', '-loop', '0', '-c:v', 'gif']);
  fs.writeFileSync(path.join(output, 'libheif-rainbow.heic'), heic, {flag: 'wx'});
  fs.writeFileSync(path.join(output, 'libheif-COPYING.txt'), license, {flag: 'wx'});
  fs.writeFileSync(path.join(output, 'PROVENANCE.md'), provenance, {flag: 'wx'});
  const report = verifyFixtures(output, options);
  report.commands = commands;
  fs.writeFileSync(path.join(output, 'manifest.json'), json(report), {flag: 'wx'});
  return report;
}

function cli(argv) {
  if (argv.includes('--help') || argv.length === 0) {
    console.log('Usage: node media-fixtures.cjs [generate|verify] <directory> [--ffmpeg <exe>] [--ffprobe <exe>] [--compat-ffmpeg <exe>]\nGenerate refuses a nonempty directory. Verify is read-only and prints JSON. No downloads or installation.');
    if (!argv.length) process.exitCode = 1;
    return;
  }
  const mode = ['generate', 'verify'].includes(argv[0]) ? argv.shift() : 'generate';
  const directory = argv.shift();
  if (!directory || directory.startsWith('--')) throw new Error('Missing output directory');
  const options = {};
  const flags = {'--ffmpeg': 'ffmpeg', '--ffprobe': 'ffprobe', '--compat-ffmpeg': 'compatFfmpeg'};
  while (argv.length) {
    const flag = argv.shift(), value = argv.shift();
    if (!flags[flag] || !value || value.startsWith('--')) throw new Error(`Invalid option: ${flag}`);
    options[flags[flag]] = value;
  }
  const report = mode === 'verify' ? verifyFixtures(directory, options) : generateFixtures(directory, options);
  if (mode === 'verify') process.stdout.write(json(report));
  else console.log(`${report.fixtures.length} fixtures verified (${report.totalBytes} bytes): ${path.resolve(directory)}`);
}

module.exports = {FIXTURES, generateFixtures, verifyFixtures};
if (require.main === module) {
  try { cli(process.argv.slice(2)); }
  catch (error) { console.error(`Media fixtures: ${error.message}`); process.exitCode = 1; }
}
