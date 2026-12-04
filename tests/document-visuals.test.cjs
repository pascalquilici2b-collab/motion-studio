'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const { renderDocumentPage } = require('../document-visuals.cjs');

async function fixture(t) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'motion-doc-page-unit-'));
  t.after(async () => {
    assert.equal(path.dirname(await fsp.realpath(root)), await fsp.realpath(os.tmpdir()));
    await fsp.rm(root, { recursive: true, force: true });
  });
  const original = path.join(root, 'original.pdf'), output = path.join(root, 'page.png');
  await fsp.writeFile(original, '%PDF');
  const documents = { get: () => ({ format: 'pdf', bytes: 4, status: 'ready' }), file(id, kind) { assert.equal(kind, 'original'); return original; } };
  return { root, original, output, documents };
}

test('invalid page/type/format/encryption/size and pre-abort fail before starting Electron or creating an output', async t => {
  const f = await fixture(t);
  for (const page of [0, -1, 1.1, '1', null, NaN, Infinity, 1001]) {
    await assert.rejects(renderDocumentPage({ ...f, page }), e => e.code === 'DOCUMENT_PAGE');
  }
  for (const [metadata, code] of [
    [{ format: 'html', bytes: 4 }, 'DOCUMENT_UNSUPPORTED'],
    [{ format: 'pdf', bytes: 4, status: 'encrypted' }, 'DOCUMENT_ENCRYPTED'],
    [{ format: 'pdf', bytes: 64 * 1024 ** 2 + 1 }, 'DOCUMENT_LIMIT'],
    [{ format: 'pdf', bytes: -1 }, 'DOCUMENT_LIMIT']
  ]) await assert.rejects(renderDocumentPage({ ...f, documents: { ...f.documents, get: () => metadata } }), e => e.code === code);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(renderDocumentPage({ ...f, signal: controller.signal }), e => e.code === 'ABORT_ERR' && /annulé/.test(e.message));
  assert.equal(fs.existsSync(f.output), false);
  assert.deepEqual(fs.readdirSync(f.root), ['original.pdf']);
});

test('original actual size is bounded independently of metadata and missing/changed originals never publish', async t => {
  const f = await fixture(t);
  const handle = await fsp.open(f.original, 'r+');
  await handle.truncate(64 * 1024 ** 2 + 1); await handle.close();
  await assert.rejects(renderDocumentPage(f), e => e.code === 'DOCUMENT_LIMIT');
  await fsp.writeFile(f.original, 'changed');
  await assert.rejects(renderDocumentPage(f), e => e.code === 'DOCUMENT_INVALID');
  await fsp.unlink(f.original);
  await assert.rejects(renderDocumentPage(f));
  assert.equal(fs.existsSync(f.output), false);
});

test('output path checks preserve existing files and honor the document store validation', async t => {
  const f = await fixture(t);
  for (const output of ['page.png', path.join(f.root, 'page.html'), null]) {
    await assert.rejects(renderDocumentPage({ ...f, output }), e => e.code === 'DOCUMENT_OUTPUT');
  }
  await fsp.writeFile(f.output, 'preserve');
  await assert.rejects(renderDocumentPage(f), e => e.code === 'DOCUMENT_OUTPUT');
  assert.equal(await fsp.readFile(f.output, 'utf8'), 'preserve');
  const rejection = Object.assign(new Error('Identifiant de document invalide'), { code: 'DOCUMENT_INVALID' });
  await assert.rejects(renderDocumentPage({ ...f, documents: { ...f.documents, get() { throw rejection; } } }), e => e === rejection);
  assert.equal(await fsp.readFile(f.original, 'utf8'), '%PDF');
});
