'use strict';

// Execute the actual services, main IPC handlers, validation and timing in a VM.
// Every filesystem write is in memory. Electron, encoders, imports, assistants,
// sockets and native dialogs are controlled doubles. No accounts or subprocesses.
// Regressions are ordinary failing assertions, never skipped/todo or text checks.
const {test, before} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const {EventEmitter, once} = require('node:events');
const {Readable} = require('node:stream');
const base = path.resolve(__dirname, '..');
const sources = Object.fromEntries(['main.cjs', 'projects.cjs', 'studio-services.cjs', 'core.cjs', 'timing.cjs', 'delivery.cjs', 'production.cjs', 'updates.cjs', 'storyboard.cjs', 'install-progress.cjs'].map(name => [name, fs.readFileSync(path.join(base, name), 'utf8')]));
const VIDEO = 'a'.repeat(64), IMAGE = 'b'.repeat(64), IMPORTED = 'c'.repeat(64), OTHER = 'd'.repeat(64);
const FILM = '11111111-1111-4111-8111-111111111111';
const clone = value => structuredClone(value);
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return {promise, resolve, reject};
}
async function until(predicate) {
  for (let i = 0; i < 50; i++) { if (predicate()) return; await tick(); }
  throw Error('Controlled asynchronous barrier was not reached');
}
function capture(promise) { return promise.then(value => ({value}), error => ({error})); }
function observe(promise) {
  const state = {settled: false};
  state.promise = capture(promise).then(result => {Object.assign(state, result, {settled: true}); return result;});
  return state;
}

function memoryFs() {
  const files = new Map(), dirs = new Set(), operations = [];
  const key = name => path.resolve(String(name));
  const error = (code, name) => Object.assign(Error(`${code}: ${name}`), {code});
  const api = {
    files, dirs, operations,
    mkdirSync(name) {
      let dir = key(name);
      while (!dirs.has(dir)) { dirs.add(dir); const parent = path.dirname(dir); if (parent === dir) break; dir = parent; }
    },
    existsSync: name => files.has(key(name)) || dirs.has(key(name)),
    writeFileSync(name, data) {
      name = key(name); if (!dirs.has(path.dirname(name))) throw error('ENOENT', name);
      if (dirs.has(name)) throw error('EISDIR', name);
      operations.push(['write', name]); files.set(name, Buffer.isBuffer(data) ? Buffer.from(data) : Buffer.from(String(data)));
    },
    readFileSync(name, encoding) {
      name = key(name); if (!files.has(name)) throw error('ENOENT', name);
      const b = Buffer.from(files.get(name)); return encoding ? b.toString(typeof encoding === 'string' ? encoding : encoding.encoding) : b;
    },
    unlinkSync(name) { name = key(name); if (!files.delete(name)) throw error('ENOENT', name); operations.push(['unlink', name]); },
    renameSync(from, to) {
      from = key(from); to = key(to); if (!files.has(from)) throw error('ENOENT', from);
      if (dirs.has(to)) throw error('EISDIR', to);
      files.set(to, files.get(from)); files.delete(from); operations.push(['rename', from, to]);
    },
    copyFileSync(from, to) { api.writeFileSync(to, api.readFileSync(from)); },
    statSync(name) {
      name = key(name); if (!api.existsSync(name)) throw error('ENOENT', name);
      return {size: files.get(name)?.length || 0, isFile: () => files.has(name), isDirectory: () => dirs.has(name), isSymbolicLink: () => false};
    },
    lstatSync(name) { return api.statSync(name); },
    realpathSync: Object.assign(name => key(name), {native: name => key(name)}),
    readdirSync(name) {
      name = key(name); if (!dirs.has(name)) throw error('ENOENT', name);
      return [...new Set([...files.keys(), ...dirs].filter(f => f !== name && path.dirname(f) === name).map(f => path.basename(f)))];
    }
  };
  api.promises = Object.fromEntries(['mkdir', 'readFile', 'writeFile', 'unlink', 'rename', 'copyFile', 'stat', 'lstat', 'readdir'].map(name => [name, async (...args) => api[name + 'Sync'](...args)]));
  api.promises.mkdtemp = async prefix => { const dir = prefix + crypto.randomUUID(); api.mkdirSync(dir); return dir; };
  api.promises.link = async (from, to) => { if (api.existsSync(to)) throw error('EEXIST', to); api.copyFileSync(from, to); };
  api.promises.rm = async name => {
    name = key(name);
    for (const f of [...files.keys()]) if (f === name || f.startsWith(name + path.sep)) files.delete(f);
    for (const d of [...dirs]) if (d === name || d.startsWith(name + path.sep)) dirs.delete(d);
  };
  return api;
}

