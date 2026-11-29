'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
const pickerRefreshModule = require('../src/runtime/picker-refresh.cjs');
// The real signature and release-watch implementations: stubbing them hid the
// MapIterator bug (a Map.values() iterator collapsing to a constant empty
// signature) — integration tests must exercise the production code paths.
const realNativeModelsModule = require('../src/runtime/native-models.cjs');
const next = () => new Promise(resolve => setImmediate(resolve));

function fixture(t, initial = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dmp-ext-'));
  const extensionPath = path.resolve(__dirname, '..');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify(initial.config ?? { providers: [] }));
  fs.writeFileSync(path.join(root, 'runtime-control.json'), JSON.stringify({
    instanceId: 'i', rootId: 'r', sourceId: 's', token: 'c'.repeat(64),
  }), { mode: 0o600 });
  const commands = new Map(), logs = [], notices = [], errors = [], watchers = [], intervals = [];
  const intervalHandles = new Map(), clearedIntervals = [];
  let nextIntervalId = 1;
  const setIntervalStub = (fn, ms) => {
    const timer = { id: nextIntervalId++, ref() { return this; }, unref() { return this; } };
    const entry = { fn, ms, timer, cleared: false };
    intervals.push(entry);
    intervalHandles.set(timer, entry);
    return timer;
  };
  const clearIntervalStub = timer => {
    clearedIntervals.push(timer);
    const entry = intervalHandles.get(timer);
    if (entry) entry.cleared = true;
  };
  const fireInterval = timer => {
    const entry = intervalHandles.get(timer);
    if (!entry || entry.cleared) throw new Error('interval is not active');
    entry.fn();
  };
  const agentEnv = { ...(initial.agentEnv || {}) };
  const updates = [];
  const settings = {
    get: (key, fallback) => key === 'agentEnv' ? agentEnv : key === 'agentPreferences' ? {} : fallback,
    update: async (key, value) => { updates.push({ key, value }); if (key === 'agentEnv') Object.assign(agentEnv, value); },
  };
  const state = new Map();
  const vscode = {
    ConfigurationTarget: { Global: 1 },
    StatusBarAlignment: { Right: 2 },
    workspace: { getConfiguration: section => section === 'http' ? { get: () => '' } : settings,
      onDidChangeConfiguration: () => ({ dispose() {} }) },
    extensions: { getExtension: id => {
      if (id === 'local.devin-fusion-byok') return initial.legacy ? { isActive: true } : undefined;
      if (id === 'codeium.windsurf') return { extensionPath: '/native', packageJSON: { main: 'main.js', version: 'test' } };
      return undefined;
    } },
    env: { appRoot: initial.appRoot || '/fake-approot' },
    commands: { registerCommand: (id, fn) => { commands.set(id, fn); return { dispose() {} }; },
      executeCommand: async id => { calls.executed.push(id); } },
    window: {
      createOutputChannel: () => ({ appendLine: v => logs.push(v), show() {}, dispose() {} }),
      createStatusBarItem: () => ({ show() {}, dispose() {} }),
      showInformationMessage: async text => { notices.push(text); return undefined; },
      showErrorMessage: async text => { errors.push(text); return undefined; },
    },
  };
  const identity = { service: 'devin-model-picker', version: '0.1.0', sourceId: 's', networkId: 'n', rootId: 'r' };
  let refuseHealth = false;
  let crashPending = initial.crashAfterActivation === true;
  let fetchImpl = async (url, options = {}) => {
    calls.fetchUrls.push(url);
    calls.fetchRequests.push({ url, options });
    if (String(url).endsWith('/health') && refuseHealth) {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    }
    if (String(url).endsWith('/_runtime/owner') && crashPending) {
      crashPending = false;
      refuseHealth = true;
    }
    return new Response(JSON.stringify({ ...identity, managementProtocol: 1, instanceId: 'i', activeRequests: 0, draining: false }));
  };
  const calls = { apply: [], remove: [], acp: [], ls: [], host: [], refresh: [], executed: [], nativeReads: 0, fetchUrls: [], fetchRequests: [], spawn: [] };
  const native = { models: initial.nativeModels || [], release: initial.nativeRelease || [] };
  let nativeFailures = initial.nativeFailures || 0;
  let acpInstalled = { dispose() { calls.acpDisposed = (calls.acpDisposed || 0) + 1; } };
  const overrides = {
    vscode,
    'node:fs': { ...fs, watchFile: (_f, _o, cb) => watchers.push(cb), unwatchFile: () => {} },
    'node:child_process': { spawn: (...args) => {
      calls.spawn.push(args);
      refuseHealth = false;
      const c = new EventEmitter(); c.unref = () => {}; return c;
    } },
    './inject.cjs': {
      applyInjection: options => { calls.apply.push(options); return { ok: true, changed: true }; },
      removeInjection: options => { calls.remove.push(options); return initial.removeResult ?? { changed: true }; },
    },
    './runtime/acp-injection.cjs': { installAcpInjection: async options => { calls.acp.push(options); return acpInstalled; } },
    './runtime/ls-injection.cjs': { installLsInjection: async options => {
      calls.ls.push(options); await options.createBridge(1234);
      return { status: { state: 'ready' }, dispose: async () => { calls.lsDisposed = (calls.lsDisposed || 0) + 1; } };
    } },
    './runtime/bridge.cjs': { createLsBridge: async (_p, o) => { calls.bridge = o; return { port: 4567, close() {} }; } },
    './runtime/backend.cjs': { runtimeIdentity: () => identity, controlFile: r => path.join(r, 'runtime-control.json'), PORT: 39852, MANAGEMENT_PROTOCOL: 1 },
    './runtime/host-catalog.cjs': { installHostCatalog: options => {
      calls.host.push(options); return { refresh: async () => { calls.refresh.push(1); }, dispose() {} };
    } },
    './runtime/native-models.cjs': { ...realNativeModelsModule,
      readNativeModels: async () => {
        calls.nativeReads++;
        if (nativeFailures > 0) { nativeFailures--; throw new Error('backend gone'); }
        return { status: 'ready', models: native.models };
      },
      createNativeReleaseWatch: () => ({ observe: entries => { calls.releaseObserved = [...entries].map(entry => entry?.uid); return native.release; } }) },
    // The real refresh logic, but with the 1.5s debounce and 65s CLI cache
    // window collapsed so a test does not wait them out.
    './runtime/picker-refresh.cjs': { ...pickerRefreshModule,
      createPickerRefresh: options => pickerRefreshModule.createPickerRefresh({ ...options,
        schedule: fn => setTimeout(fn, 0), cancel: timer => clearTimeout(timer) }) },
    './lifecycle/host-disabled.cjs': { isHostDisabled: () => hostDisabled },
  };
  let hostDisabled = initial.hostDisabled === true;
  const filename = path.resolve(extensionPath, 'src/extension.cjs');
  const realRequire = createRequire(filename);
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module, exports: module.exports, process, Buffer, URL,
    AbortController, AbortSignal,
    setInterval: setIntervalStub,
    clearInterval: clearIntervalStub,
    setTimeout: (fn, _ms) => setTimeout(fn, 0), clearTimeout,
    fetch: (...args) => fetchImpl(...args),
    require: name => Object.hasOwn(overrides, name) ? overrides[name] : realRequire(name),
  }, { filename });
  const context = { globalStorageUri: { fsPath: root }, extensionPath, subscriptions: [],
    globalState: { get: (k, fb) => state.has(k) ? state.get(k) : fb,
      update: async (k, v) => v === undefined ? state.delete(k) : state.set(k, v) } };
  t.after(async () => { try { await module.exports.deactivate(); } catch {} context.subscriptions.forEach(s => s.dispose?.()); });
  return { ...module.exports, context, root, commands, logs, notices, errors, calls, agentEnv, updates, native, intervals,
    clearedIntervals, fireInterval,
    setHostDisabled: value => { hostDisabled = value === true; },
    settle: async (ticks = 30) => { for (let i = 0; i < ticks; i++) await next(); },
    until: async (fn, ticks = 200) => { for (let i = 0; i < ticks && !fn(); i++) await next(); } };
}

