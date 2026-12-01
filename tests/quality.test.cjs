'use strict';

const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const {FF, run, probe} = require('../media.cjs');
const {analyze, writeReport} = require('../quality.cjs');
let root;
const file = name => path.join(root, name);
async function fixture(name, inputs, extra = []) {
  await run(FF(), ['-nostdin', '-v', 'error', ...inputs, ...extra, '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-crf', '12', '-c:a', 'aac', file(name)]);
}
const lavfi = filter => ['-f', 'lavfi', '-i', filter];
function safeCleanup() {
  assert.equal(path.dirname(root), os.tmpdir()); assert.ok(path.basename(root).startsWith('motion-quality-'));
  return fsp.rm(root, {recursive: true, force: true, maxRetries: 3});
}
before(async () => {
  root = await fsp.mkdtemp(path.join(os.tmpdir(), 'motion-quality-'));
  await fixture('moving & é.mp4', lavfi('testsrc2=s=160x90:r=20:d=2'));
  await fixture('still.mp4', lavfi('color=red:s=160x90:r=20:d=1.2'));
  await fixture('mixed.mp4', [...lavfi('color=red:s=160x90:r=20:d=0.6'), ...lavfi('testsrc2=s=160x90:r=20:d=1.4')], ['-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]']);
  await fixture('bad-seam.mp4', lavfi("nullsrc=s=96x54:r=20:d=2,geq=r='255*N/39':g=0:b=0"));
  await fixture('good-seam.mp4', lavfi("nullsrc=s=96x54:r=20:d=2,geq=r='127+100*sin(2*PI*N/40)':g=127:b=127"));
  await fixture('tone.mp4', [...lavfi('testsrc2=s=160x90:r=20:d=1.2'), ...lavfi('sine=f=1000:r=48000:d=1.2')]);
  await fixture('silence.mp4', [...lavfi('testsrc2=s=160x90:r=20:d=1.2'), ...lavfi('anullsrc=r=48000:cl=stereo:d=1.2')]);
  // Two seconds generated, sparse timestamps stretched for long-film sampling.
  await fixture('long-timeline.mp4', lavfi('testsrc2=s=160x90:r=60:d=2'), ['-vf', 'setpts=20*PTS', '-fps_mode', 'passthrough']);
  await fixture('vfr.mp4', lavfi('testsrc2=s=160x90:r=20:d=2'), ['-vf', "select='not(mod(n,3))'", '-fps_mode', 'vfr']);
});
after(async () => { if (root) await safeCleanup(); });

