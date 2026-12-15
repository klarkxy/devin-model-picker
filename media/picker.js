// Devin Model Picker — renderer-side card picker injected into Devin's
// workbench.html. Replaces the native model menu with a card grid that also
// drives the BYOK Fusion slots through the local backend (127.0.0.1:39852).
// CSP note: require-trusted-types-for 'script' is on — no HTML-string DOM APIs.
// Everything below is vanilla DOM building and <style>.textContent.
(() => {
'use strict';

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested under Node; the IIFE early-returns for require()).
// ---------------------------------------------------------------------------

const IDLIKE = label => typeof label === 'string' && !/\s/.test(label) && /[-_/]/.test(label);
const BRANDS = new Set(['claude', 'gpt', 'chatgpt', 'gemini', 'openai', 'anthropic',
  'google', 'meta', 'nvidia', 'xai', 'alibaba', 'moonshot']);
const VARIANT_WORDS = new Set(['flash', 'pro', 'mini', 'max', 'lite', 'lightning',
  'ultra', 'super', 'nano', 'turbo', 'fast', 'plus', 'preview', 'thinking',
  'instruct', 'coder', 'codex', 'air']);
const CASING = { deepseek: 'DeepSeek', openai: 'OpenAI', minimax: 'MiniMax',
  gpt: 'GPT', glm: 'GLM', swe: 'SWE', qwen: 'Qwen', kimi: 'Kimi', grok: 'Grok',
  claude: 'Claude', gemini: 'Gemini' };
const VERSION_NUMERIC = /^v?\d+(?:\.\d+)*$/i;
const VERSION_LETTER = /^[a-z]\d+(?:\.\d+)*$/i;

// cardName('Claude Opus 5.5') → { name: 'Opus', version: '5.5', variant: '' }
function cardName(label) {
  let text = String(label || '').trim();
  if (IDLIKE(text)) {
    const leaf = text.split('/').at(-1);
    const raw = leaf.split(/[-_]/).filter(Boolean);
    const joined = [];
    for (const token of raw) {
      if (/^\d{1,2}$/.test(token) && joined.length && /^\d{1,2}(?:\.\d{1,2})*$/.test(joined.at(-1))) {
        joined[joined.length - 1] += '.' + token;
      } else joined.push(token);
    }
    text = joined.map(token => CASING[token.toLowerCase()]
      || (/^o\d/.test(token) ? token : token.charAt(0).toUpperCase() + token.slice(1))).join(' ');
  }
  const tokens = text.split(/\s+/).flatMap(token => token.split('-')).filter(Boolean);
  const classified = tokens.map(raw => {
    const lower = raw.toLowerCase();
    return { raw, lower, brand: BRANDS.has(lower), variant: VARIANT_WORDS.has(lower) };
  });
  let version = '', versionSeen = false, nameCandidateSeen = false;
  const marked = classified.map(entry => {
    if (!versionSeen) {
      if (VERSION_NUMERIC.test(entry.raw)) {
        versionSeen = true; version = entry.raw.replace(/^v/i, '');
        return { ...entry, isVersion: true };
      }
      if (VERSION_LETTER.test(entry.raw) && nameCandidateSeen) {
        versionSeen = true; version = entry.raw.replace(/^[a-z]/i, '');
        return { ...entry, isVersion: true };
      }
    }
    if (!entry.brand && !entry.variant) nameCandidateSeen = true;
    else if (entry.brand) nameCandidateSeen = true; // a brand may precede a letter-version (e.g. 'K3' after 'Kimi')
    return { ...entry, isVersion: false };
  });
  const hasNameToken = marked.some(entry => !entry.brand && !entry.variant && !entry.isVersion);
  let name = '';
  const variantParts = [];
  for (const entry of marked) {
    if (entry.isVersion) continue;
    if (entry.brand && hasNameToken) continue;
    if (entry.variant) { variantParts.push(entry.raw); continue; }
    if (!name) { name = entry.raw; continue; }
    variantParts.push(entry.raw);
  }
  if (!name) {
    const firstBrand = marked.find(entry => entry.brand);
    name = firstBrand ? firstBrand.raw : (marked[0]?.raw || '');
    if (firstBrand) {
      // The brand promoted to name must not also appear in the variant list.
      let skipped = false;
      for (let index = 0; index < variantParts.length; index++) {
        if (!skipped && variantParts[index] === firstBrand.raw) { variantParts.splice(index, 1); skipped = true; }
      }
    }
  }
  return { name, version, variant: variantParts.join(' ') };
}

const EFFORT_SHORT = { none: 'Off', off: 'Off', minimal: 'Min', low: 'L',
  medium: 'M', high: 'H', xhigh: 'xH', max: 'Max', ultra: 'U' };
const EFFORT_NAMES = { none: 'None', off: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium',
  high: 'High', xhigh: 'XHigh', max: 'Max', ultra: 'Ultra' };
// Only known effort words get compact labels; family dimension names like
// Flash/Lightning keep their full word (cells render at 10px).
const effortLabel = effort => effort == null ? '' : (EFFORT_SHORT[String(effort).toLowerCase()] ?? String(effort));

function stripEffortSuffix(basis, effort) {
  const text = String(basis || '');
  if (!text || effort == null || effort === '') return text;
  const raw = String(effort);
  const lower = raw.toLowerCase();
  const suffixes = [];
  for (const suffix of [EFFORT_NAMES[lower], EFFORT_SHORT[lower], raw]) {
    if (suffix && !suffixes.includes(suffix)) suffixes.push(suffix);
  }
  suffixes.sort((a, b) => b.length - a.length);
  for (const suffix of suffixes) {
    if (text.endsWith(' ' + suffix)) return text.slice(0, -(suffix.length + 1));
  }
  return text;
}

const filterNorm = text => String(text || '').toLowerCase().replace(/[-._\s/]+/g, '');
const filterMatch = (needle, fields) => {
  const norm = filterNorm(needle);
  if (!norm) return true;
  return fields.some(field => filterNorm(field).includes(norm));
};

const cardKey = parts => [parts.name, parts.version, parts.variant].join('|').toLowerCase();

// Base label used for card naming: BYOK entries prefer their catalog label
// minus the "Provider · " prefix; without picker state, everything up to the
// last " · " is stripped. Native entries use familyLabel || label.
function baseLabel(model, byokEntry) {
  if (byokEntry) {
    const label = String(byokEntry.label || '');
    return label.replace(/^.*? · /, '');
  }
  const raw = String(model?.familyLabel || model?.label || '');
  if (String(model?.modelUid || '').startsWith('dmp-') && raw.includes(' · ')) {
    return raw.slice(raw.lastIndexOf(' · ') + 3);
  }
  return raw;
}

const VENDORS = { anthropic: '#d97757', openai: '#10a37f', google: '#4285f4',
  deepseek: '#4d6bfe', xai: '#9ca3af', zai: '#14b8a6', moonshot: '#8b5cf6',
  qwen: '#615ced', minimax: '#f43f5e', nvidia: '#76b900', windsurf: '#22d3ee',
  meta: '#76b900', other: '#6b7280' };
const VENDOR_HINTS = [
  [/claude|anthropic/i, 'anthropic'], [/gpt|openai|chatgpt/i, 'openai'],
  [/gemini|google/i, 'google'], [/deepseek/i, 'deepseek'], [/grok|xai/i, 'xai'],
  [/glm|zai|zhipu/i, 'zai'], [/kimi|moonshot/i, 'moonshot'], [/qwen/i, 'qwen'],
  [/minimax/i, 'minimax'], [/llama|nemotron|meta/i, 'meta'], [/swe|windsurf/i, 'windsurf'],
];
function vendorOf(model, byokEntry) {
  if (!byokEntry && typeof model?.provider === 'string' && VENDORS[model.provider]) return model.provider;
  const hay = [byokEntry?.family, byokEntry?.label, model?.familyLabel, model?.label].filter(Boolean).join(' ');
  for (const [pattern, vendor] of VENDOR_HINTS) if (pattern.test(hay)) return vendor;
  return 'other';
}

// Card subtitle: drop any leading "<Provider> · " so it doesn't duplicate the
// provider chip ('Magpie · Claude Opus 5.5 · Magpie' → 'Claude Opus 5.5 · Magpie').
function stripProvider(label) {
  const raw = String(label || '');
  const index = raw.indexOf(' · ');
  return index >= 0 ? raw.slice(index + 3) : raw;
}

// BYOK chip text. Catalog providerName once /picker/state is in; otherwise the
// prefix of the visibleModelConfigs label using the same last " · " cut as
// baseLabel, so a provider name that itself contains " · " is kept. Never "Devin".
function byokProviderName(byokEntry, model) {
  if (byokEntry) {
    return byokEntry.providerName || String(byokEntry.label || '').split(' · ')[0] || 'BYOK';
  }
  const raw = String(model?.label || '');
  const sep = raw.lastIndexOf(' · ');
  return sep > 0 ? raw.slice(0, sep) : 'BYOK';
}

function familyProviderLabel(family) {
  return family?.providerName || (family?.byok ? 'BYOK' : 'Devin');
}

function fusionSlotText(cand, ref) {
  let basis = cand?.familyLabel || '';
  if (!basis && cand?.label) basis = stripProvider(cand.label);
  basis = stripEffortSuffix(basis, cand?.effort);
  const parsed = cardName(basis || ref?.uid || '');
  const eff = cand?.effort != null ? effortLabel(cand.effort) : '';
  return [parsed.name, parsed.version, parsed.variant, eff].filter(Boolean).join(' ') || ref?.uid || '';
}

function clipboardStatus(writeText, uid) {
  const fail = { ok: false, text: '复制失败' };
  if (typeof writeText !== 'function' || uid == null || uid === '') return Promise.resolve(fail);
  return Promise.resolve().then(() => writeText(uid)).then(
    () => ({ ok: true, text: '已复制模型 ID：' + uid }),
    () => fail
  );
}

const HIDDEN_DISPLAY = new Set(['model-router', 'invisible', 'arena']);
const EFFORT_ORDER = { none: 0, off: 0, low: 1, medium: 2, high: 3, xhigh: 4, max: 5, ultra: 6, minimal: 7 };
const TOGGLE_LABELS = { 'fast mode': 'Fast', '1m context': '1M', 'thinking': 'Thinking',
  'prompt cache retention': 'Cache', 'speed': 'Speed' };
const toggleLabel = key => TOGGLE_LABELS[key.toLowerCase()] || key;

// Family dims split: the effort dimension is the named one whose key matches
// /effort/i (or the only named dim); unnamed dims are toggle switches.
function dimRoles(dims) {
  const entries = Object.entries(dims || {}).filter(([, v]) => v && typeof v === 'object');
  const named = entries.filter(([, v]) => typeof v.name === 'string' && v.name !== '');
  const effort = named.find(([key]) => /effort/i.test(key)) || (named.length === 1 ? named[0] : null);
  const toggles = entries.filter(([, v]) => !(typeof v.name === 'string' && v.name !== ''));
  return { effort, toggles };
}

// Aggregates a family's variants into { cells: [{order,label}], toggles: [key] }
// — one cell per distinct effort order, one toggle per unnamed dim whose order
// varies across variants.
function aggregateFamily(family) {
  const cells = new Map();
  const seen = new Map();
  for (const variant of family.variants) {
    if (variant.effortOrder != null && !cells.has(variant.effortOrder)) {
      cells.set(variant.effortOrder, { order: variant.effortOrder, label: effortLabel(variant.effort) });
    }
    for (const key of Object.keys(variant.toggles || {})) {
      const rec = seen.get(key) || { zero: false, nonzero: false };
      if ((variant.toggles[key] || 0) === 0) rec.zero = true; else rec.nonzero = true;
      seen.set(key, rec);
    }
  }
  family.cells = [...cells.values()].sort((a, b) => a.order - b.order);
  family.toggles = [...seen.entries()].filter(([, rec]) => rec.zero && rec.nonzero).map(([key]) => key);
  return family;
}

// Variant matching an effort order and toggle states; fewest toggle diffs wins.
function matchVariant(family, effortOrder, toggles) {
  const same = family.variants.filter(variant => variant.effortOrder === effortOrder && !variant.disabled);
  if (!same.length) return null;
  let best = same[0], bestScore = Infinity;
  for (const variant of same) {
    const score = (family.toggles || []).reduce(
      (n, key) => n + (((variant.toggles?.[key] || 0) !== (toggles?.[key] || 0)) ? 1 : 0), 0);
    if (score < bestScore) { best = variant; bestScore = score; }
  }
  return best;
}

// Exact variant for an effort order with every family toggle matching.
function exactVariant(family, effortOrder, toggles) {
  return family.variants.find(variant => variant.effortOrder === effortOrder && !variant.disabled
    && (family.toggles || []).every(key => (variant.toggles?.[key] || 0) === (toggles?.[key] || 0))) || null;
}

// Match a variant by effort name rather than family-local effort order. 'none'
// and 'off' are the same effort; missing/null only matches missing/null.
function matchByEffortName(family, effort, toggles) {
  const normalize = value => value == null ? null : String(value).toLowerCase() === 'none' ? 'off' : String(value).toLowerCase();
  const wanted = normalize(effort);
  const same = (family?.variants || []).filter(variant => normalize(variant.effort) === wanted && !variant.disabled);
  if (!same.length) return defaultVariant(family);
  return same.find(variant => (family.toggles || []).every(key =>
    (variant.toggles?.[key] || 0) === (toggles?.[key] || 0))) || same[0];
}

// Card-level switches (Fast, 1M, ...) rendered in the card's subtitle row. A
// switch is disabled when flipping it has no exact variant at the current effort.
function toggleSwitches(family, cardState, disabled, onFlip) {
  const row = el('span', 'dmp-togs');
  for (const key of family.toggles || []) {
    const on = (cardState.toggles[key] || 0) !== 0;
    const next = { ...cardState.toggles, [key]: on ? 0 : 1 };
    const pill = el('button', 'dmp-tog' + (on ? ' dmp-on' : ''));
    const track = el('span', 'dmp-tog-track');
    track.appendChild(el('span', 'dmp-tog-knob'));
    pill.appendChild(track);
    pill.appendChild(el('span', 'dmp-tog-txt', toggleLabel(key)));
    pill.setAttribute('aria-pressed', String(on));
    const target = cardState.effortOrder != null ? exactVariant(family, cardState.effortOrder, next) : null;
    if (disabled || (cardState.effortOrder != null && !target)) {
      pill.disabled = true;
      if (!disabled) pill.title = '当前强度没有' + toggleLabel(key) + '版本';
    } else pill.addEventListener('click', event => {
      event.stopPropagation();
      const previous = cardState.toggles;
      cardState.toggles = next;
      if (onFlip(target) === false) cardState.toggles = previous;
    });
    row.appendChild(pill);
  }
  return row;
}

// Groups filtered visibleModelConfigs into merged family cards.
// Each card: { cardKey, name, version, variant, families: [{ providerName,
// vendor, free, variants: [{ uid, label, effort, effortText, disabled,
// disabledReason, isDefault }] }] } preserving first-appearance order.
function groupCards(models, state) {
  const byok = state?.byok || {};
  const cards = new Map();
  for (const model of models || []) {
    const uid = model?.modelUid;
    if (typeof uid !== 'string' || !uid) continue;
    if (HIDDEN_DISPLAY.has(model.displayOption)) continue;
    if (uid.startsWith('fusion-')) continue;
    if (model.familyMetadata && typeof model.familyMetadata === 'object' && model.familyMetadata.Lead) continue;
    // UID prefix is the source of truth for BYOK, including the first render
    // before /picker/state arrives (byok[uid] is empty then).
    const isByok = uid.startsWith('dmp-');
    const byokEntry = isByok ? byok[uid] : undefined;
    // BYOK families are per provider+model (one dropdown entry each); native
    // families use the server familyUid. Families then merge across providers
    // into one card via cardKey.
    const familyUid = byokEntry && byokEntry.providerId && byokEntry.modelId
      ? 'byok:' + byokEntry.providerId + ':' + byokEntry.modelId
      : (model.familyUid || uid);
    const { effort: effortDim, toggles: toggleDims } = dimRoles(model.familyMetadata);
    const byokEffort = byokEntry ? byokEntry.effort : undefined;
    const nativeEffort = effortDim ? effortDim[1].name : undefined;
    const effort = byokEntry ? byokEffort : (nativeEffort ?? null);
    // BYOK's null-effort variant is the provider default and gets no cell;
    // every native effort order is a cell ('None' → Off).
    const effortOrder = byokEntry
      ? (byokEffort === null ? null
        : (effortDim ? effortDim[1].order : (EFFORT_ORDER[String(byokEffort).toLowerCase()] ?? 1e9)))
      : (effortDim ? effortDim[1].order : null);
    const toggles = Object.fromEntries(toggleDims.map(([key, val]) => [key, Number(val.order) || 0]));
    const providerName = isByok ? byokProviderName(byokEntry, model) : 'Devin';
    const variant = {
      uid, label: String(model.label || uid), effort, effortOrder, toggles,
      disabled: model.disabled === true, disabledReason: model.disabledReason,
      isDefault: byokEntry ? byokEntry.effort === null : model.isDefaultModelInFamily === true,
      free: model.modelCost?.type === 'free' || model.modelCost?.tier === 'free',
      supportsImages: model.supportsImages !== false,
      // Native variants keep their visibleModelConfigs entry — the host's
      // getCostTag prices exactly that object. BYOK never carries it, even
      // when state.byok has not loaded yet.
      native: !isByok, model: isByok ? undefined : model,
    };
    // BYOK labels carry the effort suffix ('… High'); the model id is the
    // stable name basis so every effort variant lands on the same card.
    const parsed = cardName(byokEntry?.modelId || baseLabel(model, byokEntry));
    const key = cardKey(parsed);
    if (!cards.has(key)) cards.set(key, { ...parsed, cardKey: key, prefKey: key, families: new Map() });
    const card = cards.get(key);
    if (!card.families.has(familyUid)) {
      card.families.set(familyUid, { providerName, vendor: vendorOf(model, byokEntry), variants: [], familyLabel: '',
        byok: isByok, providerId: byokEntry?.providerId || null, modelId: byokEntry?.modelId || null });
    }
    const family = card.families.get(familyUid);
    if (providerName && !family.providerName) family.providerName = providerName;
    if (!family.familyLabel) {
      // Subtitle: the family's own label — native familyLabel, or the BYOK
      // label minus provider prefix and trailing effort name.
      let base = byokEntry ? stripProvider(byokEntry.label || '') : String(model.familyLabel || stripProvider(model.label));
      if (byokEntry && nativeEffort && base.endsWith(' ' + nativeEffort)) base = base.slice(0, -nativeEffort.length - 1);
      family.familyLabel = base;
    }
    family.free = family.free || variant.free;
    family.variants.push(variant);
  }
  for (const card of cards.values()) {
    card.families = [...card.families.values()];
    for (const family of card.families) {
      family.variants.sort((a, b) => (a.effortOrder ?? 1e9) - (b.effortOrder ?? 1e9));
      aggregateFamily(family);
    }
  }
  return [...cards.values()];
}

// Default variant per family: null-effort BYOK variant, then
// isDefaultModelInFamily, then first enabled variant.
function defaultVariant(family) {
  const byokNull = family.variants.find(variant => variant.effort === null && !variant.disabled);
  if (byokNull) return byokNull;
  const flagged = family.variants.find(variant => variant.isDefault && !variant.disabled);
  if (flagged) return flagged;
  return family.variants.find(variant => !variant.disabled) || null;
}

// Initial variant for a card: the live selection, else the remembered pick
// (matched by effort name + toggles), else the family default.
function initialVariant(family, live, remembered) {
  return live || (remembered ? matchByEffortName(family, remembered.effort ?? null, remembered.toggles) : null) || defaultVariant(family);
}

// Stable per-family identity for card memory: native families share
// 'devin', BYOK families use the provider id. A BYOK family seen before
// /picker/state arrives has no provider id yet and gets no identity.
function familyIdentity(family) {
  return family?.byok ? (family.providerId ? 'b:' + family.providerId : null) : 'devin';
}

// Fusion candidates → merged model cards with per-provider families. BYOK
// families are keyed by candidate.familyKey and use its modelId as the card
// identity, exactly like single mode; native families use the matching
// visibleModelConfigs familyUid (fallback familyKey), with effort names from
// familyMetadata.Effort.name.
function groupFusion(candidates, nativeIndex) {
  const cards = new Map();
  for (const candidate of candidates || []) {
    const ref = candidate?.ref;
    if (!ref || typeof ref.uid !== 'string') continue;
    const nativeEntry = ref.kind === 'native' ? nativeIndex?.get(ref.uid) : undefined;
    // Family identity prefers the live visibleModelConfigs entry — backends
    // that drop family fields emit familyKey = uid; candidate fields are the
    // fallback when the entry is not in the visible list.
    const { effort: effortDim, toggles: toggleDims } = dimRoles(nativeEntry?.familyMetadata);
    const familyKey = (ref.kind === 'native' && nativeEntry?.familyUid) || candidate.familyKey || ref.uid;
    const effort = candidate.effort ?? (effortDim ? effortDim[1].name : null);
    // Same aggregation as single mode: BYOK null = default (no cell), native
    // effort orders become deduplicated cells.
    const effortOrder = ref.kind === 'byok'
      ? (candidate.effortOrder ?? (candidate.effort == null ? null : (EFFORT_ORDER[String(candidate.effort).toLowerCase()] ?? 1e9)))
      : (effortDim ? effortDim[1].order : (candidate.effortOrder ?? null));
    const toggles = Object.fromEntries(toggleDims.map(([key, val]) => [key, Number(val.order) || 0]));
    const familyKeyParts = String(candidate.familyKey || '').split(':');
    const byokModelId = ref.kind === 'byok' ? familyKeyParts.slice(2).join(':') : '';
    const nameBasis = ref.kind === 'byok'
      ? (byokModelId || stripEffortSuffix(candidate.legacyFamilyLabel || candidate.familyLabel || candidate.label, effort))
      : (nativeEntry?.familyLabel || candidate.familyLabel || candidate.label);
    const parsed = cardName(nameBasis);
    const canonical = cardKey(parsed);
    if (!cards.has(canonical)) cards.set(canonical, { ...parsed, cardKey: canonical, prefKey: canonical, families: new Map() });
    const card = cards.get(canonical);
    const key = (ref.kind === 'byok' ? 'b:' : 'n:') + familyKey;
    const vendor = ref.kind === 'byok'
      ? vendorOf(undefined, { label: candidate.label, family: candidate.familyLabel })
      : vendorOf(nativeEntry || { label: candidate.label, familyLabel: candidate.familyLabel });
    if (!card.families.has(key)) {
      card.families.set(key, { key, providerName: candidate.providerName || (ref.kind === 'byok' ? 'BYOK' : 'Devin'),
        vendor, variants: [], familyLabel: '', byok: ref.kind === 'byok',
        providerId: ref.kind === 'byok' ? familyKeyParts[1] || null : null,
        modelId: ref.kind === 'byok' ? byokModelId || null : null,
        free: false });
    }
    const family = card.families.get(key);
    if (!family.familyLabel) {
      let base = (ref.kind === 'native' && nativeEntry?.familyLabel) || candidate.familyLabel || stripProvider(candidate.label || '');
      if (!nativeEntry?.familyLabel && !candidate.familyLabel && effort && base.endsWith(' ' + effort)) base = base.slice(0, -effort.length - 1);
      family.familyLabel = base;
    }
    const free = nativeEntry?.modelCost?.type === 'free' || nativeEntry?.modelCost?.tier === 'free';
    family.free = family.free || free;
    family.variants.push({ ref, uid: ref.uid, label: candidate.label, effort, effortOrder, toggles,
      disabled: false, isDefault: ref.kind === 'byok' ? candidate.effort == null : nativeEntry?.isDefaultModelInFamily === true,
      free, native: ref.kind === 'native', model: ref.kind === 'native' ? nativeEntry : undefined });
  }
  for (const card of cards.values()) {
    card.families = [...card.families.values()];
    for (const family of card.families) {
      family.variants.sort((a, b) => (a.effortOrder ?? 1e9) - (b.effortOrder ?? 1e9));
      aggregateFamily(family);
    }
  }
  return [...cards.values()];
}

// Prefill fusion slots from the current picker value. Returns
// { lead, sidekick, startedInFusion }.
function prefillFusion(value, state, candidates) {
  const result = { lead: null, sidekick: null, startedInFusion: typeof value === 'string' && value.startsWith('fusion-') };
  if (typeof value !== 'string') return result;
  const slotMatch = /^fusion-dmp-([ab])$/.exec(value);
  const slots = state?.fusionSlots || {};
  const take = ref => ref && typeof ref.uid === 'string' ? { kind: ref.kind, uid: ref.uid } : null;
  if (slotMatch) {
    const slot = slots[slotMatch[1]];
    if (slot) { result.lead = take(slot.lead); result.sidekick = take(slot.sidekick); }
    return result;
  }
  const marker = value.lastIndexOf('-sidekick-');
  if (value.startsWith('fusion-') && marker > 'fusion-'.length) {
    const leadUid = value.slice('fusion-'.length, marker);
    const sideUid = value.slice(marker + '-sidekick-'.length);
    const leadOk = candidates?.leads?.some(item => item.ref.kind === 'native' && item.ref.uid === leadUid);
    const sideOk = candidates?.sidekicks?.some(item => item.ref.kind === 'native' && item.ref.uid === sideUid);
    if (leadOk) result.lead = { kind: 'native', uid: leadUid };
    if (sideOk) result.sidekick = { kind: 'native', uid: sideUid };
  }
  return result;
}

// Official pairing: the backend marks each native sidekick candidate with the
// lead uids whose official fusion router it observed (candidate.officialLeads).
// A native lead plus a sidekick outside that list — native or BYOK — is an
// unofficial pair routed through our own fusion-dmp slots.
function pairingTag(leadRef, sidekickCandidate) {
  if (!leadRef || leadRef.kind !== 'native' || !sidekickCandidate) return null;
  if (sidekickCandidate.ref?.kind === 'native' &&
      (sidekickCandidate.officialLeads || []).includes(leadRef.uid)) return 'official';
  return 'unofficial';
}

// Official fusion renderer entries label the trigger just "Fusion": the host
// picks familyLabel over label, so the pair inside "Fusion (Lead + Sidekick)"
// never shows. Extract it here (Fast variants already keep "Fast" inside).
// Accept 融合 and fullwidth parentheses so a zh-hans rewrite of the label
// still yields the pair.
function fusionPairLabel(model) {
  if (model?.familyUid !== 'fusion') return null;
  const match = /^(?:Fusion|融合)\s*[（(](.+)[)）]\s*$/i.exec(String(model?.label || ''));
  return match ? match[1].trim() : null;
}

// Prefer the trigger's own picker value (currentValue) over host.selectedModels:
// after an official pair switch, ACP may still report the previous uid in
// selectedModels while root.value has already moved.
function triggerSelectionUid(located, host) {
  const live = located?.root?.value;
  if (typeof live === 'string' && live) return live;
  const selected = Array.isArray(host?.selectedModels) ? host.selectedModels : [];
  return selected.length === 1 ? selected[0] : null;
}

function triggerPairText(located, host) {
  const uid = triggerSelectionUid(located, host);
  if (!uid) return null;
  const model = (host?.visibleModelConfigs || []).find(entry => entry?.modelUid === uid);
  return fusionPairLabel(model);
}

// Text nodes inside the classic-switch affordance, SVG chrome, or aria-hidden
// decorations are never the composer label.
function acceptTriggerTextNode(node) {
  if (!node?.nodeValue || !String(node.nodeValue).trim()) return false;
  const parent = node.parentElement;
  if (parent && typeof parent.closest === 'function') {
    if (parent.closest('[data-dmp-native-switch]')) return false;
    if (parent.closest('svg')) return false;
    if (parent.closest('[aria-hidden="true"]')) return false;
  }
  return true;
}

// Same cadence as refreshLocated: ACP confirmation lands around 100–300ms and
// official Fusion → Fusion leaves React's text node at "Fusion", so we must
// re-read labels after the round-trip even with no characterData mutation.
const TRIGGER_LABEL_DELAYS = [60, 300, 1000, 2500];

// Card preferences: order/favorites/hidden/aliases keyed by the canonical
// cardKey ('name|version|variant', lowercase). One list is shared by the
// single-model grid and both Fusion slots.
function sanitizePrefs(raw) {
  const out = { order: [], favorites: [], hidden: [], aliases: {} };
  if (!raw || typeof raw !== 'object') return out;
  const keys = value => Array.isArray(value)
    ? [...new Set(value.filter(item => typeof item === 'string' && item.trim() !== ''))]
    : [];
  out.order = keys(raw.order);
  out.favorites = keys(raw.favorites);
  out.hidden = keys(raw.hidden);
  if (raw.aliases && typeof raw.aliases === 'object' && !Array.isArray(raw.aliases)) {
    for (const [key, value] of Object.entries(raw.aliases)) {
      if (typeof value === 'string' && value.trim()) out.aliases[key] = value.trim().slice(0, 40);
    }
  }
  return out;
}

// Current storage has one prefs object. Legacy per-slot fusion lists only
// contribute their favorites (union) and aliases that the base object lacks;
// ordering and hiding already belong to the shared list.
function mergePrefs(data) {
  const merged = sanitizePrefs(data?.prefs);
  const fusion = data?.fusionPrefs && typeof data.fusionPrefs === 'object' ? data.fusionPrefs : {};
  for (const legacy of [fusion.lead, fusion.sidekick]) {
    const prefs = sanitizePrefs(legacy);
    for (const key of prefs.favorites) if (!merged.favorites.includes(key)) merged.favorites.push(key);
    for (const [key, value] of Object.entries(prefs.aliases)) {
      if (merged.aliases[key] === undefined) merged.aliases[key] = value;
    }
  }
  return merged;
}

// Keys not yet in order go to the end, in the given order. Returns the same
// array when nothing is new.
function appendNewKeys(order, keys) {
  const seen = new Set(order);
  const fresh = [];
  for (const key of keys || []) {
    if (seen.has(key)) continue;
    seen.add(key);
    fresh.push(key);
  }
  return fresh.length ? [...order, ...fresh] : order;
}

// Order: prefs.order ranks first (ties/unranked keep catalog order), then
// prefs.hidden only ever hides Devin's own models: a card is hidden when its
// key is listed and nothing BYOK keeps it alive (BYOK visibility is the
// provider's per-model switch, already applied to the data).
function hidesCard(card, hidden) {
  if (!hidden.has(card.prefKey)) return false;
  if (Array.isArray(card.families)) return !card.families.some(family => family.byok);
  return !card.byok;
}

// favorites stable-partitioned to the front, hidden removed unless shown.
// Mutates cards: .favorite, .hidden.
function arrangeCards(cards, prefs, showHidden) {
  const rank = new Map((prefs?.order || []).map((key, index) => [key, index]));
  const sorted = [...cards].sort((a, b) => {
    const ra = rank.get(a.prefKey), rb = rank.get(b.prefKey);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return 0;
  });
  const favorites = new Set(prefs?.favorites || []);
  const hidden = new Set(prefs?.hidden || []);
  for (const card of sorted) {
    card.favorite = favorites.has(card.prefKey);
    card.hidden = hidesCard(card, hidden);
  }
  sorted.sort((a, b) => Number(b.favorite) - Number(a.favorite));
  return sorted.filter(card => showHidden || !card.hidden);
}

// 3-zone drop reorder over an ordered key list: 'before'/'after' move the
// source next to the target, 'swap' exchanges both in place.
function applyCardDrop(keys, fromIndex, toIndex, mode) {
  const next = [...keys];
  if (fromIndex < 0 || fromIndex >= next.length || toIndex < 0 || toIndex >= next.length || fromIndex === toIndex) return next;
  if (mode === 'swap') {
    const temp = next[fromIndex]; next[fromIndex] = next[toIndex]; next[toIndex] = temp;
    return next;
  }
  let insert = mode === 'before' ? toIndex : toIndex + 1;
  const [moved] = next.splice(fromIndex, 1);
  if (fromIndex < insert) insert -= 1;
  next.splice(insert, 0, moved);
  return next;
}

// Drop zone from the pointer's horizontal ratio inside a card (0..1).
function dropModeFromRatio(ratio) { return ratio < 0.28 ? 'before' : ratio > 0.72 ? 'after' : 'swap'; }

// Move key to first/last slot; returns a copy even when the key is absent.
function moveCardKey(keys, key, mode) {
  const index = keys.indexOf(key);
  if (index < 0) return [...keys];
  const next = [...keys];
  next.splice(index, 1);
  if (mode === 'first') next.unshift(key); else next.push(key);
  return next;
}

function toggleKey(list, key) { return list.includes(key) ? list.filter(item => item !== key) : [...list, key]; }

// Fold a reordered subset (e.g. only the visible cards) back into the full
// key arrangement: subset keys keep their slots, filled in the new order.
function mergeSubsetOrder(fullKeys, reorderedSubset) {
  const queue = [...reorderedSubset];
  const inSubset = new Set(reorderedSubset);
  return fullKeys.map(key => (inSubset.has(key) && queue.length ? queue.shift() : key));
}

// Drag ordering edits the shared full order: visible keys are first appended
// for completeness, reordered as a subset, then folded back without moving
// hidden/off-screen keys from their existing slots.
function reorderShared(order, visibleKeys, fromIndex, toIndex, mode) {
  return mergeSubsetOrder(appendNewKeys(order, visibleKeys), applyCardDrop(visibleKeys, fromIndex, toIndex, mode));
}

// Drag reorder is scoped to the source card's favorite/non-favorite group;
// filtered-out siblings and the opposite group keep their shared-order slots.
function dropSubset(visibleCards, sourceKey) {
  const cards = visibleCards || [];
  const source = cards.find(card => card.prefKey === sourceKey);
  if (!source) return [];
  return cards.filter(card => card.favorite === source.favorite).map(card => card.prefKey);
}

// Resolve a slot ref to the unified card key containing it. Fusion lead and
// sidekick candidate lists differ, so the other list is the fallback.
function slotCardKey(ref, cards, fallbackCards) {
  if (!ref || typeof ref.uid !== 'string') return null;
  const hasRef = card => (card?.families || []).some(family =>
    (family.variants || []).some(variant => variant.ref?.kind === ref.kind && variant.ref.uid === ref.uid));
  return (cards || []).find(hasRef)?.cardKey || (fallbackCards || []).find(hasRef)?.cardKey || null;
}

// Migrate legacy fusion BYOK favorites/aliases keyed by display labels onto
// the canonical modelId card keys. Only the first candidate for a familyKey
// represents the old card key; later effort variants may carry colliding
// suffixed labels. Distinct families can share one display label, so each
// legacy key fans out to every matching modelId key; candidate order decides
// which legacy label wins when several labels target the same card. Consumed
// legacy entries are removed so user edits are never resurrected on a later pass.
// Mutates prefs and legacy; returns whether either changed.
function migrateLegacyKeys(prefs, legacy, candidates) {
  let changed = false;
  const firstByFamily = new Map();
  for (const candidate of [...(candidates?.leads || []), ...(candidates?.sidekicks || [])]) {
    if (candidate?.ref?.kind !== 'byok' || !candidate.familyKey || firstByFamily.has(candidate.familyKey)) continue;
    firstByFamily.set(candidate.familyKey, candidate);
  }
  const consumed = new Set();
  for (const candidate of firstByFamily.values()) {
    const modelId = String(candidate.familyKey).split(':').slice(2).join(':');
    if (!modelId) continue;
    const newKey = cardKey(cardName(modelId));
    const legacyKey = cardKey(cardName(candidate.legacyFamilyLabel || candidate.familyLabel || candidate.label));
    if (!newKey || !legacyKey || newKey === legacyKey) continue;
    const hasFavorite = (legacy?.favorites || []).includes(legacyKey);
    const alias = legacy?.aliases?.[legacyKey];
    const hasAlias = alias !== undefined;
    if (!hasFavorite && !hasAlias) continue;
    if (hasFavorite && !prefs.favorites.includes(newKey)) {
      prefs.favorites.push(newKey);
      changed = true;
    }
    if (hasAlias && prefs.aliases[newKey] === undefined) {
      prefs.aliases[newKey] = alias;
      changed = true;
    }
    consumed.add(legacyKey);
  }
  if (legacy) {
    for (const legacyKey of consumed) {
      if ((legacy.favorites || []).includes(legacyKey)) {
        legacy.favorites = legacy.favorites.filter(key => key !== legacyKey);
        changed = true;
      }
      if (legacy.aliases && legacy.aliases[legacyKey] !== undefined) {
        delete legacy.aliases[legacyKey];
        changed = true;
      }
    }
  }
  return changed;
}

// Validates a saved fusion draft against the current candidates: each ref must
// still be a candidate in its own role.
function validDraft(draft, candidates) {
  const take = (ref, list) => ref && (ref.kind === 'native' || ref.kind === 'byok') && typeof ref.uid === 'string' &&
    (list || []).some(item => item.ref.kind === ref.kind && item.ref.uid === ref.uid)
    ? { kind: ref.kind, uid: ref.uid } : null;
  if (!draft || typeof draft !== 'object') return { lead: null, sidekick: null };
  return { lead: take(draft.lead, candidates?.leads), sidekick: take(draft.sidekick, candidates?.sidekicks) };
}

// Fusion slot prefill precedence: the current fusion value wins, then the
// saved draft, then empty. Each slot falls through independently.
function pickFusionSlots(value, state, candidates, draft) {
  const prefill = prefillFusion(value, state, candidates);
  const backup = validDraft(draft, candidates);
  return { lead: prefill.lead || backup.lead, sidekick: prefill.sidekick || backup.sidekick };
}

// Persisted under LS_KEY.view: 'cards' renders this panel on trigger events,
// 'classic' leaves them to Devin's own menu. Anything else falls back to
// 'cards' — the picker stays fail-open to the enhanced UI.
function viewMode(data) {
  return data?.view === 'classic' ? 'classic' : 'cards';
}

// Panel capture-keydown skips fields (they type) and the classic view switch
// (Enter/Space must activate the button, not pick the first card).
function skipsPanelHotkeys(active) {
  if (!active) return false;
  if (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA'
    || active.tagName === 'SELECT' || active.isContentEditable) return true;
  if (active.classList?.contains?.('dmp-classic')) return true;
  if (typeof active.closest === 'function' && active.closest('.dmp-classic')) return true;
  return false;
}

// Devin's own billing tag: ask the picker host's getCostTag for the native
// visibleModelConfigs entry — the same call the classic LocalModelPicker
// makes. We never reimplement billing rules, guess multipliers, or scrape
// React DOM text. Anything without a non-empty string label renders nothing.
function costTagFor(located, model) {
  const fn = located?.host?.getCostTag;
  if (typeof fn !== 'function' || !model) return null;
  let tag;
  try { tag = fn(model); } catch { return null; }
  const label = typeof tag?.label === 'string' && tag.label.trim() ? tag.label : '';
  if (!label) return null;
  return { label, tooltip: typeof tag.tooltip === 'string' && tag.tooltip ? tag.tooltip : undefined };
}

// The variant a card would pick right now: the live selection, else the
// card's effort/toggle state, else the family default.
function selectedVariant(family, cardState, live) {
  return live || matchVariant(family, cardState?.effortOrder ?? null, cardState?.toggles) || defaultVariant(family);
}

// Explicit price line from the model's `costs` metrics — the same entries the
// host's hover card reads. Dimension notes (entries with `text`) and fuzzy
// metrics are skipped; the rest render in data order as "label value" chips
// sharing a denominator when they all agree.
function priceInfo(model) {
  const metrics = (Array.isArray(model?.costs) ? model.costs : []).filter(metric =>
    metric && metric.text === undefined && !metric.fuzzy &&
    typeof metric.label === 'string' && Number.isFinite(metric.value));
  if (!metrics.length) return null;
  const labelOf = label =>
    /cache.*(write|creat)/i.test(label) ? '缓存写入'
    : /cache/i.test(label) ? '缓存输入'
    : /^input/i.test(label) ? '输入'
    : /^output/i.test(label) ? '输出'
    : label;
  const items = metrics.map(metric => ({
    label: labelOf(metric.label),
    value: metric.unit ? String(parseFloat(metric.value.toFixed(3)))
      : '$' + parseFloat(metric.value.toFixed(3)),
    denom: String(metric.denominator || '').replace(/\s*tokens?$/i, ''),
    metric,
  }));
  const shared = items.every(item => item.denom === items[0].denom) && items[0].denom
    ? items[0].denom : null;
  const text = items.map(item =>
    item.label + ' ' + item.value + (!shared && item.denom ? ' / ' + item.denom : '')
  ).join(' · ') + (shared ? ' / ' + shared : '');
  const title = items.map(item => {
    const raw = String(item.metric.denominator || '');
    return item.label + '：' + item.value + (raw ? ' / ' + raw : '')
      + (item.metric.info ? '（' + item.metric.info + '）' : '');
  }).join('\n');
  return { items, text, title };
}

const PICKER_ORIGIN = 'vscode-file://vscode-app';
const API_BASE = 'http://127.0.0.1:39852';
const LS_KEY = 'devin-model-picker:v1';
const UNOFFICIAL_PAIR_HINT = '非官方配对：Fusion 的协作指令按官方组合调优，此组合下主模型可能承担更多工作、消耗更多主模型额度';

const exportsMap = { cardName, effortLabel, filterNorm, filterMatch, cardKey, baseLabel,
  vendorOf, VENDORS, groupCards, groupFusion, prefillFusion, defaultVariant, initialVariant, familyIdentity,
  matchVariant, exactVariant, dimRoles, aggregateFamily, toggleLabel, stripProvider, byokProviderName, familyProviderLabel,
  stripEffortSuffix, fusionSlotText, clipboardStatus, pairingTag, fusionPairLabel,
  triggerSelectionUid, triggerPairText, acceptTriggerTextNode, TRIGGER_LABEL_DELAYS,
  validDraft, pickFusionSlots, hidesCard, sanitizePrefs, mergePrefs, appendNewKeys, arrangeCards, applyCardDrop, dropModeFromRatio,
  moveCardKey, toggleKey, mergeSubsetOrder, reorderShared, dropSubset, matchByEffortName, slotCardKey, migrateLegacyKeys,
  viewMode, skipsPanelHotkeys, costTagFor, selectedVariant, priceInfo,
  IDLIKE, HIDDEN_DISPLAY, LS_KEY, API_BASE };
if (typeof module === 'object' && module.exports) { module.exports = exportsMap; return; }

// ---------------------------------------------------------------------------
// DOM side. Everything below runs inside the workbench window.
// ---------------------------------------------------------------------------
if (window.__devinModelPicker) return;
window.__devinModelPicker = { version: '0.2.2' };
console.log('[devin-model-picker] loaded');

const CSS = `
.dmp-panel{position:fixed;z-index:2147483000;-webkit-app-region:no-drag;width:min(720px,94vw);max-height:min(480px,70vh);
 display:flex;flex-direction:column;border-radius:12px;border:1px solid var(--dmp-border);
 background:var(--dmp-bg);color:var(--dmp-fg);box-shadow:0 12px 40px rgba(0,0,0,.35);
 font:13px/1.4 -apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
 opacity:0;transform:scale(.97) translateY(4px);transition:opacity .12s ease,transform .12s ease}
.dmp-panel.dmp-open{opacity:1;transform:none}
.dmp-light{--dmp-bg:#ffffff;--dmp-fg:#1f2329;--dmp-muted:#6b7280;--dmp-border:#d7dbe0;
 --dmp-card:#f6f7f9;--dmp-card-hover:#eef0f3;--dmp-sel:#2563eb;--dmp-sk:#0d9488;--dmp-chip:#eceef1;--dmp-track:#e5e7eb}
.dmp-dark{--dmp-bg:#1c1f24;--dmp-fg:#e7e9ec;--dmp-muted:#9aa0a8;--dmp-border:#34383f;
 --dmp-card:#24282e;--dmp-card-hover:#2b3036;--dmp-sel:#4f8cff;--dmp-sk:#2dd4bf;--dmp-chip:#2c3138;--dmp-track:#30343b}
.dmp-panel ::-webkit-scrollbar{width:8px;height:8px}
.dmp-panel ::-webkit-scrollbar-track{background:transparent}
.dmp-panel ::-webkit-scrollbar-thumb{background:var(--dmp-border);border-radius:4px}
.dmp-panel ::-webkit-scrollbar-thumb:hover{background:var(--dmp-muted)}
.dmp-panel ::-webkit-scrollbar-button{display:none}
.dmp-toolbar{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--dmp-border)}
.dmp-seg{display:flex;background:var(--dmp-track);border-radius:8px;padding:2px;gap:2px}
.dmp-seg button{border:0;background:transparent;color:var(--dmp-muted);border-radius:6px;
 padding:3px 10px;font-size:12px;cursor:pointer}
.dmp-seg button.dmp-on{background:var(--dmp-bg);color:var(--dmp-fg);box-shadow:0 1px 3px rgba(0,0,0,.18)}
.dmp-filter{flex:1;border:1px solid var(--dmp-border);border-radius:8px;background:transparent;
 color:var(--dmp-fg);padding:5px 9px;font-size:12px;outline:none;min-width:0}
.dmp-filter:focus{border-color:var(--dmp-sel)}
.dmp-grid{padding:10px;display:grid;grid-template-columns:repeat(auto-fill,minmax(176px,1fr));
 gap:8px;overflow-y:auto;flex:1;min-height:0}
.dmp-card{--dmp-role:var(--dmp-sel);position:relative;display:flex;flex-direction:column;gap:6px;padding:9px 10px 8px;
 border-radius:10px;border:1px solid var(--dmp-border);background:var(--dmp-card);cursor:pointer}
.dmp-card:hover{background:var(--dmp-card-hover)}
.dmp-card.dmp-sel{border-color:var(--dmp-role);box-shadow:0 0 0 1px var(--dmp-role)}
.dmp-card.dmp-sel-sk{--dmp-role:var(--dmp-sk)}
.dmp-card.dmp-off{opacity:.45;cursor:default}
.dmp-top{display:flex;align-items:center;gap:5px;min-height:14px}
.dmp-idx{font:10px/1 ui-monospace,Consolas,monospace;color:var(--dmp-muted);min-width:14px}
.dmp-dot{width:7px;height:7px;border-radius:50%;flex:none}
.dmp-prov{margin-left:auto;font-size:9px;color:var(--dmp-muted);background:var(--dmp-chip);
 border-radius:5px;padding:1px 6px;cursor:pointer;max-width:88px;overflow:hidden;
 text-overflow:ellipsis;white-space:nowrap;border:1px solid transparent}
.dmp-prov:hover{border-color:var(--dmp-border)}
.dmp-prov-static{cursor:default}
.dmp-prov-static:hover{border-color:transparent}
.dmp-namerow{display:flex;align-items:baseline;gap:2px}
.dmp-namerow .dmp-role{margin-left:auto}
.dmp-name{font-weight:700;line-height:1.15;word-break:break-word}
.dmp-ver{font-size:.62em;font-weight:600;color:var(--dmp-muted);vertical-align:super;margin-left:2px}
.dmp-var{font-size:.68em;font-weight:500;color:var(--dmp-muted);margin-left:4px}
.dmp-sub{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--dmp-muted)}
.dmp-sub-txt{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dmp-cost{font-size:9px;color:var(--dmp-muted);border:1px solid currentColor;border-radius:4px;padding:0 3px}
.dmp-cost.dmp-tagfree{color:#16a34a}
.dmp-pair{font-size:9px;border:1px solid currentColor;border-radius:4px;padding:0 3px;white-space:nowrap;flex:none}
.dmp-pair-ok{color:#16a34a}
.dmp-pair-warn{color:#d97706}
.dmp-role{font-size:9px;font-weight:600;color:var(--dmp-role);background:transparent;
 border:1px solid var(--dmp-role);border-radius:4px;padding:0 4px;white-space:nowrap;flex:none}
.dmp-price{font-size:10px;color:var(--dmp-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dmp-classic{flex:none;margin-left:auto;border:1px solid var(--dmp-border);border-radius:7px;background:transparent;
 color:var(--dmp-muted);font-size:11px;padding:4px 9px;cursor:pointer;white-space:nowrap}
.dmp-classic:hover{color:var(--dmp-fg);border-color:var(--dmp-muted)}
.dmp-native-switch{flex:none;margin-left:4px;border:1px solid rgba(127,127,127,.4);border-radius:6px;
 background:transparent;color:inherit;opacity:.55;font-size:10px;line-height:1.6;padding:0 5px;
 cursor:pointer;font-family:inherit}
.dmp-native-switch:hover,.dmp-native-switch:focus-visible{opacity:1}
.dmp-native-switch:focus-visible{outline:1px solid currentColor;outline-offset:1px}
.dmp-eff{display:flex;gap:3px;margin-top:auto}
.dmp-eff button{flex:1;border:1px solid var(--dmp-border);border-radius:6px;background:transparent;
 color:var(--dmp-muted);font-size:10px;padding:2px 0;cursor:pointer;min-width:0;
 overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.dmp-eff button:hover{color:var(--dmp-fg);border-color:var(--dmp-muted)}
.dmp-eff button.dmp-on{background:var(--dmp-chip);border-color:var(--dmp-muted);color:var(--dmp-fg)}
.dmp-card.dmp-sel .dmp-eff button.dmp-on{background:var(--dmp-role);border-color:var(--dmp-role);color:#fff}
.dmp-eff button:disabled{opacity:.4;cursor:default}
.dmp-togs{display:flex;gap:6px;flex:none;margin-left:auto}
.dmp-tog{display:inline-flex;align-items:center;gap:4px;border:0;background:transparent;
 color:var(--dmp-muted);font-size:10px;padding:0;cursor:pointer}
.dmp-tog-track{position:relative;width:17px;height:10px;border-radius:999px;flex:none;
 background:var(--dmp-track);border:1px solid var(--dmp-border);box-sizing:border-box}
.dmp-tog-knob{position:absolute;top:1px;left:1px;width:6px;height:6px;border-radius:50%;
 background:var(--dmp-muted)}
.dmp-tog.dmp-on .dmp-tog-track{background:var(--dmp-muted);border-color:var(--dmp-muted)}
.dmp-card.dmp-sel .dmp-tog.dmp-on .dmp-tog-track{background:var(--dmp-role);border-color:var(--dmp-role)}
.dmp-tog.dmp-on .dmp-tog-knob{left:8px;background:#fff}
.dmp-tog:disabled{opacity:.4;cursor:default}
.dmp-foot{padding:7px 12px;border-top:1px solid var(--dmp-border);font-size:11px;
 color:var(--dmp-muted);display:flex;align-items:center;gap:8px}
.dmp-foot-msg{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dmp-empty{padding:24px;text-align:center;color:var(--dmp-muted);font-size:12px}
.dmp-pop{position:absolute;top:22px;right:8px;z-index:5;background:var(--dmp-bg);
 border:1px solid var(--dmp-border);border-radius:8px;box-shadow:0 6px 18px rgba(0,0,0,.3);
 min-width:110px;padding:3px}
.dmp-pop button{display:block;width:100%;border:0;background:transparent;color:var(--dmp-fg);
 text-align:left;font-size:11px;padding:5px 8px;border-radius:6px;cursor:pointer}
.dmp-pop button:hover{background:var(--dmp-card-hover)}
.dmp-pop button.dmp-on{color:var(--dmp-sel);font-weight:600}
.dmp-slots{display:flex;gap:6px;padding:8px 12px 0}
.dmp-slot{--dmp-role:var(--dmp-sel);flex:1;border:1px solid var(--dmp-border);border-radius:8px;background:var(--dmp-chip);
 color:var(--dmp-muted);font-size:11px;padding:6px 9px;cursor:pointer;text-align:left;
 display:flex;align-items:center;gap:5px;min-width:0}
.dmp-slot[data-slot="sidekick"]{--dmp-role:var(--dmp-sk)}
.dmp-slot.dmp-on{border-color:var(--dmp-role);color:var(--dmp-fg)}
.dmp-slot b{font-size:9px;font-weight:600;color:var(--dmp-role);letter-spacing:.04em;flex:none}
.dmp-slot-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dmp-apply{flex:none;margin-left:auto;border:0;border-radius:8px;background:var(--dmp-sel);color:#fff;
 font-size:12px;padding:6px 14px;cursor:pointer}
.dmp-apply:disabled{opacity:.45;cursor:default}
.dmp-err{flex:none;font-size:11px;color:#ef4444}
.dmp-card[data-drop="before"]{box-shadow:-3px 0 0 0 var(--dmp-sel)}
.dmp-card[data-drop="after"]{box-shadow:3px 0 0 0 var(--dmp-sel)}
.dmp-card[data-drop="swap"]{outline:2px dashed var(--dmp-sel);outline-offset:-2px}
.dmp-card.dmp-drag{opacity:.5}
.dmp-star{font-size:10px;color:#f5a623;flex:none}
.dmp-rename{font:700 16px/1.15 inherit;color:inherit;border:1px solid var(--dmp-sel);border-radius:4px;
 background:var(--dmp-bg);padding:0 3px;min-width:0;width:100%;box-sizing:border-box}
.dmp-menu{position:absolute;z-index:20;min-width:150px;background:var(--dmp-bg);
 border:1px solid var(--dmp-border);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.35);padding:3px}
.dmp-menu button{display:block;width:100%;border:0;background:transparent;color:var(--dmp-fg);
 text-align:left;font-size:12px;padding:5px 10px;border-radius:6px;cursor:pointer}
.dmp-menu button:hover{background:var(--dmp-card-hover)}
.dmp-menu button.dmp-danger{color:#ef4444}
.dmp-status{font-size:11px;color:var(--dmp-muted)}
.dmp-status-err{color:#ef4444}
.dmp-btn{white-space:nowrap;flex:none;border:0;border-radius:7px;background:var(--dmp-sel);color:#fff;font-size:12px;
 padding:6px 12px;cursor:pointer}
.dmp-btn:disabled{opacity:.45;cursor:default}
.dmp-btn.sec{background:var(--dmp-chip);color:var(--dmp-fg)}
.dmp-btn.danger{background:#dc2626;color:#fff}
/* --- Providers tab --- */
.dmp-provtab{flex:1;min-height:0;display:none;overflow:hidden}
.dmp-panel.dmp-mode-prov .dmp-provtab{display:flex}
.dmp-panel.dmp-mode-prov .dmp-grid{display:none}
.dmp-panel.dmp-mode-prov .dmp-filter{display:none}
.dmp-plist{width:172px;flex:none;overflow-y:auto;border-right:1px solid var(--dmp-border);padding:6px}
.dmp-pitem{display:flex;align-items:center;gap:5px;width:100%;text-align:left;border:0;background:transparent;
 color:var(--dmp-fg);padding:7px 8px;border-radius:8px;cursor:pointer;font-size:12px}
.dmp-pitem:hover{background:var(--dmp-card-hover)}
.dmp-pitem.dmp-on{background:var(--dmp-chip);outline:1px solid var(--dmp-sel)}
.dmp-pitem .pname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dmp-pitem .cnt{color:var(--dmp-muted);font-size:10px;flex:none}
.dmp-pitem.dmp-additem{display:block;color:var(--dmp-muted);border:1px dashed var(--dmp-border);margin-top:6px;text-align:center}
.dmp-pitem.dmp-additem:hover{color:var(--dmp-fg)}
.dmp-fmt{font-size:9px;color:var(--dmp-muted);border:1px solid var(--dmp-border);
 border-radius:4px;padding:0 4px;flex:none;white-space:nowrap}
.dmp-pdetail{flex:1;min-width:0;display:flex;flex-direction:column;overflow:hidden}
.dmp-pd-head{padding:10px 12px 6px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;
 border-bottom:1px solid var(--dmp-border)}
.dmp-pd-name{font-size:13px;font-weight:600;cursor:text;border-bottom:1px dashed transparent}
.dmp-pd-name:hover{border-bottom-color:var(--dmp-muted)}
.dmp-pd-title{font-size:13px;font-weight:600}
.dmp-pd-url{font-size:10px;color:var(--dmp-muted);overflow:hidden;text-overflow:ellipsis;
 white-space:nowrap;max-width:100%}
.dmp-pd-acts{margin-left:auto;display:flex;gap:6px}
.dmp-pd-tools{display:flex;gap:6px;align-items:center;padding:8px 12px;flex-wrap:wrap}
.dmp-pd-tools input[type=text]{flex:1;min-width:80px}
.dmp-chip-btn{border:1px solid var(--dmp-border);border-radius:10px;background:transparent;
 color:var(--dmp-muted);font-size:10px;padding:2px 8px;cursor:pointer}
.dmp-chip-btn.dmp-on{color:var(--dmp-fg);border-color:var(--dmp-sel);background:var(--dmp-chip)}
.dmp-mlist{flex:1;min-height:0;overflow-y:auto;padding:4px 12px}
.dmp-mrow{display:flex;align-items:center;gap:8px;padding:5px 4px;border-radius:6px}
.dmp-mrow:hover{background:var(--dmp-card-hover)}
.dmp-mrow .lbl{font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dmp-mrow .mid{color:var(--dmp-muted);font-size:10px;overflow:hidden;text-overflow:ellipsis;
 white-space:nowrap;max-width:40%}
.dmp-mrow .meta{color:var(--dmp-muted);font-size:10px;margin-left:auto;white-space:nowrap}
.dmp-missing{font-size:9px;color:#d97706;border:1px solid #d9770655;border-radius:4px;
 padding:0 4px;white-space:nowrap}
.dmp-msw{flex:none;width:26px;height:15px;border-radius:8px;background:var(--dmp-chip);
 border:1px solid var(--dmp-border);position:relative;cursor:pointer;padding:0}
.dmp-msw .k{position:absolute;top:1px;left:1px;width:11px;height:11px;border-radius:50%;
 background:var(--dmp-muted);transition:left .12s}
.dmp-msw.dmp-on{background:var(--dmp-sel);border-color:var(--dmp-sel)}
.dmp-msw.dmp-on .k{left:12px;background:#fff}
.dmp-pdetail input[type=text],.dmp-pdetail input[type=password],.dmp-pdetail select{
 border:1px solid var(--dmp-border);border-radius:7px;background:var(--dmp-bg);
 color:var(--dmp-fg);padding:5px 8px;font-size:12px;outline:none}
.dmp-pdetail input:focus,.dmp-pdetail select:focus{border-color:var(--dmp-sel)}
.dmp-pd-form{padding:14px 12px;display:flex;flex-direction:column;gap:8px;max-width:340px}
.dmp-lab{font-size:11px;color:var(--dmp-muted);display:block;margin-bottom:2px}
@media (prefers-reduced-motion:reduce){.dmp-panel{transition:none}}
`;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const isFreeTag = (tag, free) => free === true || /free|免费/i.test(tag.label);

// One quiet chip in the card's top row — the label is Devin's own tag text,
// except free tags are localized; the tooltip explains the source when the
// tag carries none of its own.
function appendCostTag(node, tag, free) {
  const chip = el('span', 'dmp-cost' + (isFreeTag(tag, free) ? ' dmp-tagfree' : ''),
    isFreeTag(tag, free) ? '免费' : tag.label);
  chip.title = tag.tooltip || tag.label || 'Devin 原生计费标签';
  node.appendChild(chip);
}

// React fiber plumbing -------------------------------------------------------
function propKey(node, prefix) {
  for (const key of Object.keys(node)) if (key.startsWith(prefix)) return key;
  return null;
}
function fiberOf(node) {
  const fKey = propKey(node, '__reactFiber$'), pKey = propKey(node, '__reactProps$');
  if (!fKey || !pKey) return null;
  const props = node[pKey], fiber = node[fKey];
  for (const candidate of [fiber, fiber && fiber.alternate]) {
    if (candidate && candidate.memoizedProps === props) return candidate;
  }
  return fiber || null;
}
// The LocalModelPicker root props shape (value + onSelect + modelConfig) —
// shared by locate() and the portal-menu owner check.
function isRootProps(props) {
  return !!props && typeof props === 'object' && typeof props.onSelect === 'function' &&
    ('value' in props || 'modelConfig' in props) && props.modelConfig !== undefined;
}
// Walk .return to find the host (onModelSelect + visibleModelConfigs) and the
// LocalModelPicker root (value + onSelect). Matched by prop names only.
function locate(fiber) {
  let host = null, rootPicker = null, current = fiber, depth = 0;
  while (current && depth++ < 40 && !(host && rootPicker)) {
    const props = current.memoizedProps;
    if (props && typeof props === 'object') {
      if (!host && Array.isArray(props.visibleModelConfigs) && typeof props.onModelSelect === 'function') host = props;
      if (!rootPicker && isRootProps(props)) rootPicker = props;
    }
    current = current.return;
  }
  return host ? { host, root: rootPicker } : null;
}
function locateTrigger(button) {
  const fiber = fiberOf(button);
  return fiber ? locate(fiber) : null;
}

// Backend --------------------------------------------------------------------
let lastState = null;
async function fetchState() {
  try {
    const response = await fetch(API_BASE + '/picker/state', { cache: 'no-store', signal: AbortSignal.timeout(2000) });
    if (response.ok) lastState = await response.json();
  } catch {}
  return lastState;
}
async function postFusion(body) {
  const response = await fetch(API_BASE + '/picker/fusion', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(4000) });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, ...data };
}

