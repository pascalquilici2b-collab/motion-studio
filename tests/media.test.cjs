'use strict';

// Integration and security regressions. No Electron, build, installation or network.
// Known failures remain ordinary failing assertions; they are not skipped/todo.
// All writes, including deliberately hostile archives, stay in one mkdtemp root.
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const vm = require('node:vm');
const {Readable} = require('node:stream');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const exec = promisify(execFile);
const yauzl = require('yauzl');
const {MediaStore, run, probe, sha, FF, FP} = require('../media.cjs');
const {pack, unpack} = require('../archive.cjs');
const audioRender = require('../audio-render.cjs');
const {initial, validate, validateMedia, sceneFromMedia} = require('../core.cjs');

const SOURCE = path.resolve(__dirname, '..');
const FIXTURES = path.join(__dirname, 'fixtures', 'media');
const EXPECTED = [
  ['h264-aac.mp4', 'video', 1, 160, 96, true],
  ['hevc-aac-rotate90.mov', 'video', 1, 96, 160, true],
  ['vp9-opus.webm', 'video', 1.008, 160, 96, true],
  ['mpeg4-pcm.avi', 'video', 1, 160, 96, true],
  ['tone-pcm.wav', 'audio', 1, 0, 0, true],
  ['tone.mp3', 'audio', 1, 0, 0, true],
  ['pattern-alpha.png', 'image', 0, 160, 96, false],
  ['pattern.jpg', 'image', 0, 160, 96, false],
  ['pattern-alpha.webp', 'image', 0, 160, 96, false],
  ['pattern.tiff', 'image', 0, 160, 96, false],
  ['animated.gif', 'video', 1.01, 160, 96, false],
  ['libheif-rainbow.heic', 'image', 0, 451, 461, false]
];
const watched = ['media.cjs', 'heic-worker.cjs', 'archive.cjs', 'audio-render.cjs'];
const digest = b => crypto.createHash('sha256').update(b).digest('hex');
const near = (a, b, tolerance, label) => assert.ok(Number.isFinite(a) && Math.abs(a - b) <= tolerance,
  `${label}: ${a}, expected ${b} +/- ${tolerance}`);
let temp, store, silent, sourceHashes, fixtureHashes;
const imported = new Map();
const observations = {imports: [], sourceHashes: {}, versions: {}, limitations: []};
const tempFile = name => path.join(temp, name);
function newStore(name) { return new MediaStore(tempFile(name)); }
function asset(name) { assert.ok(imported.has(name), `Required import failed: ${name}`); return imported.get(name); }
async function ffBuffer(args) {
  return (await exec(FF(), ['-nostdin', '-v', 'error', '-xerror', ...args],
    {encoding: 'buffer', windowsHide: true, timeout: 30000, maxBuffer: 16 * 1024 * 1024})).stdout;
}
async function pcm(file) { return ffBuffer(['-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1']); }
function rms(buffer, from = 0, to = buffer.length / 96000) {
  const start = Math.round(from * 48000), end = Math.min(buffer.length / 2, Math.round(to * 48000));
  assert.ok(end > start, 'PCM window must contain samples');
  let sum = 0;
  for (let i = start; i < end; i++) sum += buffer.readInt16LE(i * 2) ** 2;
  return Math.sqrt(sum / (end - start));
}
async function pam(file, autoRotate = true) {
  const data = await ffBuffer([...(autoRotate ? [] : ['-noautorotate']), '-i', file,
    '-frames:v', '1', '-pix_fmt', 'rgba', '-c:v', 'pam', '-f', 'image2pipe', 'pipe:1']);
  const end = data.indexOf('ENDHDR\n');
  assert.ok(end > 0);
  const h = data.subarray(0, end).toString();
  return {width: Number(h.match(/^WIDTH (\d+)$/m)[1]), height: Number(h.match(/^HEIGHT (\d+)$/m)[1]), pixels: data.subarray(end + 7)};
}
function title(id, duration) { return {...initial().scenes[0], id, duration}; }
function projectFor(ids = [], scenes = [title('title', 1)], audio = []) {
  return validate({...initial(), name: 'Portable QA', fps: 24, media: ids, scenes, audio});
}
function audioTrack(id, sourceId, overrides = {}) {
  return {id, sourceId, start: .25, in: .1, duration: .5, speed: 1, volume: .5,
    muted: false, fadeIn: 0, fadeOut: 0, ...overrides};
}
function assertCleanImports(s) {
  const staging = path.join(s.root, '.imports');
  assert.deepEqual(fs.existsSync(staging) ? fs.readdirSync(staging) : [], [], 'Extraction staging was not removed');
}

