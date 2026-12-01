'use strict';

// Real FFmpeg/Worker integration. No Electron or source edits. All writes in mkdtemp.
const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), fsp = fs.promises, path = require('node:path'), os = require('node:os');
const crypto = require('node:crypto');
const cp = require('node:child_process'), wt = require('node:worker_threads');
const {promisify} = require('node:util');
const exec = promisify(cp.execFile);
const calls = [], workers = [];
let onWorkerStart = null;

// Transparent observers: forward every original argument to real processes/workers.
// Restore exports immediately after media.cjs captures these functions.
const nativeSpawn = cp.spawn, NativeWorker = wt.Worker;
cp.spawn = function (...args) { const child = Reflect.apply(nativeSpawn, this, args); calls.push({binary: args[0], args: [...args[1]], pid: child.pid}); return child; };
wt.Worker = class extends NativeWorker {
  constructor(...args) {
    super(...args); this.qa = {exitSeen: false, terminateCalls: 0, terminationResolved: false}; workers.push(this);
    this.once('exit', code => { this.qa.exitSeen = true; this.qa.exitCode = code; });
    onWorkerStart?.(this);
  }
  terminate() {
    this.qa.terminateCalls++;
    const done = super.terminate(); done.then(() => { this.qa.terminationResolved = true; }, () => {}); return done;
  }
};
let media;
try { media = require('../media.cjs'); } finally { cp.spawn = nativeSpawn; wt.Worker = NativeWorker; }
const {MediaStore, FF, FP} = media;
const {pack, unpack} = require('../archive.cjs');
const {initial, validate, sceneFromMedia} = require('../core.cjs');
const fixtures = path.join(__dirname, 'fixtures', 'media');
const fixtureNames = ['h264-aac.mp4', 'tone-pcm.wav', 'pattern-alpha.png', 'libheif-rainbow.heic'];
const watched = ['media.cjs', 'heic-worker.cjs', 'archive.cjs'];
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const hashes = () => Object.fromEntries(watched.map(n => [n, sha(path.join(__dirname, '..', n))]));
const report = {cases: [], workers: [], versions: {}};
let temp, base, ids = {}, archiveFile, portableProject, fixtureHashes;
const at = name => path.join(temp, name);
const fixture = name => path.join(fixtures, name);
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
function check(name, body) {
  test(name, {timeout: 30000}, async t => {
    const observation = {name}; report.cases.push(observation);
    try { await body(t, observation); observation.status = 'passed'; }
    catch (e) { observation.status = 'failed'; observation.error = e.message; throw e; }
  });
}
async function inspect(file) {
  const r = await exec(FP(), ['-v', 'error', '-show_streams', '-of', 'json', file], {encoding: 'utf8', windowsHide: true, timeout: 15000});
  return JSON.parse(r.stdout);
}
async function assertJpeg(file) {
  const data = await fsp.readFile(file);
  assert.ok(data.length > 4); assert.equal(data.readUInt16BE(0), 0xffd8); assert.equal(data.readUInt16BE(data.length - 2), 0xffd9);
  const info = await inspect(file); assert.equal(info.streams[0].codec_name, 'mjpeg');
  assert.ok(info.streams[0].width > 0 && info.streams[0].width <= 960 && info.streams[0].height <= 960);
  await exec(FF(), ['-nostdin', '-v', 'error', '-xerror', '-i', file, '-f', 'null', '-'], {windowsHide: true, timeout: 15000});
}
function frameCalls(since) { return calls.slice(since).filter(c => c.args.includes('-ss') && c.args.includes('-frames:v')); }
async function cloneVideo(name) {
  const s = new MediaStore(at(name)), a = structuredClone(base.get(ids.video));
  await fsp.cp(path.join(base.root, a.id), path.join(s.root, a.id), {recursive: true, force: false, errorOnExist: true});
  s.assets.set(a.id, a); s.persist(); return s;
}
function noTransient(store) {
  const names = fs.readdirSync(store.root);
  assert.ok(!names.some(n => n.startsWith('.pending-') || n.startsWith('.previous-')), 'Staging/previous directory left behind');
  const imports = path.join(store.root, '.imports');
  if (fs.existsSync(imports)) assert.deepEqual(fs.readdirSync(imports), []);
}