// Provider choice persistence ------------------------------------------------
function savedProviders() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}').provider || {}; } catch { return {}; }
}
function saveProvider(key, providerName) {
  try {
    const data = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    data.provider = { ...(data.provider || {}), [key]: providerName };
    localStorage.setItem(LS_KEY, JSON.stringify(data));
  } catch {}
}
function savedVariants() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}').variant || {}; } catch { return {}; }
}
function saveVariant(key, family, variant) {
  try {
    if (!variant) return;
    const data = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    const entry = { effort: variant.effort ?? null,
      toggles: Object.fromEntries((family.toggles || []).map(k => [k, variant.toggles?.[k] || 0])) };
    if (JSON.stringify(data.variant?.[key]) === JSON.stringify(entry)) return;
    data.variant = { ...(data.variant || {}), [key]: entry };
    localStorage.setItem(LS_KEY, JSON.stringify(data));
  } catch {}
}

// Unapplied fusion picks survive across opens: { lead, sidekick } refs only.
function loadDraft() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}').fusionDraft || null; } catch { return null; }
}
function saveDraft() {
  try {
    const data = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    const slots = panelState?.fusionSlots || {};
    data.fusionDraft = { lead: slots.lead || null, sidekick: slots.sidekick || null };
    localStorage.setItem(LS_KEY, JSON.stringify(data));
  } catch {}
}