async function harness({realDelivery = false, failRenderLoad = false, holdRender = false,
  holdFrame = false, blockFFWrite = false, holdFFClose = false, stallFFKill = false,
  failFFSpawn = false, manualTimers = false, fixedNow = null, mockTools = false, realUpdates = false} = {}) {
  const disk = memoryFs(), root = path.resolve('C:/motion-qa-virtual/studio');
  const h = {disk, root, events: [], qualityCalls: [], deliveryCalls: [], processCalls: [], videoCalls: [], spawnCalls: [], opened: [], revealed: [], dialogs: [], renders: [], assistantCalls: [], renderGate: deferred(), frameGate: deferred(), children: [], windows: []};
  const timers = new Map(); let now = 0, timerId = 0;
  const clockSet = manualTimers ? (fn, ms = 0) => {const handle = {id: ++timerId, unref() {return this;}}; timers.set(handle, {fn, at: now + ms}); return handle;} : setTimeout;
  const clockClear = manualTimers ? handle => timers.delete(handle) : clearTimeout;
  h.advance = async ms => {
    assert.ok(manualTimers); const target = now + ms; let calls = 0;
    for (;;) {
      const next = [...timers].filter(([, value]) => value.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      assert.ok(++calls < 1000, 'Unbounded timer loop'); now = next[1].at; timers.delete(next[0]); next[1].fn(); await tick();
    }
    now = target; await tick();
  };
  const seed = (name, data) => { disk.mkdirSync(path.dirname(name)); disk.writeFileSync(name, data); return name; };
  h.seed = seed;
  h.archiveCalls = []; h.toolChildren = []; h.messageBoxes = [];
  h.engine = new EventEmitter(); h.engine.calls = [];
  h.engine.checkForUpdates = async () => {h.engine.calls.push(['check']); return {updateInfo: {version: '0.7.1'}};};
  h.engine.downloadUpdate = async token => {h.engine.calls.push(['download', token]); return h.downloadGate ? h.downloadGate.promise : ['C:/motion-qa-virtual/verified-setup.exe'];};
  h.engine.quitAndInstall = (...args) => {h.engine.calls.push(['install', ...args]); if (h.installThrow) throw h.installThrow; h.onHandoff?.();};
  h.lastFile = seed(path.join(root, 'exports', 'last.mp4'), 'LAST EXPORT');
  const preview = id => path.join(root, 'media', id, id === IMAGE ? 'image.png' : 'video.mp4');
  for (const id of [VIDEO, IMAGE, IMPORTED, OTHER]) seed(preview(id), 'MEDIA ' + id);
  const assets = new Map([VIDEO, IMAGE, IMPORTED, OTHER].map(id => [id, {id, name: id === IMAGE ? 'Image' : 'Video', kind: id === IMAGE ? 'image' : 'video', duration: id === IMAGE ? 0 : 2, width: 160, height: 90, fps: 24, audio: null}]));
  class MediaStore {
    constructor(_root, notify) { this.root = path.join(root, 'media'); this.notify = notify; this.job = null; this.imports = []; this.cancelCount = 0; h.store = this; }
    get(id) { if (!assets.has(id)) throw Error('Média inconnu'); return assets.get(id); }
    list() { return [...assets.values()]; }
    public(asset) { return clone(asset); }
    file(id, kind = 'preview') { this.get(id); if (!['preview', 'original', 'audio'].includes(kind)) throw Error('Type média inconnu'); return preview(id); }
    import(paths) {
      if (this.job?.state === 'running') throw Error('Un import est déjà en cours');
      if (this.throwImport) throw this.throwImport;
      const job = this.job = {id: crypto.randomUUID(), state: 'running', completed: [], errors: []};
      const gate = deferred(); this.imports.push({paths: [...paths], job, gate});
      this.promise = gate.promise.then(result => { Object.assign(job, result); this.notify({type: 'media-import', job}); return job; });
      this.notify({type: 'media-import', job}); return job;
    }
    cancel() { this.cancelCount++; if (this.job?.state === 'running') this.job.aborted = true; }
    async complete({state, completed = [IMPORTED], errors = []} = {}) {
      const entry = this.imports.at(-1);
      entry.gate.resolve({state: state || (entry.job.aborted ? 'cancelled' : 'done'), completed, errors});
      await this.promise;
    }
  }
  class Production {
    constructor() {
      this.job = null; this.cancelCount = 0; this.creates = [];
      const folder = path.join(root, 'productions', FILM), output = seed(path.join(folder, 'film.mp4'), 'FILM');
      this.films = new Map([[FILM, {id: FILM, name: 'Film', state: 'rendered', folder, output, timing: {duration: 2, loop: true}, score: [], qualityFolder: 'quality-1'}]]);
      h.production = this;
    }
    get(id) { if (!this.films.has(id)) throw Error('Film inconnu'); return this.films.get(id); }
    source(id) { return {...this.get(id), html: '<html><script>window.renderAt=t=>{};</script></html>'}; }
    list() { return [...this.films.values()]; }
    contract(project, settings) { return {revision: project.revision, settings}; }
    create(data, project) { this.creates.push({data, project: clone(project)}); return this.get(FILM); }
    render(id) {
      this.get(id); if (this.job?.state === 'running') throw Error('Un film est déjà en cours');
      const job = this.job = {state: 'running', productionId: id}; this.gate = deferred(); h.renders.push(id);
      this.promise = this.gate.promise.then(result => { Object.assign(job, result); return job; }); return job;
    }
    cancel() { this.cancelCount++; this.gate?.resolve({state: 'cancelled'}); }
  }
  class AssistantJob {
    constructor() { this.job = null; h.assistant = this; }
    run(...args) { h.assistantCalls.push(args); return this.job = {state: 'running'}; }
    cancel() { this.job = {state: 'cancelled'}; }
  }
  // Implements only the wrapper's callback contract. Main owns the project and
  // operation guards supplied through those callbacks; no installer is loaded.
  class Updater extends EventEmitter {
    constructor(...args) {
      super(); this.args = args; this.options = args[0] || {}; this.calls = []; this.isInstalling = false;
      this.value = {state: 'ready', version: '0.7.1', currentVersion: '0.7.0'}; h.updater = this;
    }
    status() {return clone(this.value);}
    set(patch) {Object.assign(this.value, patch); this.options.notify?.(this.status()); return this.status();}
    start() {this.calls.push({method: 'start'});}
    stop() {this.calls.push({method: 'stop'});}
    async check(...args) {this.calls.push({method: 'check', args}); return this.status();}
    async download(...args) {this.calls.push({method: 'download', args}); return this.status();}
    cancel(...args) {this.calls.push({method: 'cancel', args}); return this.status();}
    async install(...args) {
      this.calls.push({method: 'install', args});
      if (this.isInstalling || this.options.busy?.()) throw Error('Attendez la fin des opérations avant de mettre à jour.');
      this.isInstalling = true;
      try {this.options.beforeInstall?.(); this.set({state: 'installing'}); return this.installGate ? await this.installGate.promise : this.status();}
      catch (error) {this.isInstalling = false; this.options.installFailed?.(); throw error;}
    }
  }
  class Catalog {
    constructor() {this.root = path.join(root, 'skills'); h.catalog = this; this.addCalls = [];}
    list() {return [];}
    async add(folder) {const gate = deferred(); this.addCalls.push({folder, gate}); return gate.promise;}
  }
  const quality = {analyze: async (input, output, options) => {
    const gate = deferred(); h.qualityCalls.push({input, output, options, gate});
    return gate.promise;
  }};
  const delivery = Object.fromEntries(['finishVideo', 'exportGif'].map(method => [method, async (input, output, options) => {
    const gate = deferred(); h.deliveryCalls.push({method, input, output, options, gate});
    return gate.promise;
  }]));
  const toolActions = {processMedia: async (kind, input, output, options) => {
    const gate = deferred(); h.processCalls.push({kind, input, output, options, gate}); await gate.promise; seed(output, 'PROCESSED');
  }};
  const archives = Object.fromEntries(['pack', 'unpack'].map(method => [method, async (...args) => {
    const gate = deferred(); h.archiveCalls.push({method, args, gate}); return gate.promise;
  }]));
  function spawn(binary, args, options) {
    if (mockTools && binary === 'powershell.exe') {
      const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
      child.pid = 7000 + h.toolChildren.length; child.kill = () => true;
      h.toolChildren.push(child); h.spawnCalls.push({binary, args: [...args], options}); return child;
    }
    if (binary !== 'QA_FFMPEG') throw Error('QA blocked real process: ' + binary);
    h.spawnCalls.push({binary, args: [...args], options});
    const child = new EventEmitter(); child.stderr = new EventEmitter(); child.stdout = new EventEmitter(); child.stdin = new EventEmitter();
    child.pid = failFFSpawn ? undefined : 5000 + h.children.length;
    child.exitCode = null; child.kills = []; child.writes = 0; child.ended = false;
    child.once('close', code => {child.exitCode = code;});
    child.stdin.write = () => {if (failFFSpawn) return false; child.writes++; seed(args.at(-1), 'PARTIAL FRAME'); return !blockFFWrite;};
    child.stdin.end = () => { child.ended = true; seed(args.at(-1), 'ENCODED'); if (!holdFFClose) queueMicrotask(() => child.emit('close', 0)); };
    child.kill = signal => { child.kills.push(signal || 'SIGTERM'); if (!stallFFKill) queueMicrotask(() => child.emit('close', 1)); return true; };
    child.stdin.destroyCalls = 0;
    child.stdin.destroy = () => {child.stdin.destroyCalls++; child.stdin.destroyed = true;};
    h.children.push(child);
    if (failFFSpawn) queueMicrotask(() => child.emit('error', Object.assign(Error('Encoder spawn ENOENT'), {code: 'ENOENT'})));
    return child;
  }
  const handlers = new Map();
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.destroyed = false;
      this.webContents = new EventEmitter();
      Object.assign(this.webContents, {isDestroyed:()=>this.destroyed, isCrashed:()=>false, send: (_name, value) => h.events.push(clone(value)), setWindowOpenHandler() {}, executeJavaScript: async code => {
        if (holdFrame && code.includes('exportPlayer.render(')) {h.frameEntered = true; await h.frameGate.promise;}
        return Buffer.from('FRAME').toString('base64');
      }});
      h.windows.push(this);
      if (!h.window) h.window = this;
    }
    async loadFile(file) {
      if (path.basename(file) !== 'render.html') return;
      if (failRenderLoad) throw Error('Simulated renderer load failure');
      if (holdRender) await h.renderGate.promise;
    }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
    show() {} focus() {}
    close() {
      this.closeCalls = (this.closeCalls || 0) + 1;
      const event = {defaultPrevented: false, preventDefault() {this.defaultPrevented = true;}};
      this.emit('close', event); if (!event.defaultPrevented) this.destroyed = true; return event;
    }
  }
  const app = new EventEmitter();
  h.app = app;
  Object.assign(app, {isPackaged: realUpdates, getVersion: () => '0.7.0', setName() {}, setAppUserModelId() {}, setPath() {}, getPath: name => name === 'userData' ? root : path.join(root, 'appdata'), requestSingleInstanceLock: () => true, quit() {
    h.quitCalls = (h.quitCalls || 0) + 1;
    const event = {defaultPrevented: false, preventDefault() {this.defaultPrevented = true;}};
    app.emit('before-quit', event); h.quitPrevented = event.defaultPrevented;
    if (!event.defaultPrevented) app.emit('will-quit', event);
  }, whenReady: () => ({then(fn) { h.ready = Promise.resolve().then(fn); return h.ready; }})});
  const showDialog = async (kind, options) => {h.dialogs.push({...options, kind}); return h.dialogGate ? h.dialogGate.promise : h.nextDialog || {canceled: true};};
  const electron = {
    app, BrowserWindow, autoUpdater: h.electronAutoUpdater = new EventEmitter(),
    ipcMain: {handle: (name, fn) => handlers.set(name, fn)},
    dialog: {showSaveDialog: (_win, options) => showDialog('save', options), showOpenDialog: (_win, options) => showDialog('open', options), showMessageBox: async (_win, options) => {h.messageBoxes.push(options); return {response: 0};}},
    shell: {openPath: async file => { h.opened.push(file); return ''; }, showItemInFolder: file => h.revealed.push(file)},
    session: {defaultSession: {setPermissionRequestHandler() {}}}, protocol: {registerSchemesAsPrivileged() {}, handle() {}}
  };
  const http = {createServer: handler => {
    const server = new EventEmitter(); h.httpHandler = handler;
    Object.assign(server, {listen: (_port, _host, fn) => queueMicrotask(fn), address: () => ({port: 12345}), close() {}}); return server;
  }};
  const modules = new Map();
  const known = {
    'node:fs': disk, 'node:path': path, 'node:crypto': crypto,
    'node:string_decoder': require('node:string_decoder'), 'node:events': {EventEmitter, once}, 'node:stream': {Readable}, 'node:http': http,
    'node:child_process': {spawn}, electron,
    './media.cjs': {MediaStore, FF: () => 'QA_FFMPEG', extensions: ['mp4', 'png'], probe: async () => { throw Error('Unexpected real delivery probe'); }, run: async () => { throw Error('Unexpected encoder run'); }},
    './documents.cjs': {Documents:class {constructor(){this.assets=new Map();h.documents=this;}list(){return [...this.assets.values()];}get(id){if(!this.assets.has(id))throw Error('Missing document '+id);return this.assets.get(id);}context(){return []}}},
    './document-visuals.cjs': {renderDocumentPage:options=>h.renderDocumentPage(options)},
    './intake.cjs': {Intake:class {constructor(root,store){this.store=store;h.intake=this;}get job(){return this.store.job;}snapshot(){return this.job;}import(paths){return this.store.import(paths);}cancel(){this.store.cancel();}}},
    './recommendations.cjs': {recommend:({project,hardware})=>require('../hardware.cjs').route(require('../core.cjs').plan(project.brief),project.brief,hardware)},
    './assistant-accounts.cjs': {Accounts:class {}},
    './local-assistant.cjs': {},
    './connections.cjs': {Connections:class {constructor(){this.settings={selected:'claude'};h.connections=this;}busy(){return false;}async ready(provider){return {provider};}async close(){}async status(){return {};}emit(){}}},
    './production.cjs': {Production}, './assistant.cjs': {AssistantJob}, './catalog.cjs': {Catalog},
    './updates.cjs': {Updater, Updates: Updater, createElectronUpdater: (...args) => {h.updaterFactoryArgs = args; return new EventEmitter();}},
    './archive.cjs': archives, './audio-render.cjs': {mix: async (_input, output) => seed(output, 'MIXED')},
    './hardware.cjs': {...require('../hardware.cjs'),Hardware:class {constructor(){this.mode='auto';h.hardware=this;}peek(){return this.report;}rebuild(){return this.report=require('../hardware.cjs').normalize({}, {platform:'win32',arch:'x64'}, {},[],this.mode);}async scan(){return this.rebuild();}setMode(mode){if(!['auto','cpu'].includes(mode))throw Error('Mode invalide');this.mode=mode;return this.rebuild();}}},
    './creative.cjs': require('../creative.cjs'), './quality.cjs': quality, './tool-actions.cjs': toolActions,
    './video-process.cjs': {upscaleVideo: async (input, output, options) => {
      const gate = deferred(); h.videoCalls.push({input, output, options, gate}); await gate.promise;
      if (options.signal.aborted) throw Error('Agrandissement vidéo annulé');
      seed(output, 'UPSCALED VIDEO'); return {output, scale: 2};
    }},
    './toolbox.cjs': {list: () => [], doctor: () => ({})}
  };
  if (!realDelivery) known['./delivery.cjs'] = delivery;
  function load(name) {
    if (name === 'builder-util-runtime') return require(name);
    if (Object.hasOwn(known, name)) return known[name];
    const filename = name.replace(/^\.\//, '');
    if (!Object.hasOwn(sources, filename)) throw Error('QA blocked unexpected import: ' + name);
    if (modules.has(filename)) return modules.get(filename).exports;
    const module = {exports: {}}; modules.set(filename, module);
    const context = {module, exports: module.exports, require: load, __dirname: base, __filename: path.join(base, filename),
      Buffer, structuredClone, AbortController, URL, Response, setTimeout: clockSet, clearTimeout: clockClear, queueMicrotask,
      Date: fixedNow === null ? Date : class extends Date {static now() {return fixedNow;}},
      process: {on(){},env: {MOTION_TEST_HOME: root}, pid: 123, execPath: 'C:/motion-qa-virtual/node.exe', resourcesPath: base}};
    const extra = filename === 'main.cjs' ? '\n;globalThis.qaMain={render,project:()=>project,job:()=>job,studio:()=>studio};' : '';
    vm.runInNewContext(sources[filename] + extra, context, {filename: path.join(base, filename), timeout: 10000});
    if (filename === 'main.cjs') h.main = context.qaMain;
    return module.exports;
  }
  const core = load('./core.cjs'); h.core = core;
  if (realUpdates) {
    delete known['./updates.cjs'];
    const actual = load('./updates.cjs');
    known['./updates.cjs'] = {...actual, createElectronUpdater: () => h.engine, Updates: class extends actual.Updates {
      constructor(options) {super(options); h.updater = this;}
    }};
  }
  const p = core.initial(); p.brief = 'Une invitation animée.'; p.revision = 7; p.fps = 24; p.scenes[0].duration = 1 / 24; p.production = {seconds: 2, loop: true}; p.media = [IMAGE];
  seed(path.join(root, 'project.json'), JSON.stringify(p));
  h.setLast = (value = {}) => seed(path.join(root, 'last-export.json'), JSON.stringify({state: 'done', output: h.lastFile, revision: 7, ...value}));
  h.setLast();
  load('./main.cjs'); await h.ready;
  h.services = h.main.studio();
  h.ipc = (name, data = {}, sender = h.window.webContents) => handlers.get('studio')({sender}, name, data);
  h.readyUpdate = async () => {await h.ipc('update-check'); await h.ipc('update-download'); assert.equal((await h.ipc('update-status')).state, 'ready');};
  h.http = async (name, data = {}, headers = {}) => {
    const cfg = JSON.parse(disk.readFileSync(path.join(root, 'bridge.json')));
    const request = Readable.from([Buffer.from(JSON.stringify({name, data}))]);
    Object.assign(request, {method: 'POST', url: '/call', headers: {authorization: 'Bearer ' + cfg.token, ...headers}});
    let status = 200, body;
    await h.httpHandler(request, {setHeader() {}, writeHead(code) {status = code;}, end(text) {body = JSON.parse(text);}});
    return {status, ...body};
  };
  h.project = () => clone(h.main.project());
  h.edit = async (name = 'Concurrent user edit') => { const p = h.project(); p.name = name; return h.ipc('save', {project: p, revision: p.revision}); };
  h.completeQuality = async (report = {status: 'review', checks: {}}) => { h.qualityCalls.at(-1).gate.resolve(report); return h.services.promise; };
  h.completeDelivery = async () => { const call = h.deliveryCalls.at(-1); call.gate.resolve({output: call.output}); return h.services.promise; };
  h.useRealProductionReader = () => {
    // Exercise manifest validation itself as well as main's path handling.
    // No production render is started and no real BrowserWindow is available.
    const module = {exports: {}};
    vm.runInNewContext(sources['production.cjs'], {module, exports: module.exports, require: load, Buffer, structuredClone, AbortController, setTimeout, clearTimeout, __dirname: base}, {filename: path.join(base, 'production.cjs'), timeout: 2000});
    const reader = new module.exports.Production(root, h.store);
    for (const film of h.production.films.values()) seed(path.join(film.folder, 'manifest.json'), JSON.stringify(film));
    h.production.get = id => reader.get(id);
  };
  return h;
}

