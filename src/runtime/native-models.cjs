'use strict';
const fs = require('node:fs');
const { runtimeIdentity, controlFile, PORT } = require('./backend.cjs');

// Owner lease renewal is independent of native-model synchronization: even a
// disabled extension heartbeat keeps CLI sessions pointed at the shared backend
// alive. Every failure is deliberately ignored; recovery/spawning belongs to
// the enabled runtime manager, never to this heartbeat.
async function renewOwnerLease({ root, port = PORT, request = fetch, ownerPid = process.pid, timeoutMs = 2000 } = {}) {
  let control;
  try { control = JSON.parse(fs.readFileSync(controlFile(root), 'utf8')); } catch { return false; }
  if (!control || typeof control !== 'object' || !/^[a-f0-9]{64}$/.test(control.token || '')) return false;
  try {
    const response = await request('http://127.0.0.1:' + port + '/_runtime/owner', { method: 'POST',
      headers: { authorization: 'Bearer ' + control.token, 'x-dmp-owner': String(ownerPid) },
      signal: AbortSignal.timeout(timeoutMs) });
    try { await response?.body?.cancel?.(); } catch {}
    return response?.status === 200;
  } catch { return false; }
}
async function readNativeModels({ root, port = PORT, signal, request = fetch, ownerPid = process.pid }) {
  const timeout = signal ? AbortSignal.any([signal, AbortSignal.timeout(2000)]) : AbortSignal.timeout(2000);
  const base = 'http://127.0.0.1:' + port;
  // A pooled keep-alive socket to a runtime that just restarted on the same port
  // fails once with a reset; these GETs are idempotent, so retry that case once.
  const send = async (url, headers) => {
    try { return await request(url, { signal: timeout, headers, redirect: 'error' }); }
    catch (error) {
      if (timeout.aborted || !/ECONNRESET|UND_ERR_SOCKET|socket hang up|other side closed/i.test([error?.cause?.code, error?.cause?.message, error?.message].join(' '))) throw error;
      return request(url, { signal: timeout, headers, redirect: 'error' });
    }
  };
  const read = async (url, headers) => {
    const response = await send(url, headers);
    if (!response.ok) throw new Error('native_catalog_unavailable');
    const chunks = []; let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 4 * 1024 * 1024) throw new Error('native_catalog_too_large');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
  const health = await read(base + '/health');
  const expected = runtimeIdentity(root);
  if (health.service !== expected.service || health.rootId !== expected.rootId || !health.instanceId) throw new Error('native_catalog_identity');
  if (health.nativeModelsProtocol !== 1) return { status: 'unsupported', models: [] };
  const control = JSON.parse(fs.readFileSync(controlFile(root), 'utf8'));
  if (control.rootId !== health.rootId || control.instanceId !== health.instanceId || control.sourceId !== health.sourceId || !/^[a-f0-9]{64}$/.test(control.token || '')) throw new Error('native_catalog_identity');
  const data = await read(base + '/_runtime/native-models', { authorization: 'Bearer ' + control.token, 'x-dmp-owner': String(ownerPid) });
  if (data.instanceId !== health.instanceId || !Array.isArray(data.models)) throw new Error('native_catalog_identity');
  const models = data.models.map(entry => {
    if (!entry || typeof entry.uid !== 'string' || !entry.uid || entry.uid.length > 256 || /^(?:fusion-)?dmp-/.test(entry.uid) ||
      typeof entry.disabled !== 'boolean' || typeof entry.isModelRouter !== 'boolean' || !Array.isArray(entry.harnessUids) ||
      entry.harnessUids.some(uid => typeof uid !== 'string')) throw new Error('native_catalog_invalid');
    const next = { uid: entry.uid, label: typeof entry.label === 'string' ? entry.label : entry.uid,
      disabled: entry.disabled, isModelRouter: entry.isModelRouter, harnessUids: entry.harnessUids };
    if (typeof entry.familyUid === 'string' && entry.familyUid && entry.familyUid.length <= 256) next.familyUid = entry.familyUid;
    if (typeof entry.familyLabel === 'string' && entry.familyLabel && entry.familyLabel.length <= 256) next.familyLabel = entry.familyLabel;
    const effort = entry.modelEffortDimension;
    if (effort && Number.isSafeInteger(effort.order) && effort.order >= 0 && effort.order <= 0x7fffffff &&
        typeof effort.name === 'string' && effort.name)
      next.modelEffortDimension = { order: effort.order, name: effort.name };
    const d = entry.sidekickDimension;
    if (d && Number.isSafeInteger(d.order) && d.order >= 0 && d.order <= 0x7fffffff && typeof d.name === 'string' && d.name &&
      (d.fastModeOrder === undefined || Number.isSafeInteger(d.fastModeOrder) && d.fastModeOrder >= 0))
      next.sidekickDimension = { order: d.order, name: d.name, fastModeOrder: d.fastModeOrder };
    if (entry.fusionMetadata !== undefined) {
      if (!Array.isArray(entry.fusionMetadata)) throw new Error('native_catalog_invalid');
      const validMeta = [];
      const seenKeys = new Set();
      for (const item of entry.fusionMetadata) {
        if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.key !== 'string' ||
            !Number.isSafeInteger(item.order) || item.order < 0 || item.order > 0x7fffffff ||
            typeof item.name !== 'string' ||
            (item.controlType !== undefined && (!Number.isSafeInteger(item.controlType) || item.controlType < 0 || item.controlType > 0x7fffffff)) ||
            seenKeys.has(item.key)) {
          throw new Error('native_catalog_invalid');
        }
        seenKeys.add(item.key);
        validMeta.push({ key: item.key, order: item.order, name: item.name, controlType: item.controlType ?? 0 });
      }
      next.fusionMetadata = validMeta;
    }
    if (Number.isSafeInteger(entry.maxTokens) && entry.maxTokens > 0) next.maxTokens = entry.maxTokens;
    if (Number.isSafeInteger(entry.maxOutputTokens) && entry.maxOutputTokens > 0) next.maxOutputTokens = entry.maxOutputTokens;
    if (entry.supportsImages === true) next.supportsImages = true;
    return next;
  });
  return { status: models.length ? 'ready' : 'empty', models };
}
// Signature used to gate host-catalog refreshes: the 3s native poll only
// refreshes when the observed native set actually changes. Callers pass
// Map.values() iterators, not arrays, so any iterable is materialized first.
function nativeSetSignature(entries) {
  const list = Array.isArray(entries) ? entries
    : entries != null && typeof entries[Symbol.iterator] === 'function' ? Array.from(entries) : [];
  return list.map(entry =>
    `${entry?.uid ?? ''}\u0000${entry?.label ?? ''}\u0000${entry?.disabled === true}`)
    .sort().join('\u0001');
}
// Server-side model release detection. Startup population is multi-phase —
// renderer catalog entries land within seconds of window load while CLI-only
// entries depend on whenever GetCliModelConfigs next flows — so observations
// inside the grace window only extend the baseline, and the very first
// harnessed snapshot is absorbed whenever it arrives: the CLI-side fill can
// happen long after any wall-clock window, and mistaking it for a release
// would hijack the user's freshly opened conversation. After priming,
// harnessed uids never seen before mean a release. The high-water set keeps
// backend-restart regrowth and server-side re-adds from counting as new.
// Harnessless entries are unrunnable internals, derived model routers are
// already covered by their base variant, and disabled entries need no CLI
// refresh — none of them count as a release signal.
const RELEASE_GRACE_MS = 3 * 60 * 1000;

function createNativeReleaseWatch({ graceMs = RELEASE_GRACE_MS, now = Date.now } = {}) {
  const startedAt = now();
  const seen = new Set();
  let harnessedPrimed = false;
  return {
    observe(entries) {
      const uids = [];
      for (const entry of entries) {
        if (!entry || typeof entry.uid !== 'string' || !entry.uid) continue;
        if (!Array.isArray(entry.harnessUids) || !entry.harnessUids.length) continue;
        if (entry.isModelRouter === true) continue;
        if (entry.disabled === true) continue;
        uids.push(entry.uid);
      }
      if (!harnessedPrimed) {
        if (!uids.length) return [];
        harnessedPrimed = true;
        for (const uid of uids) seen.add(uid);
        return [];
      }
      if (now() - startedAt < graceMs) {
        for (const uid of uids) seen.add(uid);
        return [];
      }
      const added = [];
      for (const uid of uids) {
        if (seen.has(uid)) continue;
        seen.add(uid);
        added.push(uid);
      }
      return added;
    },
  };
}
module.exports = { readNativeModels, renewOwnerLease, nativeSetSignature, createNativeReleaseWatch, RELEASE_GRACE_MS };