before(async () => {
  temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'motion-frame-cache-qa-'));
  console.log('FRAME_CACHE_QA_TEMP=' + temp); report.sourceHashesBefore = hashes();
  fixtureHashes = Object.fromEntries(fixtureNames.map(n => [n, sha(fixture(n))]));
  report.versions.ffmpeg = (await exec(FF(), ['-version'], {encoding: 'utf8', windowsHide: true})).stdout.split(/\r?\n/)[0];
  report.versions.heicConvert = require('heic-convert/package.json').version;
  assert.match(report.versions.ffmpeg, /version 6\.1\.1\b/);
  base = new MediaStore(at('base'));
  base.import(fixtureNames.slice(0, 3).map(fixture)); const job = await base.promise;
  assert.equal(job.state, 'done', JSON.stringify(job.errors));
  [ids.video, ids.audio, ids.image] = job.completed;
  portableProject = validate({...initial(), media: [ids.video], scenes: [{...sceneFromMedia(base.get(ids.video)), duration: .5}]});
  archiveFile = at('portable.motionpack'); await pack(archiveFile, portableProject, base);
});
after(async () => {
  if (!temp) return;
  try {
    report.sourceHashesAfter = hashes(); report.workers = workers.map(w => w.qa);
    await fsp.writeFile(at('observations.json'), JSON.stringify(report, null, 2));
    assert.deepEqual(report.sourceHashesAfter, report.sourceHashesBefore, 'Sources changed during QA');
    assert.deepEqual(Object.fromEntries(fixtureNames.map(n => [n, sha(fixture(n))])), fixtureHashes, 'Fixtures changed');
  } finally {
    onWorkerStart = null;
    if (process.env.FRAME_CACHE_QA_KEEP !== '1') {
      const root = await fsp.realpath(temp), parent = await fsp.realpath(os.tmpdir());
      assert.equal(path.dirname(root), parent); assert.ok(path.basename(root).startsWith('motion-frame-cache-qa-'));
      await fsp.rm(root, {recursive: true, force: true});
    }
  }
});