before(t => {
  for (const name of ['studio-services.cjs', 'main.cjs', 'updates.cjs']) t.diagnostic(`${name} SHA256 ${crypto.createHash('sha256').update(sources[name]).digest('hex')}`);
});

test('work semaphore rejects concurrent work and permits the next job after completion', async () => {
  const h = await harness(); await h.ipc('quality-run', {mediaId: VIDEO});
  await assert.rejects(h.ipc('delivery', {mediaId: VIDEO}), /cours/);
  await assert.rejects(h.ipc('production-render', {id: FILM}), /cours/);
  assert.equal(h.deliveryCalls.length, 0); assert.equal(h.renders.length, 0);
  await h.completeQuality(); await h.ipc('delivery', {mediaId: VIDEO}); await h.completeDelivery();
  assert.equal(h.services.job.state, 'done');
});

test('production rendering blocks quality and delivery, and cancellation releases it', async () => {
  const h = await harness(); await h.ipc('production-render', {id: FILM});
  await assert.rejects(h.ipc('quality-run', {mediaId: VIDEO}), /cours/);
  await assert.rejects(h.ipc('delivery', {mediaId: VIDEO}), /cours/);
  await h.ipc('production-cancel'); await h.production.promise;
  await h.ipc('quality-run', {mediaId: VIDEO}); await h.completeQuality();
});

test('main renderer rejects an active service work job', async () => {
  const h = await harness(); await h.ipc('quality-run', {mediaId: VIDEO});
  try { await assert.rejects(h.ipc('render'), /cours/); assert.equal(h.spawnCalls.length, 0); }
  finally { await h.completeQuality(); }
});

test('service production render also rejects an active main timeline render', async () => {
  const h = await harness({holdRender: true}); const render = h.main.render(path.join(h.root, 'exports', 'busy.mp4'));
  try { await assert.rejects(h.ipc('production-render', {id: FILM}), /cours/); }
  finally { h.renderGate.resolve(); await render; h.production.cancel(); await h.production.promise; }
});

test('MCP delivery also rejects an active main timeline render', async () => {
  const h = await harness({holdRender: true}); const output = path.join(h.root, 'exports', 'same.mp4');
  const render = h.main.render(output);
  try {
    await assert.rejects(h.ipc('delivery', {mediaId: VIDEO}), /cours/);
    assert.equal(h.deliveryCalls.length, 0);
  } finally { if (h.deliveryCalls.length) await h.completeDelivery(); h.renderGate.resolve(); await render; }
});

test('importFilm checks the initial revision before importing and preserves its source', async () => {
  const h = await harness(); await assert.rejects(h.ipc('production-import', {id: FILM, revision: 6}), /changé/);
  assert.equal(h.store.imports.length, 0); assert.equal(h.project().revision, 7);
  assert.equal(h.disk.existsSync(h.production.get(FILM).output), true);
});

test('importFilm rechecks revision after an in-flight import and never overwrites a UI save', async () => {
  const h = await harness(), importing = capture(h.ipc('production-import', {id: FILM, revision: 7}));
  assert.equal(h.services.suppressImport, true); await h.edit(); await h.store.complete();
  const result = await importing; assert.match(result.error?.message || '', /changé/);
  assert.equal(h.project().revision, 8); assert.equal(h.project().name, 'Concurrent user edit');
  assert.equal(h.project().scenes.length, 1); assert.equal(h.services.suppressImport, false);
});

test('successful importFilm adds exactly the owned asset and saves its source at the next revision', async () => {
  const h = await harness(), importing = h.ipc('production-import', {id: FILM, revision: 7});
  await h.store.complete(); const saved = await importing;
  assert.equal(saved.revision, 8); assert.equal(saved.scenes.length, 2);
  assert.equal(saved.scenes[1].sourceId, IMPORTED); assert.equal(saved.productionSource, FILM);
  assert.equal(saved.productionDocument.settings.seconds, 2); assert.ok(saved.productionDocument.html.includes('renderAt'));
  assert.equal(h.services.suppressImport, false);
});

test('second importFilm cannot unset suppression owned by a pending first import', async () => {
  const h = await harness(), first = h.ipc('production-import', {id: FILM, revision: 7});
  try {
    await assert.rejects(h.ipc('production-import', {id: FILM, revision: 7}), /import.*cours/i);
    assert.equal(h.services.suppressImport, true); assert.equal(h.store.imports.length, 1);
  } finally { await h.store.complete(); await first; }
  assert.equal(h.services.suppressImport, false);
});

test('importFilm consumes its own completed job if the store advances before its continuation', async () => {
  const h = await harness(), importing = h.ipc('production-import', {id: FILM, revision: 7});
  const entry = h.store.imports[0]; Object.assign(entry.job, {state: 'done', completed: [IMPORTED]});
  h.store.job = {id: 'another-import', state: 'done', completed: [OTHER]};
  entry.gate.resolve({state: 'done', completed: [IMPORTED]});
  const p = await importing; assert.equal(p.scenes.at(-1).sourceId, IMPORTED); assert.equal(p.media.includes(OTHER), false);
});

test('importFilm pre-abort does no import; abort during import cancels owned work and prevents commit', async () => {
  const h = await harness(), pre = new AbortController(); pre.abort();
  await assert.rejects(h.services.importFilm(FILM, 7, pre.signal), /annul/); assert.equal(h.store.imports.length, 0);
  const controller = new AbortController(), importing = capture(h.services.importFilm(FILM, 7, controller.signal));
  controller.abort(); assert.equal(h.store.cancelCount, 1); await h.store.complete();
  assert.ok((await importing).error); assert.equal(h.project().revision, 7); assert.equal(h.services.suppressImport, false);
  assert.equal(h.disk.existsSync(h.production.get(FILM).output), true);
});

test('importFilm cancellation never cancels another import that replaced the shared store job', async () => {
  const h = await harness(), controller = new AbortController();
  const importing = capture(h.services.importFilm(FILM, 7, controller.signal)), entry = h.store.imports[0];
  h.store.job = {id: 'other-owner', state: 'running', completed: []}; controller.abort();
  assert.equal(h.store.cancelCount, 0);
  entry.gate.resolve({state: 'done', completed: [IMPORTED]}); assert.ok((await importing).error);
  assert.equal(h.project().revision, 7);
});

test('assistant artifact cancellation during rendering prevents media import and project mutation', async () => {
  const h = await harness(), controller = new AbortController(), p = h.project();
  const options = h.services.assistantOptions({mode: 'html'}, p);
  const running = capture(options.onArtifact({html: '<html>renderAt</html>'}, p, controller.signal));
  assert.equal(h.production.job.state, 'running'); controller.abort();
  assert.ok((await running).error); assert.equal(h.store.imports.length, 0); assert.equal(h.project().revision, 7);
});