// Card preferences (order/favorites/hidden/aliases) live in one shared list.
// Legacy per-slot fusion prefs are consumed once into fusionLegacy; entries for
// temporarily disabled BYOK models stay there until their candidates reappear.
function fusionLegacyFrom(data) {
  const fusion = data?.fusionPrefs && typeof data.fusionPrefs === 'object' ? data.fusionPrefs : null;
  if (fusion) {
    const lead = sanitizePrefs(fusion.lead), sidekick = sanitizePrefs(fusion.sidekick);
    return { favorites: [...new Set([...lead.favorites, ...sidekick.favorites])],
      aliases: { ...sidekick.aliases, ...lead.aliases } };
  }
  if (!data?.fusionLegacy || typeof data.fusionLegacy !== 'object') return null;
  const legacy = sanitizePrefs(data.fusionLegacy);
  return { favorites: legacy.favorites, aliases: legacy.aliases };
}
function loadPrefs() {
  try {
    const data = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    return { prefs: mergePrefs(data), fusionLegacy: fusionLegacyFrom(data),
      fusionPrefsPending: data?.fusionPrefs !== undefined };
  } catch { return { prefs: mergePrefs(null), fusionLegacy: null, fusionPrefsPending: false }; }
}
function savePrefs() {
  try {
    const data = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    data.prefs = panelState?.prefs || mergePrefs(null);
    delete data.fusionPrefs;
    const legacy = panelState?.fusionLegacy;
    if (legacy && (legacy.favorites.length || Object.keys(legacy.aliases).length)) {
      data.fusionLegacy = { favorites: [...legacy.favorites], aliases: { ...legacy.aliases } };
    } else delete data.fusionLegacy;
    localStorage.setItem(LS_KEY, JSON.stringify(data));
    if (panelState) panelState.fusionPrefsPending = false;
  } catch {}
}
function activePrefs() {
  return panelState?.prefs || mergePrefs(null);
}
function prefAlias(key) { return activePrefs()?.aliases?.[key] || null; }