// Minimal real ZIP writer (stored entries with CRC32), needed because yazl correctly
// refuses traversal names. This permits adversarial ZIP headers without patching code.
function crc32(data) {
  let crc = 0xffffffff;
  for (const b of data) { crc ^= b; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
async function zipFile(name, entries) {
  const local = [], central = []; let offset = 0;
  for (const entry of entries) {
    const n = Buffer.from(entry.name), data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const l = Buffer.alloc(30), c = Buffer.alloc(46), crc = crc32(data);
    l.writeUInt32LE(0x04034b50); l.writeUInt16LE(20, 4); l.writeUInt32LE(crc, 14);
    l.writeUInt32LE(data.length, 18); l.writeUInt32LE(data.length, 22); l.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(0x0314, 4); c.writeUInt16LE(20, 6);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(n.length, 28); c.writeUInt32LE(entry.mode ? (entry.mode << 16) >>> 0 : 0, 38); c.writeUInt32LE(offset, 42);
    local.push(l, n, data); central.push(c, n); offset += l.length + n.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  const file = tempFile(name); await fsp.writeFile(file, Buffer.concat([...local, cd, end])); return file;
}
async function readZip(file) {
  const zip = await new Promise((resolve, reject) => yauzl.open(file, {lazyEntries: true}, (e, z) => e ? reject(e) : resolve(z)));
  return new Promise((resolve, reject) => {
    const entries = []; zip.on('error', reject); zip.on('end', () => resolve(entries));
    zip.on('entry', entry => {
      zip.openReadStream(entry, (err, stream) => {
        if (err) return reject(err);
        const chunks = []; stream.on('error', reject); stream.on('data', b => chunks.push(b));
        stream.on('end', () => { entries.push({name: entry.fileName, data: Buffer.concat(chunks)}); zip.readEntry(); });
      });
    }); zip.readEntry();
  });
}
async function archiveOf(name, fixture, mutate = () => {}) {
  const a = structuredClone(store.get(asset(fixture).id));
  const p = projectFor([a.id], a.kind === 'audio' ? [title('title', 1)] : [{...sceneFromMedia(a), id: 'scene', duration: .5}]);
  const manifest = {format: 'motion-studio', version: 1, project: p, media: [a]};
  const files = new Map();
  for (const kind of ['original', 'preview', 'audio', 'thumb']) {
    if (kind === 'audio' && !a.audio || kind === 'thumb' && !a.thumbnail) continue;
    const file = store.file(a.id, kind); files.set('media/' + a.id + '/' + path.basename(file), await fsp.readFile(file));
  }
  mutate(manifest, files);
  return zipFile(name, [{name: 'manifest.json', data: JSON.stringify(manifest)}, ...[...files].map(([name, data]) => ({name, data}))]);
}
function protocolFor(s) {
  // Evaluate only the actual route function, never main.cjs/Electron startup code.
  const source = fs.readFileSync(path.join(SOURCE, 'main.cjs'), 'utf8');
  const start = source.indexOf('function mediaProtocol(request)'), end = source.indexOf('\nfunction history()', start);
  assert.ok(start >= 0 && end > start, 'mediaProtocol extraction boundary changed');
  return vm.runInNewContext('(' + source.slice(start, end).trim() + ')', {store: s, fs, path, URL, Response, Readable});
}
const request = (url, {method = 'GET', range} = {}) => ({url, method, headers: new Headers(range ? {range} : {})});

before(async () => {
  temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'motion-media-qa-'));
  console.log('MEDIA_QA_TEMP=' + temp);
  sourceHashes = Object.fromEntries(watched.map(n => [n, digest(fs.readFileSync(path.join(SOURCE, n)))]));
  fixtureHashes = Object.fromEntries(EXPECTED.map(([n]) => [n, digest(fs.readFileSync(path.join(FIXTURES, n)))]));
  observations.sourceHashes = sourceHashes;
  observations.versions = {node: process.version,
    ffmpeg: (await run(FF(), ['-version'])).stdout.split(/\r?\n/)[0],
    ffprobe: (await run(FP(), ['-version'])).stdout.split(/\r?\n/)[0],
    heicConvert: require('heic-convert/package.json').version,
    libheif: require('libheif-js/package.json').version};
  console.log('MEDIA_QA_VERSIONS=' + JSON.stringify(observations.versions));
  store = newStore('library');
  silent = tempFile('silent.mp4');
  await run(FF(), ['-nostdin', '-v', 'error', '-i', path.join(FIXTURES, 'h264-aac.mp4'), '-map', '0:v:0', '-c:v', 'copy', '-an', silent]);
});
after(async () => {
  if (!temp) return;
  try {
    assert.deepEqual(Object.fromEntries(watched.map(n => [n, digest(fs.readFileSync(path.join(SOURCE, n)))])), sourceHashes, 'Sources changed during QA');
    assert.deepEqual(Object.fromEntries(EXPECTED.map(([n]) => [n, digest(fs.readFileSync(path.join(FIXTURES, n)))])), fixtureHashes, 'Fixtures changed during QA');
    await fsp.writeFile(tempFile('observations.json'), JSON.stringify(observations, null, 2));
  } finally {
    if (process.env.MEDIA_QA_KEEP !== '1') {
      const resolved = await fsp.realpath(temp), parent = await fsp.realpath(os.tmpdir());
      assert.equal(path.dirname(resolved), parent); assert.ok(path.basename(resolved).startsWith('motion-media-qa-'));
      await fsp.rm(resolved, {recursive: true, force: true});
    }
  }
});

test('runtime uses bundled FFmpeg 6.1.1 and heic-convert 2.1.0', () => {
  assert.match(observations.versions.ffmpeg, /version 6\.1\.1\b/);
  assert.equal(observations.versions.heicConvert, '2.1.0');
});

for (const [name, kind, duration, width, height, audio] of EXPECTED) {
  test('real MediaStore import: ' + name, {timeout: 60000}, async () => {
    const events = []; store.notify = e => events.push(e);
    store.import([path.join(FIXTURES, name)]); const job = await store.promise;
    assert.equal(job.state, 'done', JSON.stringify(job.errors)); assert.equal(job.completed.length, 1);
    const a = store.public(store.get(job.completed[0])); imported.set(name, a);
    assert.equal(a.id, fixtureHashes[name]); assert.equal(a.kind, kind); assert.equal(a.name, name);
    near(a.duration, duration, .06, name + ' duration'); assert.equal(a.width, width); assert.equal(a.height, height);
    assert.equal(Boolean(a.audio), audio); assert.equal(a.url, 'studio-media://asset/' + a.id + '/preview');
    const info = await probe(store.file(a.id));
    await run(FF(), ['-nostdin', '-v', 'error', '-xerror', '-i', store.file(a.id), '-map', '0', '-f', 'null', '-']);
    if (kind === 'video') { assert.equal(info.streams.filter(s => s.codec_type === 'audio').length, 0); near(Number(info.format.duration), duration, .1, 'proxy duration'); }
    if (audio) { const sound = await probe(store.file(a.id, 'audio')); assert.equal(sound.streams[0].sample_rate, '48000'); assert.equal(sound.streams[0].channels, 2); assert.ok(rms(await pcm(store.file(a.id, 'audio'))) > 500); }
    if (kind !== 'audio') assert.ok((await probe(store.file(a.id, 'thumb'))).streams[0].width > 0);
    assert.equal(events.at(-1).job.state, 'done'); assert.equal(events.at(-1).job.progress, 100);
    assert.ok(events.every(e => e.job.progress >= 0 && e.job.progress <= 100));
    const persisted = JSON.parse(await fsp.readFile(path.join(store.root, a.id, 'metadata.json')));
    assert.equal(persisted.id, a.id); assert.equal(new MediaStore(path.dirname(store.root)).get(a.id).id, a.id);
    observations.imports.push({file: name, ...a, proxyDuration: Number(info.format.duration) || 0});
  });
}

test('HEIC fallback restores the exact 451x461 libheif clean aperture', async () => {
  const a = asset('libheif-rainbow.heic');
  await assert.rejects(run(FF(), ['-v', 'error', '-i', store.file(a.id, 'original'), '-f', 'null', '-']), /moov atom not found/);
  assert.equal(a.codec, 'heic');
  const decoded = path.join(store.root, a.id, 'decoded.png'); assert.ok(fs.existsSync(decoded));
  const image = await pam(decoded); assert.deepEqual([image.width, image.height], [451, 461]);
});
test('MOV orientation is baked once into the portrait proxy', async () => {
  const a = asset('hevc-aac-rotate90.mov');
  const expected = await pam(store.file(a.id, 'original')), actual = await pam(store.file(a.id), false);
  assert.deepEqual([actual.width, actual.height], [96, 160]);
  let error = 0; for (let i = 0; i < actual.pixels.length; i++) error += Math.abs(actual.pixels[i] - expected.pixels[i]);
  assert.ok(error / actual.pixels.length < 12, 'Proxy orientation/pixels differ from auto-rotated original');
  const info = await probe(store.file(a.id));
  assert.equal(info.streams[0].side_data_list?.find(s => s.rotation !== undefined)?.rotation || 0, 0);
});
for (const name of ['pattern-alpha.png', 'pattern-alpha.webp']) test('alpha survives import: ' + name, async () => {
  const image = await pam(store.file(asset(name).id)); const values = new Set();
  for (let i = 3; i < image.pixels.length; i += 4) values.add(image.pixels[i]);
  assert.deepEqual([...values], [153]);
});
test('identical bytes under a different name deduplicate by SHA without rewriting proxies', async () => {
  const a = asset('h264-aac.mp4'), file = store.file(a.id), before = await fsp.stat(file), count = store.list().length;
  const duplicate = tempFile('renamed clip.MP4'); await fsp.copyFile(path.join(FIXTURES, a.name), duplicate);
  store.import([duplicate]); assert.equal((await store.promise).state, 'done');
  assert.equal(store.job.completed[0], a.id); assert.equal(store.list().length, count); assert.equal((await fsp.stat(file)).mtimeMs, before.mtimeMs);
});
test('corrupt file, refused extension and empty file are reported without registry publication', async () => {
  const s = newStore('invalid-inputs');
  const corrupt = tempFile('corrupt.mp4'), denied = tempFile('valid-but-refused.exe'), empty = tempFile('empty.png');
  await fsp.writeFile(corrupt, 'not an MP4'); await fsp.copyFile(path.join(FIXTURES, 'pattern.jpg'), denied); await fsp.writeFile(empty, '');
  s.import([corrupt, denied, empty]); const job = await s.promise;
  assert.equal(job.state, 'partial'); assert.equal(job.errors.length, 3); assert.deepEqual(job.completed, []); assert.equal(s.list().length, 0);
  assert.match(job.errors.find(e => e.name === path.basename(denied)).error, /Extension non prise en charge/);
});
test('valid items still import after a corrupt item in the same selection', async () => {
  const s = newStore('partial-batch'); s.import([tempFile('corrupt.mp4'), path.join(FIXTURES, 'pattern.jpg')]);
  const job = await s.promise; assert.equal(job.state, 'partial'); assert.equal(job.errors.length, 1); assert.equal(job.completed.length, 1);
});
test('invalid selection and concurrent imports are rejected', async () => {
  const s = newStore('concurrent');
  for (const input of [[], ['relative.mp4'], ['https://example.invalid/x.mp4'], Array(101).fill(silent)]) assert.throws(() => s.import(input));
  s.import([silent]); assert.throws(() => s.import([silent]), /déjà en cours/); s.cancel(); assert.equal((await s.promise).state, 'cancelled');
});
test('cancellation during conversion publishes no asset and permits the next import', async () => {
  const s = newStore('cancel-active'); let cancelled = false;
  s.notify = ({job}) => { if (!cancelled && job.state === 'running' && job.progress >= 5) { cancelled = true; s.cancel(); } };
  s.import([path.join(FIXTURES, 'h264-aac.mp4')]); const job = await s.promise;
  assert.ok(cancelled); assert.equal(job.state, 'cancelled'); assert.deepEqual(job.completed, []); assert.deepEqual(job.errors, []); assert.equal(s.list().length, 0);
  s.notify = () => {}; s.import([path.join(FIXTURES, 'pattern.jpg')]); assert.equal((await s.promise).state, 'done');
});
test('cancelled conversions remove unpublished source/proxy files', async () => {
  const s = newStore('cancel-cleanup'); let cancelled = false;
  s.notify = ({job}) => { if (!cancelled && job.progress >= 5) { cancelled = true; s.cancel(); } };
  s.import([path.join(FIXTURES, 'h264-aac.mp4')]); assert.equal((await s.promise).state, 'cancelled');
  assert.deepEqual(fs.readdirSync(s.root).filter(n => /^[a-f0-9]{64}$/.test(n)), [], 'Cancelled import left an unpublished asset directory');
});

// Revalidates all twelve media files with native probes on a fresh store.
// Allow slow Windows disks the same work without weakening any content checks.
test('pack/unpack carries all 12 assets to an independent store and survives reopening', {timeout: 240000}, async () => {
  assert.equal(imported.size, 12); const ids = [...imported.values()].map(a => a.id);
  const scenes = [...imported.values()].filter(a => a.kind !== 'audio').map((a, i) => ({...sceneFromMedia(a), id: 'portable-' + i, duration: .5}));
  const p = validateMedia(projectFor(ids, scenes, [audioTrack('portable-audio', asset('tone.mp3').id)]), store);
  const file = tempFile('portable.motionpack'); assert.equal((await pack(file, p, store)).media, 12);
  const entries = await readZip(file); assert.equal(new Set(entries.map(e => e.name)).size, entries.length);
  assert.ok(entries.every(e => !e.name.includes('decoded.png') && !e.name.includes('library.json')));
  const manifest = JSON.parse(entries.find(e => e.name === 'manifest.json').data);
  assert.ok(!JSON.stringify(manifest).includes(temp), 'Portable manifest contains absolute local paths');
  // Relocate the entire source library before unpacking: no source path can rescue a missing file.
  const offline = store.root + '-offline'; await fsp.rename(store.root, offline);
  try {
    const dest = newStore('portable-dest'); const restored = await unpack(file, dest); assert.deepEqual(restored, p);
    const reopened = new MediaStore(path.dirname(dest.root)); assert.equal(reopened.list().length, 12);
    for (const a of reopened.list()) {
      assert.equal(await sha(reopened.file(a.id, 'original')), a.id);
      await run(FF(), ['-nostdin', '-v', 'error', '-xerror', '-i', reopened.file(a.id), '-f', 'null', '-']);
      for (const key of ['original', 'preview', 'audio', 'thumbnail']) if (a[key]) assert.equal(digest(await fsp.readFile(path.join(dest.root, a.id, a[key]))), digest(await fsp.readFile(path.join(offline, a.id, a[key]))));
    }
    await unpack(file, reopened); assert.equal(reopened.list().length, 12); assertCleanImports(reopened);
  } finally { await fsp.rename(offline, store.root); }
});

for (const [label, entryName] of [['parent', '../escape.txt'], ['nested-parent', 'media/' + 'a'.repeat(64) + '/../../escape.txt'], ['absolute', '/escape.txt'], ['backslash', '..\\escape.txt'], ['drive', 'C:/escape.txt']]) {
  test('archive rejects traversal: ' + label, async () => {
    const s = newStore('traversal-' + label), sentinel = tempFile('escape.txt'); await fsp.writeFile(sentinel, 'unchanged');
    const file = await zipFile('traversal-' + label + '.zip', [{name: entryName, data: 'overwrite'}]);
    await assert.rejects(unpack(file, s)); assert.equal(await fsp.readFile(sentinel, 'utf8'), 'unchanged'); assert.equal(s.list().length, 0); assertCleanImports(s);
  });
}
test('archive rejects duplicate filenames and symbolic-link entries', async () => {
  for (const variant of ['duplicate', 'symlink']) {
    const s = newStore(variant); const entries = variant === 'duplicate' ? [{name: 'manifest.json', data: '{}'}, {name: 'manifest.json', data: '{}'}] : [{name: 'manifest.json', data: '../../escape.txt', mode: 0xa1ff}];
    await assert.rejects(unpack(await zipFile(variant + '.zip', entries), s)); assert.equal(s.list().length, 0); assertCleanImports(s);
  }
});
test('archive rejects duplicate asset IDs, missing entries, path metadata and false original hashes', async () => {
  const mutations = {
    'duplicate-id': m => m.media.push(structuredClone(m.media[0])),
    'missing-preview': (m, files) => files.delete('media/' + m.media[0].id + '/' + m.media[0].preview),
    'path-metadata': m => { m.media[0].preview = '../../library.json'; },
    'hash-mismatch': (m, files) => files.set('media/' + m.media[0].id + '/' + m.media[0].original, Buffer.from('changed')),
    'missing-project-reference': m => m.project.media.push('f'.repeat(64))
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    const s = newStore(name), file = await archiveOf(name + '.zip', 'pattern-alpha.png', mutate);
    await assert.rejects(unpack(file, s), name); assert.equal(s.list().length, 0); assertCleanImports(s);
  }
});
test('archive rejects a poisoned duration claiming 10 seconds for a 1-second video', async () => {
  const file = await archiveOf('poison-duration.zip', 'h264-aac.mp4', m => { m.media[0].duration = 10; m.project.scenes[0].duration = 10; });
  await assert.rejects(unpack(file, newStore('poison-duration')), /./, 'Archive accepted forged source duration and an out-of-bounds scene');
});
test('archive rejects malformed dimensions and nonnumeric duration in asset metadata', async () => {
  const file = await archiveOf('poison-numbers.zip', 'h264-aac.mp4', m => { Object.assign(m.media[0], {duration: 'not-a-number', width: -1, height: 'NaN', fps: 1e300}); });
  await assert.rejects(unpack(file, newStore('poison-numbers')), /./, 'Archive accepted malformed registry metadata');
});
test('archive validates the preview bytes, not only the original SHA', async () => {
  const file = await archiveOf('poison-proxy.zip', 'pattern-alpha.png', (m, files) => { files.set('media/' + m.media[0].id + '/image.png', Buffer.from('NOT A PNG')); });
  await assert.rejects(unpack(file, newStore('poison-proxy')), /./, 'Corrupt proxy accepted although original SHA is valid');
});
test('untrusted manifest URLs cannot replace generated local proxy URLs', async () => {
  const file = await archiveOf('poison-urls.zip', 'h264-aac.mp4', m => Object.assign(m.media[0], {
    url: 'https://example.invalid/preview', thumbnailUrl: 'file:///private', audioUrl: 'http://127.0.0.1:9/audio'
  }));
  const s = newStore('poison-urls'); await unpack(file, s); const a = s.list()[0];
  for (const [key, endpoint] of [['url', 'preview'], ['thumbnailUrl', 'thumb'], ['audioUrl', 'audio']]) assert.equal(a[key], 'studio-media://asset/' + a.id + '/' + endpoint);
});
test('registry reload rejects malformed numeric metadata', async () => {
  const s = newStore('bad-registry'); const a = structuredClone(store.get(asset('h264-aac.mp4').id)); a.duration = 'not-a-number'; a.width = -1;
  await fsp.writeFile(s.index, JSON.stringify([a])); const reloaded = new MediaStore(path.dirname(s.root));
  assert.equal(reloaded.list().length, 0, 'Invalid persisted registry entry was trusted');
});
test('asset paths refuse metadata traversal, absolute paths and remote URLs', () => {
  const s = newStore('bad-paths'); const a = structuredClone(store.get(asset('pattern.jpg').id)); s.assets.set(a.id, a);
  for (const name of ['../library.json', '..\\library.json', path.join(temp, 'outside.png'), 'https://example.invalid/x.png']) {
    a.preview = name; assert.throws(() => s.file(a.id));
  }
});

test('actual proxy route supports GET/HEAD/ranges and refuses original/arbitrary paths', async () => {
  const a = asset('h264-aac.mp4'), route = protocolFor(store), url = a.url, data = await fsp.readFile(store.file(a.id));
  const all = route(request(url)); assert.equal(all.status, 200); assert.deepEqual(Buffer.from(await all.arrayBuffer()), data);
  const head = route(request(url, {method: 'HEAD'})); assert.equal(head.headers.get('content-length'), String(data.length)); assert.equal((await head.arrayBuffer()).byteLength, 0);
  for (const range of ['bytes=0-7', 'bytes=-8']) { const r = route(request(url, {range})); assert.equal(r.status, 206); assert.deepEqual(Buffer.from(await r.arrayBuffer()), range === 'bytes=0-7' ? data.subarray(0, 8) : data.subarray(-8)); }
  for (const range of ['bytes=999999999-', 'bytes=8-2', 'bytes=-', 'bytes=0-1,4-5']) assert.equal(route(request(url, {range})).status, 416);
  assert.equal(route(request(url, {method: 'POST'})).status, 405);
  for (const bad of [url.replace('/preview', '/original'), url.replace('://asset/', '://other/'), 'studio-media://asset/../../library.json', url + '/extra', url.replace(a.id, 'bad'), url.replace('/preview', '/%2e%2e')]) assert.equal(route(request(bad)).status, 404, bad);
});
test('proxy cannot follow an asset directory junction outside the media registry', async () => {
  const s = newStore('junction-registry'), a = structuredClone(store.get(asset('pattern.jpg').id));
  const outside = tempFile('outside-registry'); await fsp.mkdir(outside); const sentinel = Buffer.from('ONLY A TEMP SENTINEL');
  await fsp.writeFile(path.join(outside, 'image.png'), sentinel);
  const link = path.join(s.root, a.id); await fsp.symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  s.assets.set(a.id, a);
  try {
    const response = protocolFor(s)(request(s.public(a).url)); const body = Buffer.from(await response.arrayBuffer());
    assert.ok(response.status !== 200 || !body.equals(sentinel), 'Proxy served a sentinel outside store.root through a junction');
  } finally { await fsp.unlink(link); }
});

test('silent fixture and no-track mix remain silent and preserve duration', async () => {
  assert.equal((await probe(silent)).streams.filter(s => s.codec_type === 'audio').length, 0);
  const output = tempFile('no-audio.mp4'); await audioRender.mix(silent, output, projectFor(), store);
  const info = await probe(output); assert.equal(info.streams.filter(s => s.codec_type === 'audio').length, 0); near(Number(info.format.duration), 1, .02, 'silent duration');
});
test('audio mix has synchronized AAC, exact duration and silence around a delayed trimmed tone', async () => {
  const id = asset('tone-pcm.wav').id, p = validateMedia(projectFor([id], undefined, [audioTrack('delayed', id)]), store);
  const output = tempFile('delayed-tone.mp4'); const progress = [];
  await audioRender.mix(silent, output, p, store, {onProgress: t => progress.push(t)});
  const info = await probe(output), v = info.streams.find(s => s.codec_type === 'video'), a = info.streams.find(s => s.codec_type === 'audio');
  assert.equal(a.codec_name, 'aac'); assert.equal(a.sample_rate, '48000'); near(Number(info.format.duration), 1, .025, 'mixed duration');
  near(Number(a.start_time), Number(v.start_time), 1 / 48000, 'A/V start'); near(Number(a.duration), Number(v.duration), .025, 'A/V end');
  const sound = await pcm(output); near(sound.length / 96000, 1, .025, 'decoded audio duration');
  assert.ok(rms(sound, .02, .15) < 30); assert.ok(rms(sound, .32, .65) > 500); assert.ok(rms(sound, .85, .98) < 30); assert.ok(progress.length > 0);
});
test('scene audio and an overlapping track mix from the same input without losing timeline offsets', async () => {
  const a = asset('h264-aac.mp4');
  const scenes = [title('lead', .25), {...sceneFromMedia(a), id: 'video-scene', duration: .5, in: .1, volume: .25}, title('tail', .25)];
  const p = validateMedia(projectFor([a.id], scenes, [audioTrack('overlay', a.id, {volume: .25})]), store);
  assert.equal(audioRender.tracks(p, store).length, 2);
  const output = tempFile('overlap.mp4'); await audioRender.mix(silent, output, p, store);
  const sound = await pcm(output); assert.ok(rms(sound, .02, .15) < 30); assert.ok(rms(sound, .35, .6) > 500); assert.ok(rms(sound, .85, .98) < 30);
  near(Number((await probe(output)).format.duration), 1, .025, 'overlap duration');
});
for (const speed of [.25, 4]) test('speed ' + speed + ' and fades preserve mix duration', async () => {
  const id = asset('tone-pcm.wav').id, track = audioTrack('speed', id, {speed, duration: .125, fadeIn: .025, fadeOut: .025});
  const p = validateMedia(projectFor([id], undefined, [track]), store), output = tempFile('speed-' + speed + '.mp4');
  await audioRender.mix(silent, output, p, store); const sound = await pcm(output);
  near(Number((await probe(output)).format.duration), 1, .025, 'speed duration'); assert.ok(rms(sound, .28, .32) > 100); assert.ok(rms(sound, .6, .9) < 30);
});
test('muted and zero-volume tracks are omitted; late audio is clipped to the film duration', async () => {
  const id = asset('tone.mp3').id;
  const excluded = projectFor([id], undefined, [audioTrack('muted', id, {muted: true}), audioTrack('zero', id, {volume: 0})]);
  assert.deepEqual(audioRender.tracks(excluded, store), []);
  const p = validateMedia(projectFor([id], undefined, [audioTrack('late', id, {start: .75})]), store), output = tempFile('late.mp4');
  await audioRender.mix(silent, output, p, store); const sound = await pcm(output);
  near(Number((await probe(output)).format.duration), 1, .025, 'late duration'); assert.ok(rms(sound, .1, .6) < 30); assert.ok(rms(sound, .82, .95) > 500);
});
test('audio mix obeys an already-aborted signal', async () => {
  const controller = new AbortController(); controller.abort(); const id = asset('tone-pcm.wav').id;
  const p = projectFor([id], undefined, [audioTrack('cancel', id)]);
  await assert.rejects(audioRender.mix(silent, tempFile('cancelled-mix.mp4'), p, store, {signal: controller.signal}), /annulée/);
});

test('reimporting the same SHA repairs a missing audio proxy', async () => {
  const s = newStore('repair-audio');
  await unpack(await archiveOf('repair-source.zip', 'h264-aac.mp4'), s);
  const id = asset('h264-aac.mp4').id, audio = s.file(id, 'audio'); await fsp.unlink(audio);
  s.import([path.join(FIXTURES, 'h264-aac.mp4')]); assert.equal((await s.promise).state, 'done');
  assert.ok(fs.existsSync(audio), 'Deduplication returned success but the audio proxy is still missing');
  assert.equal(s.list().length, 1);
});
test('pack rejects a missing asset file without an uncaught process error', async () => {
  const s = newStore('pack-missing');
  const p = await unpack(await archiveOf('pack-missing-source.zip', 'h264-aac.mp4'), s);
  await fsp.unlink(s.file(asset('h264-aac.mp4').id, 'audio'));
  const projectFile = tempFile('pack-missing-project.json'); await fsp.writeFile(projectFile, JSON.stringify(p));
  // An unhandled yazl error must not take down the test runner (or the actual app).
  const child = `
    const fs=require('node:fs'),path=require('node:path');
    const {MediaStore}=require(path.join(process.argv[1],'media.cjs'));
    const {pack}=require(path.join(process.argv[1],'archive.cjs'));
    const store=new MediaStore(process.argv[2]),p=JSON.parse(fs.readFileSync(process.argv[4]));
    pack(process.argv[3],p,store).then(
      ()=>{console.error('UNEXPECTED_SUCCESS');process.exitCode=3},
      ()=>{console.log('EXPECTED_REJECTION')}
    );`;
  let result;
  try { result = await exec(process.execPath, ['-e', child, SOURCE, path.dirname(s.root), tempFile('missing-output.motionpack'), projectFile],
    {encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024}); }
  catch (e) { result = e; }
  assert.equal(result.code || 0, 0, 'pack must reject its promise, not crash Node: ' + result.stderr);
  assert.match(result.stdout, /EXPECTED_REJECTION/);
});