test('work cancelled at the completion boundary cannot be reported done', async () => {
  const h = await harness(), gate = deferred();
  h.services.start('boundary', async () => { await gate.promise; return {output: 'completed just before cancellation'}; });
  await h.ipc('work-cancel'); gate.resolve(); await h.services.promise;
  assert.equal(h.services.job.state, 'cancelled');
  assert.equal(h.events.filter(e => e.type === 'work').at(-1).job.state, 'cancelled');
});

test('process-media cancellation during import cancels only its import and never commits', async () => {
  const h = await harness(); await h.ipc('process-media', {id: IMAGE, kind: 'upscale', revision: 7});
  h.processCalls[0].gate.resolve(); await until(() => h.store.imports.length === 1);
  await h.ipc('work-cancel'); await h.store.complete(); await h.services.promise;
  assert.equal(h.store.cancelCount, 1); assert.equal(h.services.job.state, 'cancelled');
  assert.equal(h.project().revision, 7); assert.equal(h.services.suppressImport, false);
});

test('process-media protects concurrent UI edits after conversion and import', async () => {
  const h = await harness(); await h.ipc('process-media', {id: IMAGE, kind: 'upscale', revision: 7});
  h.processCalls[0].gate.resolve(); await until(() => h.store.imports.length === 1);
  await h.edit(); await h.store.complete(); await h.services.promise;
  assert.equal(h.services.job.state, 'error'); assert.equal(h.project().name, 'Concurrent user edit');
  assert.equal(h.project().revision, 8); assert.equal(h.project().media.includes(IMPORTED), false); assert.equal(h.services.suppressImport, false);
});

test('process-media restores import notifications if import throws synchronously', async () => {
  const h = await harness(); h.store.throwImport = Error('Simulated import startup failure');
  await h.ipc('process-media', {id: IMAGE, kind: 'upscale', revision: 7});
  h.processCalls[0].gate.resolve(); await h.services.promise;
  assert.equal(h.services.job.state, 'error'); assert.equal(h.project().revision, 7);
  h.store.throwImport = null;
  const manual = await h.ipc('media-import', {paths: [h.store.file(VIDEO)]}); await h.store.complete();
  assert.ok(h.events.some(e => e.type === 'media-import' && e.job.id === manual.id), 'A failed processed import muted the subsequent manual import notifications');
  assert.equal(h.services.suppressImport, false);
});

for (const selection of ['production', 'media', 'last-export']) test('quality selection uses the explicit ' + selection + ' source and forwards fixed-shot options', async () => {
  const h = await harness(), expectedStill = [{start: 0, end: 0.5}];
  const data = selection === 'production' ? {productionId: FILM} : selection === 'media' ? {mediaId: VIDEO} : {};
  await h.ipc('quality-run', {...data, loop: true, expectedStill});
  const call = h.qualityCalls[0], expected = selection === 'production' ? h.production.get(FILM).output : selection === 'media' ? h.store.file(VIDEO) : h.lastFile;
  assert.equal(call.input, expected); assert.equal(call.options.loop, true); assert.deepEqual(clone(call.options.expectedStill), expectedStill);
  assert.ok(call.options.signal instanceof AbortSignal); assert.equal(path.dirname(call.output), path.join(h.root, 'checks'));
  const report = {status: 'review', checks: {visualReview: {status: 'not_measured'}}}; await h.completeQuality(report);
  const saved = await h.ipc('quality-report'); assert.deepEqual(clone(saved.report), report);
  assert.deepEqual(JSON.parse(h.disk.readFileSync(path.join(h.root, 'last-quality.json'))).report, report);
});

test('invalid explicit quality selection never falls back to a different completed export', async () => {
  const h = await harness(); await assert.rejects(h.ipc('quality-run', {productionId: 'missing'}), /inconnu/);
  assert.equal(h.qualityCalls.length, 0);
  h.production.get(FILM).state = 'source'; await assert.rejects(h.ipc('quality-run', {productionId: FILM}), /rendu/);
  assert.equal(h.qualityCalls.length, 0);
});

test('quality structured progress is converted from a 0..1 fraction to the UI 0..100 scale', async () => {
  const h = await harness(); await h.ipc('quality-run', {mediaId: VIDEO});
  try {
    h.qualityCalls[0].options.onProgress({stage: 'motion', progress: 0.55});
    assert.ok(Math.abs(h.services.job.progress - 55) < 1e-9, `UI progress should be 55%, got ${h.services.job.progress}`);
    assert.ok(Math.abs(h.events.filter(e => e.type === 'work').at(-1).job.progress - 55) < 1e-9);
  } finally { await h.completeQuality(); }
});

test('MCP quality/delivery reject a stale last export instead of using an older montage', async () => {
  const h = await harness(); await h.edit();
  for (const name of ['quality-run', 'delivery']) {
    const pending = capture(h.ipc(name));
    // Let an accepted buggy request settle without leaving pending work behind.
    await tick();
    if (h.services.job?.state === 'running') {
      if (name === 'quality-run') await h.completeQuality(); else await h.completeDelivery();
    }
    const result = await pending; assert.ok(result.error, `${name} accepted revision 7 while project is revision 8`);
  }
  assert.equal(h.qualityCalls.length, 0); assert.equal(h.deliveryCalls.length, 0);
});

test('explicit media selection remains usable when the last montage export is stale', async () => {
  const h = await harness(); await h.edit(); await h.ipc('delivery', {mediaId: VIDEO, format: 'gif'});
  assert.equal(h.deliveryCalls[0].input, h.store.file(VIDEO)); assert.equal(h.deliveryCalls[0].method, 'exportGif');
  assert.equal(h.deliveryCalls[0].options.fps, 24); await h.completeDelivery();
});

for (const missing of [false, true]) test('IPC export-delivery renders the current project when last export is ' + (missing ? 'missing' : 'stale'), async () => {
  const h = await harness(); if (missing) h.disk.unlinkSync(path.join(h.root, 'last-export.json')); else await h.edit();
  const output = path.resolve('C:/motion-qa-virtual/user/current.gif'); h.nextDialog = {canceled: false, filePath: output};
  const requested = capture(h.ipc('export-delivery', {format: 'gif'}));
  await until(() => h.deliveryCalls.length > 0);
  const call = h.deliveryCalls[0];
  try {
    assert.equal(h.spawnCalls.length, 1, 'Current timeline was not rendered before conversion');
    assert.equal(call.output, output); assert.notEqual(call.input, h.lastFile);
    assert.equal(h.disk.readFileSync(call.input, 'utf8'), 'MIXED');
    assert.equal(JSON.parse(h.disk.readFileSync(path.join(h.root, 'last-export.json'))).revision, h.project().revision);
  } finally { await h.completeDelivery(); await requested; }
});

test('IPC export-delivery reuses a current completed export without rendering again', async () => {
  const h = await harness(), output = path.resolve('C:/motion-qa-virtual/user/fresh.gif'); h.nextDialog = {canceled: false, filePath: output};
  const requested = h.ipc('export-delivery', {format: 'gif'}); await until(() => h.deliveryCalls.length > 0);
  assert.equal(h.spawnCalls.length, 0); assert.equal(h.deliveryCalls[0].input, h.lastFile);
  assert.equal(h.deliveryCalls[0].output, output); await h.completeDelivery(); await requested;
});

test('cancelled output chooser starts no conversion or renderer', async () => {
  const h = await harness(); assert.equal(await h.ipc('export-delivery', {format: 'gif'}), null);
  assert.equal(h.deliveryCalls.length, 0); assert.equal(h.spawnCalls.length, 0);
});

test('MCP data.output cannot redirect automatic delivery outside the export directory', async () => {
  const h = await harness(); const outside = path.resolve('C:/motion-qa-virtual/user/do-not-touch.mp4');
  h.seed(outside, 'USER FILE'); await h.ipc('delivery', {mediaId: VIDEO, output: outside});
  assert.equal(path.dirname(h.deliveryCalls[0].output), path.join(h.root, 'exports'));
  assert.equal(h.disk.readFileSync(outside, 'utf8'), 'USER FILE'); await h.completeDelivery();
});

test('service integration with actual delivery path guards preserves existing output and source', async () => {
  const h = await harness({realDelivery: true});
  for (const output of [h.lastFile, path.resolve('C:/motion-qa-virtual/user/existing.mp4')]) {
    h.seed(output, 'USER ORIGINAL'); h.services.deliver({}, output); await h.services.promise;
    assert.equal(h.services.job.state, 'error'); assert.match(h.services.job.error, /déjà présente/);
    assert.equal(h.disk.readFileSync(output, 'utf8'), 'USER ORIGINAL');
  }
});

test('renderer failure cannot delete pre-existing files with its predictable partial suffixes', async () => {
  const h = await harness({failRenderLoad: true}), output = path.resolve('C:/motion-qa-virtual/user/output.mp4');
  const sentinels = [output + '.video.partial.mp4', output + '.partial.mp4'];
  for (const file of sentinels) h.seed(file, 'PRE-EXISTING USER DATA');
  const result = await h.main.render(output); assert.equal(result.state, 'error'); assert.equal(h.spawnCalls.length, 0);
  for (const file of sentinels) assert.equal(h.disk.existsSync(file), true, `Deleted unrelated file: ${file}`);
});

test('quality-open refuses a production report folder escaping the selected film directory', async () => {
  const h = await harness(), film = h.production.get(FILM), outside = path.resolve(h.root, '..', 'user-report');
  film.qualityFolder = path.relative(film.folder, outside); h.seed(path.join(outside, 'report.html'), 'UNRELATED LOCAL HTML');
  h.useRealProductionReader();
  const result = await capture(h.ipc('quality-open', {id: FILM}));
  assert.equal(h.opened.length, 0, 'Unrelated HTML was sent to the OS shell');
  assert.equal(h.revealed.length, 0); assert.ok(result.error, 'Unsafe report directory must be rejected');
});

test('a project edit during IPC refresh prevents conversion of the now-stale newly rendered movie', async () => {
  const h = await harness({holdRender: true}); await h.edit('Edit before refresh');
  h.nextDialog = {canceled: false, filePath: path.resolve('C:/motion-qa-virtual/user/latest.gif')};
  const requested = capture(h.ipc('export-delivery', {format: 'gif'}));
  await until(() => h.main.job()?.state === 'running'); await h.edit('Edit while rendering'); h.renderGate.resolve();
  const result = await requested;
  assert.ok(result.error); assert.match(result.error.message, /changé|courant|révision/i);
  assert.equal(h.deliveryCalls.length, 0); assert.equal(h.project().name, 'Edit while rendering');
});