test('an active legacy extension blocks activation with a Chinese error', async t => {
  const f = fixture(t, { legacy: true });
  await f.activate(f.context);
  assert.ok(f.errors.some(text => text.includes('检测到旧版 Devin Fusion BYOK 仍在启用')));
  assert.equal(f.calls.apply.length, 0);
  assert.equal(f.commands.size, 0, 'no commands registered');
});

test('activation applies the picker injection, installs local ACP + LS hooks, and owns agentEnv', async t => {
  const f = fixture(t);
  await f.activate(f.context);
  await f.settle();
  assert.equal(f.calls.apply.length, 1);
  assert.equal(f.calls.apply[0].appRoot, '/fake-approot');
  assert.ok(f.calls.apply[0].source.endsWith(path.join('media', 'picker.js')));
  assert.ok(f.notices.some(text => text.includes('选择器已更新')), 'reload notice shown');
  assert.equal(f.calls.acp.length, 1, 'ACP injection installed locally without remote support');
  assert.equal(f.calls.acp[0].apiServerUrl, 'http://127.0.0.1:39852');
  assert.equal(f.calls.ls.length, 1, 'LS injection installed after backend is healthy');
  assert.equal(f.agentEnv['devin-cli'].WINDSURF_API_SERVER_URL, 'http://127.0.0.1:39852');
  for (const id of ['devinModelPicker.openSettings', 'devinModelPicker.reinject', 'devinModelPicker.disable']) {
    assert.ok(f.commands.has(id), id);
  }
  const receipt = JSON.parse(fs.readFileSync(path.join(f.root, 'settings-restore.json'), 'utf8'));
  assert.ok(receipt.changes.some(change => change.path.join('.') === 'devin.acp.agentEnv.devin-cli.WINDSURF_API_SERVER_URL'));
});