test('real decoded movement, frames, duration, contacts and standalone escaped HTML', async t => {
  const updates = [];
  const r = await analyze(file('moving & é.mp4'), file('moving-report'), {onProgress: p => updates.push(p)});
  assert.equal(r.video.frameCount, 40); assert.equal(r.checks.frameCount.status, 'pass');
  assert.ok(Math.abs(r.video.durationSeconds - 2) < 0.001);
  assert.ok(r.motion.mean > 0.005); assert.equal(r.checks.motion.status, 'measured');
  assert.equal(r.checks.freeze.status, 'pass'); assert.equal(r.checks.seam.status, 'not_applicable');
  assert.equal(r.audio.status, 'not_applicable'); assert.equal(r.checks.loudness.status, 'not_applicable');
  assert.equal(r.status, 'review'); assert.equal(r.checks.visualReview.status, 'not_measured');
  assert.equal(r.contacts.samples.length, 8);
  r.contacts.samples.forEach((s, i) => assert.ok(Math.abs(s.time - i * 0.25) < 0.001));
  const data = JSON.parse(await fsp.readFile(file('moving-report/motion.json'), 'utf8'));
  assert.equal(data.samples.length, 40); assert.equal(data.samples[0].difference, null);
  assert.ok(data.samples.slice(1).some(s => s.difference > 0));
  const csv = await fsp.readFile(file('moving-report/motion.csv'), 'utf8'); assert.equal(csv.trim().split('\n').length, 41);
  assert.deepEqual(JSON.parse(await fsp.readFile(file('moving-report/report.json'), 'utf8')), r);
  const html = await fsp.readFile(file('moving-report/report.html'), 'utf8');
  assert.match(html, /data:image\/jpeg;base64,/); assert.match(html, /<svg/); assert.match(html, /moving &amp; é/);
  assert.doesNotMatch(html, /(?:src|href)=["']https?:/); assert.doesNotMatch(html, /<script/);
  const image = (await probe(file('moving-report/contact-sheet.jpg'))).streams[0]; assert.ok(image.width > 1000);
  assert.equal(updates.at(-1).progress, 1); assert.ok(updates.every((p, i) => !i || p.progress >= updates[i - 1].progress));
  assert.ok(!(await fsp.readdir(file('moving-report'))).some(n => n.startsWith('.quality-')));
  t.diagnostic(JSON.stringify({frames: r.video.frameCount, seconds: r.video.durationSeconds, motionMean: r.motion.mean, contacts: r.contacts.samples.length}));
});

test('freezedetect reports trailing still, expectedStill allows it without inventing motion', async t => {
  const bad = await analyze(file('still.mp4'), file('still-bad'));
  assert.equal(bad.motion.mean, 0); assert.equal(bad.checks.freeze.status, 'fail');
  assert.ok(bad.freezes.intervals[0].openAtEnd); assert.ok(bad.freezes.intervals[0].end >= 1.19);
  const good = await analyze(file('still.mp4'), file('still-good'), {loop: true, expectedStill: [{start: 0, end: 0.6}, {start: 0.5, end: 1.2}]});
  assert.equal(good.checks.freeze.status, 'pass'); assert.equal(good.seam.status, 'pass');
  assert.equal(good.seam.ratioToNormalMedian, null); assert.equal(good.motion.mean, 0);
  assert.deepEqual(good.freezes.intervals[0].unexpected, []);
  const partial = await analyze(file('still.mp4'), file('still-partial'), {expectedStill: [{start: 0, end: 0.4}]});
  assert.equal(partial.checks.freeze.status, 'fail');
  t.diagnostic(JSON.stringify(bad.freezes));
});

test('mixed fixed/mobile sequence: expected range only excuses the fixed shot', async () => {
  const r = await analyze(file('mixed.mp4'), file('mixed'), {expectedStill: [{start: 0, end: 0.6}]});
  assert.equal(r.video.frameCount, 40); assert.equal(r.checks.freeze.status, 'pass');
  assert.equal(r.freezes.intervals.length, 1); assert.ok(Math.abs(r.freezes.intervals[0].end - 0.6) < 0.06);
  const samples = JSON.parse(await fsp.readFile(file('mixed/motion.json'), 'utf8')).samples;
  assert.ok(samples.filter(s => s.time > 0 && s.time < 0.6).every(s => s.difference === 0));
  assert.ok(samples.filter(s => s.time >= 0.6).some(s => s.difference > 0.01));
});

test('loop seam is compared with ordinary steps; good and broken loops differ', async t => {
  const bad = await analyze(file('bad-seam.mp4'), file('bad-seam'), {loop: true});
  const good = await analyze(file('good-seam.mp4'), file('good-seam'), {loop: true});
  assert.equal(bad.seam.status, 'fail'); assert.ok(bad.seam.difference > bad.seam.normalStepP95 * 10);
  assert.equal(good.seam.status, 'pass'); assert.ok(good.seam.difference <= good.seam.limit);
  t.diagnostic(JSON.stringify({broken: bad.seam, continuous: good.seam}));
});

test('long sparse timeline samples its entire length, never more than 96 contacts', async () => {
  const r = await analyze(file('long-timeline.mp4'), file('long'));
  assert.equal(r.video.frameCount, 120); assert.ok(r.video.durationSeconds > 39);
  assert.equal(r.contacts.strategy, 'distributed'); assert.equal(r.contacts.samples.length, 96);
  assert.equal(r.contacts.samples[0].frame, 0); assert.equal(r.contacts.samples.at(-1).frame, 119);
  assert.ok(r.contacts.samples.at(-1).time > 39);
});

test('VFR timing comes from decoded timestamps, not average fps', async () => {
  const r = await analyze(file('vfr.mp4'), file('vfr'));
  const samples = JSON.parse(await fsp.readFile(file('vfr/motion.json'), 'utf8')).samples;
  assert.equal(r.video.frameCount, 14); assert.ok(Math.abs(samples[1].time - 0.15) < 0.001);
  assert.ok(Math.abs(samples.at(-1).time - 1.95) < 0.001); assert.ok(r.video.durationSeconds >= 2);
});

test('AAC ebur128 measurement and silent nonfinite values are honest JSON', async t => {
  const r = await analyze(file('tone.mp4'), file('tone'));
  assert.equal(r.audio.finalAac, true); assert.equal(r.audio.method, 'ebur128=peak=true');
  assert.ok(r.audio.integratedLufs < -20 && r.audio.integratedLufs > -23);
  assert.ok(r.audio.truePeakDbtp < -15 && r.audio.truePeakDbtp > -20);
  assert.equal(r.checks.loudness.status, 'fail');
  const s = await analyze(file('silence.mp4'), file('silence'));
  assert.equal(s.audio.state, 'silent'); assert.equal(s.audio.integratedLufs, null); assert.equal(s.audio.truePeakDbtp, null);
  assert.equal(s.checks.loudness.status, 'not_measured'); assert.equal(s.checks.truePeak.status, 'not_measured');
  assert.doesNotMatch(JSON.stringify(s), /:NaN|:Infinity|:-Infinity/);
  t.diagnostic(JSON.stringify(r.audio));
});

test('audio-only and one-frame inputs never claim video checks passed', async () => {
  await run(FF(), ['-nostdin', '-v', 'error', ...lavfi('sine=d=1:r=48000'), file('audio.wav')]);
  const audio = await analyze(file('audio.wav'), file('audio-only'), {loop: true});
  assert.equal(audio.checks.motion.status, 'not_applicable'); assert.equal(audio.checks.seam.status, 'not_applicable');
  await fixture('one.mp4', lavfi('color=s=64x64:r=1:d=1'));
  const one = await analyze(file('one.mp4'), file('one'), {loop: true});
  assert.equal(one.video.frameCount, 1); assert.equal(one.checks.motion.status, 'not_measured');
  assert.equal(one.checks.freeze.status, 'not_measured'); assert.equal(one.checks.seam.status, 'not_measured');
});

test('cancellation during pixel streaming cleans only owned partials; retry works', async () => {
  const out = file('cancel'); await fsp.mkdir(out); await fsp.writeFile(path.join(out, 'sentinel.txt'), 'preserve');
  const controller = new AbortController();
  await assert.rejects(analyze(file('moving & é.mp4'), out, {signal: controller.signal, onProgress: p => { if (p.stage === 'motion') controller.abort(); }}), /annulée/);
  assert.deepEqual(await fsp.readdir(out), ['sentinel.txt']);
  await analyze(file('moving & é.mp4'), out);
  assert.equal(await fsp.readFile(path.join(out, 'sentinel.txt'), 'utf8'), 'preserve');
  await assert.rejects(analyze(file('moving & é.mp4'), out), /déjà présente/);
});

test('callback failure, pre-abort, invalid options and publication collision preserve files', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(analyze(file('still.mp4'), file('pre-abort'), {signal: controller.signal}), /annulée/);
  assert.equal(fs.existsSync(file('pre-abort')), false);
  await assert.rejects(analyze(file('still.mp4'), file('invalid'), {expectedStill: [{start: 1, end: 0}]}), /expectedStill/);
  await assert.rejects(analyze(file('still.mp4'), file('invalid'), {targetLufs: NaN}), /Cibles/);
  await assert.rejects(analyze(file('still.mp4'), file('callback'), {onProgress: p => { if (p.stage === 'motion') throw Error('callback test'); }}), /callback test/);
  assert.deepEqual(await fsp.readdir(file('callback')), []);
  const out = file('collision');
  await assert.rejects(analyze(file('still.mp4'), out, {onProgress: p => { if (p.stage === 'complete') fs.writeFileSync(path.join(out, 'report.json'), 'concurrent user file'); }}), /EEXIST/);
  assert.deepEqual(await fsp.readdir(out), ['report.json']); assert.equal(await fsp.readFile(path.join(out, 'report.json'), 'utf8'), 'concurrent user file');
});

test('writeReport regenerates JSON and self-contained HTML with production seek/hero issues', async () => {
  const out = file('production-report');
  const report = await analyze(file('moving & é.mp4'), out);
  const originalMotion = await fsp.readFile(path.join(out, 'motion.json'));
  report.seek = {status: 'pass', measured: true, maxErrorSeconds: 0.02, samples: 4};
  report.hero = {status: 'pass', measured: true, score: 0.1, issues: ['Hero differs <expected> & actual']};
  const updated = await writeReport(report, out);
  assert.equal(updated.status, 'fail'); assert.equal(updated.checks.seek.status, 'pass');
  assert.equal(updated.checks.hero.status, 'fail'); assert.equal(updated.hero.status, 'fail');
  assert.deepEqual(JSON.parse(await fsp.readFile(path.join(out, 'report.json'), 'utf8')), updated);
  const html = await fsp.readFile(path.join(out, 'report.html'), 'utf8');
  assert.match(html, /Hero differs &lt;expected&gt; &amp; actual/); assert.match(html, /<td>hero<\/td><td class="fail">fail/);
  assert.match(html, /maxErrorSeconds/); assert.match(html, /data:image\/jpeg;base64,/); assert.match(html, /<svg/);
  assert.deepEqual(await fsp.readFile(path.join(out, 'motion.json')), originalMotion);
  report.hero = {status: 'not_applicable', detail: 'No hero reference'};
  report.seek = {status: 'pass', measured: false, maxErrorSeconds: NaN};
  const unknown = await writeReport(report, out);
  assert.equal(unknown.status, 'review'); assert.equal(unknown.checks.seek.status, 'not_measured');
  assert.equal(unknown.seek.status, 'not_measured'); assert.equal(unknown.seek.maxErrorSeconds, null);
  assert.equal(unknown.checks.hero.status, 'not_applicable');
  assert.ok(!(await fsp.readdir(out)).some(n => n.startsWith('.quality-')));
});

test('writeReport refuses a non-file destination without replacing the existing JSON', async () => {
  const out = file('write-refusal'); await fsp.mkdir(out);
  await fsp.writeFile(path.join(out, 'report.json'), 'previous'); await fsp.mkdir(path.join(out, 'report.html'));
  await assert.rejects(writeReport({checks: {}, seek: {status: 'not_measured'}}, out), /non régulier/);
  assert.equal(await fsp.readFile(path.join(out, 'report.json'), 'utf8'), 'previous');
});