test('cancelling an IPC refresh renderer cannot start GIF conversion afterward', async () => {
  const h = await harness({holdRender: true}); await h.edit();
  h.nextDialog = {canceled: false, filePath: path.resolve('C:/motion-qa-virtual/user/cancelled.gif')};
  const requested = capture(h.ipc('export-delivery', {format: 'gif'}));
  await until(() => h.main.job()?.state === 'running'); await h.ipc('cancel'); h.renderGate.resolve();
  assert.ok((await requested).error); assert.equal(h.main.job().state, 'cancelled'); assert.equal(h.deliveryCalls.length, 0);
});

test('process-media cancellation cannot cancel a different store job that replaced its own', async () => {
  const h = await harness(); await h.ipc('process-media', {id: IMAGE, kind: 'upscale', revision: 7});
  h.processCalls[0].gate.resolve(); await until(() => h.store.imports.length === 1);
  const owned = h.store.imports[0]; h.store.job = {id: 'different-owner', state: 'running'};
  await h.ipc('work-cancel'); assert.equal(h.store.cancelCount, 0);
  owned.gate.resolve({state: 'done', completed: [IMPORTED]}); await h.services.promise;
  assert.equal(h.services.job.state, 'cancelled'); assert.equal(h.project().revision, 7);
  assert.equal(h.services.suppressImport, false);
});

test('quality-open selects the intended production report instead of the last global check', async () => {
  const h = await harness(), film = h.production.get(FILM), file = path.join(film.folder, film.qualityFolder, 'report.html');
  h.seed(file, 'SELECTED FILM REPORT'); h.services.report = {folder: path.join(h.root, 'checks', 'other'), report: {}};
  await h.ipc('quality-open', {id: FILM}); assert.deepEqual(h.opened, [file]);
});

test('main IPC rejects an untrusted sender before invoking services or a dialog', async () => {
  const h = await harness();
  await assert.rejects(h.ipc('export-delivery', {format: 'gif'}, {}), /Source invalide/);
  await assert.rejects(h.ipc('production-import', {id: FILM, revision: 7}, {}), /Source invalide/);
  assert.equal(h.dialogs.length, 0); assert.equal(h.store.imports.length, 0);
});

test('video upscale routes to upscaleVideo with project fps, cancellation and progress; images keep processMedia', async () => {
  const h = await harness(); h.store.get(VIDEO).audio='audio.wav'; await h.ipc('process-media', {id: VIDEO, kind: 'upscale', revision: 7});
  assert.equal(h.videoCalls.length, 1); assert.equal(h.processCalls.length, 0);
  const call = h.videoCalls[0]; assert.equal(call.input, h.store.file(VIDEO));
  assert.equal(path.extname(call.output), '.mp4'); assert.equal(path.dirname(call.output), path.join(h.root, 'processed'));
  assert.equal(call.options.audioInput, h.store.file(VIDEO, 'audio')); assert.equal(call.options.fps, 24); assert.ok(call.options.signal instanceof AbortSignal);
  call.options.onProgress({stage: 'upscale', progress: 0.5}); assert.equal(h.services.job.progress, 50);
  call.gate.resolve(); await until(() => h.store.imports.length === 1);
  assert.deepEqual(h.store.imports[0].paths, [call.output]); await h.store.complete(); await h.services.promise;
  assert.equal(h.services.job.state, 'done'); assert.ok(h.project().media.includes(IMPORTED));
  await h.ipc('process-media', {id: IMAGE, kind: 'upscale', revision: 8});
  assert.equal(h.videoCalls.length, 1); assert.equal(h.processCalls.length, 1);
  assert.equal(path.extname(h.processCalls[0].output), '.png'); h.processCalls[0].gate.resolve();
  await until(() => h.store.imports.length === 2); await h.store.complete(); await h.services.promise;
});

test('video background removal is rejected before either processing engine runs', async () => {
  const h = await harness(); await assert.rejects(h.ipc('process-media', {id: VIDEO, kind: 'remove-background', revision: 7}), /image fixe|détourage/i);
  assert.equal(h.videoCalls.length, 0); assert.equal(h.processCalls.length, 0); assert.equal(h.store.imports.length, 0);
});

test('cancelling video upscale reaches its signal and prevents import or project changes', async () => {
  const h = await harness(); await h.ipc('process-media', {id: VIDEO, kind: 'upscale', revision: 7});
  const call = h.videoCalls[0]; await h.ipc('work-cancel'); assert.equal(call.options.signal.aborted, true);
  call.gate.resolve(); await h.services.promise;
  assert.equal(h.services.job.state, 'cancelled'); assert.equal(h.store.imports.length, 0); assert.equal(h.project().revision, 7);
});

test('machine reads and preference changes leave the shared project untouched',async()=>{const h=await harness();const before=h.project();assert.equal((await h.ipc('hardware-status')).settings.comfyMode,'auto');await h.ipc('hardware-settings',{comfyMode:'cpu'});assert.equal((await h.ipc('hardware-context')).profile.comfyBackend,'cpu');assert.deepEqual(h.project(),before);});

test('R06-01: cancellation during a cold hardware scan never launches a late CLI', async () => {
  const h = await harness(), gate = deferred(), before = h.project(), report = h.hardware.rebuild();
  h.hardware.scan = () => gate.promise;
  const requested = observe(h.ipc('assistant-run', {revision: before.revision, provider: 'codex'}));
  assert.equal((await h.ipc('assistant-job')).state, 'running');
  await h.ipc('assistant-cancel'); await until(() => requested.settled);
  assert.match(requested.error?.message || '', /annul/i); assert.equal(h.assistantCalls.length, 0);
  gate.resolve(report); await tick();
  assert.equal(h.assistantCalls.length, 0); assert.deepEqual(h.project(), before);
  h.hardware.scan = async () => report;
  await h.ipc('assistant-run', {revision: before.revision, provider: 'codex'});
  assert.equal(h.assistantCalls.length, 1, 'A cancelled preparation must release its reservation');
});

test('R06-01: a pending preparation rejects a second request before either CLI starts', async () => {
  const h = await harness(), gate = deferred(); h.hardware.scan = () => gate.promise;
  const requested = observe(h.ipc('assistant-run', {revision: 7}));
  await assert.rejects(h.ipc('assistant-run', {revision: 7}), /cours|arrêt/i);
  assert.equal(h.assistantCalls.length, 0);
  await h.ipc('assistant-cancel'); await until(() => requested.settled);
  gate.resolve(h.hardware.rebuild()); await tick(); assert.equal(h.assistantCalls.length, 0);
});

test('R06-01: an edit while hardware is pending rejects the stale creation before CLI launch', async () => {
  const h = await harness(), gate = deferred(); h.hardware.scan = () => gate.promise;
  const requested = observe(h.ipc('assistant-run', {revision: 7}));
  await h.edit('Edit during machine scan'); gate.resolve(h.hardware.rebuild()); await until(() => requested.settled);
  assert.match(requested.error?.message || '', /chang/i); assert.equal(h.assistantCalls.length, 0);
  assert.equal(h.project().name, 'Edit during machine scan'); assert.equal(h.project().revision, 8);
});

function assertCancelledRender(h, requested, output) {
  assert.equal(requested.error, undefined); assert.equal(requested.value.state, 'cancelled');
  assert.equal(h.disk.readFileSync(output, 'utf8'), 'USER OUTPUT');
  assert.ok(h.windows.at(-1).destroyed, 'Owned render window must be closed');
  assert.equal([...h.disk.files.keys()].some(name => name.startsWith(output + '.') && name.endsWith('.partial.mp4')), false);
  assert.equal(JSON.parse(h.disk.readFileSync(path.join(h.root, 'last-export.json'))).state, 'cancelled');
}
test('R06-02: cancellation while loading a render window does not await load completion', async () => {
  const h = await harness({holdRender: true, manualTimers: true});
  const output = h.seed(path.join(h.root, 'exports', 'cancel-load.mp4'), 'USER OUTPUT');
  const requested = observe(h.main.render(output)); await h.ipc('cancel'); await until(() => requested.settled);
  assertCancelledRender(h, requested, output); assert.equal(h.children.length, 0);
  h.renderGate.resolve(); await tick(); assert.equal(h.children.length, 0, 'Late load cannot start encoding');
});
test('R06-02: cancellation while awaiting a frame closes the owned encoder and window', async () => {
  const h = await harness({holdFrame: true, manualTimers: true});
  const output = h.seed(path.join(h.root, 'exports', 'cancel-frame.mp4'), 'USER OUTPUT');
  const requested = observe(h.main.render(output)); await until(() => h.frameEntered);
  await h.ipc('cancel'); await until(() => requested.settled);
  assertCancelledRender(h, requested, output); assert.ok(h.children[0].kills.length > 0);
  h.frameGate.resolve(); await tick(); assert.equal(h.children[0].writes, 0);
});

