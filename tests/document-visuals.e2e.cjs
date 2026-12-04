'use strict';

// Source: NODE_PATH=<desktop-build/node_modules> node tests/document-visuals.e2e.cjs
// Packaged files, using the installed development Electron runtime:
// MOTION_DOCUMENT_VISUALS_MODULE=<resources/app.asar/document-visuals.cjs>
// No application entry point, user project, account, or visible window is opened.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');

function rc4(key, input) {
  const s = Array.from({ length: 256 }, (_, i) => i), out = Buffer.alloc(input.length);
  let j = 0;
  for (let i = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; [s[i], s[j]] = [s[j], s[i]]; }
  let i = 0; j = 0;
  for (let n = 0; n < input.length; n++) { i = (i + 1) & 255; j = (j + s[i]) & 255; [s[i], s[j]] = [s[j], s[i]]; out[n] = input[n] ^ s[(s[i] + s[j]) & 255]; }
  return out;
}
function makePdf({ count = 2, encrypted = false, password = 'secret', graphicsOnly = false, box = [300, 200], rotate = 0, xfa = false } = {}) {
  let encryptStream = (bytes) => bytes, encryption = '';
  const id = Buffer.from('0123456789abcdef0123456789abcdef', 'hex');
  if (encrypted) {
    // A real Standard Security R2 fixture, including the empty-user-password case.
    const pad = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');
    const padded = value => Buffer.concat([Buffer.from(value, 'latin1'), pad]).subarray(0, 32);
    const md5 = value => crypto.createHash('md5').update(value).digest();
    const owner = rc4(md5(padded('owner')).subarray(0, 5), padded(password));
    const permissions = Buffer.alloc(4); permissions.writeInt32LE(-4);
    const key = md5(Buffer.concat([padded(password), owner, permissions, id])).subarray(0, 5);
    const user = rc4(key, pad);
    encryption = `<< /Filter /Standard /V 1 /R 2 /O <${owner.toString('hex')}> /U <${user.toString('hex')}> /P -4 >>`;
    encryptStream = (bytes, object) => {
      const suffix = Buffer.alloc(5); suffix.writeUIntLE(object, 0, 3);
      return rc4(md5(Buffer.concat([key, suffix])).subarray(0, 10), bytes);
    };
  }
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (globalThis.pdfExecuted = true) >> ${xfa ? `/NeedsRendering true /AcroForm << /Fields [] /XFA [(template) ${4 + count * 2} 0 R] >>` : ''} >>`,
    `<< /Type /Pages /Count ${count} /Kids [${Array.from({ length: count }, (_, n) => `${4 + n * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  for (let n = 0; n < count; n++) {
    const streamId = 5 + n * 2;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${box.join(' ')}] /Rotate ${rotate} /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamId} 0 R >>`);
    const content = `${n === 0 ? '1 0 0' : '0 0 1'} rg 30 30 90 60 re f\n0 0.65 0 rg 180 100 50 50 re f\n` +
      (graphicsOnly ? '' : `0 0 0 rg BT /F1 24 Tf 30 160 Td (PAGE ${n === 0 ? 'ONE' : 'TWO'}) Tj ET`);
    const stream = encryptStream(Buffer.from(xfa ? '' : content), streamId);
    objects.push(Buffer.concat([Buffer.from(`<< /Length ${stream.length} >>\nstream\n`), stream, Buffer.from('\nendstream')]));
  }
  if (xfa) {
    const xml = '<template xmlns="http://www.xfa.org/schema/xfa-template/3.3/"><subform name="form1" layout="tb"><pageSet><pageArea name="Page1"><medium short="300pt" long="200pt"/><contentArea x="0pt" y="0pt" w="300pt" h="200pt"/></pageArea></pageSet><draw name="label"><value><text>XFA CONTENT</text></value></draw></subform></template>';
    objects.push(`<< /Length ${Buffer.byteLength(xml)} >>\nstream\n${xml}\nendstream`);
  }
  if (encrypted) objects.push(encryption);
  const parts = [Buffer.from('%PDF-1.4\n')], offsets = [0];
  let length = parts[0].length;
  for (let i = 0; i < objects.length; i++) {
    offsets.push(length);
    const object = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(objects[i]), Buffer.from('\nendobj\n')]);
    parts.push(object); length += object.length;
  }
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encrypted ? ` /Encrypt ${objects.length} 0 R /ID [<${id.toString('hex')}> <${id.toString('hex')}>]` : ''} >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(parts);
}

