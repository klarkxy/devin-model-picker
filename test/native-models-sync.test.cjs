'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const { startBackend, controlFile, runtimeIdentity } = require('../src/runtime/backend.cjs');
const { readNativeModels, renewOwnerLease } = require('../src/runtime/native-models.cjs');
const { collect } = require('../src/runtime/bridge.cjs');

const { buildCatalog } = require('../src/catalog.cjs');
const API = '/exa.api_server_pb.ApiServerService/';

const fixtureJson = JSON.parse(fs.readFileSync(__dirname + '/fixtures/real-picker-0.3.11.json', 'utf8'));
const upstream = { clientModelConfigs: [
  ...fixtureJson.natives.map(record => ({ modelUid: record.uid, label: record.label, disabled: !!record.disabled,
    modelInfo: { harnessUids: record.harnesses || [], isModelRouter: !!record.router, modelFamilyUid: record.uid + '-fam' },
    ...(record.family?.length ? { modelFamilyMetadata: { modelFamilyLabel: 'Fam ' + record.uid,
      entries: record.family.map(dim => ({ key: dim.key, value: { order: dim.order, name: dim.name } })) } } : {}) })),
  ...fixtureJson.fusions.map(record => ({ modelUid: record.uid, label: record.label, disabled: !!record.disabled,
    modelInfo: { harnessUids: ['fusion'], isModelRouter: true },
    modelFamilyMetadata: { entries: (record.family || []).map(dim => ({ key: dim.key, value: { order: dim.order, name: dim.name } })) } })),
] };

async function backendFixture(t, { natives = upstream, hold = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dmp-sync-'));
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({
    providers: [{ id: 'load', name: 'load', baseUrl: 'https://load.invalid/v1', apiKey: 'fixture-secret', apiFormat: 'openai',
      models: [{ id: 'gpt-6-astra', label: 'gpt-6-astra' }] }] }));
  const forwarded = [], held = new Map();
  let payload = natives;
  const filename = path.resolve(__dirname, '../src/runtime/backend.cjs');
  const realRequire = createRequire(filename);
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module, exports: module.exports, __dirname: path.dirname(filename),
    process, Buffer, URL, AbortController, setTimeout, clearTimeout,
    require(name) {
      if (name === './bridge.cjs') return {
        collect,
        async forward(req, res, target, options) {
          forwarded.push({ target: target.href, url: req.url });
          if (/ModelConfigs|GetUserStatus/.test(req.url)) {
            options.onNativeModels?.(require('../src/catalog.cjs').collectNativeModels(payload, { rpc: 'GetCliModelConfigs', format: { json: true } }));
          }
          if (hold) held.set(req.url, res);
          else { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('official'); }
        },
      };
      return realRequire(name);
    },
  }, { filename });
  const backend = await module.exports.startBackend({ root, port: 0, log: () => {} });
  const base = 'http://127.0.0.1:' + backend.port;
  t.after(async () => { for (const res of held.values()) res.end(); await backend.close(); fs.rmSync(root, { recursive: true, force: true }); });
  return { root, backend, base, forwarded, setPayload: value => { payload = value; } };
}

test('readNativeModels returns the backend observed catalog with dimensions intact', async t => {
  const f = await backendFixture(t);
  await fetch(f.base + API + 'GetCliModelConfigs', { method: 'POST', body: 'trigger' });
  const result = await readNativeModels({ root: f.root, port: f.backend.port });
  assert.equal(result.status, 'ready');
  const luna = result.models.find(entry => entry.uid === 'gpt-5-6-luna-high');
  assert.deepEqual(luna?.sidekickDimension, undefined, 'plain natives carry no dimension');
  const fable = result.models.find(entry => entry.uid === 'claude-fable-5-1-medium');
  assert.equal(fable?.familyUid, 'claude-fable-5-1-medium-fam', 'familyUid survives the whitelist');
  assert.equal(fable?.familyLabel, 'Fam claude-fable-5-1-medium', 'familyLabel survives the whitelist');
  assert.deepEqual(fable?.modelEffortDimension, { order: 1, name: 'Medium' }, 'own effort dimension preserved');
  const official = result.models.find(entry => entry.uid === 'fusion-claude-fable-5-1-medium-sidekick-gpt-5-6-luna-high');
  assert.deepEqual(official.sidekickDimension, { order: 4, name: 'GPT-5.6 Luna High', fastModeOrder: 0 });
  assert.ok(result.models.length >= 19, 'all sanitized upstream records are exposed');
  assert.equal(result.models.some(entry => entry.uid === 'dmp-provider-3490cae1-c564-42ae-afe9-cfba2b5-gpt-6-astra-801ca1a9934850b2'), false,
    'own models are excluded from native observations');
});