for (const stage of ['drain', 'final-encoder']) {
  const options = stage === 'drain' ? {blockFFWrite: true} : {holdFFClose: true};
  const entered = h => stage === 'drain' ? h.children[0]?.writes > 0 : h.children[0]?.ended;
  test('R06-02: cancellation interrupts ' + stage + ' and preserves existing output', async () => {
    const h = await harness({...options, manualTimers: true});
    const output = h.seed(path.join(h.root, 'exports', stage + '.mp4'), 'USER OUTPUT');
    const requested = observe(h.main.render(output)); await until(() => entered(h));
    await h.ipc('cancel'); await until(() => requested.settled);
    assert.ok(h.children[0].kills.length > 0); assertCancelledRender(h, requested, output);
  });
  test('R06-02: ' + stage + ' cancellation has bounded cleanup when kill gets no close event', async () => {
    const h = await harness({...options, stallFFKill: true, manualTimers: true});
    const output = h.seed(path.join(h.root, 'exports', stage + '-kill-stall.mp4'), 'USER OUTPUT');
    const requested = observe(h.main.render(output)); await until(() => entered(h));
    await h.ipc('cancel'); await tick(); assert.ok(h.children[0].kills.length > 0);
    await h.advance(3000); await until(() => requested.settled);
    assertCancelledRender(h, requested, output); assert.equal(h.children[0].exitCode, null, 'A kill request is not a close event');
    assert.equal(requested.value.stopping, true); assert.equal(h.main.job().stopping, true);
    assert.ok(h.children[0].stdin.destroyCalls > 0, 'Abort also closes the input pipe');
    assert.throws(() => h.main.render(path.join(h.root, 'exports', 'still-owned.mp4')), /cours|arrêt/i);
    await assert.rejects(h.ipc('quality-run', {mediaId: VIDEO}), /cours|opération/i);
    assert.equal(h.qualityCalls.length, 0, 'Services must honor the main renderer lock too');
    const partial = h.spawnCalls[0].args.at(-1); h.seed(partial, 'LATE ENCODER BYTES');
    h.children[0].emit('close', 1); await tick();
    assert.equal(h.main.job().state, 'cancelled'); assert.equal(h.main.job().stopping, false);
    assert.equal(h.disk.existsSync(partial), false, 'Late close replays cleanup of the owned partial');
    assert.equal(h.services.busy(), false);
    const retryOutput = path.join(h.root, 'exports', stage + '-retry.mp4');
    const retry = observe(h.main.render(retryOutput));
    await until(() => stage === 'drain' ? h.children[1]?.writes > 0 : h.children[1]?.ended);
    if (stage === 'drain') h.children[1].stdin.emit('drain'); else h.children[1].emit('close', 0);
    await until(() => retry.settled);
    assert.equal(retry.value.state, 'done'); assert.equal(retry.value.output, retryOutput);
    assert.equal(h.disk.readFileSync(retryOutput, 'utf8'), 'MIXED');
  });
  test('R06-02: silent ' + stage + ' times out without user cancellation', async () => {
    const h = await harness({...options, manualTimers: true});
    const output = h.seed(path.join(h.root, 'exports', stage + '-timeout.mp4'), 'USER OUTPUT');
    const requested = observe(h.main.render(output)); await until(() => entered(h));
    await h.advance(120000); await until(() => requested.settled);
    assert.equal(requested.value.state, 'error'); assert.match(requested.value.error, /répond|délai/i);
    assert.ok(h.children[0].kills.length > 0); assert.equal(h.disk.readFileSync(output, 'utf8'), 'USER OUTPUT');
    assert.ok(h.windows.at(-1).destroyed);
  });
}

test('R06-02: cleanup keeps ownership until it settles, preventing overlapping render jobs', async () => {
  const h = await harness({blockFFWrite: true, stallFFKill: true, manualTimers: true});
  const requested = observe(h.main.render(path.join(h.root, 'exports', 'first.mp4'))); let second;
  try {
    await until(() => h.children[0]?.writes > 0); await h.ipc('cancel'); await tick();
    assert.equal(requested.settled, false, 'The controlled child has not closed and cleanup is pending');
    assert.throws(() => {second = observe(h.main.render(path.join(h.root, 'exports', 'second.mp4')));}, /cours|arrêt/i);
  } finally {
    await tick(); for (const child of h.children) if (child.exitCode === null) child.emit('close', 1);
    await h.advance(3000); await requested.promise; if (second) await second.promise;
  }
});

test('R06-02: an error from a live PID cannot masquerade as encoder closure', async () => {
  const h = await harness({blockFFWrite: true, stallFFKill: true, manualTimers: true});
  const requested = observe(h.main.render(path.join(h.root, 'exports', 'kill-error.mp4')));
  await until(() => h.children[0]?.writes > 0); await h.ipc('cancel');
  const child = h.children[0]; assert.ok(child.pid);
  child.emit('error', Object.assign(Error('kill EPERM'), {code: 'EPERM'}));
  await tick(); await h.advance(3000); await until(() => requested.settled);
  assert.equal(requested.value.state, 'cancelled'); assert.equal(requested.value.stopping, true);
  assert.equal(child.exitCode, null); assert.equal(h.services.busy(), true);
  assert.throws(() => h.main.render(path.join(h.root, 'exports', 'premature-retry.mp4')), /cours|arrêt/i);
  child.emit('close', 1); await tick();
  assert.equal(h.main.job().stopping, false); assert.equal(h.services.busy(), false);
});

test('R06-02: spawn failure without a PID releases the renderer reservation', async () => {
  const h = await harness({failFFSpawn: true, stallFFKill: true, manualTimers: true});
  const requested = observe(h.main.render(path.join(h.root, 'exports', 'spawn-error.mp4')));
  await until(() => requested.settled);
  assert.equal(h.children[0].pid, undefined); assert.equal(requested.value.state, 'error');
  assert.match(requested.value.error, /ENOENT/); assert.notEqual(requested.value.stopping, true);
  assert.equal(h.services.busy(), false);
  const retry = observe(h.main.render(path.join(h.root, 'exports', 'spawn-retry.mp4')));
  await until(() => retry.settled); assert.equal(h.children.length, 2);
});

test('R06-02 IPC: render refuses a stopping encoder after bounded cleanup and permits retry after close', async () => {
  const h = await harness({blockFFWrite: true, stallFFKill: true, manualTimers: true});
  const started = await h.ipc('render'); assert.equal(started.state, 'running');
  await until(() => h.children[0]?.writes > 0);
  const firstId = h.main.job().id;
  await h.ipc('cancel'); await tick(); await h.advance(3000);
  await until(() => h.main.job().stopping === true);
  assert.equal(h.main.job().state, 'cancelled');
  await assert.rejects(h.ipc('render'), /cours|arrêt/i);
  assert.equal(h.children.length, 1); assert.equal(h.main.job().id, firstId);
  h.children[0].emit('close', 1); await until(() => h.main.job().stopping === false);
  const retry = await h.ipc('render'); assert.equal(retry.state, 'running');
  await until(() => h.children[1]?.writes > 0);
  h.children[1].stdin.emit('drain'); await until(() => h.main.job().state === 'done');
  assert.notEqual(h.main.job().id, firstId); assert.equal(h.disk.readFileSync(retry.output, 'utf8'), 'MIXED');
});

test('R06-02 IPC: render rejects an active service before acknowledging or opening a window', async () => {
  const h = await harness(); await h.ipc('quality-run', {mediaId: VIDEO});
  const windows = h.windows.length;
  try {
    await assert.rejects(h.ipc('render'), /cours/i);
    assert.equal(h.windows.length, windows); assert.equal(h.children.length, 0); assert.equal(h.main.job(), null);
  } finally {await h.completeQuality();}
});

test('R06-02 IPC: invalid project rejects before any render job is created', async () => {
  const h = await harness(); h.main.project().scenes = [];
  const writes = h.disk.operations.length;
  await assert.rejects(h.ipc('render'), /Projet invalide/i);
  assert.equal(h.main.job(), null); assert.equal(h.children.length, 0); assert.equal(h.windows.length, 1);
  assert.equal(h.disk.operations.length, writes);
});

test('R06-02 IPC: missing media rejects before a false running acknowledgement', async () => {
  const h = await harness(); h.store.get = () => {throw Error('Selected media is unavailable');};
  await assert.rejects(h.ipc('render'), /Selected media is unavailable/);
  assert.equal(h.main.job(), null); assert.equal(h.children.length, 0); assert.equal(h.windows.length, 1);
});

test('R06-02 IPC: an output-directory setup failure rejects the request without starting encoding', async () => {
  const h = await harness(), mkdir = h.disk.mkdirSync;
  h.disk.mkdirSync = (name, ...args) => {if (path.resolve(name) === path.join(h.root, 'exports')) throw Error('Output directory denied'); return mkdir(name, ...args);};
  await assert.rejects(h.ipc('render'), /Output directory denied/);
  assert.equal(h.main.job(), null); assert.equal(h.children.length, 0); assert.equal(h.windows.length, 1);
});

test('R06-02 IPC: a late result-persistence rejection is caught and reported on its owned job', async () => {
  const h = await harness({holdRender: true, manualTimers: true}), write = h.disk.writeFileSync;
  h.disk.writeFileSync = (name, ...args) => {if (path.resolve(name) === path.join(h.root, 'last-export.json.tmp')) throw Error('Result persistence denied'); return write(name, ...args);};
  const started = await h.ipc('render'); assert.equal(started.state, 'running');
  const id = h.main.job().id;
  h.renderGate.reject(Error('Render load failed'));
  await until(() => h.main.job().error === 'Result persistence denied'); await tick();
  assert.equal(h.main.job().id, id); assert.equal(h.main.job().state, 'error');
  assert.equal(h.events.filter(event => event.type === 'job').at(-1).job.error, 'Result persistence denied');
  assert.equal(h.services.busy(), false); assert.ok(h.windows.at(-1).destroyed);
});

test('R06-03: two stale saves in the same millisecond preserve both distinct conflict drafts', async () => {
  const h = await harness({fixedNow: 1700000000000}), stale = h.project();
  await h.edit('CURRENT MUST SURVIVE');
  for (const name of ['Draft A', 'Draft B']) await assert.rejects(h.ipc('save', {project: {...clone(stale), name}, revision: stale.revision}), /chang|conflit/i);
  const dir = path.join(h.root, 'conflicts'), files = h.disk.readdirSync(dir);
  assert.equal(files.length, 2);
  assert.deepEqual(files.map(name => JSON.parse(h.disk.readFileSync(path.join(dir, name))).name).sort(), ['Draft A', 'Draft B']);
  assert.equal(h.project().name, 'CURRENT MUST SURVIVE'); assert.equal(h.project().revision, 8);
});

const updateInstalls = h => h.engine.calls.filter(call => call[0] === 'install');
async function refusesUpdate(h) {
  const count = updateInstalls(h).length;
  await assert.rejects(h.ipc('update-install', {revision: h.project().revision}), /opération|cours|attend/i);
  assert.equal(updateInstalls(h).length, count);
  assert.equal(h.updater.isInstalling, false);
}

test('update boundary: pending account verification retains its IPC reservation',async()=>{
 const h=await harness({realUpdates:true});await h.readyUpdate();const gate=deferred();h.connections.status=()=>gate.promise;
 const pending=h.ipc('account-status',{refresh:true});await tick();await refusesUpdate(h);
 gate.resolve({selected:'claude',providers:{}});await pending;await h.ipc('update-install',{revision:h.project().revision});assert.equal(updateInstalls(h).length,1);
});
test('account actions are available only to the trusted editor, never the assistant HTTP bridge',async()=>{
 const h=await harness();
 for(const name of ['account-status','account-select','account-login','account-install','account-cancel','account-open-login','account-code','account-local','account-models']){
  await assert.rejects(h.ipc(name,{provider:'claude'},{}),/Source invalide/);
  const response=await h.http(name,{provider:'claude'});assert.equal(response.status,400,name);
 }
});