function resourcePdf() {
  const stream = (body, extra = '') => Buffer.concat([Buffer.from(`<< /Length ${body.length} ${extra} >>\nstream\n`), body, Buffer.from('\nendstream')]);
  const font = fs.readFileSync(require.resolve('pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf'));
  // Generated locally from a solid 16x16 yellow image with FFmpeg's jpeg2000
  // encoder. Kept inline so the smoke does not need FFmpeg or fixture downloads.
  const jpx = Buffer.from('AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAAEAAAABAAAwgHAAAAAAAPY29scgEAAAAAABAAAAC+anAyY/9P/1EALwAAAAAAEAAAABAAAAAAAAAAAAAAAQAAAAEAAAAAAAAAAAAAAwcBAQcBAQcBAf9SAAwAAAABAAYCAgAA/1wAKSJ/IH7gfuB+oHbwdvB2wG8AbwBu4GdQZ1BnaFAFUAVQR1fTV9NXYv9kABEAAUxhdmM2MC4zMS4xMDL/kAAKAAAAAAA1AAH/k9/4MBgEmj/f+DAYBJo/3/gwGAc4jwAAAAAAAAAAAAAAAAAAAAAAAP/Z', 'base64');
  const cidMap = Buffer.alloc(65536 * 2);
  for (let i = 0; i < 65536; i++) cidMap.writeUInt16BE(36, i * 2); // All fixture CIDs deliberately draw the embedded glyph A.
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> /XObject << /Im1 10 0 R >> >> /Contents 11 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /FixtureSans /Encoding /90ms-RKSJ-H /DescendantFonts [6 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /FixtureSans /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 6 >> /FontDescriptor 7 0 R /DW 1000 /CIDToGIDMap 9 0 R >>',
    '<< /Type /FontDescriptor /FontName /FixtureSans /Flags 32 /FontBBox [-600 -400 2100 1000] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 /FontFile2 8 0 R >>',
    stream(font, '/Length1 ' + font.length),
    stream(cidMap),
    stream(jpx, '/Type /XObject /Subtype /Image /Width 16 /Height 16 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /JPXDecode'),
    stream(Buffer.from('q 90 0 0 60 30 30 cm /Im1 Do Q\n0 0 0 rg BT /F1 24 Tf 30 160 Td (ABC) Tj ET\nBT /F2 24 Tf 30 120 Td (AAA) Tj ET\n0 0 1 0 k 180 100 50 50 re f'))
  ];
  const parts = [Buffer.from('%PDF-1.7\n')], offsets = [0]; let length = parts[0].length;
  objects.forEach((value, i) => { offsets.push(length); const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(value), Buffer.from('\nendobj\n')]); parts.push(b); length += b.length; });
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(parts);
}

