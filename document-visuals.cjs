'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');

const MAX_FILE = 64 * 1024 ** 2;
const MAX_PAGES = 1000;
const MAX_EDGE = 2160;
const MAX_PIXELS = MAX_EDGE ** 2;
const MAX_PNG = MAX_PIXELS * 4 + 65536;
const MAX_BASE64 = 4 * Math.ceil(MAX_PNG / 3);
const CHUNK = 256 * 1024; // Each renderer reply is bounded, including before IPC.
const DEADLINE = 55000; // Reserve time for teardown within the 60-second limit.
const messages = {
  DOCUMENT_PAGE: 'Le numéro de page doit être un entier entre 1 et 1 000.',
  DOCUMENT_PAGES: 'Ce PDF dépasse la limite de 1 000 pages.',
  DOCUMENT_ENCRYPTED: 'Ce PDF est chiffré : impossible de rendre ses pages.',
  DOCUMENT_XFA: 'Les formulaires PDF XFA ne sont pas pris en charge pour le rendu de pages.',
  DOCUMENT_RENDER: 'Impossible de rendre cette page PDF. Le document est invalide ou non pris en charge.',
  DOCUMENT_DIMENSIONS: 'Les dimensions de cette page PDF ne permettent pas un rendu sûr.',
  DOCUMENT_LIMIT: 'Le PDF original dépasse la limite de 64 Mo.',
  DOCUMENT_RESOURCE: 'Une ressource locale nécessaire au rendu PDF est absente ou non autorisée.',
  DOCUMENT_OUTPUT: 'Impossible de créer le PNG dans le dossier de sortie.',
  DOCUMENT_TIMEOUT: 'Le rendu de la page PDF a dépassé le délai autorisé.',
  ABORT_ERR: 'Rendu de la page PDF annulé.'
};
function problem(code, message = messages[code]) {
  return Object.assign(new Error(message), { code });
}
function outputAvailable(output) {
  try { fs.lstatSync(output); }
  catch (e) { if (e.code === 'ENOENT') return; throw problem('DOCUMENT_OUTPUT'); }
  throw problem('DOCUMENT_OUTPUT', 'Le fichier de sortie existe déjà ; il est conservé.');
}
async function readBounded(file, limit, signal) {
  const chunks = [];
  let bytes = 0;
  const stream = fs.createReadStream(file, { signal, highWaterMark: 64 * 1024 });
  try {
    for await (const chunk of stream) {
      bytes += chunk.length;
      if (bytes > limit) throw problem('DOCUMENT_LIMIT');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, bytes);
  } finally { stream.destroy(); }
}

/** Render an explicitly selected library PDF page; never mutate the project/store.
 * The caller owns an existing output directory. Publication is exclusive: an
 * existing output (including a symlink) is never replaced, even on a late race.
 */