test('update boundary: real wrapper publishes app-update events and never installs during check/download/cancel', async () => {
  const h = await harness({realUpdates: true});
  assert.equal((await h.ipc('update-status')).state, 'idle');
  await h.readyUpdate(); await h.ipc('update-cancel');
  assert.equal(h.engine.autoDownload, false); assert.equal(h.engine.autoInstallOnAppQuit, false);
  assert.equal(updateInstalls(h).length, 0);
  const events = h.events.filter(event => event.type === 'app-update');
  assert.deepEqual(events.map(event => event.update.state), ['checking', 'available', 'downloading', 'ready']);
  assert.equal(events.at(-1).update.version, '0.7.1');
});

test('update boundary: untrusted IPC and authenticated HTTP cannot invoke updater actions', async () => {
  const h = await harness({realUpdates: true});
  for (const name of ['update-status', 'update-check', 'update-download', 'update-cancel', 'update-install']) {
    await assert.rejects(h.ipc(name, {revision: 7}, {}), /Source invalide/);
    const response = await h.http(name, {revision: 7});
    assert.equal(response.status, 400, name); assert.match(response.error, /interface/i);
  }
  assert.equal(h.engine.calls.length, 0);
});

test('update boundary: install rejects missing, stale and non-integer revision before engine handoff', async () => {
  const h = await harness({realUpdates: true}); await h.readyUpdate(); await h.edit();
  for (const revision of [undefined, null, 7, '8', 8.5]) await assert.rejects(h.ipc('update-install', {revision}), /projet|Enregistrez/i);
  assert.equal(updateInstalls(h).length, 0); assert.equal(h.updater.isInstalling, false);
  await h.ipc('update-install', {revision: 8});
  assert.deepEqual(updateInstalls(h), [['install', false, true]]);
  assert.equal(JSON.parse(h.disk.readFileSync(path.join(h.root, 'project.json'))).revision, 8);
});

for (const name of ['share', 'import', 'export', 'export-delivery', 'pick-media', 'setup-assistant', 'add-skill']) {
  test('update boundary: open ' + name + ' dialog prevents installation and cancellation releases it', async () => {
    const h = await harness({realUpdates: true}); await h.readyUpdate(); h.dialogGate = deferred();
    const request = observe(h.ipc(name, {expectedRevision: 7})); await until(() => h.dialogs.length === 1);
    try {await refusesUpdate(h); assert.equal(request.settled, false);}
    finally {h.dialogGate.resolve({canceled: true}); await request.promise;}
    assert.equal(request.error, undefined);
    await h.ipc('update-install', {revision: 7}); assert.equal(updateInstalls(h).length, 1);
  });
}

for (const name of ['share', 'import']) test('update boundary: ' + name + ' archive I/O retains its reservation after the dialog closes', async () => {
  const h = await harness({realUpdates: true}); await h.readyUpdate();
  h.nextDialog = {canceled: false, filePath: 'C:/exports/project.motionpack', filePaths: ['C:/exports/project.motionpack']};
  const request = observe(h.ipc(name, {expectedRevision: 7})); await until(() => h.archiveCalls.length === 1);
  try {await refusesUpdate(h); assert.equal(request.settled, false);}
  finally {h.archiveCalls[0].gate.resolve(h.project()); await request.promise;}
  assert.equal(request.error, undefined);
  await h.ipc('update-install', {revision: h.project().revision}); assert.equal(updateInstalls(h).length, 1);
});

for (const name of ['launch', 'setup-assistant']) test('update boundary: pending ' + name + ' child retains IPC reservation until completion', async () => {
  const h = await harness({realUpdates: true, mockTools: true}); await h.readyUpdate();
  h.nextDialog = {canceled: false, filePaths: ['C:/projects/shared']};
  const request = observe(h.ipc(name, {id: 'blender'})); await until(() => h.toolChildren.length === 1); await tick();
  try {await refusesUpdate(h); assert.equal(request.settled, false);}
  finally {h.toolChildren[0].emit(name === 'launch' ? 'close' : 'exit', 0); await request.promise;}
  assert.equal(request.error, undefined);
  await h.ipc('update-install', {revision: 7}); assert.equal(updateInstalls(h).length, 1);
});

test('update boundary: skill file copy retains IPC reservation after folder selection', async () => {
  const h = await harness({realUpdates: true}); await h.readyUpdate();
  h.nextDialog = {canceled: false, filePaths: ['C:/projects/my-skill']};
  const request = observe(h.ipc('add-skill')); await until(() => h.catalog.addCalls.length === 1); await tick();
  try {await refusesUpdate(h); assert.equal(request.settled, false);}
  finally {h.catalog.addCalls[0].gate.resolve({id: 'custom-owned'}); await request.promise;}
  assert.equal(request.error, undefined);
  await h.ipc('update-install', {revision: 7}); assert.equal(updateInstalls(h).length, 1);
});

test('update boundary: HTTP action retains reservation through an awaited hardware scan', async () => {
  const h = await harness({realUpdates: true}); await h.readyUpdate();
  const gate = deferred(); let entered = false;
  h.hardware.scan = () => {entered = true; return gate.promise;};
  const request = observe(h.http('hardware-status')); await until(() => entered);
  try {await refusesUpdate(h); assert.equal(request.settled, false);}
  finally {gate.resolve(h.hardware.peek()); await request.promise;}
  assert.equal(request.value.status, 200);
  await h.ipc('update-install', {revision: 7}); assert.equal(updateInstalls(h).length, 1);
});

test('update boundary: import, tool installation, production and quality jobs prevent installation', async () => {
  const h = await harness({realUpdates: true, mockTools: true}); await h.readyUpdate();
  await h.ipc('media-import', {paths: ['C:/source/film.mp4']});
  await refusesUpdate(h); await h.store.complete();
  await h.ipc('install', {id: 'blender'}); await refusesUpdate(h); h.toolChildren[0].emit('close', 0);
  await h.ipc('production-render', {id: FILM}); await refusesUpdate(h); await h.ipc('production-cancel'); await h.production.promise;
  await h.ipc('quality-run', {mediaId: VIDEO}); await refusesUpdate(h); await h.completeQuality();
  await h.ipc('update-install', {revision: h.project().revision}); assert.equal(updateInstalls(h).length, 1);
});

test('update boundary: assistant preparation and stopping process prevent installation', async () => {
  const h = await harness({realUpdates: true}); await h.readyUpdate();
  const gate = deferred(); h.hardware.scan = () => gate.promise;
  const request = observe(h.ipc('assistant-run', {revision: 7}));
  await until(() => h.assistant.job?.stage === 'hardware');
  try {await refusesUpdate(h);}
  finally {await h.ipc('assistant-cancel'); gate.resolve(h.hardware.peek()); await request.promise;}
  assert.match(request.error.message, /annul/i); assert.equal(h.assistantCalls.length, 0);
  h.assistant.job = {state: 'cancelled', stopping: true}; await refusesUpdate(h);
  h.assistant.job.stopping = false;
  await h.ipc('update-install', {revision: 7}); assert.equal(updateInstalls(h).length, 1);
});

test('update boundary: a cancelled renderer with live encoder still blocks installation after 3s cleanup', async () => {
  const h = await harness({realUpdates: true, blockFFWrite: true, stallFFKill: true, manualTimers: true}); await h.readyUpdate();
  await h.ipc('render'); await until(() => h.children[0]?.writes > 0);
  await refusesUpdate(h); await h.ipc('cancel'); await tick(); await h.advance(3000);
  await until(() => h.main.job().stopping === true);
  try {await refusesUpdate(h);}
  finally {h.children[0].emit('close', 1); await until(() => h.main.job().stopping === false);}
  await h.ipc('update-install', {revision: 7}); assert.equal(updateInstalls(h).length, 1);
});

test('update boundary: handoff reserves before engine callback and rejects new mutations on IPC and HTTP', async () => {
  const h = await harness({realUpdates: true}); await h.readyUpdate(); const p = h.project(), attempts = [];
  h.onHandoff = () => {
    assert.equal(h.updater.isInstalling, true);
    for (const [name, data] of [['save', {project: p, revision: 7}], ['draft', {project: p}], ['media-import', {paths: ['C:/source/a.mp4']}], ['render', {}], ['assistant-run', {revision: 7}], ['install', {id: 'blender'}], ['hardware-settings', {comfyMode: 'cpu'}], ['share', {}], ['import', {expectedRevision: 7}], ['export', {}], ['export-delivery', {}], ['pick-media', {}], ['setup-assistant', {}], ['add-skill', {}], ['close-ready', {}], ['production-create', {revision: 7, html: '<html></html>'}]]) {
      attempts.push(assert.rejects(h.ipc(name, data), /mise à jour|installation/i));
    }
  };
  await h.ipc('update-install', {revision: 7}); await Promise.all(attempts);
  assert.equal((await h.http('save', {project: p, revision: 7})).status, 400);
  assert.deepEqual(h.project(), p); assert.equal(h.dialogs.length, 0); assert.equal(h.store.imports.length, 0);
  assert.equal(h.spawnCalls.length, 0); assert.equal(h.assistantCalls.length, 0); assert.equal(h.production.creates.length, 0);
  await assert.rejects(h.ipc('update-install', {revision: 7}), /cours/); assert.equal(updateInstalls(h).length, 1);
});

test('update boundary: cancelling an in-flight download never permits install of its late result', async () => {
  const h = await harness({realUpdates: true}); await h.ipc('update-check'); h.downloadGate = deferred();
  const request = observe(h.ipc('update-download')); await until(() => h.engine.calls.some(call => call[0] === 'download'));
  try {
    await assert.rejects(h.ipc('update-install', {revision: 7}), /Téléchargez/i);
    await h.ipc('update-cancel'); assert.equal(h.engine.calls.find(call => call[0] === 'download')[1].cancelled, true);
  } finally {h.downloadGate.resolve(['C:/motion-qa-virtual/late-setup.exe']); await request.promise;}
  assert.equal((await h.ipc('update-status')).state, 'available');
  await assert.rejects(h.ipc('update-install', {revision: 7}), /Téléchargez/i);
  assert.equal(updateInstalls(h).length, 0);
});

test('update boundary: will-quit stops updater and cancels its pending download', async () => {
  const h = await harness({realUpdates: true}); await h.ipc('update-check'); h.downloadGate = deferred();
  const request = observe(h.ipc('update-download')); await until(() => h.engine.calls.some(call => call[0] === 'download'));
  h.app.emit('will-quit');
  assert.equal(h.engine.calls.find(call => call[0] === 'download')[1].cancelled, true);
  h.downloadGate.resolve([]); await request.promise;
  assert.equal(updateInstalls(h).length, 0);
});