// View preference — cached in `view`, persisted under LS_KEY.view. 'classic'
// means every trigger event goes to Devin's own menu; Alt+click is the
// one-shot escape that never touches this.
let view = 'cards';
try { view = viewMode(JSON.parse(localStorage.getItem(LS_KEY) || '{}')); } catch {}
function setView(next) {
  view = next === 'classic' ? 'classic' : 'cards';
  try {
    const data = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    data.view = view;
    localStorage.setItem(LS_KEY, JSON.stringify(data));
  } catch {}
  bind(); // sync: the adjacent switch must be gone before backToCards positions the panel
}

// Panel ----------------------------------------------------------------------
let styleNode = null;
let panel = null;
let panelState = null; // { trigger, located, mode, filter, fusionSlots, activeSlot }
let observer = null;

function ensureStyle() {
  if (styleNode) return;
  styleNode = document.createElement('style');
  styleNode.textContent = CSS;
  document.head.appendChild(styleNode);
}

// Open shadow roots: query and observe each one. Held weakly so roots of
// short-lived components can be collected. The picker CSS goes only into roots
// that hold a switch (see bind), re-adopted on every pass because a host may
// replace adoptedStyleSheets after attachShadow returns.
let shadowSheet = null;
function adoptShadowStyle(root) {
  if (!root?.host) return;
  try {
    if (!shadowSheet) {
      shadowSheet = new CSSStyleSheet();
      shadowSheet.replaceSync(CSS);
    }
    if (!root.adoptedStyleSheets.includes(shadowSheet)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, shadowSheet];
    }
  } catch {}
}

const shadowRoots = new Set();
const trackedRoots = new WeakSet();
function trackRoot(root) {
  if (!root || trackedRoots.has(root)) return;
  trackedRoots.add(root);
  shadowRoots.add(new WeakRef(root));
  if (observer) observer.observe(root, { childList: true, subtree: true });
  scheduleBind();
}
function scanShadowRoots(node = document) {
  for (const el of node.querySelectorAll('*')) {
    if (el.shadowRoot) {
      trackRoot(el.shadowRoot);
      scanShadowRoots(el.shadowRoot);
    }
  }
}
function queryAll(selector) {
  const found = [...document.querySelectorAll(selector)];
  for (const ref of shadowRoots) {
    const root = ref.deref();
    if (!root) { shadowRoots.delete(ref); continue; }
    if (!root.host?.isConnected) continue;
    found.push(...root.querySelectorAll(selector));
  }
  return found;
}
// closest() and contains() stop at every shadow boundary. The composed path
// does not, so a trigger with a shadow-root icon inside still matches.
function eventPath(event) {
  const path = event?.composedPath?.() || [];
  if (path.length) return path;
  for (let node = event?.target; node; node = node.parentNode || (node.nodeType === 11 ? node.host : null)) path.push(node);
  return path;
}
const pathClosest = (event, selector) => eventPath(event).find(node => node.matches?.(selector)) || null;
const pathHas = (event, node) => eventPath(event).includes(node);
function deepActiveElement() {
  let active = document.activeElement;
  for (let depth = 0; active?.shadowRoot?.activeElement && depth++ < 20;) {
    active = active.shadowRoot.activeElement;
  }
  return active;
}