test('the endpoint rejects wrong and missing bearer tokens and browser origins', async t => {
  const f = await backendFixture(t);
  for (const headers of [{}, { authorization: 'Bearer deadbeef' }, { authorization: 'bearer ' + '0'.repeat(64) }]) {
    const response = await fetch(f.base + '/_runtime/native-models', { headers });
    assert.equal(response.status, 403, JSON.stringify(headers));
  }
  const control = JSON.parse(fs.readFileSync(controlFile(f.root), 'utf8'));
  const origin = await fetch(f.base + '/_runtime/native-models', { headers: { authorization: 'Bearer ' + control.token, origin: 'https://evil.invalid' } });
  assert.equal(origin.status, 403, 'Origin-bearing requests are rejected before auth');
  const healthOrigin = await fetch(f.base + '/health', { headers: { origin: 'http://localhost' } });
  assert.equal(healthOrigin.status, 403);
  const ok = await fetch(f.base + '/_runtime/native-models', { headers: { authorization: 'Bearer ' + control.token } });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.instanceId, control.instanceId);
  assert.equal(body.token, undefined, 'the token never appears in responses');
});

test('readNativeModels fails closed on foreign roots, stale receipts and unsupported backends', async t => {
  const f = await backendFixture(t);
  await assert.rejects(readNativeModels({ root: f.root + '-other', port: f.backend.port }), /native_catalog_identity/,
    'a different root id is not this backend');
  const foreign = fs.mkdtempSync(path.join(os.tmpdir(), 'dmp-foreign-'));
  fs.writeFileSync(path.join(foreign, 'config.json'), '{}');
  const foreignBackend = await startBackend({ root: foreign, port: 0, log: () => {} });
  t.after(async () => { await foreignBackend.close(); fs.rmSync(foreign, { recursive: true, force: true }); });
  await assert.rejects(readNativeModels({ root: f.root, port: foreignBackend.port }), /native_catalog_identity/,
    'the control file must match the live instance identity');
  const control = JSON.parse(fs.readFileSync(controlFile(f.root), 'utf8'));
  fs.writeFileSync(controlFile(f.root), JSON.stringify({ ...control, token: '0'.repeat(64) }));
  await assert.rejects(readNativeModels({ root: f.root, port: f.backend.port }), /native_catalog_unavailable/,
    'a stale receipt token is rejected by the live backend');
  await f.backend.close();
  const restarted = await startBackend({ root: f.root, port: f.backend.port, log: () => {} });
  t.after(() => restarted.close());
  const fresh = JSON.parse(fs.readFileSync(controlFile(f.root), 'utf8'));
  assert.notEqual(fresh.instanceId, control.instanceId);
  assert.notEqual(fresh.token, control.token);
  const after = await readNativeModels({ root: f.root, port: f.backend.port });
  assert.equal(after.status, 'empty', 'a restarted backend reports only its own observations');
  const legacy = await (async () => {
    const server = require('node:http').createServer((req, res) => {
      if (req.url === '/health') { res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ...runtimeIdentity(f.root), instanceId: 'legacy', managementProtocol: 1, activeRequests: 0, draining: false })); return; }
      res.writeHead(404); res.end();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return server;
  })();
  t.after(() => legacy.close());
  const unsupported = await readNativeModels({ root: f.root, port: legacy.address().port });
  assert.equal(unsupported.status, 'unsupported', 'an older backend without the capability reports unsupported');
});

test('backend observations remain scoped to the live instance', async t => {
  const f = await backendFixture(t);
  await fetch(f.base + API + 'GetCliModelConfigs', { method: 'POST', body: 'trigger' });
  const first = await readNativeModels({ root: f.root, port: f.backend.port });
  assert.equal(first.status, 'ready');
  f.setPayload([]);
  const control = JSON.parse(fs.readFileSync(controlFile(f.root), 'utf8'));
  const raw = await fetch(f.base + '/_runtime/native-models', { headers: { authorization: 'Bearer ' + control.token } });
  const body = await raw.json();
  assert.ok(body.models.length > 0, 'backend records persist per instance until replaced by fresh observations');
});

test('readNativeModels drops invalid family fields instead of failing', async t => {
  const natives = { clientModelConfigs: [
    { modelUid: 'ok-m', label: 'OK', modelInfo: { harnessUids: [], isModelRouter: false, modelFamilyUid: 'ok-fam' },
      modelFamilyMetadata: { modelFamilyLabel: 'OK Fam', entries: [{ key: 'Effort', value: { order: 0, name: 'Low' } }] } },
    { modelUid: 'bad-m', label: 'Bad', modelInfo: { harnessUids: [], isModelRouter: false, modelFamilyUid: 'x'.repeat(300) } },
  ] };
  const f = await backendFixture(t, { natives });
  await fetch(f.base + API + 'GetCliModelConfigs', { method: 'POST', body: 'trigger' });
  const result = await readNativeModels({ root: f.root, port: f.backend.port });
  const ok = result.models.find(entry => entry.uid === 'ok-m');
  assert.equal(ok?.familyUid, 'ok-fam');
  assert.equal(ok?.familyLabel, 'OK Fam');
  assert.deepEqual(ok?.modelEffortDimension, { order: 0, name: 'Low' });
  const bad = result.models.find(entry => entry.uid === 'bad-m');
  assert.equal(bad?.familyUid, undefined, 'oversized familyUid dropped');
});