test('disable restores owned settings, removes the injection and disposes hooks', async t => {
  const f = fixture(t);
  await f.activate(f.context);
  await f.settle();
  await f.commands.get('devinModelPicker.disable')();
  const saved = JSON.parse(fs.readFileSync(path.join(f.root, 'config.json'), 'utf8'));
  assert.equal(saved.enabled, false);
  assert.equal(f.calls.remove.length, 1);
  assert.equal(f.agentEnv['devin-cli'].WINDSURF_API_SERVER_URL, undefined, 'agentEnv restored via receipt');
  assert.equal(f.calls.lsDisposed, 1);
  assert.ok(f.calls.acpDisposed >= 1);
  assert.ok(f.notices.some(text => text.includes('已停用')));
});

test('deactivate on a host-panel disable restores settings, removes the injection and reloads', async t => {
  const f = fixture(t);
  await f.activate(f.context);
  await f.settle();
  assert.equal(f.calls.remove.length, 0);
  assert.ok(f.agentEnv['devin-cli'].WINDSURF_API_SERVER_URL);
  f.setHostDisabled(true);
  await f.deactivate();
  assert.equal(f.calls.remove.length, 1, 'panel disable removes workbench injection');
  assert.ok(f.calls.executed.includes('workbench.action.reloadWindow'),
    'the current window reloads so injected listeners are dropped');
  assert.equal(f.agentEnv['devin-cli'].WINDSURF_API_SERVER_URL, undefined, 'agentEnv restored via receipt');
  const saved = JSON.parse(fs.readFileSync(path.join(f.root, 'config.json'), 'utf8'));
  assert.notEqual(saved.enabled, false, 'panel disable does not flip config.enabled');
});

test('deactivate on a host-panel disable without disk changes still reloads the current window', async t => {
  const f = fixture(t, { removeResult: { changed: false } });
  await f.activate(f.context);
  await f.settle();
  f.setHostDisabled(true);
  await f.deactivate();
  assert.equal(f.calls.remove.length, 1);
  assert.ok(f.calls.executed.includes('workbench.action.reloadWindow'),
    'a second window removed nothing from disk but still runs the injected listeners');
});

test('deactivate on reload keeps settings and the injection', async t => {
  const f = fixture(t);
  await f.activate(f.context);
  await f.settle();
  const url = f.agentEnv['devin-cli'].WINDSURF_API_SERVER_URL;
  await f.deactivate();
  assert.equal(f.calls.remove.length, 0, 'reload must not strip the injection');
  assert.equal(f.agentEnv['devin-cli'].WINDSURF_API_SERVER_URL, url);
  assert.ok(!f.calls.executed.includes('workbench.action.reloadWindow'),
    'a plain reload must not schedule another one');
});

test('a server-side native release fires the picker refresh conversation', async t => {
  const f = fixture(t, {
    nativeModels: [{ uid: 'swe-9', label: 'SWE-9', disabled: false, isModelRouter: false, harnessUids: ['swe-9p0'] }],
    nativeRelease: ['swe-9'],
  });
  await f.activate(f.context);
  await f.until(() => f.calls.releaseObserved);
  assert.deepEqual(f.calls.releaseObserved, ['swe-9'], 'the watch observes the merged native entries');
  await f.until(() => f.calls.executed.includes('devin.newConversation'));
  assert.ok(f.calls.executed.includes('devin.newConversation'),
    'a release starts a new conversation so fresh CLI sessions list it');
});

test('routine native sync without a release never starts a conversation', async t => {
  const f = fixture(t, {
    nativeModels: [{ uid: 'swe-2', label: 'SWE-2', disabled: false, isModelRouter: false, harnessUids: ['swe-1p6'] }],
  });
  await f.activate(f.context);
  await f.until(() => f.calls.releaseObserved);
  await f.settle();
  assert.deepEqual(f.calls.releaseObserved, ['swe-2']);
  assert.ok(!f.calls.executed.includes('devin.newConversation'));
});