// Theme: relative luminance of the first mostly-opaque ancestor background
// (translucent overlays like rgba(255,255,255,.05) say nothing about the theme)
// walking up from the trigger (Devin's workbench body has no .dark class).
function isDark(anchor) {
  try {
    let node = anchor || document.body;
    while (node) {
      const bg = getComputedStyle(node).backgroundColor;
      const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?/.exec(bg || '');
      if (match && (match[4] === undefined || Number(match[4]) >= 0.5)) {
        const lum = (0.2126 * Number(match[1]) + 0.7152 * Number(match[2]) + 0.0722 * Number(match[3])) / 255;
        return lum < 0.5;
      }
      if (node === document.documentElement) break;
      node = node.parentElement || node.getRootNode?.().host || null;
    }
  } catch {}
  return document.body?.classList.contains('dark')
    || document.documentElement?.classList.contains('dark')
    || !!document.querySelector('.monaco-workbench.vs-dark, .monaco-workbench.hc-black');
}

function currentValue(located) { return located?.root?.value; }

// Select through the freshly located host (props die with each React render),
// keep the panel open, optimistically update our copy of the current value,
// then re-read it from live props once React has settled.
function selectModel(uid) {
  if (!panelState) return;
  if (panelState.trigger?.isConnected) {
    const fresh = locateTrigger(panelState.trigger);
    if (fresh) panelState.located = fresh;
  }
  try { panelState.located?.host.onModelSelect({ modelUid: uid }); } catch {}
  panelState.value = uid;
  panelState.pendingUid = uid;
  rerenderGrid();
  // Existing sessions switch only after the ACP round-trip: keep the optimistic
  // value until live props confirm it, and accept whatever is live at the end.
  for (const delay of [60, 300, 1000]) setTimeout(() => refreshLocated(false), delay);
  setTimeout(() => refreshLocated(true), 2500);
  // Official pair → official pair leaves React's text at "Fusion" — no
  // characterData mutation fires. Refresh on the next frame and again on the
  // same delays as refreshLocated so a closed panel or a late ACP confirm
  // still rewrites the trigger.
  scheduleTriggerLabels();
  scheduleDelayedTriggerLabels();
}

// Re-walk the trigger's fiber chain — rebinding to a replacement trigger when
// React detached ours — and sync value/located from live props.
function refreshLocated(final) {
  if (!panel || !panelState) return;
  let trigger = panelState.trigger;
  if (!trigger?.isConnected) {
    trigger = queryAll('button[aria-haspopup="menu"][data-dmp-bound]')
      .find(button => button.isConnected && locateTrigger(button)) || null;
    if (!trigger) return;
    panelState.trigger = trigger;
  }
  const located = locateTrigger(trigger);
  if (!located) return;
  panelState.located = located;
  const live = currentValue(located);
  if (panelState.pendingUid && live !== panelState.pendingUid && !final) return;
  panelState.pendingUid = null;
  if (live === panelState.value) return;
  panelState.value = live;
  rerenderGrid();
  scheduleTriggerLabels();
}

// --- Context menu, drag & drop, rename --------------------------------------

function openMenu(x, y, items) {
  closeMenu();
  const menu = el('div', 'dmp-menu');
  for (const item of items) {
    const btn = el('button', item.danger ? 'dmp-danger' : '', item.label);
    btn.addEventListener('click', event => { event.stopPropagation(); closeMenu(); item.action(); });
    menu.appendChild(btn);
  }
  panel.appendChild(menu);
  const pr = panel.getBoundingClientRect(), mr = menu.getBoundingClientRect();
  let left = x - pr.left, top = y - pr.top;
  if (left + mr.width > pr.width - 4) left = pr.width - mr.width - 4;
  if (top + mr.height > pr.height - 4) top = pr.height - mr.height - 4;
  menu.style.left = Math.max(4, left) + 'px';
  menu.style.top = Math.max(4, top) + 'px';
  panelState.menu = menu;
  // A scroll already applied before the menu opened may deliver its scroll
  // event afterwards — only close when the position actually changes again.
  panelState.menuScroll = panel.querySelector('.dmp-grid')?.scrollTop ?? 0;
}
function closeMenu() {
  if (!panelState) return;
  panelState.menu?.remove();
  panelState.menu = null;
}

function commitRename(key, value) {
  const alias = (value || '').trim().slice(0, 40);
  if (alias) activePrefs().aliases[key] = alias; else delete activePrefs().aliases[key];
  panelState.editing = null;
  savePrefs();
  rerenderGrid();
}

function cardMenuItems(card, resolveUid) {
  const prefs = activePrefs();
  const key = card.prefKey;
  const items = [
    { label: card.favorite ? '取消收藏' : '收藏', action: () => {
      prefs.favorites = toggleKey(prefs.favorites, key); savePrefs(); rerenderGrid(); } },
    { label: '移到最前', action: () => {
      const base = prefs.order.includes(key) ? prefs.order : [...prefs.order, key];
      prefs.order = moveCardKey(base, key, 'first'); savePrefs(); rerenderGrid(); } },
    { label: '移到最后', action: () => {
      const base = prefs.order.includes(key) ? prefs.order : [...prefs.order, key];
      prefs.order = moveCardKey(base, key, 'last'); savePrefs(); rerenderGrid(); } },
    { label: '重命名', action: () => { panelState.editing = key; rerenderGrid(); } },
  ];
  if (prefs.aliases[key]) items.push({ label: '恢复原名', action: () => {
    delete prefs.aliases[key]; savePrefs(); rerenderGrid(); } });
  const uid = resolveUid();
  if (uid) items.push({ label: '复制模型 ID', action: () => {
    const write = navigator.clipboard?.writeText?.bind(navigator.clipboard);
    void clipboardStatus(write, uid).then(result => {
      if (!panelState) return;
      panelState.status = result.text;
      renderFoot();
      setTimeout(() => {
        if (panelState && panelState.status === result.text) {
          panelState.status = '';
          renderFoot();
        }
      }, 2000);
    });
  } });
  const byokInfo = card.providerId ? card
    : (card.families || []).find(family => family.providerId) || null;
  if (byokInfo) {
    items.push({ label: '管理供应商…', action: () => {
      panelState.provSel = byokInfo.providerId;
      panelState.setMode('providers');
    } });
  }
  return items;
}

// Shared card chrome: context menu + 3-zone HTML5 drag reorder (same group only).
function wireCardChrome(node, card, index, resolveUid) {
  node.addEventListener('contextmenu', event => {
    event.preventDefault(); event.stopPropagation();
    openMenu(event.clientX, event.clientY, cardMenuItems(card, resolveUid));
  });
  node.draggable = true;
  node.addEventListener('dragstart', event => {
    if (panelState.editing) { event.preventDefault(); return; }
    panelState.dragIndex = index;
    panelState.dragCard = card;
    node.classList.add('dmp-drag');
    try { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', card.prefKey); } catch {}
  });
  node.addEventListener('dragend', () => {
    panelState.dragIndex = null;
    panelState.dragCard = null;
    node.classList.remove('dmp-drag');
    for (const marked of panel.querySelectorAll('[data-drop]')) marked.removeAttribute('data-drop');
    panelState.suppressClick = true;
    setTimeout(() => { if (panelState) panelState.suppressClick = false; }, 80);
  });
  node.addEventListener('dragover', event => {
    const src = panelState.dragCard;
    if (!src || src === card || src.favorite !== card.favorite) { node.removeAttribute('data-drop'); return; }
    event.preventDefault();
    const rect = node.getBoundingClientRect();
    node.setAttribute('data-drop', dropModeFromRatio((event.clientX - rect.left) / Math.max(1, rect.width)));
  });
  node.addEventListener('dragleave', () => node.removeAttribute('data-drop'));
  node.addEventListener('drop', event => {
    event.preventDefault();
    const src = panelState.dragCard;
    const rect = node.getBoundingClientRect();
    node.removeAttribute('data-drop');
    if (!src || src === card || src.favorite !== card.favorite || panelState.dragIndex == null) return;
    const mode = dropModeFromRatio((event.clientX - rect.left) / Math.max(1, rect.width));
    const keys = dropSubset(panelState.visibleCards || [], src.prefKey);
    const fromIndex = keys.indexOf(src.prefKey);
    const toIndex = keys.indexOf(card.prefKey);
    if (fromIndex < 0 || toIndex < 0) return;
    activePrefs().order = reorderShared(activePrefs().order, keys, fromIndex, toIndex, mode);
    savePrefs();
    rerenderGrid();
  });
}

function renameField(card, nameRow) {
  const input = el('input', 'dmp-rename');
  input.value = prefAlias(card.prefKey) || card.name;
  input.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Enter') commitRename(card.prefKey, input.value);
    else if (event.key === 'Escape' && panelState) { panelState.editing = null; rerenderGrid(); }
  });
  input.addEventListener('blur', () => {
    if (panelState?.editing === card.prefKey) commitRename(card.prefKey, input.value);
  });
  nameRow.appendChild(input);
  setTimeout(() => { try { input.focus(); input.select(); } catch {} }, 0);
}

// --- BYOK provider API ------------------------------------------------------

async function pickerPost(path, body) {
  const res = await fetch(API_BASE + path, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !data.error) return { error: 'http_' + res.status, message: '\u672c\u5730\u670d\u52a1\u9519\u8bef' };
  return data;
}

function migrateFusionLegacy() {
  if (!panelState || !lastState?.fusionCandidates) return;
  const changed = panelState.fusionLegacy
    ? migrateLegacyKeys(panelState.prefs, panelState.fusionLegacy, lastState.fusionCandidates)
    : false;
  if (changed || panelState.fusionPrefsPending) savePrefs();
}

// After a write, the catalog updates once config.json has propagated to the
// host — poll until every BYOK uid is visible again. Visibility toggles land
// within seconds; new uids (connect/refresh/delete) must also wait out the
// CLI's ~60s session-option cache, so keep polling for up to ~90s.
async function pollForRefresh(longWait = false) {
  const started = Date.now();
  const deadline = started + (longWait ? 90000 : 10000);
  let announced = false;
  while (panelState && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 500));
    await fetchState();
    migrateFusionLegacy();
    refreshLocated();
    const visible = new Set((panelState?.located?.host?.visibleModelConfigs || []).map(model => model.modelUid));
    if (!Object.keys(lastState?.byok || {}).some(uid => !visible.has(uid))) break;
    if (longWait && !announced && Date.now() - started >= 10000) {
      announced = true;
      if (panelState) { panelState.status = '已更新，新模型会在新会话中出现'; renderFoot(); }
    }
  }
  if (!panelState) return;
  panelState.status = '';
  renderFoot();
  rerenderGrid();
}

async function refreshProviders() {
  try {
    const res = await fetch(API_BASE + '/picker/providers');
    const data = await res.json();
    if (panelState) panelState.providers = data.providers || [];
  } catch { /* keep the stale list */ }
  renderProviders();
}

function afterCatalogEdit(message, longWait = false) {
  if (!panelState) return;
  panelState.status = message;
  renderFoot();
  pollForRefresh(longWait);
}

// --- Providers tab -----------------------------------------------------------

const FMT_LABEL = { 'openai-responses': 'Responses', openai: 'Chat', anthropic: 'Anthropic' };
const fmtLabel = format => FMT_LABEL[format] || format || '';

function devinCards() {
  const models = panelState?.located?.host?.visibleModelConfigs || [];
  const hidden = new Set(panelState?.prefs?.hidden || []);
  const cards = groupCards(models, lastState)
    .map(card => ({ ...card, families: card.families.filter(family => !family.byok) }))
    .filter(card => card.families.length);
  return { cards, hidden };
}

function renderProviders() {
  if (!panel || !panelState || panelState.mode !== 'providers') return;
  const tab = panel.querySelector('.dmp-provtab');
  if (!tab) return;
  // Every toggle re-renders the tab; keep both lists where the user left them
  // (the model list only while the same provider stays selected).
  const keepModels = panelState.provRendered === panelState.provSel ? tab.querySelector('.dmp-mlist')?.scrollTop || 0 : 0;
  const keepProviders = tab.querySelector('.dmp-plist')?.scrollTop || 0;
  tab.replaceChildren();
  const list = el('div', 'dmp-plist');
  const detail = el('div', 'dmp-pdetail');
  tab.appendChild(list);
  tab.appendChild(detail);
  const sel = panelState.provSel;
  const devins = devinCards();
  const devShown = devins.cards.filter(card => !devins.hidden.has(card.prefKey)).length;
  const devItem = el('button', 'dmp-pitem' + (sel === 'devin' ? ' dmp-on' : ''));
  devItem.appendChild(el('span', 'pname', '\u0044evin'));
  devItem.appendChild(el('span', 'cnt', devShown + '/' + devins.cards.length));
  devItem.addEventListener('click', () => { panelState.provSel = 'devin'; panelState.provEdit = null; panelState.provError = ''; renderProviders(); });
  list.appendChild(devItem);
  for (const provider of panelState.providers || []) {
    const shown = (provider.models || []).filter(model => model.enabled).length;
    const item = el('button', 'dmp-pitem' + (sel === provider.id ? ' dmp-on' : ''));
    item.appendChild(el('span', 'pname', provider.name));
    item.appendChild(el('span', 'cnt', shown + '/' + (provider.models || []).length));
    item.appendChild(el('span', 'dmp-fmt', fmtLabel(provider.apiFormat)));
    item.addEventListener('click', () => {
      panelState.provSel = provider.id;
      panelState.provEdit = null;
      panelState.provConfirmDelete = false;
      panelState.provError = '';
      renderProviders();
    });
    list.appendChild(item);
  }
  const addItem = el('button', 'dmp-pitem dmp-additem' + (sel === 'add' ? ' dmp-on' : ''), '+ \u6dfb\u52a0\u4f9b\u5e94\u5546');
  addItem.addEventListener('click', () => { panelState.provSel = 'add'; panelState.provError = ''; renderProviders(); });
  list.appendChild(addItem);
  if (panelState.provError) detail.appendChild(el('div', 'dmp-err', panelState.provError));
  if (sel === 'add') renderProvAdd(detail);
  else if (sel === 'devin') renderDevinDetail(detail, devins);
  else {
    const provider = (panelState.providers || []).find(item => item.id === sel);
    if (!provider) { panelState.provSel = 'devin'; renderProviders(); return; }
    renderProvDetail(detail, provider);
  }
  panelState.provRendered = sel;
  list.scrollTop = keepProviders;
  const models = detail.querySelector('.dmp-mlist');
  if (models) models.scrollTop = keepModels;
}

// Shared model-switch list: search, bulk show/hide of filtered rows, count and
// an only-shown chip. items: [{ key, on, label, sub, meta, missing }].
function renderModelList(box, items, { toggle, bulk }) {
  const tools = el('div', 'dmp-pd-tools');
  const search = el('input', '');
  search.type = 'text';
  search.placeholder = '\u7b5b\u9009\u6a21\u578b\u540d\u79f0\u6216 ID\u2026';
  search.value = panelState.provSearch || '';
  const listEl = el('div', 'dmp-mlist');
  const err = el('div', 'dmp-err');
  const matches = item => {
    const norm = filterNorm(panelState.provSearch || '');
    return !norm || filterNorm(item.label + ' ' + (item.sub || '')).includes(norm);
  };
  const count = el('span', 'dmp-status');
  const showBtn = el('button', 'dmp-btn sec');
  const hideBtn = el('button', 'dmp-btn sec');
  const syncBulkLabels = () => {
    const filtered = (panelState.provSearch || '').trim() !== '';
    showBtn.textContent = filtered ? '\u663e\u793a\u7b5b\u9009\u7ed3\u679c' : '\u5168\u90e8\u663e\u793a';
    hideBtn.textContent = filtered ? '\u9690\u85cf\u7b5b\u9009\u7ed3\u679c' : '\u5168\u90e8\u9690\u85cf';
  };
  const fill = () => {
    syncBulkLabels();
    listEl.replaceChildren();
    const visible = items.filter(item => matches(item) && (!panelState.provOnlyShown || item.on));
    for (const item of visible) {
      const row = el('div', 'dmp-mrow');
      const sw = el('button', 'dmp-msw' + (item.on ? ' dmp-on' : ''));
      sw.appendChild(el('span', 'k'));
      sw.setAttribute('aria-pressed', String(item.on));
      sw.addEventListener('click', () => toggle(item, sw));
      row.appendChild(sw);
      row.appendChild(el('span', 'lbl', item.label));
      if (item.sub) row.appendChild(el('span', 'mid', item.sub));
      if (item.missing) row.appendChild(el('span', 'dmp-missing', '\u4e0a\u6e38\u672a\u5217\u51fa'));
      if (item.meta) row.appendChild(el('span', 'meta', item.meta));
      listEl.appendChild(row);
    }
    if (!visible.length) listEl.appendChild(el('div', 'dmp-empty', '\u6ca1\u6709\u5339\u914d\u7684\u6a21\u578b'));
    count.textContent = '\u5df2\u663e\u793a ' + items.filter(item => item.on).length + ' / ' + items.length;
  };
  search.addEventListener('input', () => { panelState.provSearch = search.value; fill(); });
  showBtn.addEventListener('click', () => bulk(items.filter(matches).map(item => item.key), true, err));
  hideBtn.addEventListener('click', () => bulk(items.filter(matches).map(item => item.key), false, err));
  const only = el('button', 'dmp-chip-btn' + (panelState.provOnlyShown ? ' dmp-on' : ''), '\u53ea\u770b\u5df2\u663e\u793a');
  only.setAttribute('aria-pressed', String(!!panelState.provOnlyShown));
  only.addEventListener('click', () => {
    panelState.provOnlyShown = !panelState.provOnlyShown;
    only.classList.toggle('dmp-on', panelState.provOnlyShown);
    only.setAttribute('aria-pressed', String(panelState.provOnlyShown));
    fill();
  });
  tools.appendChild(search);
  tools.appendChild(showBtn);
  tools.appendChild(hideBtn);
  tools.appendChild(only);
  tools.appendChild(count);
  box.appendChild(tools);
  box.appendChild(listEl);
  box.appendChild(err);
  fill();
}