async function launch() {
  const { spawn } = require('node:child_process');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'motion-document-visuals-'));
  const env = { ...process.env, MOTION_DOCUMENT_VISUALS_TEST_ROOT: dir };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require('electron'), [__filename, '--force-device-scale-factor=2'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(process.stdout);
  child.stderr.pipe(process.stderr);
  const watchdog = setTimeout(() => child.kill(), 180000);
  try {
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
    assert.equal(code, 0, 'Electron PDF smoke failed');
  } finally {
    clearTimeout(watchdog);
    assert.equal(path.dirname(await fsp.realpath(dir)), await fsp.realpath(os.tmpdir()));
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

async function smoke() {
  if (process.env.NODE_PATH) require('node:module').Module._initPaths();
  const { app, BrowserWindow, nativeImage } = require('electron');
  const root = process.env.MOTION_DOCUMENT_VISUALS_TEST_ROOT;
  assert.ok(root && path.isAbsolute(root));
  app.setPath('userData', path.join(root, 'profile'));
  app.disableHardwareAcceleration();
  app.on('window-all-closed', () => {});
  await app.whenReady();
  const moduleFile = process.env.MOTION_DOCUMENT_VISUALS_MODULE || path.join(__dirname, '../document-visuals.cjs');
  const { renderDocumentPage } = require(moduleFile);
  const { Documents } = require(path.join(path.dirname(moduleFile), 'documents.cjs'));
  const documents = new Documents(path.join(root, 'library'));
  const outputs = path.join(root, 'output'); await fsp.mkdir(outputs);
  const reports = [];
  const windows = [], servers = [];
  let onRequest;
  const createServer = http.createServer;
  http.createServer = function (...args) {
    const server = createServer.apply(this, args); servers.push(server);
    server.on('request', (req, res) => onRequest?.(req, res));
    return server;
  };
  const created = (event, window) => { windows.push(window); assert.equal(window.isVisible(), false); };
  app.on('browser-window-created', created);
  const load = async (name, bytes) => { const file = path.join(root, name); await fsp.writeFile(file, bytes); return documents.importOne(file); };
  const render = (a, name, extra = {}) => renderDocumentPage({ documents, id: a.id, output: path.join(outputs, name), ...extra });
  const clean = () => {
    assert.ok(windows.every(window => window.isDestroyed()), 'Hidden renderer leaked');
    assert.ok(servers.every(server => !server.listening), 'Loopback server leaked');
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    assert.ok(fs.readdirSync(outputs).every(name => name.endsWith('.png')), 'Temporary output leaked');
  };
  const rejects = async (operation, code, name) => {
    await assert.rejects(operation, e => e.code === code && /[éèàêô]|page|PDF|sortie|entier/.test(e.message));
    if (name) assert.equal(fs.existsSync(path.join(outputs, name)), false);
    clean();
  };
  const pixel = (image, x, y) => {
    const { width } = image.getSize(), data = image.toBitmap(), offset = (y * width + x) * 4;
    return [data[offset + 2], data[offset + 1], data[offset], data[offset + 3]]; // Native BGRA.
  };
  const checkImage = (result, color) => {
    assert.deepEqual({ page: result.page, pages: result.pages, width: result.width, height: result.height }, { page: color === 'red' ? 1 : 2, pages: 2, width: 2160, height: 1440 });
    const image = nativeImage.createFromPath(result.file);
    assert.deepEqual(image.getSize(), { width: 2160, height: 1440 });
    assert.deepEqual(pixel(image, 432, 1008), color === 'red' ? [255, 0, 0, 255] : [0, 0, 255, 255]);
    const green = pixel(image, 1440, 540); assert.ok(green[0] < 2 && green[1] > 160 && green[1] < 170 && green[2] < 2 && green[3] === 255);
    assert.deepEqual(pixel(image, 50, 50), [255, 255, 255, 255]);
    const bitmap = image.toBitmap(); let dark = 0;
    for (let y = 110; y < 300; y++) for (let x = 200; x < 1400; x++) {
      const i = (y * 2160 + x) * 4;
      if (bitmap[i] < 80 && bitmap[i + 1] < 80 && bitmap[i + 2] < 80) dark++;
    }
    assert.ok(dark > 3000, 'PDF text did not render in its expected region');
    assert.ok(fs.statSync(result.file).size > 1000);
    clean();
    return image;
  };
  try {
    const original = makePdf(), a = await load('two-pages.pdf', original);
    let probe;
    const security = (event, window) => {
      const prefs = window.webContents.getLastWebPreferences();
      assert.equal(prefs.sandbox, true); assert.equal(prefs.nodeIntegration, false); assert.equal(prefs.contextIsolation, true);
      assert.equal(window.webContents.isOffscreen(), true);
      window.webContents.once('did-finish-load', () => {
        probe = window.webContents.executeJavaScript(`(async () => ({
          node: typeof require, executed: Boolean(globalThis.pdfExecuted), popup: window.open('https://example.invalid') === null,
          network: await fetch('https://example.invalid').then(() => true, () => false),
          localFile: await fetch('file:///C:/Windows/win.ini').then(() => true, () => false),
          traversal: await fetch('../original.pdf').then(r => r.ok, () => false),
          unknown: await fetch('./unknown.mjs').then(r => r.ok, () => false),
          permission: (await navigator.permissions.query({name:'geolocation'})).state
        }))()`);
      });
    };
    app.once('browser-window-created', security);
    const second = await render(a, 'page-2.png', { page: 2 });
    const secondImage = checkImage(second, 'blue');
    assert.deepEqual(await probe, { node: 'undefined', executed: false, popup: true, network: false, localFile: false, traversal: false, unknown: false, permission: 'denied' });
    const first = await render(a, 'page-1.png'); checkImage(first, 'red');
    assert.notDeepEqual(fs.readFileSync(first.file), fs.readFileSync(second.file));
    assert.deepEqual(fs.readFileSync(documents.file(a.id, 'original')), original);
    reports.push('real page 2: blue/green vector graphics, black text, white opaque background, 2160×1440, page 1 distinct, original intact, display scale 2');
    reports.push('hidden sandbox, no Node, external/file/unknown routes blocked, popups denied, permission denied, PDF JavaScript not executed');

    const resources = await load('fonts-cmap-jpx.pdf', resourcePdf()), requests = [];
    onRequest = req => requests.push(req.url);
    const richResult = await render(resources, 'resources.png');
    onRequest = null;
    const rich = nativeImage.createFromPath(richResult.file), yellow = pixel(rich, 432, 1008);
    assert.ok(yellow[0] > 245 && yellow[1] > 245 && yellow[2] < 8 && yellow[3] === 255, 'JPEG 2000 graphic was omitted');
    const bitmap = rich.toBitmap();
    for (const [top, bottom, label] of [[110, 300, 'Symbol standard font'], [410, 600, 'CMap and embedded CID font']]) {
      let dark = 0;
      for (let y = top; y < bottom; y++) for (let x = 200; x < 1000; x++) { const i = (y * 2160 + x) * 4; if (bitmap[i] < 80 && bitmap[i + 1] < 80 && bitmap[i + 2] < 80) dark++; }
      assert.ok(dark > 2000, label + ' text was omitted');
    }
    assert.ok(requests.some(url => url.endsWith('/standard_fonts/FoxitSymbol.pfb')), 'Bundled Symbol font not requested');
    assert.ok(requests.some(url => url.endsWith('/cmaps/90ms-RKSJ-H.bcmap')), 'Named CMap not requested');
    assert.ok(requests.some(url => url.endsWith('/wasm/openjpeg.wasm')), 'JPEG 2000 decoder not requested');
    clean();
    reports.push('actual Symbol font + named CMap/embedded CID font + JPEG 2000: local resource requests and rendered pixels verified');

    for (const page of [0, -1, 1.5, '2', NaN, Infinity, 1001, 3]) {
      await rejects(() => render(a, 'invalid.png', { page }), 'DOCUMENT_PAGE', 'invalid.png');
    }
    const graphics = await load('graphics-only.pdf', makePdf({ graphicsOnly: true }));
    assert.equal(graphics.readable, false);
    const graphicResult = await render(graphics, 'graphics.png', { page: 2 });
    assert.deepEqual(pixel(nativeImage.createFromPath(graphicResult.file), 432, 1008), [0, 0, 255, 255]);
    const rotated = await load('rotated.pdf', makePdf({ rotate: 90 }));
    const rotation = await render(rotated, 'rotated.png', { page: 2 });
    assert.deepEqual([rotation.width, rotation.height], [1440, 2160]);
    const large = await load('large.pdf', makePdf({ box: [30000, 20000] }));
    const largeResult = await render(large, 'large.png');
    assert.deepEqual([largeResult.width, largeResult.height], [2160, 1440]);
    clean();
    reports.push('page 0/fraction/type/out of range rejected; graphics-only, rotated and very large pages rendered within limits');

    const many = await load('1001-pages.pdf', makePdf({ count: 1001, graphicsOnly: true }));
    await rejects(() => render(many, 'many.png'), 'DOCUMENT_PAGES', 'many.png');
    const locked = await load('locked.pdf', makePdf({ encrypted: true }));
    assert.equal(locked.status, 'encrypted');
    await rejects(() => render(locked, 'locked.png'), 'DOCUMENT_ENCRYPTED', 'locked.png');
    // Stale status must still fail inside the actual PDF renderer.
    const stale = { get: id => ({ ...documents.get(id), status: 'ready' }), file: (...args) => documents.file(...args) };
    await rejects(() => render(locked, 'stale.png', { documents: stale }), 'DOCUMENT_ENCRYPTED', 'stale.png');
    const emptyPassword = await load('empty-password.pdf', makePdf({ encrypted: true, password: '' }));
    assert.equal(emptyPassword.status, 'ready');
    await rejects(() => render(emptyPassword, 'empty-password.png'), 'DOCUMENT_ENCRYPTED', 'empty-password.png');
    const text = await load('text.txt', Buffer.from('Reference'));
    await rejects(() => render(text, 'text.png'), 'DOCUMENT_UNSUPPORTED', 'text.png');
    reports.push('1001-page PDF, non-PDF, password-protected and empty-password encrypted PDFs rejected');

    const xfa = await load('xfa.pdf', makePdf({ xfa: true, count: 1 }));
    await rejects(() => render(xfa, 'xfa.png'), 'DOCUMENT_XFA', 'xfa.png');
    reports.push('XFA-only form with blank static fallback explicitly rejected, no successful blank PNG');

    const existing = fs.readFileSync(second.file);
    await rejects(() => render(a, 'page-2.png'), 'DOCUMENT_OUTPUT');
    assert.deepEqual(fs.readFileSync(second.file), existing);
    // Simulate another writer winning after initial validation, before publication.
    onRequest = req => { if (req.url.endsWith('/original.pdf')) fs.writeFileSync(path.join(outputs, 'race.png'), 'keep'); };
    await rejects(() => render(a, 'race.png'), 'DOCUMENT_OUTPUT');
    onRequest = null;
    assert.equal(fs.readFileSync(path.join(outputs, 'race.png'), 'utf8'), 'keep');
    const pre = new AbortController(); pre.abort();
    await rejects(() => render(a, 'pre-abort.png', { signal: pre.signal }), 'ABORT_ERR', 'pre-abort.png');
    const live = new AbortController(); let requested = false;
    onRequest = req => { if (req.url.endsWith('/original.pdf')) { requested = true; live.abort(); } };
    await rejects(() => render(a, 'abort.png', { signal: live.signal }), 'ABORT_ERR', 'abort.png');
    onRequest = null; assert.equal(requested, true);
    assert.deepEqual(fs.readFileSync(second.file), existing);
    reports.push('existing and concurrently created outputs preserved; cancellation before start and during real PDF request; no partial output or leaked window/server');

    const setTimeoutOriginal = global.setTimeout;
    let deadline;
    global.setTimeout = (fn, delay, ...args) => {
      if (delay > 50000 && delay <= 55000) { deadline = delay; return setTimeoutOriginal(fn, 1, ...args); }
      return setTimeoutOriginal(fn, delay, ...args);
    };
    try { await rejects(() => render(a, 'timeout.png'), 'DOCUMENT_TIMEOUT', 'timeout.png'); }
    finally { global.setTimeout = setTimeoutOriginal; }
    assert.ok(deadline <= 55000);
    reports.push('55-second deadline exercised with accelerated clock; cancellation cleanup verified');
    assert.equal(secondImage.isEmpty(), false);
    console.log(JSON.stringify({ ok: true, module: moduleFile, reports }, null, 2));
  } finally {
    onRequest = null;
    http.createServer = createServer;
    app.removeListener('browser-window-created', created);
  }
}

if (process.versions.electron) {
  smoke().then(() => require('electron').app.exit(0), e => { console.error(e); require('electron').app.exit(1); });
} else {
  launch().catch(e => { console.error(e); process.exitCode = 1; });
}