test('the host catalog refresh fires through the real native signature for merged entries', async t => {
  const f = fixture(t, {
    nativeModels: [{ uid: 'swe-2', label: 'SWE-2', disabled: false, isModelRouter: false, harnessUids: ['swe-1p6'] }],
  });
  await f.activate(f.context);
  await f.settle();
  // enable() refreshes once at startup; the native sync must refresh again
  // because the merged native entries changed the signature — if the
  // Map.values() iterator collapsed to a constant empty signature this
  // second refresh would never happen.
  assert.ok(f.calls.refresh.length >= 2,
    `expected the host catalog refresh on native entries, got ${f.calls.refresh.length}`);
});

test('a failed native poll does not replace a backend whose health endpoint still answers', async t => {
  const f = fixture(t, { nativeFailures: 1 });
  await f.activate(f.context);
  await f.until(() => f.calls.fetchUrls.filter(url => url.endsWith('/health')).length >= 2);
  await f.settle();
  assert.ok(f.calls.nativeReads >= 1, 'the startup native poll failed before the health probe');
  assert.equal(f.calls.spawn.length, 0, 'a reachable backend is never respawned');
  assert.equal(f.calls.fetchUrls.filter(url => url.endsWith('/health')).length, 2,
    'only activation and the reachability probe hit health; ensureBackend never starts');
  assert.equal(f.calls.fetchUrls.filter(url => url.endsWith('/_runtime/owner')).length, 1,
    'only the activation handshake registers the owner; recovery does not run');
  assert.equal(f.logs.some(line => line.includes('runtime-recovered')), false);
});

test('a failed native poll respawns an unreachable backend and the next poll restores the catalog', async t => {
  const f = fixture(t, { nativeFailures: 1, crashAfterActivation: true,
    nativeModels: [{ uid: 'swe-2', label: 'SWE-2', disabled: false, isModelRouter: false, harnessUids: ['swe-1p6'] }] });
  await f.activate(f.context);
  await f.until(() => f.calls.spawn.length === 1
    && f.calls.fetchUrls.filter(url => url.endsWith('/_runtime/owner')).length >= 2
    && f.logs.some(line => line.includes('runtime-recovered')));
  assert.equal(f.calls.spawn[0][1][2], String(process.pid), 'the replacement backend is owned by this extension host');
  assert.equal(f.calls.fetchUrls.filter(url => url.endsWith('/health')).length, 4,
    'activation, recovery probe, failed ensure probe and post-spawn probe each hit health once');
  await f.settle();
  const sync = f.intervals.find(entry => entry.ms === 3000);
  assert.ok(sync, 'native sync interval is registered');
  const refreshes = f.calls.refresh.length;
  sync.fn();
  await f.until(() => f.calls.nativeReads >= 2);
  await f.settle();
  assert.ok(f.calls.refresh.length > refreshes, 'the successful next poll restores the ready native catalog');
});

test('the owner heartbeat continues after the extension is disabled', async t => {
  const f = fixture(t);
  await f.activate(f.context);
  await f.settle();
  const heartbeat = f.intervals.find(entry => entry.ms === 15000);
  assert.ok(heartbeat, 'the unconditional owner heartbeat interval is registered');
  assert.equal(f.clearedIntervals.includes(heartbeat.timer), false, 'activation leaves the heartbeat active');
  await f.commands.get('devinModelPicker.disable')();
  assert.equal(f.clearedIntervals.includes(heartbeat.timer), false,
    'disabling the extension must not clear the owner heartbeat');
  const before = f.calls.fetchRequests.filter(call => call.url.endsWith('/_runtime/owner')).length;
  f.fireInterval(heartbeat.timer);
  await f.until(() => f.calls.fetchRequests.filter(call => call.url.endsWith('/_runtime/owner')).length > before);
  const renewal = f.calls.fetchRequests.filter(call => call.url.endsWith('/_runtime/owner')).at(-1);
  assert.equal(renewal.options.method, 'POST');
  assert.equal(renewal.options.headers.authorization, 'Bearer ' + 'c'.repeat(64));
  assert.equal(renewal.options.headers['x-dmp-owner'], String(process.pid));
  assert.equal(f.calls.spawn.length, 0, 'the heartbeat never spawns or recovers the backend');
  await f.deactivate();
  assert.equal(f.clearedIntervals.includes(heartbeat.timer), false,
    'deactivate itself does not bypass subscription disposal');
  f.context.subscriptions.forEach(subscription => subscription.dispose?.());
  assert.ok(f.clearedIntervals.includes(heartbeat.timer),
    'subscription disposal after deactivate clears the heartbeat');
});