async function renderDocumentPage({ documents, id, page = 1, output, signal } = {}) {
  const started = performance.now();
  if (signal?.aborted) throw problem('ABORT_ERR');
  if (!Number.isSafeInteger(page) || page < 1 || page > MAX_PAGES) throw problem('DOCUMENT_PAGE');
  if (!documents || typeof documents.get !== 'function' || typeof documents.file !== 'function') {
    throw problem('DOCUMENT_INVALID', 'Bibliothèque de documents indisponible.');
  }
  const metadata = documents.get(id);
  if (metadata.format !== 'pdf') throw problem('DOCUMENT_UNSUPPORTED', 'Seules les pages PDF peuvent être insérées comme images.');
  if (metadata.status === 'encrypted') throw problem('DOCUMENT_ENCRYPTED');
  if (!Number.isSafeInteger(metadata.bytes) || metadata.bytes < 1 || metadata.bytes > MAX_FILE) throw problem('DOCUMENT_LIMIT');
  const original = documents.file(id, 'original');
  if (typeof output !== 'string' || !path.isAbsolute(output) || path.extname(output).toLowerCase() !== '.png') {
    throw problem('DOCUMENT_OUTPUT', 'Un chemin de sortie PNG absolu est nécessaire.');
  }
  outputAvailable(output);

  const controller = new AbortController();
  let failure, rejectStopped, win, ses, server, stage, stageOwned = false;
  const sockets = new Set();
  const stopped = new Promise((resolve, reject) => { rejectStopped = reject; });
  stopped.catch(() => {});
  const stop = error => {
    if (failure) return;
    failure = error;
    controller.abort();
    rejectStopped(error);
  };
  const abort = () => stop(problem('ABORT_ERR'));
  const timer = setTimeout(() => stop(problem('DOCUMENT_TIMEOUT')), Math.max(1, DEADLINE - (performance.now() - started)));
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const check = () => {
    if (failure) throw failure;
    if (performance.now() - started >= DEADLINE) throw problem('DOCUMENT_TIMEOUT');
  };
  const bounded = async promise => { const value = await Promise.race([promise, stopped]); check(); return value; };
  const denyDownload = event => event.preventDefault();
  const cleanup = async () => {
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
    for (const socket of sockets) socket.destroy();
    if (server) { server.closeAllConnections(); server.close(); server = null; }
    if (ses) {
      ses.webRequest.onBeforeRequest((details, callback) => callback({ cancel: true }));
      ses.removeListener('will-download', denyDownload);
      // The partition is memory-only and never uses storage, service workers or cache.
      // Bound Chromium teardown too; the window and HTTP sockets are already gone.
      let cleanupTimer;
      await Promise.race([
        ses.closeAllConnections().catch(() => {}),
        new Promise(resolve => { cleanupTimer = setTimeout(resolve, 2000); })
      ]).finally(() => clearTimeout(cleanupTimer));
      ses = null;
    }
  };

  try {
    check();
    const stat = await fsp.lstat(original);
    check();
    if (stat.isSymbolicLink() || !stat.isFile()) throw problem('DOCUMENT_INVALID', 'Original PDF non autorisé.');
    if (stat.size > MAX_FILE) throw problem('DOCUMENT_LIMIT');
    if (stat.size !== metadata.bytes) throw problem('DOCUMENT_INVALID', 'La taille du PDF original a changé.');
    const pdf = await readBounded(original, MAX_FILE, controller.signal);
    const after = await fsp.lstat(original);
    check();
    if (after.isSymbolicLink() || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || after.ino !== stat.ino || pdf.length !== stat.size) {
      throw problem('DOCUMENT_INVALID', 'Le PDF original a changé pendant sa lecture.');
    }
    const { app, BrowserWindow, session } = require('electron');
    if (!app || !BrowserWindow) throw problem('DOCUMENT_RENDER', 'Le rendu PDF nécessite le processus principal Electron.');
    await bounded(app.whenReady());

    // Exact, token-protected routes only: never serve arbitrary local paths.
    const token = crypto.randomBytes(32).toString('hex');
    const prefix = '/' + token + '/';
    const routes = new Map();
    for (const [name, file, type] of [
      ['document-page.html', path.join(__dirname, 'ui/document-page.html'), 'text/html; charset=utf-8'],
      ['document-page.js', path.join(__dirname, 'ui/document-page.js'), 'text/javascript; charset=utf-8'],
      ['pdf.mjs', require.resolve('pdfjs-dist/build/pdf.mjs'), 'text/javascript; charset=utf-8'],
      ['pdf.worker.mjs', require.resolve('pdfjs-dist/build/pdf.worker.mjs'), 'text/javascript; charset=utf-8']
    ]) routes.set(prefix + name, { body: await readBounded(file, 8 * 1024 ** 2, controller.signal), type });
    // Enumerate installed PDF.js assets, not paths supplied by the PDF/HTTP client.
    // Snapshot only regular files in these exact directories, with per-file and
    // aggregate limits. This also works inside an Electron app.asar archive.
    const pdfjsRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));
    let assetBytes = 0;
    for (const [directory, extension, type] of [
      ['cmaps', /\.bcmap$/, 'application/octet-stream'],
      ['standard_fonts', /\.(pfb|ttf)$/, 'application/octet-stream'],
      ['iccs', /\.icc$/, 'application/octet-stream'],
      ['wasm', /^(openjpeg|jbig2|qcms_bg)\.wasm$|^(openjpeg|jbig2)_nowasm_fallback\.js$/, null]
    ]) {
      const dir = path.join(pdfjsRoot, directory);
      if ((await fsp.lstat(dir)).isSymbolicLink()) throw problem('DOCUMENT_RESOURCE');
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      if (entries.length > 256) throw problem('DOCUMENT_RESOURCE');
      for (const entry of entries) {
        if (!extension.test(entry.name)) continue;
        if (!entry.isFile() || entry.isSymbolicLink() || !/^[A-Za-z0-9_.-]+$/.test(entry.name)) throw problem('DOCUMENT_RESOURCE');
        const body = await readBounded(path.join(dir, entry.name), 4 * 1024 ** 2, controller.signal);
        assetBytes += body.length;
        if (assetBytes > 32 * 1024 ** 2) throw problem('DOCUMENT_RESOURCE');
        routes.set(prefix + directory + '/' + entry.name, { body, type: type || (entry.name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript; charset=utf-8') });
      }
    }
    routes.set(prefix + 'original.pdf', { body: pdf, type: 'application/pdf' });
    check();
    let origin;
    server = http.createServer((req, res) => {
      const route = routes.get(req.url);
      if (!origin || req.headers.host !== new URL(origin).host || !['GET', 'HEAD'].includes(req.method) || !route ||
          req.headers.origin && req.headers.origin !== origin ||
          req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) {
        res.writeHead(403, { 'Content-Length': '0' }); res.end(); return;
      }
      res.writeHead(200, {
        'Content-Type': route.type,
        'Content-Length': route.body.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; font-src data: blob:; img-src data: blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
      });
      res.end(req.method === 'HEAD' ? undefined : route.body);
    });
    server.on('connection', socket => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); });
    server.on('error', () => stop(problem('DOCUMENT_RENDER')));
    server.requestTimeout = 10000;
    server.headersTimeout = 10000;
    await bounded(new Promise(resolve => server.listen({ host: '127.0.0.1', port: 0, signal: controller.signal }, resolve)));
    origin = 'http://127.0.0.1:' + server.address().port;
    const allowed = new Set([...routes.keys()].map(route => origin + route));
    const entry = origin + prefix + 'document-page.html';
    ses = session.fromPartition('document-page-' + crypto.randomUUID(), { cache: false });
    ses.setPermissionRequestHandler((contents, permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    ses.setDevicePermissionHandler(() => false);
    ses.on('will-download', denyDownload);
    ses.webRequest.onBeforeRequest((details, callback) => {
      const cancel = details.method !== 'GET' || !allowed.has(details.url) ||
        details.resourceType === 'subFrame' || details.resourceType === 'mainFrame' && details.url !== entry;
      callback({ cancel });
      if (cancel && ['cmaps/', 'standard_fonts/', 'wasm/', 'iccs/'].some(dir => details.url.startsWith(origin + prefix + dir))) {
        stop(problem('DOCUMENT_RESOURCE'));
      }
    });
    // Avoid system proxies even for the private loopback origin.
    await bounded(ses.setProxy({ mode: 'direct' }));
    win = new BrowserWindow({
      show: false, width: 800, height: 600, backgroundColor: '#ffffff',
      webPreferences: {
        session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false,
        nodeIntegrationInWorker: false, webviewTag: false, plugins: false,
        webSecurity: true, allowRunningInsecureContent: false, navigateOnDragDrop: false,
        backgroundThrottling: false, offscreen: true, devTools: false
      }
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    for (const event of ['will-navigate', 'will-frame-navigate', 'will-redirect', 'will-attach-webview']) {
      win.webContents.on(event, e => e.preventDefault());
    }
    win.webContents.on('render-process-gone', () => stop(problem('DOCUMENT_RENDER')));
    await bounded(win.loadURL(entry));
    const config = { page, maxPages: MAX_PAGES, maxEdge: MAX_EDGE, maxPixels: MAX_PIXELS, maxBase64: MAX_BASE64, chunk: CHUNK };
    const result = await bounded(win.webContents.executeJavaScript('window.documentPage.render(' + JSON.stringify(config) + ')'));
    if (result?.error) {
      if (result.error === 'DOCUMENT_PAGE_RANGE' && Number.isSafeInteger(result.pages) && result.pages > 0 && result.pages <= MAX_PAGES) {
        throw problem('DOCUMENT_PAGE', 'La page ' + page + ' est hors limites : ce PDF contient ' + result.pages + ' page(s).');
      }
      throw problem(Object.hasOwn(messages, result.error) ? result.error : 'DOCUMENT_RENDER');
    }
    if (!result || !Number.isSafeInteger(result.pages) || result.pages < page || result.pages > MAX_PAGES ||
        !Number.isSafeInteger(result.width) || !Number.isSafeInteger(result.height) ||
        result.width < 1 || result.height < 1 || Math.max(result.width, result.height) > MAX_EDGE || result.width * result.height > MAX_PIXELS ||
        !Number.isSafeInteger(result.length) || result.length < 32 || result.length > MAX_BASE64 || result.length % 4) {
      throw problem('DOCUMENT_RENDER');
    }
    const chunks = [];
    for (let offset = 0; offset < result.length; offset += CHUNK) {
      const chunk = await bounded(win.webContents.executeJavaScript('window.documentPage.chunk(' + offset + ')'));
      if (typeof chunk !== 'string' || chunk.length !== Math.min(CHUNK, result.length - offset) || !/^[A-Za-z0-9+/]+={0,2}$/.test(chunk)) {
        throw problem('DOCUMENT_RENDER');
      }
      chunks.push(Buffer.from(chunk, 'base64'));
    }
    const png = Buffer.concat(chunks);
    if (png.length > MAX_PNG || png.length < 33 || !png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
        png.toString('ascii', 12, 16) !== 'IHDR' || png.readUInt32BE(16) !== result.width || png.readUInt32BE(20) !== result.height) {
      throw problem('DOCUMENT_RENDER');
    }
    // No original file is loaded into a browser/PDF viewer, and no document
    // JavaScript, actions, links, forms or attachments are ever executed.
    await cleanup();
    check();
    stage = path.join(path.dirname(output), '.document-page-' + crypto.randomUUID() + '.tmp');
    const handle = await fsp.open(stage, 'wx', 0o600);
    stageOwned = true;
    try { check(); await handle.writeFile(png, { signal: controller.signal }); }
    finally { await handle.close(); }
    check();
    // Exclusive atomic publication on the same filesystem. Unlike rename(), a
    // concurrent writer cannot be overwritten between the check and commit.
    fs.linkSync(stage, output);
    try { fs.unlinkSync(stage); stageOwned = false; } catch { /* Retry in finally. */ }
    return { file: output, page, pages: result.pages, width: result.width, height: result.height };
  } catch (e) {
    if (failure) throw failure;
    if (e.code?.startsWith('DOCUMENT_')) throw e;
    if (e.code === 'EEXIST') throw problem('DOCUMENT_OUTPUT', 'Le fichier de sortie existe déjà ; il est conservé.');
    if (['EACCES', 'EPERM', 'ENOENT', 'ENOSPC', 'EROFS', 'EXDEV', 'EMLINK'].includes(e.code)) throw problem('DOCUMENT_OUTPUT');
    throw Object.assign(problem('DOCUMENT_RENDER'), { cause: e });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    await cleanup();
    if (stageOwned) { try { await fsp.unlink(stage); } catch { /* Preserve any successful output. */ } }
  }
}

module.exports = { renderDocumentPage };