check('eight concurrent requests share one extraction and never expose a partial final JPEG', async (t, observation) => {
  const s = await cloneVideo('concurrent'), dir = path.join(s.root, ids.video, 'frames'); await fsp.mkdir(dir);
  const target = path.join(dir, '250.jpg'), incomplete = []; let samples = 0;
  const sample = () => {
    if (!fs.existsSync(target)) return;
    const b = fs.readFileSync(target); samples++;
    if (b.length < 4 || b.readUInt16BE(0) !== 0xffd8 || b.readUInt16BE(b.length - 2) !== 0xffd9) incomplete.push(b.length);
  };
  const watcher = fs.watch(dir, sample), timer = setInterval(sample, 2), start = calls.length;
  let results;
  try { results = await Promise.all(Array.from({length: 8}, () => s.frames(ids.video, [.25]))); sample(); }
  finally { clearInterval(timer); watcher.close(); }
  assert.equal(frameCalls(start).length, 1, 'Concurrent requests spawned duplicate FFmpeg extractions');
  assert.match(path.basename(frameCalls(start)[0].args.at(-1)), /^\.pending-.*\.jpg$/);
  assert.ok(results.every(r => r.length === 1 && r[0].file === target && r[0].time === .25));
  assert.deepEqual(incomplete, []); assert.ok(samples > 0); assert.equal(s.frameTasks.size, 0);
  assert.deepEqual(fs.readdirSync(dir), ['250.jpg']); await assertJpeg(target);
  observation.calls = 8; observation.extractions = 1; observation.finalFileSamples = samples;
  const stat = await fsp.stat(target), digest = sha(target), cachedStart = calls.length;
  assert.equal((await s.frames(ids.video, [.25]))[0].file, target);
  assert.equal(frameCalls(cachedStart).length, 0); assert.equal(sha(target), digest); assert.equal((await fsp.stat(target)).mtimeMs, stat.mtimeMs);
});
check('duplicate times in one request preserve order and reuse complete images', async () => {
  const s = await cloneVideo('duplicates'), start = calls.length;
  const result = await s.frames(ids.video, [.5, .25, .5]);
  assert.deepEqual(result.map(r => r.time), [.5, .25, .5]); assert.equal(result[0].file, result[2].file);
  assert.equal(frameCalls(start).length, 2); await assertJpeg(result[0].file); await assertJpeg(result[1].file);
});
check('failed shared extraction removes temporary files and permits a later retry', async () => {
  const s = await cloneVideo('failure'), preview = s.file(ids.video); await fsp.writeFile(preview, 'corrupt proxy');
  const start = calls.length, result = await Promise.allSettled(Array.from({length: 4}, () => s.frames(ids.video, [.25])));
  assert.ok(result.every(r => r.status === 'rejected')); assert.equal(frameCalls(start).length, 1);
  assert.equal(s.frameTasks.size, 0); assert.deepEqual(fs.readdirSync(path.join(s.root, ids.video, 'frames')), []);
  await fsp.copyFile(base.file(ids.video), preview); const repaired = await s.frames(ids.video, [.25]);
  await assertJpeg(repaired[0].file); assert.equal(s.frameTasks.size, 0);
});
check('invalid times and audio sources are refused before FFmpeg starts', async () => {
  const s = await cloneVideo('invalid'), start = calls.length, duration = s.get(ids.video).duration;
  for (const times of [undefined, null, '', [], Array(13).fill(0), [NaN], [Infinity], [-Infinity], [-.001], [duration + .001], ['0'], [{}]]) {
    await assert.rejects(s.frames(ids.video, times), /Instants invalides/);
  }
  await assert.rejects(base.frames(ids.audio, [0]), /audio/);
  assert.equal(frameCalls(start).length, 0); assert.ok(!fs.existsSync(path.join(s.root, ids.video, 'frames')));
});
check('still image returns its validated preview without creating a JPEG cache', async () => {
  const start = calls.length, result = await base.frames(ids.image, [0]);
  assert.deepEqual(result, [{time: 0, file: base.file(ids.image)}]); assert.equal(frameCalls(start).length, 0);
  await assert.rejects(base.frames(ids.image, [.01]), /Instants invalides/);
});
check('the accepted duration endpoint returns the final frame', async () => {
  const s = await cloneVideo('endpoint'), duration = s.get(ids.video).duration;
  const result = await s.frames(ids.video, [duration]);
  assert.equal(result.length, 1); assert.ok(result[0].time < duration); await assertJpeg(result[0].file);
});
check('a junction at the frames directory is refused without touching its target', async () => {
  const s = await cloneVideo('frames-junction'), outside = at('outside-frames'); await fsp.mkdir(outside);
  const sentinel = path.join(outside, 'sentinel.txt'); await fsp.writeFile(sentinel, 'unchanged');
  const link = path.join(s.root, ids.video, 'frames'); await fsp.symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  const start = calls.length;
  try { await assert.rejects(s.frames(ids.video, [.25]), /hors bibliothèque/); assert.equal(frameCalls(start).length, 0); assert.deepEqual(fs.readdirSync(outside), ['sentinel.txt']); assert.equal(fs.readFileSync(sentinel, 'utf8'), 'unchanged'); }
  finally { await fsp.unlink(link); }
});
check('a junction named as the cached JPG is refused', async () => {
  const s = await cloneVideo('jpg-junction'), dir = path.join(s.root, ids.video, 'frames'); await fsp.mkdir(dir);
  const outside = at('outside-jpg'); await fsp.mkdir(outside); await fsp.writeFile(path.join(outside, 'sentinel.txt'), 'unchanged');
  const link = path.join(dir, '250.jpg'); await fsp.symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  const start = calls.length;
  try { await assert.rejects(s.frames(ids.video, [.25]), /Lien d’image refusé/); assert.equal(frameCalls(start).length, 0); assert.deepEqual(fs.readdirSync(outside), ['sentinel.txt']); }
  finally { await fsp.unlink(link); }
});
check('a file symlink at the cached JPG is refused when Windows permits creating it', async (t, observation) => {
  const s = await cloneVideo('jpg-symlink'), dir = path.join(s.root, ids.video, 'frames'); await fsp.mkdir(dir);
  const target = at('outside-file.jpg'); await fsp.copyFile(base.file(ids.video, 'thumb'), target);
  const link = path.join(dir, '250.jpg'), beforeHash = sha(target);
  try { await fsp.symlink(target, link, 'file'); }
  catch (e) { if (['EPERM', 'EACCES', 'ENOSYS'].includes(e.code)) { observation.unavailable = e.code; t.skip('OS does not permit file symlinks; directory junction cases are tested separately'); return; } throw e; }
  const start = calls.length;
  try { await assert.rejects(s.frames(ids.video, [.25]), /Lien d’image refusé/); assert.equal(frameCalls(start).length, 0); assert.equal(sha(target), beforeHash); }
  finally { await fsp.unlink(link); }
});
check('immediately cancelled HEIC import leaves no published or pending files', async () => {
  const s = new MediaStore(at('heic-immediate')); s.import([fixture('libheif-rainbow.heic')]); s.cancel();
  const job = await s.promise; assert.equal(job.state, 'cancelled'); assert.deepEqual(job.completed, []); assert.deepEqual(job.errors, []);
  assert.equal(s.list().length, 0); assert.deepEqual(fs.readdirSync(s.root), []); await nextTurn(); assert.deepEqual(fs.readdirSync(s.root), []);
});
check('HEIC cancellation waits for the actual Worker to terminate before cleanup', async (t, observation) => {
  const s = new MediaStore(at('heic-worker-cancel')), start = workers.length;
  // Cancel in a microtask after the real Worker constructor, after the abort listener is installed.
  onWorkerStart = () => queueMicrotask(() => s.cancel());
  try { s.import([fixture('libheif-rainbow.heic')]); const job = await s.promise;
    assert.equal(job.state, 'cancelled'); assert.deepEqual(job.completed, []); assert.deepEqual(job.errors, []);
  } finally { onWorkerStart = null; }
  assert.equal(workers.length - start, 1, 'Test did not reach the real HEIC Worker'); const worker = workers[start];
  assert.equal(worker.qa.terminateCalls, 1); assert.ok(worker.qa.exitSeen); assert.ok(worker.qa.terminationResolved); assert.equal(worker.threadId, -1);
  observation.worker = {...worker.qa}; assert.equal(s.list().length, 0); assert.deepEqual(fs.readdirSync(s.root), []);
  await nextTurn(); assert.deepEqual(fs.readdirSync(s.root), []);
  s.import([fixture('pattern-alpha.png')]); assert.equal((await s.promise).state, 'done'); noTransient(s);
});
check('archive unpack repairs an indexed asset whose preview is missing', async () => {
  const s = new MediaStore(at('archive-repair')); assert.deepEqual(await unpack(archiveFile, s), portableProject);
  const preview = s.file(ids.video); await fsp.unlink(preview); assert.ok(s.assets.has(ids.video));
  assert.deepEqual(await unpack(archiveFile, s), portableProject); assert.equal(s.list().length, 1);
  assert.equal(sha(s.file(ids.video)), sha(base.file(ids.video))); assert.equal((await inspect(s.file(ids.video))).streams[0].codec_name, 'h264');
  const reopened = new MediaStore(path.dirname(s.root)); assert.equal(reopened.list().length, 1); assert.equal(sha(reopened.file(ids.video)), sha(base.file(ids.video))); noTransient(s);
});
check('archive replaces an unindexed directory containing a junction without touching its target', async () => {
  const s = new MediaStore(at('archive-junction')), dest = path.join(s.root, ids.video); await fsp.mkdir(dest);
  const outside = at('archive-outside'); await fsp.mkdir(outside); const sentinel = path.join(outside, 'sentinel.txt'); await fsp.writeFile(sentinel, 'unchanged');
  const link = path.join(dest, 'video.mp4'); await fsp.symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(s.assets.has(ids.video), false);
  try {
    assert.deepEqual(await unpack(archiveFile, s), portableProject);
    const preview = s.file(ids.video); assert.ok(fs.lstatSync(preview).isFile()); assert.ok(!fs.lstatSync(preview).isSymbolicLink());
    assert.equal(sha(preview), sha(base.file(ids.video))); assert.equal(s.list().length, 1); noTransient(s);
    assert.deepEqual(fs.readdirSync(outside), ['sentinel.txt']); assert.equal(fs.readFileSync(sentinel, 'utf8'), 'unchanged');
  } finally { if (fs.existsSync(link) && fs.lstatSync(link).isSymbolicLink()) await fsp.unlink(link); }
});