function renderProvAdd(box) {
  const form = el('div', 'dmp-pd-form');
  form.appendChild(el('label', 'dmp-lab', 'API \u5730\u5740'));
  const url = el('input', '');
  url.type = 'text';
  url.placeholder = 'https://api.example.com';
  form.appendChild(url);
  form.appendChild(el('label', 'dmp-lab', 'API Key'));
  const key = el('input', '');
  key.type = 'password';
  key.placeholder = 'sk-...';
  form.appendChild(key);
  const err = el('div', 'dmp-err');
  const submit = el('button', 'dmp-btn', '\u8fde\u63a5');
  const connect = async () => {
    err.textContent = '';
    submit.disabled = true;
    submit.textContent = '\u8fde\u63a5\u4e2d\u2026';
    const res = await pickerPost('/picker/providers/connect',
      { baseUrl: url.value, apiKey: key.value })
      .catch(() => ({ error: 'service_unavailable', message: '\u672c\u5730\u670d\u52a1\u672a\u5c31\u7eea' }));
    submit.disabled = false;
    submit.textContent = '\u8fde\u63a5';
    if (!panelState) return;
    if (res.error) { err.textContent = res.message || '\u8fde\u63a5\u5931\u8d25'; return; }
    panelState.provSel = res.provider.id;
    await refreshProviders();
    afterCatalogEdit('\u5df2\u8fde\u63a5 ' + res.provider.name + '\uff0c\u6b63\u5728\u5237\u65b0\u2026', true);
  };
  submit.addEventListener('click', connect);
  url.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      if (key.value.trim()) connect();
      else key.focus();
    }
  });
  key.addEventListener('keydown', event => { if (event.key === 'Enter') connect(); });
  form.appendChild(submit);
  form.appendChild(err);
  form.appendChild(el('div', 'dmp-status', '\u81ea\u52a8\u63a2\u6d4b OpenAI Chat / Responses / Anthropic \u63a5\u53e3\u683c\u5f0f\u5e76\u62c9\u53d6\u6a21\u578b\u5217\u8868\uff1bAPI Key \u4ec5\u4fdd\u5b58\u5728\u672c\u5730\u3002'));
  box.appendChild(form);
  setTimeout(() => { try { url.focus(); } catch {} }, 0);
}

function renderProvDetail(box, provider) {
  const head = el('div', 'dmp-pd-head');
  if (panelState.provEdit === 'rename') {
    const input = el('input', '');
    input.type = 'text';
    input.value = provider.name;
    const commit = async () => {
      const name = input.value.trim();
      panelState.provEdit = null;
      if (!name || name === provider.name) { renderProviders(); return; }
      const res = await pickerPost('/picker/providers/update', { id: provider.id, name });
      if (res.error) panelState.provError = res.message;
      await refreshProviders();
    };
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Enter') commit();
      else if (event.key === 'Escape') { panelState.provEdit = null; renderProviders(); }
    });
    input.addEventListener('blur', commit);
    head.appendChild(input);
    setTimeout(() => { try { input.focus(); input.select(); } catch {} }, 0);
  } else {
    const name = el('span', 'dmp-pd-name', provider.name);
    name.title = '\u70b9\u51fb\u91cd\u547d\u540d\u4f9b\u5e94\u5546';
    name.addEventListener('click', () => { panelState.provEdit = 'rename'; renderProviders(); });
    head.appendChild(name);
  }
  const fmt = el('select', '');
  for (const [value, label] of [['openai-responses', 'Responses'], ['openai', 'Chat'], ['anthropic', 'Anthropic']]) {
    const option = el('option', '', label);
    option.value = value;
    if (provider.apiFormat === value) option.selected = true;
    fmt.appendChild(option);
  }
  fmt.addEventListener('change', async () => {
    const res = await pickerPost('/picker/providers/update', { id: provider.id, apiFormat: fmt.value });
    if (res.error) panelState.provError = res.message || '\u66f4\u65b0\u5931\u8d25';
    await refreshProviders();
    afterCatalogEdit('\u5df2\u66f4\u65b0\u63a5\u53e3\u7c7b\u578b\uff0c\u6b63\u5728\u5237\u65b0\u2026');
  });
  head.appendChild(fmt);
  const acts = el('div', 'dmp-pd-acts');
  const refresh = el('button', 'dmp-btn sec', '\u5237\u65b0\u6a21\u578b');
  refresh.addEventListener('click', async () => {
    refresh.disabled = true;
    refresh.textContent = '\u5237\u65b0\u4e2d\u2026';
    const res = await pickerPost('/picker/providers/refresh', { id: provider.id })
      .catch(() => ({ error: 'service_unavailable', message: '\u672c\u5730\u670d\u52a1\u672a\u5c31\u7eea' }));
    if (!panelState) return;
    if (res.error) { refresh.disabled = false; refresh.textContent = '\u5237\u65b0\u6a21\u578b'; panelState.provError = res.message; renderProviders(); return; }
    await refreshProviders();
    afterCatalogEdit('\u5df2\u5237\u65b0\u6a21\u578b\u5217\u8868\uff0c\u6b63\u5728\u66f4\u65b0\u2026', true);
  });
  acts.appendChild(refresh);
  if (panelState.provEdit === 'key') {
    const keyInput = el('input', '');
    keyInput.type = 'password';
    keyInput.placeholder = '\u65b0 API Key';
    const saveKey = async () => {
      const nextKey = keyInput.value.trim();
      if (!nextKey) { panelState.provError = '\u8bf7\u8f93\u5165\u65b0\u7684 API Key'; renderProviders(); return; }
      panelState.provEdit = null;
      panelState.provError = '';
      const res = await pickerPost('/picker/providers/update', { id: provider.id, apiKey: nextKey });
      if (res.error) panelState.provError = res.message;
      await refreshProviders();
    };
    keyInput.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Enter') saveKey();
      else if (event.key === 'Escape') { panelState.provEdit = null; panelState.provError = ''; renderProviders(); }
    });
    const saveBtn = el('button', 'dmp-btn sec', '\u4fdd\u5b58');
    saveBtn.addEventListener('click', saveKey);
    const cancelBtn = el('button', 'dmp-btn sec', '\u53d6\u6d88');
    cancelBtn.addEventListener('click', () => { panelState.provEdit = null; panelState.provError = ''; renderProviders(); });
    acts.appendChild(keyInput);
    acts.appendChild(saveBtn);
    acts.appendChild(cancelBtn);
    setTimeout(() => { try { keyInput.focus(); } catch {} }, 0);
  } else {
    const keyBtn = el('button', 'dmp-btn sec', '\u66f4\u6362 Key');
    keyBtn.addEventListener('click', () => { panelState.provEdit = 'key'; panelState.provError = ''; renderProviders(); });
    acts.appendChild(keyBtn);
  }
  const del = el('button', 'dmp-btn danger', panelState.provConfirmDelete ? '\u786e\u8ba4\u5220\u9664' : '\u5220\u9664');
  del.addEventListener('click', async () => {
    if (!panelState.provConfirmDelete) { panelState.provConfirmDelete = true; renderProviders(); return; }
    panelState.provConfirmDelete = false;
    panelState.provSel = 'devin';
    const res = await pickerPost('/picker/providers/delete', { id: provider.id })
      .catch(() => ({ error: 'service_unavailable', message: '\u672c\u5730\u670d\u52a1\u672a\u5c31\u7eea' }));
    if (!panelState) return;
    if (res.error) { panelState.provSel = provider.id; panelState.provError = res.message; renderProviders(); return; }
    await refreshProviders();
    afterCatalogEdit('\u5df2\u5220\u9664\u4f9b\u5e94\u5546\uff0c\u6b63\u5728\u5237\u65b0\u2026', true);
  });
  acts.appendChild(del);
  if (panelState.provConfirmDelete) {
    const cancelDel = el('button', 'dmp-btn sec', '\u53d6\u6d88');
    cancelDel.addEventListener('click', () => { panelState.provConfirmDelete = false; renderProviders(); });
    acts.appendChild(cancelDel);
  }
  head.appendChild(acts);
  box.appendChild(head);
  const urlLine = el('div', 'dmp-pd-url', provider.baseUrl || '');
  urlLine.style.padding = '6px 12px 0';
  box.appendChild(urlLine);
  const items = (provider.models || []).map(model => ({
    key: model.id, on: model.enabled !== false, label: model.label || model.id,
    sub: model.id, missing: model.missing === true,
    meta: [model.contextWindow ? Math.round(model.contextWindow / 1000) + 'k' : null,
      ...(model.efforts || []).filter(Boolean).map(effortLabel)].filter(Boolean).join(' \u00b7 '),
  }));
  renderModelList(box, items, {
    async toggle(item, sw) {
      item.on = !item.on;
      sw.classList.toggle('dmp-on', item.on);
      const res = await pickerPost('/picker/models/enabled',
        { providerId: provider.id, modelIds: [item.key], enabled: item.on })
        .catch(() => ({ error: 'service_unavailable', message: '\u672c\u5730\u670d\u52a1\u672a\u5c31\u7eea' }));
      if (res.error) {
        item.on = !item.on;
        sw.classList.toggle('dmp-on', item.on);
        panelState.provError = res.message || '\u66f4\u65b0\u5931\u8d25';
        renderProviders();
        return;
      }
      refreshProviders();
      panelState.status = '\u6b63\u5728\u5237\u65b0\u2026';
      renderFoot();
      pollForRefresh();
    },
    async bulk(keys, show, err) {
      if (!keys.length) return;
      const res = await pickerPost('/picker/models/enabled',
        { providerId: provider.id, modelIds: keys, enabled: show })
        .catch(() => ({ error: 'service_unavailable', message: '\u672c\u5730\u670d\u52a1\u672a\u5c31\u7eea' }));
      if (res.error) { err.textContent = res.message || '\u66f4\u65b0\u5931\u8d25'; return; }
      for (const item of items) if (keys.includes(item.key)) item.on = show;
      refreshProviders();
      panelState.status = '\u6b63\u5728\u5237\u65b0\u2026';
      renderFoot();
      pollForRefresh();
    },
  });
}

function renderDevinDetail(box, devins) {
  const head = el('div', 'dmp-pd-head');
  head.appendChild(el('span', 'dmp-pd-title', 'Devin \u81ea\u5e26\u6a21\u578b'));
  head.appendChild(el('span', 'dmp-status', '\u7ba1\u7406\u5728\u5355\u6a21\u578b\u4e0e Fusion \u4e2d\u663e\u793a\u7684\u539f\u751f\u6a21\u578b'));
  box.appendChild(head);
  const items = devins.cards.map(card => ({
    key: card.prefKey, on: !devins.hidden.has(card.prefKey),
    label: (prefAlias(card.prefKey) || card.name) + (card.version ? ' ' + card.version : '') + (card.variant ? ' ' + card.variant : ''),
    sub: card.families[0]?.familyLabel || card.prefKey,
    meta: (card.families[0]?.cells || []).map(cell => cell.label).join(' \u00b7 '),
  }));
  renderModelList(box, items, {
    toggle(item) {
      item.on = !item.on;
      const hidden = panelState.prefs.hidden;
      panelState.prefs.hidden = item.on
        ? hidden.filter(key => key !== item.key)
        : [...new Set([...hidden, item.key])];
      savePrefs();
      renderProviders();
    },
    bulk(keys, show) {
      const set = new Set(panelState.prefs.hidden);
      for (const key of keys) { if (show) set.delete(key); else set.add(key); }
      panelState.prefs.hidden = [...set];
      savePrefs();
      renderProviders();
    },
  });
}

// Shared provider display: a held/live uid wins, then the saved provider,
// then the first family in candidate order.
function displayFamily(card, heldUids) {
  const held = new Set((heldUids || []).filter(Boolean));
  const live = (card.families || []).find(family => family.variants.some(variant => held.has(variant.uid)));
  if (live) return live;
  const wanted = savedProviders()[card.cardKey];
  return card.families.find(family => family.providerName === wanted) || card.families[0];
}

// Per-card local state: which effort + toggles the card would select. The
// scope is part of the key so single-model memory never fights Fusion memory.
const cardStateKey = (card, family, scope) => scope + '|' + card.cardKey + '|' + (familyIdentity(family) ?? 'b:?');
function cardStateFor(card, family, scope, heldUids) {
  const key = cardStateKey(card, family, scope);
  if (!panelState.cardStates.has(key)) {
    const held = new Set((heldUids || []).filter(Boolean));
    const live = family.variants.find(variant => held.has(variant.uid));
    const def = initialVariant(family, live, familyIdentity(family) ? savedVariants()[key] : null);
    panelState.cardStates.set(key, {
      effortOrder: def ? (def.effortOrder ?? null) : (family.cells[0]?.order ?? null),
      toggles: Object.fromEntries((family.toggles || []).map(tk => [tk, def?.toggles?.[tk] ?? 0])),
    });
  }
  return panelState.cardStates.get(key);
}

function flashStatus(text) {
  if (!panelState) return;
  panelState.status = text;
  panelState.statusError = false;
  renderFoot();
  setTimeout(() => {
    if (panelState && panelState.status === text) {
      panelState.status = '';
      panelState.statusError = false;
      renderFoot();
    }
  }, 2000);
}

const sameRef = (ref, variant) => !!(ref && variant?.ref && ref.kind === variant.ref.kind && ref.uid === variant.ref.uid);
const cardHasRef = (card, ref) => !!ref && (card.families || []).some(family =>
  family.variants.some(variant => sameRef(ref, variant)));