test('update boundary: native close cannot destroy the window before updater initiates app quit', async () => {
  const h = await harness({realUpdates: true}); await h.readyUpdate();
  await h.ipc('update-install', {revision: 7});
  const event = h.window.close();
  assert.equal(event.defaultPrevented, true); assert.equal(h.window.destroyed, false);
});

test('update boundary: the updater requested quit can close without the editor save handshake', async () => {
  const h = await harness({realUpdates: true}); await h.readyUpdate(); let close;
  h.onHandoff = () => {
    // Same event order as electron-updater BaseUpdater followed by Electron app.quit.
    h.electronAutoUpdater.emit('before-quit-for-update');
    h.app.emit('before-quit', {preventDefault() {throw Error('Installer quit was unexpectedly blocked');}});
    close = h.window.close();
  };
  await h.ipc('update-install', {revision: 7});
  assert.equal(close.defaultPrevented, false); assert.equal(h.window.destroyed, true);
  assert.equal(h.events.some(event => event.type === 'closing'), false);
});

test('update boundary: app quit remains blocked until the updater emits its authorized quit event', async () => {
  const h = await harness({realUpdates: true}); await h.readyUpdate();
  await h.ipc('update-install', {revision: 7});
  h.app.quit(); assert.equal(h.quitPrevented, true);
  assert.equal(h.window.destroyed, false); assert.equal(h.updater.isInstalling, true);
  h.electronAutoUpdater.emit('before-quit-for-update');
  h.app.quit(); assert.equal(h.quitPrevented, false);
  assert.equal(h.window.close().defaultPrevented, false);
});

test('update boundary: an updater quit event outside installation never bypasses normal close protection', async () => {
  const h = await harness({realUpdates: true});
  h.electronAutoUpdater.emit('before-quit-for-update');
  assert.equal(h.window.close().defaultPrevented, true);
  assert.equal(h.window.destroyed, false); assert.equal(h.events.at(-1).type, 'closing');
});

test('update boundary: failure after quit authorization revokes it and ignores a late updater quit event', async () => {
  const h = await harness({realUpdates: true}); await h.readyUpdate();
  await h.ipc('update-install', {revision: 7});
  h.electronAutoUpdater.emit('before-quit-for-update');
  h.engine.emit('error', Error('Installer failed after authorization'));
  assert.equal(h.updater.isInstalling, false);
  h.electronAutoUpdater.emit('before-quit-for-update');
  assert.equal(h.window.close().defaultPrevented, true); assert.equal(h.window.destroyed, false);
  assert.equal(h.events.at(-1).type, 'closing');
  await h.edit(); assert.equal(h.project().revision, 8);
});

for (const failure of ['throw', 'error-event']) test('update boundary: installer ' + failure + ' releases mutation and normal close protection', async () => {
  const h = await harness({realUpdates: true}); await h.readyUpdate();
  if (failure === 'throw') {h.installThrow = Error('Install failed'); await assert.rejects(h.ipc('update-install', {revision: 7}), /mise à jour|Connexion/i);}
  else {await h.ipc('update-install', {revision: 7}); h.engine.emit('error', Error('Installer refused'));}
  assert.equal(h.updater.isInstalling, false); assert.equal((await h.ipc('update-status')).state, 'error');
  await h.edit(); assert.equal(h.project().revision, 8);
  const event = h.window.close(); assert.equal(event.defaultPrevented, true);
  assert.equal(h.events.at(-1).type, 'closing');
});

function storyboardContent(){return {reformulation:'Une invitation animée.',direction:'Papier crème et typographie noire.',audio:'Piano.',scenes:[{title:'Invitation',description:'Le titre se déplie.',motion:'Déploiement en une seconde.',duration:2,screenText:'Bienvenue',audio:'Une note',sourceIds:[]}]};}
test('storyboard preparation does not save or render; explicit creation uses the approved content',async()=>{
 const h=await harness(),before=h.project();
 await h.ipc('assistant-plan',{revision:before.revision,provider:'codex',mode:'html',effort:'high',settings:{seconds:8}});
 const [snapshot,,,,,planning]=h.assistantCalls[0];assert.equal(planning.mode,'storyboard');assert.equal(planning.effort,'medium');assert.deepEqual(h.project(),before);assert.equal(h.production.creates.length,0);
 const receipt=await planning.onStoryboard(storyboardContent(),snapshot,new AbortController().signal);h.assistant.job={state:'done',...receipt};
 const proposal=await h.ipc('storyboard-get');assert.equal(proposal.draft.id,receipt.storyboardId);assert.deepEqual(h.project(),before);
 const changed=clone(proposal.draft.content);changed.scenes[0].duration=3;const saved=await h.ipc('storyboard-save',{id:receipt.storyboardId,version:1,revision:before.revision,content:changed});
 await assert.rejects(h.ipc('assistant-run',{revision:before.revision,storyboardId:receipt.storyboardId,storyboardVersion:1}),/changé/);
 await h.ipc('assistant-run',{revision:before.revision,storyboardId:receipt.storyboardId,storyboardVersion:saved.version});
 const creation=h.assistantCalls[1][5];assert.equal(creation.provider,'codex');assert.equal(creation.mode,'html');assert.equal(JSON.parse(creation.contract).settings.seconds,3);assert.equal(creation.approvedStoryboard.scenes[0].duration,3);
});
test('late storyboard callbacks cannot overwrite a concurrently edited project or the last proposal',async()=>{
 const h=await harness(),before=h.project();
 const first=await h.ipc('storyboard-propose',{revision:before.revision,content:storyboardContent(),options:{provider:'codex'}});
 await h.ipc('assistant-plan',{revision:before.revision,provider:'codex',previousId:first.id,feedback:'Plus court'});
 const [snapshot,,,,,planning]=h.assistantCalls[0];assert.equal(planning.planContext.feedback,'Plus court');await h.edit();
 await assert.rejects(planning.onStoryboard(storyboardContent(),snapshot,new AbortController().signal),/projet a changé/);
 const latest=await h.ipc('storyboard-get');assert.equal(latest.draft.id,first.id);assert.equal(latest.stale,true);assert.equal(h.project().name,'Concurrent user edit');
});
test('storyboard regeneration cancellation retains the prior proposal and is guarded against update installation',async()=>{
 const h=await harness({realUpdates:true}),before=h.project();const first=await h.ipc('storyboard-propose',{revision:before.revision,content:storyboardContent(),options:{}});
 await h.readyUpdate();await h.ipc('assistant-plan',{revision:before.revision,previousId:first.id});
 await assert.rejects(h.ipc('update-install',{revision:before.revision}),/opérations/);
 const [snapshot,,,,,planning]=h.assistantCalls[0],controller=new AbortController();controller.abort();await assert.rejects(planning.onStoryboard(storyboardContent(),snapshot,controller.signal),/annulée/);
 assert.equal((await h.ipc('storyboard-get')).draft.id,first.id);assert.deepEqual(h.project(),before);
});

async function prepareDocumentPage(h){
 const id='d'.repeat(64);h.documents.assets.set(id,{id,name:'Campagne.pdf',format:'pdf'});const p=h.project();p.documents=[id];p.compositionDocuments=[id];await h.ipc('save',{project:p,revision:p.revision});
 h.store.importOne=async(file,signal)=>{if(signal.aborted)throw Error('Ajout annulé');return h.store.get(IMAGE);};
 h.renderDocumentPage=async options=>{h.pdfOptions=options;await h.pdfGate?.promise;if(options.signal.aborted)throw Error('Ajout annulé');h.seed(options.output,'PNG');return {file:options.output,page:options.page,pages:2};};
 return id;
}
test('PDF page insertion requires an explicit montage document and exact revision',async()=>{
 const h=await harness(),id=await prepareDocumentPage(h),before=h.project();
 await assert.rejects(h.ipc('document-page',{id,page:1,expectedRevision:before.revision-1}),/changé/);assert.equal(h.pdfOptions,undefined);
 await assert.rejects(h.ipc('document-page',{id,page:'../unsafe',expectedRevision:before.revision}),/page invalide/);assert.equal(h.pdfOptions,undefined);
 const result=await h.ipc('document-page',{id,page:2,expectedRevision:before.revision});assert.equal(result.page,2);assert.equal(result.project.scenes.length,before.scenes.length+1);assert.equal(result.project.scenes.at(-1).transform.fit,'contain');assert.deepEqual(clone(result.project.documents),[id]);assert.deepEqual(clone(result.project.compositionDocuments),[id]);
 const p=h.project();p.compositionDocuments=[];await h.ipc('save',{project:p,revision:p.revision});await assert.rejects(h.ipc('document-page',{id,page:1,expectedRevision:h.project().revision}),/documents du montage/);
});
test('a late PDF conversion cannot overwrite a concurrent edit and blocks update handoff',async()=>{
 const h=await harness({realUpdates:true}),id=await prepareDocumentPage(h);await h.readyUpdate();h.pdfGate=deferred();const pending=observe(h.ipc('document-page',{id,page:1,expectedRevision:h.project().revision}));await tick();
 assert.ok(h.pdfOptions);assert.equal((await h.ipc('get')).workJob.state,'running');assert.equal((await h.ipc('work-job')).id,(await h.ipc('get')).workJob.id);await assert.rejects(h.ipc('update-install',{revision:h.project().revision}),/opérations/);await assert.rejects(h.ipc('media-import',{paths:['C:/file.png'],destination:'context'}),/import/);
 await h.edit();h.pdfGate.resolve();await pending.promise;assert.match(pending.error.message,/changé/);assert.equal(h.project().name,'Concurrent user edit');assert.equal(h.project().scenes.length,1);
});
test('PDF cancellation leaves the montage unchanged and is unavailable to the HTTP bridge',async()=>{
 const h=await harness(),id=await prepareDocumentPage(h),before=h.project();const external=await h.http('document-page',{id,page:1,expectedRevision:before.revision});assert.equal(external.status,400);assert.equal(h.pdfOptions,undefined);
 h.pdfGate=deferred();const pending=observe(h.ipc('document-page',{id,page:1,expectedRevision:before.revision}));await tick();await h.ipc('work-cancel');assert.equal(h.pdfOptions.signal.aborted,true);h.pdfGate.resolve();await pending.promise;assert.match(pending.error.message,/annulé/);assert.deepEqual(h.project(),before);
});
