'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const {spawn} = require('node:child_process');
const {FF, probe, run} = require('./media.cjs');

const GRID = {width: 96, height: 54, channels: 3};
const FREEZE_SECONDS = 0.25;
const INPUT = ['-nostdin', '-hide_banner', '-nostats', '-xerror', '-protocol_whitelist', 'file,pipe'];
const finite = value => value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
function abort(signal) {
  if (signal?.aborted) throw Object.assign(Error('Opération annulée'), {name: 'AbortError'});
}
function localPath(value) {
  if (typeof value !== 'string' || !value || value.includes('\0') || /^[a-z]+:\/\//i.test(value)) throw Error('Chemin local requis');
  return path.resolve(value);
}
function targetOptions(targetLufs, maxTruePeak) {
  if (!Number.isFinite(targetLufs) || targetLufs < -70 || targetLufs > -5 || !Number.isFinite(maxTruePeak) || maxTruePeak < -9 || maxTruePeak > 0) throw Error('Cibles audio invalides (LUFS -70 à -5, dBTP -9 à 0)');
}
function stillRanges(ranges) {
  if (!Array.isArray(ranges) || ranges.some(r => !r || !Number.isFinite(r.start) || !Number.isFinite(r.end) || r.start < 0 || r.end <= r.start)) throw Error('Intervalles expectedStill invalides');
  const merged = [];
  for (const r of ranges.map(r => ({start: r.start, end: r.end})).sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push(r);
  }
  return merged;
}
function uncovered(start, end, ranges) {
  const result = [];
  let cursor = start;
  for (const r of ranges) {
    if (r.end <= cursor || r.start >= end) continue;
    if (r.start > cursor) result.push({start: cursor, end: Math.min(r.start, end)});
    cursor = Math.max(cursor, r.end);
  }
  if (cursor < end) result.push({start: cursor, end});
  return result;
}
function difference(a, b) {
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return total / (a.length * 255);
}

// media.run returns text and retains only a stderr tail. Raw RGB and ALL freeze
// events therefore need a streaming child; FF() still selects the bundled binary.
function scanVideo(file, stream, signal, progress) {
  abort(signal);
  return new Promise((resolve, reject) => {
    const child = spawn(FF(), [...INPUT, '-v', 'info', '-i', file, '-map', `0:${stream.index}`, '-an',
      '-vf', `setpts=PTS-STARTPTS,freezedetect=n=-60dB:d=${FREEZE_SECONDS},scale=96:54:flags=area,format=rgb24,showinfo`,
      '-fps_mode', 'passthrough', '-c:v', 'rawvideo', '-threads:v', '1', '-f', 'rawvideo', 'pipe:1'],
    {windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
    const frameBytes = GRID.width * GRID.height * GRID.channels;
    const times = [], durations = [], deltas = [], freezes = [];
    let partial = Buffer.alloc(0), first, previous, count = 0, pendingLine = '', tail = '', failure, openFreeze = null;
    const kill = () => child.kill();
    signal?.addEventListener('abort', kill, {once: true});
    if (signal?.aborted) kill();
    const fail = e => { failure ||= e; kill(); };
    const line = text => {
      const m = text.match(/\bn:\s*(\d+)\s+pts:.*?pts_time:([^\s]+).*?duration_time:([^\s]+)/);
      if (m) {
        const n = Number(m[1]); times[n] = finite(m[2]); durations[n] = finite(m[3]);
        if (n % 30 === 0) progress(times[n] || 0);
      }
      const f = text.match(/lavfi\.freezedetect\.freeze_(start|end):\s*([-+\d.eE]+)/);
      if (f) {
        const t = Number(f[2]);
        if (f[1] === 'start') openFreeze = t;
        else if (openFreeze !== null) { freezes.push({start: openFreeze, end: t}); openFreeze = null; }
      }
    };
    child.stdout.on('data', chunk => {
      try {
        // Only first/previous/current pixels are retained; never buffer a movie.
        const data = partial.length ? Buffer.concat([partial, chunk]) : chunk;
        let offset = 0;
        while (data.length - offset >= frameBytes) {
          const current = data.subarray(offset, offset + frameBytes);
          deltas.push(previous ? difference(previous, current) : null);
          first ||= Buffer.from(current);
          previous = Buffer.from(current); count++; offset += frameBytes;
        }
        partial = Buffer.from(data.subarray(offset));
      } catch (e) { fail(e); }
    });
    child.stderr.on('data', chunk => {
      try {
        tail = (tail + chunk).slice(-16000);
        const lines = (pendingLine + chunk).split(/\r?\n/); pendingLine = lines.pop();
        for (const value of lines) line(value);
      } catch (e) { fail(e); }
    });
    child.on('error', e => { failure ||= e; });
    child.on('close', code => {
      signal?.removeEventListener('abort', kill);
      try {
        abort(signal); if (failure) throw failure;
        if (code !== 0) throw Error(tail || 'Analyse vidéo interrompue');
        if (pendingLine) line(pendingLine);
        if (!count || partial.length || times.length !== count || durations.length !== count ||
            Array.from({length: count}, (_, i) => i).some(i => times[i] === null || times[i] === undefined || durations[i] === null || durations[i] < 0 || i > 0 && times[i] <= times[i - 1])) throw Error('Images ou horodatages décodés incomplets');
        const lastDuration = durations.at(-1);
        const duration = lastDuration > 0 ? times.at(-1) + lastDuration : null;
        if (openFreeze !== null) freezes.push({start: openFreeze, end: duration ?? times.at(-1), openAtEnd: true});
        resolve({count, times, durations, deltas, freezes, duration, seam: count > 1 ? difference(previous, first) : null});
      } catch (e) { reject(e); }
    });
  });
}

async function audioMeasurement(file, stream, signal, targetLufs, maxTruePeak) {
  if (!stream) return {status: 'not_applicable', reason: 'Aucune piste audio', integratedLufs: null, truePeakDbtp: null};
  const result = await run(FF(), [...INPUT, '-v', 'info', '-i', file, '-map', `0:${stream.index}`, '-vn',
    '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-'], {signal});
  const summary = result.stderr.slice(result.stderr.lastIndexOf('Summary:'));
  const loud = summary.match(/\bI:\s*([^\s]+)\s+LUFS/), peak = summary.match(/Peak:\s*([^\s]+)\s+dBFS/);
  const rawLufs = loud?.[1] ?? null, rawPeak = peak?.[1] ?? null;
  const silent = rawPeak === '-inf';
  const integratedLufs = !silent && finite(rawLufs) !== null && Number(rawLufs) > -70 ? Number(rawLufs) : null;
  const truePeakDbtp = finite(rawPeak);
  return {status: integratedLufs !== null && truePeakDbtp !== null ? 'measured' : 'not_measured',
    state: silent ? 'silent' : integratedLufs === null ? 'below_gate_or_unmeasurable' : 'measured',
    method: 'ebur128=peak=true', codec: stream.codec_name, measuredOn: 'decoded_input', finalAac: stream.codec_name === 'aac',
    integratedLufs, truePeakDbtp, rawLufs, rawPeak, resolutionDb: 0.1, targetLufs, maxTruePeak,
    loudnessStatus: integratedLufs === null ? 'not_measured' : Math.abs(integratedLufs - targetLufs) <= 1 ? 'pass' : 'fail',
    truePeakStatus: truePeakDbtp === null ? 'not_measured' : truePeakDbtp <= maxTruePeak ? 'pass' : 'fail'};
}

function contactsFor(scan) {
  if (scan.duration === null) return [];
  const count = Math.min(96, Math.ceil(scan.duration / 0.25));
  const result = [];
  let frame = 0;
  for (let i = 0; i < count; i++) {
    const target = scan.duration > 24 ? i * scan.times.at(-1) / (count - 1) : i * 0.25;
    while (frame + 1 < scan.count && scan.times[frame] < target - 1e-6) frame++;
    if (result.at(-1)?.frame !== frame) result.push({frame, time: scan.times[frame], requestedTime: target});
  }
  return result;
}
const escape = text => String(text).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
function htmlReport(report, scan, image) {
  const points = [];
  if (scan) {
    const step = Math.max(1, Math.ceil(scan.count / 1000));
    for (let i = 1; i < scan.count; i += step) {
      let n = i;
      for (let j = i + 1; j < Math.min(scan.count, i + step); j++) if (scan.deltas[j] > scan.deltas[n]) n = j;
      points.push(`${(30 + 940 * scan.times[n] / (scan.duration || scan.times.at(-1) || 1)).toFixed(2)},${(200 - scan.deltas[n] * 180).toFixed(2)}`);
    }
  }
  return `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Motion Studio — QA</title>
<style>body{font:16px system-ui,sans-serif;background:#10201d;color:#eef8f3;max-width:1100px;margin:32px auto;padding:20px}table{border-collapse:collapse;width:100%}td,th{padding:10px;border-bottom:1px solid #536963;text-align:left}img,svg{max-width:100%;height:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere}a{color:#b6edda}.fail{color:#ffb6a8}</style>
<h1>Rapport qualité</h1><p>${escape(report.source)}</p><p>Conclusion : ${escape(report.status)}. Une lecture visuelle reste nécessaire ; aucune conformité universelle n'est affirmée.</p>
<table><thead><tr><th>Contrôle</th><th>État</th><th>Mesure / motif</th></tr></thead><tbody>${Object.entries(report.checks).map(([k, v]) => `<tr><td>${escape(k)}</td><td class="${v.status === 'fail' ? 'fail' : ''}">${escape(v.status)}</td><td>${escape(v.detail || '')}</td></tr>`).join('')}</tbody></table>
<h2>Mouvement</h2><p>Différence RGB moyenne normalisée (0 à 1), images consécutives, grille 96 × 54. Temps en secondes. Graphe limité à 1 000 maxima de groupes ; toutes les mesures figurent dans motion.json et motion.csv.</p>
${points.length ? `<svg viewBox="0 0 1000 240" role="img" aria-label="Différence entre images, de zéro à un"><path d="M30 20V200H970" fill="none" stroke="#90aaa0"/><text x="4" y="25" fill="white">1</text><text x="4" y="200" fill="white">0</text><text x="30" y="230" fill="white">0 s</text><text x="880" y="230" fill="white">${(scan.duration || scan.times.at(-1)).toFixed(3)} s</text><polyline points="${points.join(' ')}" fill="none" stroke="#b6edda" stroke-width="2"/></svg>` : '<p>Non mesuré.</p>'}
<h2>Planche contact</h2>${image ? `<img alt="Images échantillonnées dans l'ordre de lecture" src="data:image/jpeg;base64,${image}"><p>${report.contacts.samples.map((s, i) => `${i + 1} : ${s.time.toFixed(3)} s`).join(' · ')}</p>` : '<p>Non applicable ou non mesuré.</p>'}
<h2>Mesures détaillées</h2><pre>${escape(JSON.stringify(report, null, 2))}</pre></html>`;
}

async function analyze(file, outputDir, options = {}) {
  const {loop = false, expectedStill = [], signal, onProgress, targetLufs = -14, maxTruePeak = -2} = options;
  abort(signal); targetOptions(targetLufs, maxTruePeak);
  if (typeof loop !== 'boolean' || onProgress !== undefined && typeof onProgress !== 'function') throw Error('Options qualité invalides');
  const ranges = stillRanges(expectedStill), source = localPath(file), destination = localPath(outputDir);
  if (!(await fsp.stat(source)).isFile()) throw Error('Fichier média requis');
  const progress = (stage, value) => { abort(signal); onProgress?.({stage, progress: Math.max(0, Math.min(1, value))}); abort(signal); };
  progress('probe', 0);
  const info = await probe(source, signal), v = info.streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic), a = info.streams.find(s => s.codec_type === 'audio');
  if (!v && !a) throw Error('Aucun flux audio ou vidéo');
  const names = ['motion.json', 'motion.csv', 'report.json', 'report.html', ...(v ? ['contact-sheet.jpg'] : [])];
  await fsp.mkdir(destination, {recursive: true});
  for (const name of names) {
    if (await fsp.lstat(path.join(destination, name)).then(() => true, e => { if (e.code === 'ENOENT') return false; throw e; })) throw Error(`Destination déjà présente : ${name}`);
  }
  const scratch = await fsp.mkdtemp(path.join(destination, '.quality-')), published = [];
  try {
    const scan = v ? await scanVideo(source, v, signal, t => progress('motion', 0.05 + 0.55 * Math.min(1, t / (finite(v.duration) || finite(info.format.duration) || 1)))) : null;
    progress('audio', 0.62);
    const audio = await audioMeasurement(source, a, signal, targetLufs, maxTruePeak);
    const checks = {}, report = {schemaVersion: 1, source, status: 'review', options: {loop, expectedStill: ranges, targetLufs, maxTruePeak}, checks, video: null, motion: null, freezes: null, seam: null, audio, contacts: {status: 'not_applicable', samples: []}, files: {motion: 'motion.json', csv: 'motion.csv', report: 'report.json', html: 'report.html', contacts: null}};
    if (scan) {
      const declaredCount = finite(v.nb_frames), declaredDuration = finite(v.duration), tolerance = Math.max(0.02, ...scan.durations.filter(d => d > 0).slice(-10));
      checks.decode = {status: 'pass', detail: `${scan.count} images entièrement décodées`};
      checks.frameCount = {status: declaredCount === null ? 'measured' : scan.count === declaredCount ? 'pass' : 'fail', detail: `${scan.count} décodées ; ${declaredCount ?? 'inconnu'} déclarées`};
      checks.duration = {status: scan.duration === null ? 'not_measured' : declaredDuration === null ? 'measured' : Math.abs(scan.duration - declaredDuration) <= tolerance ? 'pass' : 'fail', detail: `${scan.duration ?? 'inconnue'} s mesurées ; ${declaredDuration ?? 'inconnue'} s déclarées`};
      report.video = {width: v.width, height: v.height, codec: v.codec_name, frameCount: scan.count, declaredFrameCount: declaredCount, durationSeconds: scan.duration, declaredDurationSeconds: declaredDuration, durationMethod: 'last_pts_plus_frame_duration', durationToleranceSeconds: tolerance};
      const sorted = scan.deltas.slice(1).sort((a, b) => a - b), percentile = p => sorted.length ? sorted[Math.floor((sorted.length - 1) * p)] : null;
      report.motion = {method: 'mean_absolute_rgb_difference', grid: GRID, transitions: sorted.length, mean: sorted.length ? sorted.reduce((s, x) => s + x, 0) / sorted.length : null, median: percentile(0.5), p95: percentile(0.95), max: sorted.at(-1) ?? null};
      checks.motion = {status: sorted.length ? 'measured' : 'not_measured', detail: `${sorted.length} transitions mesurées`};
      const freezes = scan.freezes.map(f => ({...f, duration: f.end - f.start, unexpected: uncovered(f.start, f.end, ranges)}));
      report.freezes = {method: 'ffmpeg_freezedetect', noiseDb: -60, minimumSeconds: FREEZE_SECONDS, intervals: freezes};
      checks.freeze = {status: scan.duration === null || scan.duration < FREEZE_SECONDS || scan.count < 2 ? 'not_measured' : freezes.some(f => f.unexpected.some(r => r.end - r.start >= FREEZE_SECONDS - 1e-6)) ? 'fail' : 'pass', detail: `${freezes.length} gels détectés ; portions non autorisées ≥ ${FREEZE_SECONDS} s signalées`};
      const seamLimit = sorted.length ? Math.max(3 / 255, percentile(0.95) * 3) : null;
      const seamStatus = !loop ? 'not_applicable' : seamLimit === null ? 'not_measured' : scan.seam > seamLimit ? 'fail' : 'pass';
      report.seam = {status: seamStatus, difference: scan.seam, normalStepMedian: percentile(0.5), normalStepP95: percentile(0.95), limit: seamLimit, ratioToNormalMedian: percentile(0.5) > 0 ? scan.seam / percentile(0.5) : null, rule: 'max(3/255, 3 * normalStepP95)'};
      checks.seam = {status: seamStatus, detail: loop ? `Écart fin/début ${scan.seam ?? 'inconnu'}, seuil ${seamLimit ?? 'inconnu'}` : 'Option loop désactivée'};
      const samples = contactsFor(scan);
      if (samples.length) {
        progress('contacts', 0.78);
        const columns = Math.min(8, samples.length), rows = Math.ceil(samples.length / columns);
        const filter = `select='${samples.map(s => `eq(n,${s.frame})`).join('+')}',scale=160:90:force_original_aspect_ratio=decrease,pad=160:90:(ow-iw)/2:(oh-ih)/2,setsar=1,tile=${columns}x${rows}:nb_frames=${samples.length}:padding=2:margin=2`;
        await run(FF(), [...INPUT, '-v', 'error', '-i', source, '-map', `0:${v.index}`, '-an', '-vf', filter, '-frames:v', '1', '-fps_mode', 'vfr', '-q:v', '3', '-update', '1', path.join(scratch, 'contact-sheet.jpg')], {signal});
        report.contacts = {status: 'measured', intervalSeconds: 0.25, maximumSamples: 96, strategy: scan.duration > 24 ? 'distributed' : 'quarter_second', columns, rows, samples};
        report.files.contacts = 'contact-sheet.jpg';
      } else report.contacts.status = 'not_measured';
      checks.contacts = {status: report.contacts.status, detail: `${samples.length} images échantillonnées`};
    } else for (const name of ['decode', 'frameCount', 'duration', 'motion', 'freeze', 'seam', 'contacts']) checks[name] = {status: 'not_applicable', detail: 'Aucune piste vidéo'};
    checks.loudness = {status: audio.loudnessStatus || audio.status, detail: `${audio.integratedLufs ?? 'non mesuré'} LUFS ; cible ${targetLufs} ± 1 LU`};
    checks.truePeak = {status: audio.truePeakStatus || audio.status, detail: `${audio.truePeakDbtp ?? 'non mesuré'} dBTP ; maximum ${maxTruePeak}`};
    checks.visualReview = {status: 'not_measured', detail: 'Cadrage, lisibilité, pertinence des mouvements : revue humaine requise'};
    if (Object.values(checks).some(c => c.status === 'fail')) report.status = 'fail';
    const samples = scan ? scan.times.map((time, frame) => ({frame, time, duration: scan.durations[frame], difference: scan.deltas[frame], expectedStill: ranges.some(r => time >= r.start && time < r.end)})) : [];
    await fsp.writeFile(path.join(scratch, 'motion.json'), JSON.stringify({schemaVersion: 1, ...report.motion, samples}));
    await fsp.writeFile(path.join(scratch, 'motion.csv'), 'frame,time_seconds,duration_seconds,difference,expected_still\n' + samples.map(s => `${s.frame},${s.time},${s.duration},${s.difference ?? ''},${s.expectedStill}`).join('\n') + '\n');
    await fsp.writeFile(path.join(scratch, 'report.json'), JSON.stringify(report, null, 2));
    const image = report.files.contacts ? (await fsp.readFile(path.join(scratch, report.files.contacts))).toString('base64') : null;
    await fsp.writeFile(path.join(scratch, 'report.html'), htmlReport(report, scan, image));
    progress('complete', 1);
    // Exclusive links publish complete files without overwriting user files.
    for (const name of names.filter(n => n !== 'contact-sheet.jpg' || report.files.contacts)) {
      abort(signal); const target = path.join(destination, name);
      await fsp.link(path.join(scratch, name), target); published.push(target);
    }
    abort(signal);
    return report;
  } catch (e) {
    for (const file of published) await fsp.unlink(file);
    throw e;
  } finally {
    // Only the private, freshly-created child is recursively removed.
    if (path.dirname(scratch) === destination && !(await fsp.lstat(scratch)).isSymbolicLink()) await fsp.rm(scratch, {recursive: true, force: true, maxRetries: 3});
  }
}

// Production may attach seek/hero measurements after analyze(). A positive
// verdict requires explicit measurement evidence; absent/unknown is never pass.
function productionChecks(report) {
  report.checks ||= {};
  const statuses = new Set(['pass', 'fail', 'measured', 'not_applicable', 'not_measured', 'review']);
  for (const name of ['seek', 'hero']) {
    if (report[name] === undefined) continue;
    const value = report[name];
    const issues = Array.isArray(value?.issues) ? value.issues : [];
    let status = statuses.has(value?.status) ? value.status : 'not_measured';
    if (issues.length) status = 'fail';
    else if (['pass', 'measured'].includes(status) && value.measured !== true) status = 'not_measured';
    report[name] = {...(value && typeof value === 'object' ? value : {}), status};
    report.checks[name] = {status, detail: value?.detail || (issues.length ? issues.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join('; ') : `${name} : ${status}`)};
  }
  report.status = Object.values(report.checks).some(c => c?.status === 'fail') ? 'fail' : 'review';
  return report;
}

async function writeReport(report, outputDir) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) throw Error('Rapport invalide');
  // Keep the on-disk report and HTML identical, including JSON-safe nulls.
  const updated = productionChecks(JSON.parse(JSON.stringify(report, (_k, v) => typeof v === 'number' && !Number.isFinite(v) ? null : v)));
  const destination = localPath(outputDir);
  await fsp.mkdir(destination, {recursive: true});
  const readOwned = async name => {
    const file = path.join(destination, name);
    const stat = await fsp.lstat(file).catch(e => { if (e.code === 'ENOENT') return null; throw e; });
    if (!stat) return null;
    if (!stat.isFile() || stat.isSymbolicLink()) throw Error(`Fichier de rapport non régulier : ${name}`);
    return fsp.readFile(file);
  };
  const motionBytes = await readOwned('motion.json'), imageBytes = await readOwned('contact-sheet.jpg');
  let scan = null;
  if (motionBytes) {
    const motion = JSON.parse(motionBytes), samples = motion.samples;
    if (!Array.isArray(samples) || samples.some(s => !Number.isFinite(s.time) || s.difference !== null && !Number.isFinite(s.difference))) throw Error('Données motion.json invalides');
    if (samples.length) scan = {count: samples.length, times: samples.map(s => s.time), deltas: samples.map(s => s.difference), duration: updated.video?.durationSeconds ?? null};
  }
  // Validate both destinations before replacing either one, including symlinks.
  for (const name of ['report.json', 'report.html']) await readOwned(name);
  const scratch = await fsp.mkdtemp(path.join(destination, '.quality-report-'));
  const backups = [], published = [];
  let preserveBackup = false;
  try {
    await fsp.writeFile(path.join(scratch, 'report.json'), JSON.stringify(updated, null, 2));
    await fsp.writeFile(path.join(scratch, 'report.html'), htmlReport(updated, scan, imageBytes?.toString('base64')));
    for (const name of ['report.json', 'report.html']) {
      const target = path.join(destination, name), backup = path.join(scratch, name + '.previous');
      try { await fsp.rename(target, backup); backups.push({target, backup}); }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
      await fsp.link(path.join(scratch, name), target); published.push(target);
    }
    Object.assign(report, updated);
    return updated;
  } catch (e) {
    try {
      for (const target of published) await fsp.unlink(target);
      for (const {target, backup} of backups) await fsp.link(backup, target);
    } catch (restoreError) {
      preserveBackup = true;
      throw new AggregateError([e, restoreError], `Rapports précédents conservés dans ${scratch}`);
    }
    throw e;
  } finally {
    if (!preserveBackup && path.dirname(scratch) === destination && !(await fsp.lstat(scratch)).isSymbolicLink()) await fsp.rm(scratch, {recursive: true, force: true, maxRetries: 3});
  }
}

module.exports = {analyze, writeReport};