// One renderer for both grids. `mode` only changes how a variant is picked,
// which refs are held, and what occupancy means.
function buildUnifiedCard(card, index, located, state, mode) {
  const fusion = mode === 'fusion';
  const slots = panelState.fusionSlots || {};
  const heldRefs = fusion ? [slots.lead, slots.sidekick].filter(Boolean) : [];
  const heldUids = fusion ? heldRefs.map(ref => ref.uid) : [panelState.value];
  const family = displayFamily(card, heldUids);
  const scope = fusion ? 'fusion' : 'single';
  const cardState = cardStateFor(card, family, scope, heldUids);
  const node = el('div', 'dmp-card');
  node.setAttribute('data-dmp-key', card.cardKey);

  const leadHeld = fusion && panelState.slotKeys?.lead === card.cardKey;
  const sideHeld = fusion && panelState.slotKeys?.sidekick === card.cardKey;
  const selected = fusion ? leadHeld || sideHeld
    : card.families.some(item => item.variants.some(variant => variant.uid === panelState.value));
  if (selected) node.classList.add('dmp-sel');
  if (fusion && sideHeld && !leadHeld) node.classList.add('dmp-sel-sk');

  const otherKey = fusion ? panelState.slotKeys?.[panelState.activeSlot === 'lead' ? 'sidekick' : 'lead'] : null;
  const occupied = fusion && otherKey !== null && otherKey === card.cardKey;
  if (occupied) node.classList.add('dmp-held');
  const occupiedStatus = () => flashStatus(panelState.activeSlot === 'lead' ? '该模型已用作辅助模型' : '该模型已用作主模型');

  const allVariants = card.families.flatMap(item => item.variants);
  const cardDisabled = !fusion && allVariants.length > 0 && allVariants.every(variant => variant.disabled);
  if (cardDisabled) { node.classList.add('dmp-off'); node.title = allVariants[0]?.disabledReason || ''; }

  const refInFamily = ref => family.variants.find(variant => sameRef(ref, variant));
  const live = fusion
    ? (refInFamily(slots[panelState.activeSlot]) || refInFamily(slots.lead) || refInFamily(slots.sidekick) || null)
    : family.variants.find(variant => variant.uid === panelState.value) || null;
  if (live) {
    // The current family mirrors the live variant's effort + toggles.
    cardState.effortOrder = live.effortOrder ?? cardState.effortOrder;
    for (const key of family.toggles || []) cardState.toggles[key] = live.toggles?.[key] ?? 0;
    if (familyIdentity(family)) saveVariant(cardStateKey(card, family, scope), family, live);
  }
  // Native billing tag for the variant the card would pick — the host's own
  // getCostTag word, shown instead of the generic free badge.
  const costVariant = selectedVariant(family, cardState, live);
  const costTag = costVariant?.native === true ? costTagFor(located, costVariant.model) : null;
  const price = costVariant?.native === true ? priceInfo(costVariant.model) : null;

  const fill = variant => {
    if (!variant) return;
    slots[panelState.activeSlot] = { kind: variant.ref.kind, uid: variant.ref.uid };
    if (panelState.activeSlot === 'lead' && !slots.sidekick) panelState.activeSlot = 'sidekick';
    saveDraft();
    rerenderGrid();
  };
  // A slot already holding this card follows the switch.
  const moveHeldSlots = target => {
    if (!target) return false;
    let moved = false;
    for (const slot of ['lead', 'sidekick']) {
      if (cardHasRef(card, slots[slot])) {
        slots[slot] = { kind: target.ref.kind, uid: target.ref.uid };
        moved = true;
      }
    }
    if (moved) saveDraft();
    return moved;
  };

  const switchProvider = nextFamily => {
    saveProvider(card.cardKey, nextFamily.providerName);
    const source = live || chooseVariant();
    const target = matchByEffortName(nextFamily, source?.effort, source?.toggles);
    const inUse = fusion ? leadHeld || sideHeld : selected;
    if (inUse && target) {
      if (!fusion) { selectModel(target.uid); return; }
      moveHeldSlots(target);
    }
    rerenderGrid();
  };

  const multiProvider = card.families.length > 1;
  const chip = multiProvider
    ? el('button', 'dmp-prov', familyProviderLabel(family) + ' ▾')
    : el('span', 'dmp-prov dmp-prov-static', familyProviderLabel(family));
  chip.title = multiProvider ? '点击切换供应商' : '';

  const top = el('div', 'dmp-top');
  top.appendChild(el('span', 'dmp-idx', String(index + 1).padStart(2, '0')));
  const dot = el('span', 'dmp-dot');
  dot.style.background = VENDORS[family.vendor] || VENDORS.other;
  top.appendChild(dot);
  // A priced card hides the relative/multiplier chip — the price line below
  // replaces it; a free tag still shows.
  if (costTag && (!price || isFreeTag(costTag, costVariant.free))) appendCostTag(top, costTag, costVariant.free);
  else if (!costTag && family.free) top.appendChild(el('span', 'dmp-cost dmp-tagfree', '免费'));
  if (card.favorite) top.appendChild(el('span', 'dmp-star', '★'));
  top.appendChild(chip);
  node.appendChild(top);

  const displayName = prefAlias(card.prefKey) || card.name;
  const nameRow = el('div', 'dmp-namerow');
  const nameSize = displayName.length <= 6 ? 22 : displayName.length <= 8 ? 19 : 16;
  const editing = panelState.editing === card.prefKey;
  if (editing) renameField(card, nameRow);
  else {
    const nameEl = el('span', 'dmp-name', displayName);
    nameEl.style.fontSize = nameSize + 'px';
    nameRow.appendChild(nameEl);
    if (card.version) nameRow.appendChild(el('span', 'dmp-ver', card.version));
    if (card.variant) nameRow.appendChild(el('span', 'dmp-var', card.variant));
  }
  if (!editing && fusion) {
    let roleTag = null;
    if (leadHeld) roleTag = el('span', 'dmp-role', '主模型');
    else if (sideHeld) roleTag = el('span', 'dmp-role', '辅助模型');
    if (roleTag) nameRow.appendChild(roleTag);
    // 官方 tag: only meaningful while filling the sidekick slot against a
    // native lead. The displayed variant (same one the cost tag prices) decides.
    if (panelState.activeSlot === 'sidekick' && !occupied && costVariant?.ref) {
      const cand = (state?.fusionCandidates?.sidekicks || []).find(item =>
        item.ref.kind === costVariant.ref.kind && item.ref.uid === costVariant.ref.uid);
      const pair = pairingTag(slots.lead, cand);
      if (pair === 'official') {
        const tag = el('span', 'dmp-pair dmp-pair-ok', '官方');
        tag.title = '官方 Fusion 配对';
        if (!roleTag) tag.style.marginLeft = 'auto';
        nameRow.appendChild(tag);
      }
    }
  }
  node.appendChild(nameRow);

  const sub = el('div', 'dmp-sub');
  sub.appendChild(el('span', 'dmp-sub-txt', family.familyLabel || card.name));
  if ((family.toggles || []).length) sub.appendChild(toggleSwitches(family, cardState, cardDisabled, target => {
    if (occupied) { occupiedStatus(); return false; }
    if (fusion) {
      moveHeldSlots(target);
      rerenderGrid();
    } else if (live && target) selectModel(target.uid);
    else rerenderGrid();
    return true;
  }));
  node.appendChild(sub);
  if (price) {
    const priceRow = el('div', 'dmp-price', price.text);
    priceRow.title = price.title;
    node.appendChild(priceRow);
  }

  if (family.cells.length) {
    const eff = el('div', 'dmp-eff');
    for (const cell of family.cells) {
      const btn = el('button', '', cell.label || '?');
      const active = live ? live.effortOrder === cell.order : cardState.effortOrder === cell.order;
      if (active) btn.classList.add('dmp-on');
      btn.addEventListener('click', event => {
        event.stopPropagation();
        if (occupied) { occupiedStatus(); return; }
        cardState.effortOrder = cell.order;
        const target = matchVariant(family, cell.order, cardState.toggles);
        if (fusion) fill(target);
        else if (target) selectModel(target.uid);
      });
      eff.appendChild(btn);
    }
    node.appendChild(eff);
  }

  if (multiProvider) {
    chip.addEventListener('click', event => {
      event.stopPropagation();
      if (occupied) { occupiedStatus(); return; }
      for (const old of node.querySelectorAll('.dmp-pop')) old.remove();
      const pop = el('div', 'dmp-pop');
      for (const fam of card.families) {
        const item = el('button', fam === family ? 'dmp-on' : '', familyProviderLabel(fam));
        item.addEventListener('click', event2 => {
          event2.stopPropagation();
          pop.remove();
          if (occupied) { occupiedStatus(); return; }
          switchProvider(fam);
        });
        pop.appendChild(item);
      }
      node.appendChild(pop);
      const dismiss = event3 => {
        if (!pathHas(event3, pop)) { pop.remove(); document.removeEventListener('pointerdown', dismiss, true); }
      };
      document.addEventListener('pointerdown', dismiss, true);
    });
  }

  const chooseVariant = () => (cardState.effortOrder != null
    ? matchVariant(family, cardState.effortOrder, cardState.toggles) : null) || defaultVariant(family);
  const resolveUid = () => chooseVariant()?.uid || null;
  node.addEventListener('click', () => {
    if (panelState?.suppressClick || panelState?.editing === card.prefKey) return;
    if (cardDisabled) return;
    if (occupied) { occupiedStatus(); return; }
    const target = chooseVariant();
    if (!target || target.disabled) return;
    if (fusion) fill(target);
    else selectModel(target.uid);
  });
  wireCardChrome(node, card, index, resolveUid);
  return node;
}

function slotChip(slot, label) {
  const chip = el('button', 'dmp-slot' + (panelState.activeSlot === slot ? ' dmp-on' : ''));
  chip.setAttribute('data-slot', slot);
  chip.appendChild(el('b', '', label));
  const ref = panelState.fusionSlots[slot];
  let text = '未选择';
  if (ref) {
    const cand = [...(lastState?.fusionCandidates?.leads || []), ...(lastState?.fusionCandidates?.sidekicks || [])]
      .find(item => item.ref.kind === ref.kind && item.ref.uid === ref.uid);
    const activeToggles = [];
    if (ref.kind === 'native') {
      const models = panelState?.located?.host?.visibleModelConfigs || [];
      const nativeEntry = models.find(m => m.modelUid === ref.uid);
      if (nativeEntry?.familyMetadata) {
        const siblings = nativeEntry.familyUid
          ? models.filter(m => m.familyUid === nativeEntry.familyUid)
          : [nativeEntry];
        const varying = new Map();
        for (const sib of siblings) {
          for (const [key, val] of dimRoles(sib.familyMetadata).toggles) {
            const rec = varying.get(key) || { zero: false, nonzero: false };
            if ((Number(val.order) || 0) === 0) rec.zero = true; else rec.nonzero = true;
            varying.set(key, rec);
          }
        }
        for (const [key, val] of dimRoles(nativeEntry.familyMetadata).toggles) {
          const rec = varying.get(key);
          if (rec?.zero && rec?.nonzero && Number(val.order) > 0) activeToggles.push(toggleLabel(key));
        }
      }
    }
    text = [fusionSlotText(cand, ref), ...activeToggles].filter(Boolean).join(' ') || ref.uid;
    chip.title = cand?.label || ref.uid;
  }
  chip.appendChild(el('span', 'dmp-slot-text', text));
  const slots = panelState.fusionSlots;
  if (slot === 'sidekick' && slots.lead && slots.sidekick) {
    const sideCand = (lastState?.fusionCandidates?.sidekicks || []).find(item =>
      item.ref.kind === slots.sidekick.kind && item.ref.uid === slots.sidekick.uid);
    const pair = pairingTag(slots.lead, sideCand);
    if (pair) {
      const tag = el('span', 'dmp-pair ' + (pair === 'official' ? 'dmp-pair-ok' : 'dmp-pair-warn'),
        pair === 'official' ? '官方' : '非官方');
      tag.title = pair === 'official' ? '官方 Fusion 配对' : UNOFFICIAL_PAIR_HINT;
      chip.appendChild(tag);
    }
  }
  chip.addEventListener('click', () => { panelState.activeSlot = slot; rerenderGrid(); });
  return chip;
}

function fusionApplyButton() {
  const slots = panelState.fusionSlots;
  const apply = el('button', 'dmp-apply', '使用此组合');
  apply.disabled = !(slots.lead && slots.sidekick);
  apply.addEventListener('click', async () => {
    panelState.status = '';
    panelState.statusError = false;
    renderFoot();
    apply.disabled = true;
    saveDraft();
    const fail = message => {
      panelState.status = message;
      panelState.statusError = true;
      apply.disabled = false;
      renderFoot();
    };
    const keys = panelState.slotKeys || {};
    if (keys.lead && keys.sidekick && keys.lead === keys.sidekick) { fail('两个槽位不能使用同一模型'); return; }
    try {
      const result = await postFusion({ lead: slots.lead, sidekick: slots.sidekick,
        currentUid: panelState.value });
      if (result.error === 'same_model') { fail('两个槽位不能使用同一模型'); return; }
      if (result.error === 'invalid_ref') { fail('所选模型不可用'); return; }
      if (result.uid) { selectModel(result.uid); return; }
      fail('本地服务错误');
    } catch {
      fail('本地服务未就绪');
    }
  });
  return apply;
}

function rerenderGrid() {
  if (!panel || !panelState) return;
  const grid = panel.querySelector('.dmp-grid');
  if (!grid) return;
  // Synthetic scroll events caused by the rebuild must not close an open
  // context menu — suppress them for a frame.
  panelState.rebuildingGrid = true;
  const clearRebuild = () => { if (panelState) panelState.rebuildingGrid = false; };
  requestAnimationFrame(clearRebuild);
  setTimeout(clearRebuild, 50);
  const scrollTop = grid.scrollTop;
  while (grid.firstChild) grid.removeChild(grid.firstChild);
  const { located, mode } = panelState;
  const models = located.host.visibleModelConfigs || [];
  const prefs = activePrefs();
  const singleCards = groupCards(models, lastState);
  // Every newly added model goes to the end of the shared list.
  const orderKeys = singleCards.map(card => card.prefKey);
  let fusionCards = null;
  if (lastState) {
    const nativeIndex = new Map(models.map(model => [model.modelUid, model]));
    fusionCards = { lead: groupFusion(lastState.fusionCandidates?.leads || [], nativeIndex),
      sidekick: groupFusion(lastState.fusionCandidates?.sidekicks || [], nativeIndex) };
    const slots = panelState.fusionSlots || {};
    panelState.slotKeys = {
      lead: slotCardKey(slots.lead, fusionCards.lead, fusionCards.sidekick),
      sidekick: slotCardKey(slots.sidekick, fusionCards.sidekick, fusionCards.lead),
    };
    orderKeys.push(...fusionCards.lead.map(card => card.prefKey), ...fusionCards.sidekick.map(card => card.prefKey));
  }
  const nextOrder = appendNewKeys(prefs.order, orderKeys);
  if (nextOrder !== prefs.order) { prefs.order = nextOrder; savePrefs(); }

  const hiddenSet = new Set(prefs.hidden);
  // Merged hide semantics: a card is hidden only when its key is in prefs.hidden
  // AND no enabled BYOK family keeps it alive; the provider chip then offers
  // only the visible families.
  const visibleShape = card => ({ ...card,
    families: card.families.filter(family => family.byok || !hiddenSet.has(card.prefKey)) });
  const searchFields = card => [card.name, prefAlias(card.prefKey), card.version, card.variant, card.cardKey, card.prefKey,
    ...card.families.flatMap(family => [family.providerName, family.familyLabel,
      ...family.variants.map(variant => variant.uid + ' ' + (variant.label || ''))])];

  if (mode === 'fusion') {
    const slotRowEl = panel.querySelector('.dmp-slots');
    if (slotRowEl) slotRowEl.replaceChildren(slotChip('lead', '主模型'), slotChip('sidekick', '辅助模型'), fusionApplyButton());
    if (!lastState) { grid.appendChild(el('div', 'dmp-empty', '本地服务未就绪')); renderFoot(); return; }
    const cards = panelState.activeSlot === 'lead' ? fusionCards.lead : fusionCards.sidekick;
    const all = arrangeCards(cards, prefs, true);
    const arranged = all.filter(card => !card.hidden);
    const rendered = [];
    let shown = 0;
    arranged.forEach(card => {
      const render = visibleShape(card);
      if (!render.families.length || !filterMatch(panelState.filter, searchFields(render))) return;
      rendered.push(render);
      grid.appendChild(buildUnifiedCard(render, shown++, located, lastState, 'fusion'));
    });
    panelState.visibleCards = rendered;
    if (!shown) grid.appendChild(el('div', 'dmp-empty',
      cards.length ? '没有匹配的模型' : '暂无可用的 Fusion 模型'));
    grid.scrollTop = scrollTop;
    renderFoot();
    return;
  }

  const cards = singleCards;
  const all = arrangeCards(cards, prefs, true);
  const arranged = all.filter(card => !card.hidden);
  const rendered = [];
  let shown = 0;
  arranged.forEach(card => {
    const render = visibleShape(card);
    if (!render.families.length || !filterMatch(panelState.filter, searchFields(render))) return;
    rendered.push(render);
    grid.appendChild(buildUnifiedCard(render, shown++, located, lastState, 'single'));
  });
  panelState.visibleCards = rendered;
  if (!shown) grid.appendChild(el('div', 'dmp-empty', '没有匹配的模型'));
  grid.scrollTop = scrollTop;
  renderFoot();
}

function defaultFootHint(mode) {
  if (mode === 'fusion') return '先选主模型，再选辅助模型 · 拖拽排序 · 右键管理';
  if (mode === 'providers') return '开关实时同步到卡片 · 点击供应商名称可重命名';
  return '输入筛选 · 拖拽排序 · 右键管理 · Alt+点击打开经典菜单';
}

// Footer: one status/hint line; Fusion actions and pairing state live in the slot bar.
function renderFoot() {
  const foot = panel?.querySelector('.dmp-foot');
  if (!foot || !panelState) return;
  while (foot.firstChild) foot.removeChild(foot.firstChild);
  foot.appendChild(el('span', 'dmp-foot-msg' + (panelState.status ? ' dmp-status' : '')
    + (panelState.statusError ? ' dmp-status-err' : ''),
    panelState.status || defaultFootHint(panelState.mode)));
}

// Bottom edge of the window's title bar: clicks on a drag region never reach
// the page, so the panel must stay below it.
function titleBarBottom() {
  let bottom = 44;
  try {
    for (const x of [window.innerWidth / 2, window.innerWidth - 160, 160]) {
      for (const node of document.elementsFromPoint(x, 4)) {
        if (panel && panel.contains(node)) continue;
        let hit = null;
        for (let el = node; el && el !== document.body; el = el.parentElement) {
          const style = getComputedStyle(el);
          if ((style.webkitAppRegion || style.getPropertyValue('-webkit-app-region')) === 'drag') { hit = el; break; }
        }
        if (hit) { bottom = Math.max(bottom, Math.min(hit.getBoundingClientRect().bottom + 8, 120)); break; }
      }
    }
  } catch {}
  return bottom;
}

function positionPanel(trigger) {
  const rect = trigger.getBoundingClientRect();
  const desired = 480;
  const minTop = titleBarBottom();
  const spaceAbove = rect.top - 8 - minTop;
  const spaceBelow = window.innerHeight - rect.bottom - 8;
  const above = spaceAbove >= desired || (spaceBelow < desired && spaceAbove >= spaceBelow);
  const maxH = Math.max(120, Math.min(desired, above ? spaceAbove : spaceBelow));
  panel.style.maxHeight = maxH + 'px';
  const pw = panel.offsetWidth;
  const left = Math.min(Math.max(8, rect.right - pw), Math.max(8, window.innerWidth - pw - 8));
  panel.style.left = left + 'px';
  // Anchor by the edge facing the trigger — an above-opened panel pins its
  // bottom 8px over the trigger regardless of how tall the content actually
  // is. Only when the tallest allowed panel still fits under minTop, though:
  // maxH is floored at 120, so a short window can exceed the space above and
  // the top must be pinned at minTop instead.
  if (above && rect.top - 8 - maxH >= minTop) {
    panel.style.top = 'auto';
    panel.style.bottom = (window.innerHeight - rect.top + 8) + 'px';
  } else if (above) {
    panel.style.bottom = 'auto';
    panel.style.top = minTop + 'px';
  } else {
    panel.style.bottom = 'auto';
    panel.style.top = (rect.bottom + 8) + 'px';
  }
}