test('readNativeModels retries a reset pooled connection once and still fails on other errors', async () => {
  const reset = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });
  let calls = 0;
  const flaky = async () => { calls++; if (calls === 1) throw reset(); return new Response(JSON.stringify({ service: 'other' })); };
  await assert.rejects(readNativeModels({ root: os.tmpdir(), port: 1, request: flaky }), /native_catalog_identity/);
  assert.equal(calls, 2, 'one retry after the reset, then the identity check runs');
  let refused = 0;
  const down = async () => { refused++; throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
  await assert.rejects(readNativeModels({ root: os.tmpdir(), port: 1, request: down }), /fetch failed/);
  assert.equal(refused, 1, 'a refused connection is not retried');
});

test('nativeSetSignature changes only with the native set, not call order', () => {
  const { nativeSetSignature } = require('../src/runtime/native-models.cjs');
  const a = [{ uid: 'x', label: 'X', disabled: false }, { uid: 'y', label: 'Y' }];
  const b = [{ uid: 'y', label: 'Y' }, { uid: 'x', label: 'X', disabled: false }];
  assert.equal(nativeSetSignature(a), nativeSetSignature(b), 'order-insensitive');
  assert.notEqual(nativeSetSignature(a), nativeSetSignature([{ uid: 'x', label: 'X' }]), 'set change detected');
  assert.notEqual(nativeSetSignature(a), nativeSetSignature([{ uid: 'x', label: 'X', disabled: true }, { uid: 'y', label: 'Y' }]),
    'disabled flag is part of the signature');
  assert.notEqual(nativeSetSignature(a), nativeSetSignature([{ uid: 'x', label: 'X2' }, { uid: 'y', label: 'Y' }]),
    'label change detected');
});


test('renewOwnerLease sends the bearer token and extension owner pid without throwing on failures', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dmp-owner-lease-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const token = 'd'.repeat(64);
  fs.writeFileSync(controlFile(root), JSON.stringify({ instanceId: 'i', rootId: 'r', sourceId: 's', token }), { mode: 0o600 });
  const calls = [];
  const ok = await renewOwnerLease({ root, port: 39852, ownerPid: 4321, request: async (url, options = {}) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ instanceId: 'i' }), { status: 200 });
  } });
  assert.equal(ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:39852/_runtime/owner');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.authorization, 'Bearer ' + token);
  assert.equal(calls[0].options.headers['x-dmp-owner'], '4321');

  calls.length = 0;
  fs.rmSync(controlFile(root));
  assert.equal(await renewOwnerLease({ root, request: async () => { calls.push(1); throw new Error('must not be called'); } }), false,
    'a missing control file performs no request');
  fs.writeFileSync(controlFile(root), JSON.stringify({ instanceId: 'i', token: 'not-a-token' }));
  assert.equal(await renewOwnerLease({ root, request: async () => { calls.push(1); throw new Error('must not be called'); } }), false,
    'an invalid control token performs no request');
  assert.deepEqual(calls, []);
  fs.writeFileSync(controlFile(root), JSON.stringify({ instanceId: 'i', rootId: 'r', sourceId: 's', token }));
  assert.equal(await renewOwnerLease({ root, request: async () => { throw new Error('connection refused'); } }), false,
    'request rejection is swallowed');
});

test('readNativeModels sends the extension host owner pid with the authenticated poll', async t => {
  const f = await backendFixture(t);
  const calls = [];
  const observingRequest = async (url, options = {}) => {
    calls.push({ url, headers: { ...(options.headers || {}) } });
    return fetch(url, options);
  };
  await readNativeModels({ root: f.root, port: f.backend.port, request: observingRequest, ownerPid: 4321 });
  let nativeCall = calls.find(call => call.url.endsWith('/_runtime/native-models'));
  assert.equal(nativeCall?.headers['x-dmp-owner'], '4321');
  calls.length = 0;
  await readNativeModels({ root: f.root, port: f.backend.port, request: observingRequest });
  nativeCall = calls.find(call => call.url.endsWith('/_runtime/native-models'));
  assert.equal(nativeCall?.headers['x-dmp-owner'], String(process.pid));
});
