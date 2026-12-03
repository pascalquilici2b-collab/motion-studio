'use strict';

// Exercise the real MCP protocol in memory; no socket, process, updater or installer.
// Main IPC/concurrency coverage uses the shared VM in services.test.cjs.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {EventEmitter} = require('node:events');
const source = fs.readFileSync(path.join(__dirname, '..', 'bridge.cjs'), 'utf8');

function bridgeHarness() {
  const replies = [], requests = [], lines = new EventEmitter();
  const context = {
    __dirname: path.resolve(__dirname, '..'), AbortSignal,
    process: {env: {MOTION_TEST_HOME: 'C:/motion-update-qa'}, stdin: {}, stdout: {write: line => replies.push(JSON.parse(line))}},
    require(name) {
      if (name === 'node:path') return path;
      if (name === 'node:readline') return {createInterface: () => lines};
      if (name === 'node:fs') return {readFileSync: file => {
        assert.equal(path.basename(file), 'bridge.json');
        return JSON.stringify({port: 12345, token: 'test-token'});
      }};
      throw Error('Unexpected bridge dependency: ' + name);
    },
    fetch: async (url, options) => {
      requests.push({url, options, body: JSON.parse(options.body)});
      return {ok: true, json: async () => ({result: {revision: 7}})};
    }
  };
  vm.runInNewContext(source + '\n;globalThis.qaHandle=processMessage;', context, {filename: 'bridge.cjs', timeout: 2000});
  return {requests, async call(method, params) {
    const id = replies.length + 1;
    await context.qaHandle({jsonrpc: '2.0', id, method, params});
    const reply = replies.at(-1); assert.equal(reply.id, id); return reply;
  }};
}

test('update boundary: MCP neither advertises nor dispatches updater mutations', async () => {
  const h = bridgeHarness(), listed = await h.call('tools/list', {});
  for (const action of ['check', 'download', 'cancel', 'install']) {
    for (const name of ['update-' + action, 'studio_update_' + action]) {
      assert.equal(listed.result.tools.some(tool => tool.name === name), false);
      const reply = await h.call('tools/call', {name, arguments: {revision: 7}});
      assert.ok(reply.error || reply.result?.isError, name + ' must be rejected');
    }
  }
  assert.equal(h.requests.length, 0);
});

test('update boundary: MCP arguments cannot replace the registered HTTP action', async () => {
  const h = bridgeHarness();
  const reply = await h.call('tools/call', {name: 'studio_get_project', arguments: {name: 'update-install', action: 'update-install', revision: 7}});
  assert.equal(reply.result.isError, undefined);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].body.name, 'get');
  assert.equal(h.requests[0].options.headers.Authorization, 'Bearer test-token');
});