function openPanel(trigger, located) {
  if (panel) closePanel();
  if (located.root && located.root.disabled === true) return;
  ensureStyle();
  const value = currentValue(located);
  const startsFusion = typeof value === 'string' && value.startsWith('fusion-');
  const loadedPrefs = loadPrefs();
  panelState = { trigger, located, mode: startsFusion ? 'fusion' : 'single', filter: '',
    value, activeSlot: 'lead', cardStates: new Map(),
    fusionSlots: { lead: null, sidekick: null },
    prefs: loadedPrefs.prefs, fusionLegacy: loadedPrefs.fusionLegacy,
    fusionPrefsPending: loadedPrefs.fusionPrefsPending, menu: null, editing: null,
    dragIndex: null, suppressClick: false, status: '',
    providers: [], provSel: 'devin', provSearch: '', provOnlyShown: false,
    provEdit: null, provConfirmDelete: false, provError: '' };
  panel = el('div', 'dmp-panel' + (isDark(trigger) ? ' dmp-dark' : ' dmp-light'));
  panel.setAttribute('data-devin-zh-skip', '');
  const toolbar = el('div', 'dmp-toolbar');
  const seg = el('div', 'dmp-seg');
  const btnSingle = el('button', panelState.mode === 'single' ? 'dmp-on' : '', '单模型');
  const btnFusion = el('button', panelState.mode === 'fusion' ? 'dmp-on' : '', 'Fusion');
  const btnProv = el('button', panelState.mode === 'providers' ? 'dmp-on' : '', '供应商');
  const provTab = el('div', 'dmp-provtab');
  const setMode = mode => {
    panelState.mode = mode;
    btnSingle.className = mode === 'single' ? 'dmp-on' : '';
    btnFusion.className = mode === 'fusion' ? 'dmp-on' : '';
    btnProv.className = mode === 'providers' ? 'dmp-on' : '';
    panel.classList.toggle('dmp-mode-prov', mode === 'providers');
    slotRow.style.display = mode === 'fusion' ? '' : 'none';
    if (mode === 'providers') { refreshProviders(); renderFoot(); }
    else rerenderGrid();
  };
  panelState.setMode = setMode;
  btnSingle.addEventListener('click', () => setMode('single'));
  btnFusion.addEventListener('click', () => setMode('fusion'));
  btnProv.addEventListener('click', () => setMode('providers'));
  seg.appendChild(btnSingle); seg.appendChild(btnFusion); seg.appendChild(btnProv);
  toolbar.appendChild(seg);
  const filter = el('input', 'dmp-filter');
  filter.placeholder = '搜索模型名称、供应商或 ID…';
  filter.addEventListener('input', () => { panelState.filter = filter.value; rerenderGrid(); });
  toolbar.appendChild(filter);
  const classicBtn = el('button', 'dmp-classic', '经典选择器');
  classicBtn.title = '切换回 Devin 原生下拉菜单（Alt+点击模型按钮可临时打开）';
  classicBtn.addEventListener('click', event => {
    event.stopPropagation();
    openClassic(panelState?.trigger || trigger);
  });
  toolbar.appendChild(classicBtn);
  panel.appendChild(toolbar);
  const slotRow = el('div', 'dmp-slots');
  slotRow.appendChild(slotChip('lead', '主模型'));
  slotRow.appendChild(slotChip('sidekick', '辅助模型'));
  panel.appendChild(slotRow);
  slotRow.style.display = panelState.mode === 'fusion' ? '' : 'none';
  const grid = el('div', 'dmp-grid');
  grid.addEventListener('scroll', () => {
    if (!panelState?.menu || panelState.rebuildingGrid) return;
    if (grid.scrollTop !== panelState.menuScroll) closeMenu();
  });
  panel.appendChild(grid);
  panel.appendChild(provTab);
  const foot = el('div', 'dmp-foot');
  panel.appendChild(foot);
  document.body.appendChild(panel);
  void fetchState().then(() => {
    if (!panelState) return;
    migrateFusionLegacy();
    const prefill = pickFusionSlots(panelState.value, lastState, lastState?.fusionCandidates, loadDraft());
    panelState.fusionSlots.lead = panelState.fusionSlots.lead || prefill.lead;
    panelState.fusionSlots.sidekick = panelState.fusionSlots.sidekick || prefill.sidekick;
    slotRow.replaceChildren(slotChip('lead', '主模型'), slotChip('sidekick', '辅助模型'));
    rerenderGrid();
  });
  rerenderGrid();
  positionPanel(trigger);
  requestAnimationFrame(() => panel && panel.classList.add('dmp-open'));
  setTimeout(() => { if (panel) filter.focus(); }, 30);

  const onDocDown = event => {
    if (!panel) return;
    if (panelState?.menu && !pathHas(event, panelState.menu)) closeMenu();
    if (!pathHas(event, panel) && !pathHas(event, trigger)) closePanel();
  };
  const onKey = event => {
    if (!panelState) return;
    if (event.key === 'Escape') {
      // Innermost first: menu → inline rename → provider edit/confirm → filter → panel.
      if (panelState.menu) closeMenu();
      else if (panelState.editing) { panelState.editing = null; rerenderGrid(); }
      else if (panelState.provEdit || panelState.provConfirmDelete) {
        panelState.provEdit = null; panelState.provConfirmDelete = false; renderProviders(); }
      else if (panelState.filter) { panelState.filter = ''; filter.value = ''; rerenderGrid(); }
      else closePanel();
      event.stopPropagation();
      return;
    }
    const active = deepActiveElement();
    if (panelState.menu) return;
    if (panelState.mode === 'providers') return;
    if (skipsPanelHotkeys(active)) return;
    if (event.key === 'Enter') {
      const first = panel.querySelector('.dmp-card:not(.dmp-off):not(.dmp-held):not(.dmp-add)');
      if (first) first.click();
    } else if (event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
      filter.focus();
    }
  };
  document.addEventListener('pointerdown', onDocDown, true);
  document.addEventListener('keydown', onKey, true);
  const onResize = () => { if (panel) positionPanel(trigger); };
  window.addEventListener('resize', onResize);
  panelState.cleanup = () => {
    document.removeEventListener('pointerdown', onDocDown, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
  };
}

function closePanel() {
  if (!panel) return;
  const node = panel;
  panel = null;
  panelState?.cleanup?.();
  panelState = null;
  node.classList.remove('dmp-open');
  setTimeout(() => node.remove(), 150);
}

function togglePanel(trigger) {
  if (panel) { closePanel(); return; }
  const located = locateTrigger(trigger);
  if (!located) return; // let the native menu open
  openPanel(trigger, located);
}

// --- Classic view: back-and-forth -------------------------------------------

// The native menu's public open callback: the located host's onOpenChange
// first, then the first onOpenChange up the trigger's fiber .return chain,
// then the located root's, then the one recorded at bind time. Props are only
// ever read, never written.
function openChangeFor(trigger, located) {
  if (typeof located?.host?.onOpenChange === 'function') return located.host.onOpenChange;
  const fiber = trigger && fiberOf(trigger);
  let current = fiber?.return, depth = 0;
  while (current && depth++ < 6) {
    const fn = current.memoizedProps?.onOpenChange;
    if (typeof fn === 'function') return fn;
    current = current.return;
  }
  return located?.root?.onOpenChange || trigger?.__dmpOpenChange || null;
}

// Switch persistently to Devin's own menu, then open it through the picker's
// public onOpenChange. Only when no callback can be located do we replay the
// Alt-flagged pointerdown→mousedown→click sequence a real click produces —
// our capture layer lets Alt events straight through to React.
function openClassic(trigger) {
  const located = trigger?.isConnected ? locateTrigger(trigger) : null;
  setView('classic');
  closePanel();
  if (!trigger?.isConnected) return;
  const opener = openChangeFor(trigger, located);
  if (opener) { try { opener(true); } catch {} return; }
  const rect = trigger.getBoundingClientRect();
  const init = { bubbles: true, cancelable: true, altKey: true, button: 0, view: window,
    clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
  try {
    if (typeof PointerEvent === 'function') {
      trigger.dispatchEvent(new PointerEvent('pointerdown', { ...init, buttons: 1, pointerType: 'mouse', isPrimary: true }));
    }
  } catch {}
  try { trigger.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 })); } catch {}
  try { trigger.dispatchEvent(new MouseEvent('click', init)); } catch {}
}

// The "卡片" entry: always injected at the top of a proven model menu; next to
// a bound trigger it exists only in classic view — a visible way back when the
// native menu owns the composer. Click restores the cards view and opens the
// panel in the same gesture.
function nativeSwitch(trigger) {
  const btn = el('button', 'dmp-native-switch', '卡片');
  btn.type = 'button';
  btn.title = '切换回卡片选择器';
  btn.setAttribute('aria-label', '切换回卡片选择器');
  btn.setAttribute('data-dmp-native-switch', '');
  btn.__dmpTrigger = trigger;
  btn.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    backToCards(trigger);
  });
  return btn;
}

function backToCards(trigger) {
  setView('cards');
  const located = trigger?.isConnected ? locateTrigger(trigger) : null;
  const opener = openChangeFor(trigger, located);
  if (opener) { try { opener(false); } catch {} }
  else { try { located?.root?.onClose?.(); } catch {} }
  if (trigger && located) openPanel(trigger, located);
}

// A portal-mounted [role=menu] belongs to a bound trigger only when its fiber
// chain carries that trigger's very picker root props — the same render shares
// the props object, so reference equality is the proof. Unrelated menus
// (context menus, other dropdowns) never match and never get the switch.
function menuOwner(fiber) {
  const roots = [];
  let current = fiber, depth = 0;
  while (current && depth++ < 40) {
    if (isRootProps(current.memoizedProps)) roots.push(current.memoizedProps);
    current = current.return;
  }
  if (!roots.length) return null;
  for (const button of queryAll('button[aria-haspopup="menu"][data-dmp-bound]')) {
    const located = locateTrigger(button);
    if (located?.root && roots.includes(located.root)) return button;
  }
  return null;
}

function bindMenus() {
  for (const menu of queryAll('[role="menu"]')) {
    if (menu.querySelector('[data-dmp-native-switch]')) continue;
    const fiber = fiberOf(menu);
    if (!fiber) continue;
    const owner = menuOwner(fiber);
    if (!owner) continue;
    menu.insertBefore(nativeSwitch(owner), menu.firstChild);
    const onNativeSelect = event => {
      if (pathClosest(event, '[data-dmp-native-switch]')) return;
      scheduleTriggerLabels();
      scheduleDelayedTriggerLabels();
    };
    menu.addEventListener('click', onNativeSelect, true);
    menu.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      onNativeSelect(event);
    }, true);
  }
}

// Trigger label --------------------------------------------------------------
// An official fusion router labels its trigger just "Fusion" (the host shows
// familyLabel); the concrete pair sits inside the entry's "Fusion (A + B)"
// label. Rewrite the trigger's first text node with that pair — idempotent,
// so the characterData observer can fire freely without write loops.
function refreshTriggerLabels() {
  for (const button of queryAll('button[aria-haspopup="menu"][data-dmp-bound]')) {
    const located = locateTrigger(button);
    const host = located?.host;
    const uid = triggerSelectionUid(located, host);
    const model = uid
      ? (host?.visibleModelConfigs || []).find(entry => entry?.modelUid === uid)
      : null;
    const text = fusionPairLabel(model);
    const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        return acceptTriggerTextNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    const node = walker.nextNode();
    if (!node) continue;
    if (text) {
      if (button.__dmpOrigText == null) {
        const raw = String(node.nodeValue || '').trim();
        button.__dmpOrigText = /^(?:Fusion|融合)\b/i.test(raw) ? node.nodeValue : 'Fusion';
      }
      button.setAttribute('data-devin-zh-skip', '');
      if (node.nodeValue !== text) node.nodeValue = text;
      continue;
    }
    if (button.hasAttribute?.('data-devin-zh-skip')) button.removeAttribute?.('data-devin-zh-skip');
    if (button.__dmpOrigText != null && (!uid || model?.familyUid === 'fusion')) {
      if (node.nodeValue !== button.__dmpOrigText) node.nodeValue = button.__dmpOrigText;
    }
    if (uid && model?.familyUid !== 'fusion') button.__dmpOrigText = null;
  }
}
let triggerLabelsScheduled = false;
function scheduleTriggerLabels() {
  if (triggerLabelsScheduled) return;
  triggerLabelsScheduled = true;
  requestAnimationFrame(() => { triggerLabelsScheduled = false; refreshTriggerLabels(); });
}
function scheduleDelayedTriggerLabels() {
  for (const delay of TRIGGER_LABEL_DELAYS) setTimeout(scheduleTriggerLabels, delay);
}

// Trigger binding ------------------------------------------------------------
function bind() {
  // Switches whose trigger React replaced are removed first so a stale entry
  // never lingers in a menu portal.
  for (const sw of queryAll('[data-dmp-native-switch]')) {
    const owner = sw.__dmpTrigger;
    if (owner && !owner.isConnected) sw.remove();
  }
  const buttons = queryAll('button[aria-haspopup="menu"]:not([data-dmp-bound])');
  for (const button of buttons) {
    const fiber = fiberOf(button);
    if (!fiber) continue;
    const located = locate(fiber);
    if (!located) continue;
    button.setAttribute('data-dmp-bound', '');
    button.__dmpOpenChange = openChangeFor(button, located) || undefined;
    observeTriggerLabel(button);
  }
  // The adjacent switch is the classic view's visible way back — it must exist
  // only while the native menu owns the trigger, never in cards view.
  for (const button of queryAll('button[aria-haspopup="menu"][data-dmp-bound]')) {
    const near = sibling => sibling?.hasAttribute?.('data-dmp-native-switch');
    if (view === 'classic' && !near(button.previousElementSibling) && !near(button.nextElementSibling)) {
      button.parentElement?.insertBefore(nativeSwitch(button), button.nextSibling);
    }
  }
  if (view !== 'classic') {
    for (const sw of queryAll('[data-dmp-native-switch]')) {
      if (!sw.closest('[role="menu"]')) sw.remove();
    }
  }
  bindMenus();
  for (const sw of queryAll('[data-dmp-native-switch]')) adoptShadowStyle(sw.getRootNode?.());
  refreshTriggerLabels();
}
let bindScheduled = false;
function scheduleBind() {
  if (bindScheduled) return;
  bindScheduled = true;
  requestAnimationFrame(() => { bindScheduled = false; bind(); });
}

for (const type of ['pointerdown', 'mousedown', 'click']) {
  window.addEventListener(type, event => {
    // Our own switch entries must be handled before the trigger check —
    // their own listeners own the event.
    if (pathClosest(event, '[data-dmp-native-switch]')) return;
    const button = pathClosest(event, 'button[aria-haspopup="menu"][data-dmp-bound]');
    if (!button) return;
    if (event.altKey) return; // escape hatch → native menu
    if (view === 'classic') return; // classic view → native menu
    if (type === 'click') {
      if (!locateTrigger(button)) return; // host vanished → native
      event.preventDefault();
      event.stopImmediatePropagation();
      togglePanel(button);
      return;
    }
    if (locateTrigger(button)) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
}
window.addEventListener('keydown', event => {
  if (!['Enter', ' ', 'ArrowDown'].includes(event.key)) return;
  if (pathClosest(event, '[data-dmp-native-switch]')) return;
  const button = pathClosest(event, 'button[aria-haspopup="menu"][data-dmp-bound]');
  if (!button || event.altKey) return;
  if (view === 'classic') return;
  if (!locateTrigger(button)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  togglePanel(button);
}, true);

ensureStyle();
observer = new MutationObserver(scheduleBind);
observer.observe(document.documentElement || document.body, { childList: true, subtree: true });
// React flips the trigger text to "Fusion" via characterData, which the
// childList observer above never sees — watch text changes on bound
// triggers only (chat/editor/terminal streaming must not retrigger a walk).
const labelObserver = new MutationObserver(scheduleTriggerLabels);
function observeTriggerLabel(button) {
  if (!button || button.__dmpLabelObserved) return;
  button.__dmpLabelObserved = true;
  labelObserver.observe(button, { characterData: true, childList: true, subtree: true });
}
const themeObserver = new MutationObserver(() => {
  if (panel && panelState) {
    const dark = isDark(panelState.trigger);
    panel.classList.toggle('dmp-dark', dark);
    panel.classList.toggle('dmp-light', !dark);
  }
});
if (document.body) themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
const originalAttachShadow = typeof Element === 'function' ? Element.prototype?.attachShadow : null;
if (originalAttachShadow && !originalAttachShadow.__dmpShadowHook) {
  const wrappedAttachShadow = function(init) {
    const root = originalAttachShadow.apply(this, arguments);
    if (init?.mode === 'open') trackRoot(root);
    return root;
  };
  wrappedAttachShadow.__dmpShadowHook = true;
  wrappedAttachShadow.__dmpOriginal = originalAttachShadow;
  Element.prototype.attachShadow = wrappedAttachShadow;
}
scanShadowRoots();
bind();
})();
