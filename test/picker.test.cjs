'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const v8 = require('node:v8');
const vm = require('node:vm');
const picker = require('../media/picker.js');
const { createPickerDomHarness } = require('./support/picker-dom.cjs');

test('picker.js exports pure helpers under node', () => {
  for (const key of ['cardName', 'effortLabel', 'filterNorm', 'groupCards', 'groupFusion', 'prefillFusion',
    'defaultVariant', 'initialVariant', 'familyIdentity', 'pairingTag', 'fusionPairLabel', 'triggerSelectionUid', 'triggerPairText',
    'acceptTriggerTextNode', 'matchByEffortName', 'slotCardKey', 'reorderShared', 'dropSubset', 'migrateLegacyKeys',
    'byokProviderName', 'familyProviderLabel']) {
    assert.equal(typeof picker[key], 'function', key);
  }
  assert.deepEqual(picker.TRIGGER_LABEL_DELAYS, [60, 300, 1000, 2500]);
});

test('cardName splits name/version/variant per the naming table', () => {
  const table = [
    ['Claude Opus 5.5', ['Opus', '5.5', '']],
    ['GPT-6.1 Terra', ['Terra', '6.1', '']],
    ['Gemini 4 Argon', ['Argon', '4', '']],
    ['Gemini 3.8 Flash', ['Gemini', '3.8', 'Flash']],
    ['DeepSeek V4.1 Flash', ['DeepSeek', '4.1', 'Flash']],
    ['DeepSeek-V4-Pro', ['DeepSeek', '4', 'Pro']],
    ['Kimi K3', ['Kimi', '3', '']],
    ['GLM-5.3', ['GLM', '5.3', '']],
    ['Grok 4.7', ['Grok', '4.7', '']],
    ['SWE-2 Flash', ['SWE', '2', 'Flash']],
    ['Nemotron 3.5 Lightning', ['Nemotron', '3.5', 'Lightning']],
    ['Muse Wonder', ['Muse', '', 'Wonder']],
    ['klarkxy/claude-opus-5-5', ['Opus', '5.5', '']],
    ['deepseek-v4-pro', ['DeepSeek', '4', 'Pro']],
    ['o3-mini', ['o3', '', 'Mini']],
    ['GPT-5.5', ['GPT', '5.5', '']],
  ];
  for (const [label, [name, version, variant]] of table) {
    assert.deepEqual(picker.cardName(label), { name, version, variant }, label);
  }
});

test('effortLabel compacts known effort words only, unknown words unchanged', () => {
  const table = { none: 'Off', off: 'Off', minimal: 'Min', low: 'L', medium: 'M',
    high: 'H', xhigh: 'xH', max: 'Max', ultra: 'U' };
  for (const [input, expected] of Object.entries(table)) assert.equal(picker.effortLabel(input), expected, input);
  assert.equal(picker.effortLabel('Flash'), 'Flash');
  assert.equal(picker.effortLabel('Lightning'), 'Lightning');
  assert.equal(picker.effortLabel('Argon'), 'Argon');
  assert.equal(picker.effortLabel(null), '');
});

test('groupCards filters router/fusion entries, groups by family and merges providers', () => {
  const models = [
    { modelUid: 'dmp-p-claude-a', familyUid: 'dmp-family-magpie-claude', label: 'Magpie · Claude Opus 5.5', provider: undefined },
    { modelUid: 'dmp-p-claude-b', familyUid: 'dmp-family-magpie-claude', label: 'Magpie · Claude Opus 5.5 High', familyMetadata: { Effort: { order: 3, name: 'High' } } },
    { modelUid: 'dmp-r-claude-a', familyUid: 'dmp-family-relay-claude', label: 'Relay · Claude Opus 5.5' },
    { modelUid: 'dmp-r-claude-b', familyUid: 'dmp-family-relay-claude', label: 'Relay · Claude Opus 5.5 Max', familyMetadata: { Effort: { order: 5, name: 'Max' } } },
    { modelUid: 'native-opus', familyUid: 'native-fam-opus', label: 'Claude Opus 5.5', provider: 'anthropic', modelCost: { type: 'free' } },
    { modelUid: 'fusion-official-sidekick-x', label: 'F', displayOption: 'model-router' },
    { modelUid: 'hidden-m', label: 'Hidden', displayOption: 'invisible' },
    { modelUid: 'leady', label: 'Leady', familyMetadata: { Lead: { order: 1, name: 'X' } } },
    { modelUid: 'swe-2-high', familyUid: 'fam-swe2', familyLabel: 'SWE-2', label: 'SWE-2 High', provider: 'windsurf', familyMetadata: { Effort: { order: 3, name: 'High' } } },
    { modelUid: 'swe-2-max', familyUid: 'fam-swe2', familyLabel: 'SWE-2', label: 'SWE-2 Max', provider: 'windsurf', isDefaultModelInFamily: true, familyMetadata: { Effort: { order: 5, name: 'Max' } } },
  ];
  const state = { byok: {
    'dmp-p-claude-a': { providerId: 'p', providerName: 'Magpie', modelId: 'claude-opus-5-5', label: 'Magpie · Claude Opus 5.5', effort: null },
    'dmp-p-claude-b': { providerId: 'p', providerName: 'Magpie', modelId: 'claude-opus-5-5', label: 'Magpie · Claude Opus 5.5 High', effort: 'high' },
    'dmp-r-claude-a': { providerId: 'r', providerName: 'Relay', modelId: 'claude-opus-5-5', label: 'Relay · Claude Opus 5.5', effort: null },
    'dmp-r-claude-b': { providerId: 'r', providerName: 'Relay', modelId: 'claude-opus-5-5', label: 'Relay · Claude Opus 5.5 Max', effort: 'max' },
  } };
  const cards = picker.groupCards(models, state);
  const opus = cards.find(card => card.name === 'Opus');
  assert.ok(opus, 'BYOK and native families with the same cardName merge into one card');
  assert.equal(opus.version, '5.5');
  assert.deepEqual(opus.families.map(family => family.providerName).sort(), ['Devin', 'Magpie', 'Relay'],
    'same modelId across two BYOK providers stays two families');
  const magpie = opus.families.find(family => family.providerName === 'Magpie');
  assert.deepEqual(magpie.cells.map(cell => cell.label), ['H']);
  const relay = opus.families.find(family => family.providerName === 'Relay');
  assert.deepEqual(relay.cells.map(cell => cell.label), ['Max'],
    'each provider keeps its own effort cells');
  assert.equal(picker.defaultVariant(magpie).uid, 'dmp-p-claude-a', 'null-effort BYOK variant is the default');
  assert.equal(picker.defaultVariant(relay).uid, 'dmp-r-claude-a');
  const swe = cards.find(card => card.name === 'SWE');
  const sweFamily = swe.families[0];
  assert.deepEqual(sweFamily.cells.map(cell => cell.label), ['H', 'Max'], 'cells ordered by effort order');
  assert.equal(picker.defaultVariant(sweFamily).uid, 'swe-2-max', 'isDefaultModelInFamily fallback');
  assert.ok(!cards.some(card => card.name === 'Leady' || card.name === 'Hidden'), 'routers/invisible/Lead-dimension entries excluded');
});

test('groupFusion keeps BYOK effort variants in one family card', () => {
  const candidates = [
    { ref: { kind: 'byok', uid: 'dmp-p-x-1' }, label: 'Claude Opus 5.5', providerName: 'Magpie', effort: null, familyKey: 'byok:p:claude-opus-5-5' },
    { ref: { kind: 'byok', uid: 'dmp-p-x-2' }, label: 'Claude Opus 5.5 High', providerName: 'Magpie', effort: 'high', familyKey: 'byok:p:claude-opus-5-5' },
    { ref: { kind: 'native', uid: 'swe-2-high' }, label: 'SWE-2 High', providerName: 'Devin', effort: null, familyKey: 'fam-swe2' },
  ];
  const natives = new Map([['swe-2-high', { modelUid: 'swe-2-high', familyUid: 'fam-swe2', familyLabel: 'SWE-2', familyMetadata: { Effort: { order: 3, name: 'High' } } }]]);
  const cards = picker.groupFusion(candidates, natives);
  const opus = cards.find(card => card.prefKey === 'opus|5.5|');
  assert.equal(opus.cardKey, 'opus|5.5|', 'cardKey is the canonical single-mode key');
  const magpie = opus.families.find(family => family.providerName === 'Magpie');
  assert.equal(magpie.key, 'b:byok:p:claude-opus-5-5', 'family keeps the old per-provider key');
  assert.equal(magpie.variants.length, 2);
  assert.deepEqual(magpie.cells.map(cell => cell.label), ['H']);
  const swe = cards.find(card => card.prefKey === 'swe|2|');
  const devin = swe.families.find(family => family.providerName === 'Devin');
  assert.equal(devin.key, 'n:fam-swe2');
  assert.deepEqual(devin.cells.map(cell => cell.label), ['H'], 'native effort name comes from familyMetadata');
});

test('groupFusion merges native and BYOK variants of the same model into one card', () => {
  const candidates = [
    { ref: { kind: 'native', uid: 'claude-opus-5-5-medium' }, label: 'Claude Opus 5.5 Medium', providerName: 'Devin',
      effort: 'Medium', effortOrder: 1, familyLabel: 'Claude Opus 5.5', familyKey: 'claude-opus-5-5' },
    { ref: { kind: 'byok', uid: 'dmp-openrouter-opus-0' }, label: 'OpenRouter · Claude Opus 5.5', providerName: 'OpenRouter',
      effort: null, familyLabel: 'Claude Opus 5.5', legacyFamilyLabel: 'Claude Opus 5.5', familyKey: 'byok:openrouter:claude-opus-5-5' },
  ];
  const cards = picker.groupFusion(candidates, new Map());
  assert.equal(cards.length, 1, 'native Opus + BYOK Opus are one card');
  assert.equal(cards[0].prefKey, 'opus|5.5|');
  assert.equal(cards[0].cardKey, 'opus|5.5|');
  assert.deepEqual(cards[0].families.map(family => family.providerName), ['Devin', 'OpenRouter'],
    'family order is first-seen candidate order');
  assert.deepEqual(cards[0].families.map(family => family.key), ['n:claude-opus-5-5', 'b:byok:openrouter:claude-opus-5-5']);
});

test('groupFusion BYOK cards use the same prefKey as single-mode cards', () => {
  const { buildCatalog } = require('../src/catalog.cjs');
  const { candidates } = require('../src/picker-api.cjs');
  const config = { providers: [{ id: 'p', name: 'Legacy',
    models: [
      { id: 'legacy-model', label: 'Legacy Model', efforts: ['high'] },
      { id: 'multi-model', label: 'Multi Model', efforts: [null, 'low', 'high'] },
    ] }] };
  const catalog = buildCatalog(config);
  const fusionCards = picker.groupFusion(candidates(catalog, config).leads, new Map())
    .filter(card => card.families.some(family => family.byok));
  assert.equal(fusionCards.length, 2, 'effort-only and multi-effort models are separate cards');
  const state = { byok: {} };
  const models = [];
  for (const route of Object.values(catalog.routes)) {
    state.byok[route.uid] = { providerId: route.providerId, providerName: 'Legacy', modelId: route.model,
      label: route.label, effort: route.effort };
    models.push({ modelUid: route.uid, label: route.label });
  }
  const singleCards = picker.groupCards(models, state);
  for (const fusionCard of fusionCards) {
    const family = fusionCard.families.find(item => item.byok);
    const single = singleCards.find(card => card.families.some(item =>
      item.byok && item.providerId === family.providerId && item.modelId === family.modelId));
    assert.ok(single, 'matching single-mode card exists for ' + family.modelId);
    assert.equal(fusionCard.prefKey, single.prefKey, family.modelId + ' has identical cross-tab identity');
    assert.equal(fusionCard.cardKey, fusionCard.prefKey);
  }
  const legacy = fusionCards.find(card => card.families.some(family => family.modelId === 'legacy-model'));
  assert.equal(legacy.prefKey, picker.cardKey(picker.cardName('legacy-model')));
  assert.equal(legacy.families[0].familyLabel, 'Legacy Model', 'display title still drops the effort word');
});

test('prefillFusion parses dmp slots and official fusion uids', () => {
  const state = { fusionSlots: { a: { lead: { kind: 'byok', uid: 'dmp-1' }, sidekick: { kind: 'native', uid: 'swe-2-high' } } } };
  const candidates = { leads: [{ ref: { kind: 'native', uid: 'claude-opus-5-5-high' } }],
    sidekicks: [{ ref: { kind: 'native', uid: 'swe-2-high' } }] };
  const slot = picker.prefillFusion('fusion-dmp-a', state, candidates);
  assert.equal(slot.startedInFusion, true);
  assert.deepEqual(slot.lead, { kind: 'byok', uid: 'dmp-1' });
  const official = picker.prefillFusion('fusion-claude-opus-5-5-high-sidekick-swe-2-high', state, candidates);
  assert.deepEqual(official.lead, { kind: 'native', uid: 'claude-opus-5-5-high' });
  assert.deepEqual(official.sidekick, { kind: 'native', uid: 'swe-2-high' });
  const missing = picker.prefillFusion('fusion-missing-sidekick-swe-2-high', state, candidates);
  assert.equal(missing.lead, null);
  assert.deepEqual(missing.sidekick, { kind: 'native', uid: 'swe-2-high' });
  assert.equal(picker.prefillFusion('swe-2-high', state, candidates).startedInFusion, false);
});

test('pairingTag flags official native pairs and unofficial mixes', () => {
  const side = { ref: { kind: 'native', uid: 'swe-2-high' }, officialLeads: ['claude-opus-5-5-high'] };
  assert.equal(picker.pairingTag({ kind: 'byok', uid: 'dmp-1' }, side), null, 'BYOK lead → no tag');
  assert.equal(picker.pairingTag(null, side), null, 'no lead → no tag');
  assert.equal(picker.pairingTag({ kind: 'native', uid: 'claude-opus-5-5-high' }, null), null, 'no candidate → no tag');
  assert.equal(picker.pairingTag({ kind: 'native', uid: 'claude-opus-5-5-high' }, side), 'official');
  assert.equal(picker.pairingTag({ kind: 'native', uid: 'gpt-6-1' }, side), 'unofficial',
    'native lead outside officialLeads');
  assert.equal(picker.pairingTag({ kind: 'native', uid: 'claude-opus-5-5-high' },
    { ref: { kind: 'byok', uid: 'dmp-2' } }), 'unofficial', 'native lead + BYOK sidekick');
});

test('fusionPairLabel extracts the concrete pair from official fusion labels', () => {
  assert.equal(picker.fusionPairLabel(
    { familyUid: 'fusion', label: 'Fusion (Claude Opus 5.5 Medium + SWE-2 Medium)' }),
    'Claude Opus 5.5 Medium + SWE-2 Medium');
  assert.equal(picker.fusionPairLabel(
    { familyUid: 'fusion', label: 'Fusion (Claude Opus 5.5 Medium Fast + SWE-2 Medium)' }),
    'Claude Opus 5.5 Medium Fast + SWE-2 Medium', 'Fast stays inside the parentheses');
  assert.equal(picker.fusionPairLabel({ familyUid: 'other', label: 'Fusion (A + B)' }), null,
    'non-fusion family → null');
  assert.equal(picker.fusionPairLabel({ familyUid: 'fusion', label: 'Fusion' }), null,
    'label without parentheses → null');
  assert.equal(picker.fusionPairLabel(null), null);
  assert.equal(picker.fusionPairLabel(
    { familyUid: 'fusion', label: '融合 (Claude Opus 5.5 High + SWE-2 High)' }),
    'Claude Opus 5.5 High + SWE-2 High', 'localized Fusion still yields the pair');
  assert.equal(picker.fusionPairLabel(
    { familyUid: 'fusion', label: '融合（Claude Opus 5.5 High + SWE-2 High）' }),
    'Claude Opus 5.5 High + SWE-2 High', 'fullwidth parentheses');
  assert.equal(picker.fusionPairLabel(
    { familyUid: 'fusion', label: 'Fusion（Opus High + SWE High）' }),
    'Opus High + SWE High');
});

test('triggerPairText prefers live root.value over stale selectedModels after official pair switch', () => {
  const pairA = 'fusion-claude-opus-5-5-high-sidekick-swe-2-high';
  const pairB = 'fusion-claude-opus-5-5-medium-sidekick-swe-2-high';
  const host = {
    selectedModels: [pairA],
    visibleModelConfigs: [
      { modelUid: pairA, familyUid: 'fusion', label: 'Fusion (Claude Opus 5.5 High + SWE-2 High)' },
      { modelUid: pairB, familyUid: 'fusion', label: 'Fusion (Claude Opus 5.5 Medium + SWE-2 High)' },
    ],
  };
  assert.equal(picker.triggerPairText({ root: { value: pairA } }, host),
    'Claude Opus 5.5 High + SWE-2 High', 'same-tick rewrite still shows pair A');
  // ACP has not confirmed: selectedModels is still A, but the picker value moved.
  // A selectedModels-only reader would keep pair A on the trigger.
  assert.equal(picker.triggerPairText({ root: { value: pairB } }, host),
    'Claude Opus 5.5 Medium + SWE-2 High',
    'currentValue wins over stale selectedModels when no characterData fires');
  assert.equal(picker.fusionPairLabel(host.visibleModelConfigs.find(m => m.modelUid === host.selectedModels[0])),
    'Claude Opus 5.5 High + SWE-2 High');
  host.selectedModels = [pairB];
  assert.equal(picker.triggerPairText({ root: { value: pairB } }, host),
    'Claude Opus 5.5 Medium + SWE-2 High');
  assert.equal(picker.triggerPairText({ root: {} }, host),
    'Claude Opus 5.5 Medium + SWE-2 High', 'falls back to selectedModels when value is empty');
  assert.equal(picker.triggerSelectionUid({ root: {} }, { selectedModels: [] }), null);
  assert.equal(picker.triggerSelectionUid({ root: {} }, { selectedModels: [pairA, pairB] }), null,
    'multi-select does not pick an arbitrary uid');
});

test('acceptTriggerTextNode skips svg, aria-hidden, and the classic-switch affordance', () => {
  const node = (value, hits) => ({
    nodeValue: value,
    parentElement: { closest: sel => hits.includes(sel) ? {} : null },
  });
  assert.equal(picker.acceptTriggerTextNode(node('Fusion', [])), true);
  assert.equal(picker.acceptTriggerTextNode(node('  pair  ', [])), true);
  assert.equal(picker.acceptTriggerTextNode(node('Fusion', ['svg'])), false);
  assert.equal(picker.acceptTriggerTextNode(node('Fusion', ['[aria-hidden="true"]'])), false);
  assert.equal(picker.acceptTriggerTextNode(node('Fusion', ['[data-dmp-native-switch]'])), false);
  assert.equal(picker.acceptTriggerTextNode(node('   ', [])), false);
  assert.equal(picker.acceptTriggerTextNode(null), false);
});

test('trigger label refresh is delayed independently of panelState and bound per trigger', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../media/picker.js'), 'utf8');
  const select = source.slice(source.indexOf('function selectModel'), source.indexOf('function refreshLocated'));
  const refresh = source.slice(source.indexOf('function refreshLocated'), source.indexOf('function openMenu'));
  const delayed = source.slice(source.indexOf('function scheduleDelayedTriggerLabels'),
    source.indexOf('function bind()'));
  const labels = source.slice(source.indexOf('function refreshTriggerLabels'),
    source.indexOf('let triggerLabelsScheduled'));
  const observer = source.slice(source.indexOf('const labelObserver'),
    source.indexOf('const themeObserver'));
  const bind = source.slice(source.indexOf('function bind()'), source.indexOf('function scheduleBind'));
  const menus = source.slice(source.indexOf('function bindMenus'), source.indexOf('function refreshTriggerLabels'));
  const fusionCard = source.slice(source.indexOf('function buildUnifiedCard'), source.indexOf('function slotChip'));

  assert.ok(select.includes('scheduleDelayedTriggerLabels'),
    'selectModel must re-read labels after ACP, not only on the next frame');
  assert.ok(select.includes('scheduleTriggerLabels'));
  assert.ok(delayed.includes('TRIGGER_LABEL_DELAYS'));
  assert.ok(!delayed.includes('panelState') && !delayed.includes('panel '),
    'delayed label refresh must outlive the panel');
  assert.ok(refresh.includes('scheduleTriggerLabels'),
    'refreshLocated must rewrite the trigger when live value changes');
  assert.ok(labels.includes('triggerSelectionUid') && labels.includes('__dmpOrigText')
    && labels.includes('data-devin-zh-skip'),
    'rewrite prefers currentValue, caches original text, and skips zh-hans');
  assert.ok(observer.includes('observeTriggerLabel') || observer.includes('labelObserver.observe(button'));
  assert.ok(!observer.includes('document.documentElement') && !observer.includes('document.body'),
    'labelObserver must not watch the whole document');
  assert.ok(bind.includes('observeTriggerLabel(button)'));
  assert.ok(menus.includes('scheduleDelayedTriggerLabels'),
    'native-menu selection also schedules the delayed label refresh');
  assert.ok(fusionCard.includes("activeSlot === 'sidekick' && !occupied && costVariant?.ref"),
    'blocked lead cards in the sidekick slot do not get 官方/非官方 tags');
  assert.ok(!source.includes('此组合下 lead') && !source.includes('消耗更多 lead'),
    'unofficial-pair copy uses 主模型, not English lead');
  assert.ok(source.includes('dmp-pair-warn'), 'unofficial pairing is a warning-styled pair tag');
  assert.ok(source.includes('UNOFFICIAL_PAIR_HINT'), 'warning copy remains the tag tooltip');
  assert.ok(!source.includes('dmp-warn'), 'the footer warning element is gone');
});

test('filterNorm ignores case, dashes, dots and spaces so gpt5 finds GPT-5', () => {
  assert.equal(picker.filterNorm('GPT-5.5'), 'gpt55');
  assert.equal(picker.filterMatch('gpt5', ['GPT-5.5']), true);
  assert.equal(picker.filterMatch('opus', ['Claude Opus 5.5']), true);
  assert.equal(picker.filterMatch('', ['anything']), true);
  assert.equal(picker.filterMatch('zzz', ['Claude Opus 5.5']), false);
});

test('groupCards aggregates real Devin families: deduped cells + toggle switches', () => {
  const models = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixtures/real-vmc.json'), 'utf8'));
  const cards = picker.groupCards(models, { byok: {} });
  const familyOf = key => cards.find(card => card.cardKey === key)?.families[0];

  const opus = familyOf('opus|5.5|');
  assert.deepEqual(opus.cells.map(cell => cell.label), ['L', 'M', 'H', 'xH', 'Max'],
    'one cell per effort order, not per Fast variant');
  assert.deepEqual(opus.toggles, ['Fast Mode'],
    'Thinking/1M Context stay hidden because they do not vary');
  assert.equal(opus.familyLabel, 'Claude Opus 5.5');
  assert.equal(picker.matchVariant(opus, 1, { 'Fast Mode': 1 }).uid, 'claude-opus-5-5-medium-fast');
  assert.equal(picker.matchVariant(opus, 1, { 'Fast Mode': 0 }).uid, 'claude-opus-5-5-medium');
  assert.equal(picker.exactVariant(opus, 4, { 'Fast Mode': 1 }).uid, 'claude-opus-5-5-max-fast');
  const noFast = { ...opus, variants: opus.variants.filter(variant => variant.uid !== 'claude-opus-5-5-max-fast') };
  assert.equal(picker.exactVariant(noFast, 4, { 'Fast Mode': 1 }), null,
    'card-level Fast is unavailable when the current effort has no fast variant');

  const sol = familyOf('sol|5.6|');
  assert.deepEqual(sol.cells.map(cell => cell.label), ['Off', 'L', 'M', 'H', 'xH', 'Max']);
  assert.deepEqual(sol.toggles, ['Fast Mode'], 'Prompt Cache Retention never varies');

  const glm = familyOf('glm|5.3|');
  assert.deepEqual(glm.cells.map(cell => cell.label), ['L', 'H', 'Max']);
  assert.deepEqual(glm.toggles, [], '1M Context is 1 on every variant → no toggle');

  const flash = familyOf('swe|2|flash');
  assert.deepEqual(flash.cells.map(cell => cell.label), ['M', 'H', 'Max']);
  assert.deepEqual(flash.toggles, ['Fast Mode'], 'Lightning variants differ only by Fast Mode');

  const adaptive = familyOf('adaptive||');
  assert.deepEqual(adaptive.cells, []);
  assert.deepEqual(adaptive.toggles, []);
});

test('groupFusion groups real native lead candidates per family', () => {
  const candidates = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixtures/real-fusion-candidates.json'), 'utf8'));
  const cards = picker.groupFusion(candidates.leads, new Map());
  const familyOf = label => cards.find(card => card.families.some(family => family.familyLabel === label))?.families[0];
  const fableCard = cards.find(card => card.families.some(family => family.familyLabel === 'Claude Fable 5.2'));
  const fable = fableCard?.families[0];
  assert.ok(fable, 'Claude Fable 5.2 variants collapse into one card');
  assert.equal(fableCard.name, 'Fable');
  assert.equal(fableCard.version, '5.2');
  assert.deepEqual(fable.cells.map(cell => cell.label), ['L', 'M', 'H', 'xH', 'Max'],
    'cells ordered by candidate effortOrder');
  assert.equal(fable.variants.length, 5);
  const astraCard = cards.find(card => card.families.some(family => family.familyLabel === 'GPT-6.2 Astra'));
  assert.equal(astraCard.name, 'Astra');
  assert.equal(astraCard.version, '6.2');
  assert.equal(astraCard.variant, '', 'no "High Thinking" variant text');
  assert.ok(!cards.some(card => /Thinking/.test(card.variant || '')));
});

test('groupCards treats credit models with tier free as free', () => {
  const card = picker.groupCards([
    { modelUid: 'm-tier', familyUid: 'fam-tier', label: 'Freemodel 1', familyMetadata: {},
      modelCost: { type: 'credit', tier: 'free' } },
    { modelUid: 'm-paid', familyUid: 'fam-paid', label: 'Paidmodel 1', familyMetadata: {},
      modelCost: { type: 'credit', tier: 'paid' } },
  ], {});
  assert.equal(card.find(c => c.name === 'Freemodel').families[0].free, true, 'tier free counts');
  assert.equal(card.find(c => c.name === 'Paidmodel').families[0].free, false);
});

test('groupFusion falls back to visibleModelConfigs when candidates lack family fields', () => {
  const vmc = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixtures/real-vmc.json'), 'utf8'));
  const index = new Map(vmc.map(model => [model.modelUid, model]));
  const effortOf = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' };
  const candidates = ['claude-opus-5-5-low', 'claude-opus-5-5-medium', 'claude-opus-5-5-high',
    'claude-opus-5-5-xhigh', 'claude-opus-5-5-max', 'claude-opus-5-5-medium-fast']
    .map(uid => { const suffix = uid.split('5-5-')[1];
      return { ref: { kind: 'native', uid }, label: 'Claude Opus 5.5 ' + suffix,
        providerName: 'Devin', effort: effortOf[suffix.replace('-fast', '')], familyKey: uid }; });
  const cards = picker.groupFusion(candidates, index);
  assert.equal(cards.length, 1, 'all efforts collapse into one family card');
  const family = cards[0].families[0];
  assert.equal(family.familyLabel, 'Claude Opus 5.5');
  assert.equal(cards[0].name, 'Opus');
  assert.deepEqual(family.cells.map(cell => cell.label), ['L', 'M', 'H', 'xH', 'Max']);
  assert.deepEqual(family.toggles, ['Fast Mode']);
});

test('pickFusionSlots prefers the current fusion value, then the saved draft', () => {
  const candidates = {
    leads: [{ ref: { kind: 'native', uid: 'lead-a' } }, { ref: { kind: 'byok', uid: 'lead-b' } }],
    sidekicks: [{ ref: { kind: 'native', uid: 'side-a' } }, { ref: { kind: 'native', uid: 'side-b' } }],
  };
  const state = { fusionSlots: { a: { lead: { kind: 'native', uid: 'lead-a' },
    sidekick: { kind: 'native', uid: 'side-a' } } } };
  const draft = { lead: { kind: 'byok', uid: 'lead-b' }, sidekick: { kind: 'native', uid: 'side-b' } };
  const fromValue = picker.pickFusionSlots('fusion-dmp-a', state, candidates, draft);
  assert.deepEqual(fromValue.lead, { kind: 'native', uid: 'lead-a' }, 'current value wins');
  assert.deepEqual(fromValue.sidekick, { kind: 'native', uid: 'side-a' });
  const fromDraft = picker.pickFusionSlots('claude-opus-5-5-medium', state, candidates, draft);
  assert.deepEqual(fromDraft.lead, { kind: 'byok', uid: 'lead-b' }, 'non-fusion value falls back to draft');
  assert.deepEqual(fromDraft.sidekick, { kind: 'native', uid: 'side-b' });
  const invalid = picker.pickFusionSlots('claude-opus-5-5-medium', state, candidates,
    { lead: { kind: 'native', uid: 'gone' }, sidekick: { kind: 'native', uid: 'side-b' } });
  assert.equal(invalid.lead, null, 'draft refs that are no longer candidates are dropped');
  assert.deepEqual(invalid.sidekick, { kind: 'native', uid: 'side-b' });
});

test('picker.js never uses CSP-forbidden DOM APIs', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../media/picker.js'), 'utf8');
  for (const banned of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'eval(', 'new Function', 'document.write']) {
    assert.equal(source.includes(banned), false, banned);
  }
});

test('sanitizePrefs normalizes arrays, dedupes, and caps aliases at 40 chars', () => {
  const prefs = picker.sanitizePrefs({
    order: ['a', 'b', 'a', 7, '', 'c'],
    favorites: ['a', 'a'],
    hidden: 'nope',
    aliases: { x: '  Alias  ', y: 42, z: 'q'.repeat(60), empty: '   ' },
  });
  assert.deepEqual(prefs.order, ['a', 'b', 'c']);
  assert.deepEqual(prefs.favorites, ['a']);
  assert.deepEqual(prefs.hidden, []);
  assert.equal(prefs.aliases.x, 'Alias');
  assert.equal(prefs.aliases.z.length, 40);
  assert.ok(!('y' in prefs.aliases) && !('empty' in prefs.aliases));
  assert.deepEqual(picker.sanitizePrefs(null), { order: [], favorites: [], hidden: [], aliases: {} });
  assert.deepEqual(picker.sanitizePrefs('junk'), { order: [], favorites: [], hidden: [], aliases: {} });
});

test('mergePrefs keeps one shared list and migrates legacy fusion favorites and aliases', () => {
  const merged = picker.mergePrefs({
    prefs: { order: ['a', 'b'], favorites: ['a'], hidden: ['h'], aliases: { a: 'A', keep: 'Base' } },
    fusionPrefs: {
      lead: { order: ['ignored'], favorites: ['a', 'lead'], hidden: ['ignored-hide'], aliases: { a: 'Lead loses', leadOnly: 'Lead' } },
      sidekick: { favorites: ['side'], aliases: { keep: 'Side loses', sideOnly: 'Side' } },
    },
  });
  assert.deepEqual(merged.order, ['a', 'b'], 'legacy fusion ordering is not merged');
  assert.deepEqual(merged.hidden, ['h'], 'hidden keys stay the shared base list');
  assert.deepEqual(merged.favorites, ['a', 'lead', 'side'], 'favorites are the union');
  assert.deepEqual(merged.aliases, { a: 'A', keep: 'Base', leadOnly: 'Lead', sideOnly: 'Side' },
    'base aliases win; fusion aliases only fill missing keys');
  assert.deepEqual(picker.mergePrefs(null), { order: [], favorites: [], hidden: [], aliases: {} });
  assert.deepEqual(picker.mergePrefs({}), { order: [], favorites: [], hidden: [], aliases: {} });
});

test('appendNewKeys appends unseen keys in order and returns the same array otherwise', () => {
  const order = ['a', 'b'];
  assert.deepEqual(picker.appendNewKeys(order, ['b', 'c', 'd']), ['a', 'b', 'c', 'd']);
  assert.equal(picker.appendNewKeys(order, ['b', 'a']), order, 'nothing new → same reference');
  assert.equal(picker.appendNewKeys(order, []), order);
});

test('arrangeCards: order ranks first, unknowns keep catalog order, favorites front, hidden out', () => {
  const mk = prefKey => ({ prefKey });
  const cards = [mk('a'), mk('b'), mk('c'), mk('d'), mk('e')];
  const prefs = { order: ['d', 'b'], favorites: ['e'], hidden: ['c'], aliases: {} };
  const out = picker.arrangeCards(cards, prefs, false);
  assert.deepEqual(out.map(c => c.prefKey), ['e', 'd', 'b', 'a'],
    'favorite e front, then ordered d b, then catalog a (c hidden)');
  const withHidden = picker.arrangeCards(cards, prefs, true);
  assert.deepEqual(withHidden.map(c => c.prefKey), ['e', 'd', 'b', 'a', 'c'],
    'hidden card keeps its arranged position when shown');
  assert.equal(withHidden.at(-1).hidden, true);
  assert.equal(out[0].favorite, true);
  // New/unknown cards append in catalog order at the end.
  const grown = picker.arrangeCards([mk('a'), mk('z'), mk('b')], { order: ['b'], favorites: [], hidden: [], aliases: {} }, false);
  assert.deepEqual(grown.map(c => c.prefKey), ['b', 'a', 'z']);
});

test('applyCardDrop covers the three zones', () => {
  const keys = ['a', 'b', 'c', 'd'];
  assert.deepEqual(picker.applyCardDrop(keys, 0, 2, 'before'), ['b', 'a', 'c', 'd']);
  assert.deepEqual(picker.applyCardDrop(keys, 0, 2, 'after'), ['b', 'c', 'a', 'd']);
  assert.deepEqual(picker.applyCardDrop(keys, 0, 2, 'swap'), ['c', 'b', 'a', 'd']);
  assert.deepEqual(picker.applyCardDrop(keys, 3, 0, 'before'), ['d', 'a', 'b', 'c']);
  assert.deepEqual(picker.applyCardDrop(keys, 1, 1, 'before'), keys, 'self drop is a no-op');
  assert.deepEqual(picker.applyCardDrop(keys, 9, 1, 'before'), keys, 'out of range is a no-op');
});

test('dropModeFromRatio maps pointer position to zones', () => {
  assert.equal(picker.dropModeFromRatio(0.1), 'before');
  assert.equal(picker.dropModeFromRatio(0.5), 'swap');
  assert.equal(picker.dropModeFromRatio(0.9), 'after');
});

test('moveCardKey and toggleKey update key lists', () => {
  assert.deepEqual(picker.moveCardKey(['a', 'b', 'c'], 'c', 'first'), ['c', 'a', 'b']);
  assert.deepEqual(picker.moveCardKey(['a', 'b', 'c'], 'a', 'last'), ['b', 'c', 'a']);
  assert.deepEqual(picker.moveCardKey(['a', 'b'], 'z', 'first'), ['a', 'b'], 'absent key unchanged');
  assert.deepEqual(picker.toggleKey(['a', 'b'], 'c'), ['a', 'b', 'c']);
  assert.deepEqual(picker.toggleKey(['a', 'b'], 'a'), ['b']);
});

test('mergeSubsetOrder folds a reordered visible subset back into the full order', () => {
  const full = ['a', 'b', 'c', 'd', 'e'];
  const visible = ['b', 'd', 'e'];           // user reorders only these
  assert.deepEqual(picker.mergeSubsetOrder(full, ['e', 'b', 'd']), ['a', 'e', 'c', 'b', 'd']);
});

test('matchByEffortName matches names across family-local effort orders', () => {
  const nativeFamily = { toggles: [], variants: [
    { uid: 'native-low', effort: 'Low', effortOrder: 0, toggles: {} },
    { uid: 'native-medium', effort: 'Medium', effortOrder: 1, toggles: {} },
    { uid: 'native-high', effort: 'High', effortOrder: 2, toggles: {} },
  ] };
  const byokFamily = { toggles: [], variants: [
    { uid: 'byok-default', effort: null, effortOrder: 0, toggles: {} },
    { uid: 'byok-low', effort: 'low', effortOrder: 1, toggles: {} },
    { uid: 'byok-medium', effort: 'medium', effortOrder: 2, toggles: {} },
    { uid: 'byok-high', effort: 'high', effortOrder: 3, toggles: {} },
  ] };
  assert.equal(picker.matchByEffortName(byokFamily, nativeFamily.variants[1].effort, nativeFamily.variants[1].toggles).uid, 'byok-medium');
  assert.equal(picker.matchByEffortName(byokFamily, 'missing-effort', {}).uid, 'byok-default',
    'missing target effort falls back to the target family default');
  assert.equal(picker.matchByEffortName(byokFamily, null, {}).uid, 'byok-default');
  const toggled = { toggles: ['fast'], variants: [
    { uid: 'plain', effort: 'high', toggles: { fast: 0 } },
    { uid: 'fast', effort: 'high', toggles: { fast: 1 } },
  ] };
  assert.equal(picker.matchByEffortName(toggled, 'High', { fast: 1 }).uid, 'fast',
    'same-effort exact toggle state wins');
  assert.equal(picker.matchByEffortName(toggled, 'High', { fast: 0 }).uid, 'plain');
  assert.equal(picker.matchByEffortName({ toggles: [], variants: [{ uid: 'off', effort: 'off', toggles: {} }] }, 'none', {}).uid, 'off',
    'none and off normalize to the same effort');
});

test('initialVariant prefers live, then the remembered effort and toggles, then the default', () => {
  const family = { toggles: ['fast mode'], variants: [
    { uid: 'medium', effort: 'Medium', effortOrder: 1, toggles: { 'fast mode': 0 }, isDefault: true },
    { uid: 'high', effort: 'High', effortOrder: 2, toggles: { 'fast mode': 0 } },
    { uid: 'max', effort: 'Max', effortOrder: 3, toggles: { 'fast mode': 0 } },
    { uid: 'max-fast', effort: 'Max', effortOrder: 3, toggles: { 'fast mode': 1 } },
    { uid: 'ultra-disabled', effort: 'Ultra', effortOrder: 4, toggles: { 'fast mode': 0 }, disabled: true },
  ] };
  assert.equal(picker.initialVariant(family, family.variants[1], { effort: 'max', toggles: {} }).uid, 'high',
    'the live selection wins over the remembered pick');
  assert.equal(picker.initialVariant(family, null, { effort: 'max', toggles: {} }).uid, 'max',
    'a remembered effort wins over the isDefault medium');
  assert.equal(picker.initialVariant(family, undefined, { effort: 'max', toggles: { 'fast mode': 1 } }).uid, 'max-fast',
    'remembered toggles pick their exact same-effort variant');
  assert.equal(picker.initialVariant(family, null, { effort: 'missing', toggles: {} }).uid, 'medium',
    'an effort missing from the family falls back to the default');
  assert.equal(picker.initialVariant(family, null, { effort: 'ultra', toggles: {} }).uid, 'medium',
    'an effort whose only variant is disabled falls back to the default');
  assert.equal(picker.initialVariant(family, null, null).uid, 'medium');
  assert.equal(picker.initialVariant(family, null, undefined).uid, 'medium');
});

test('familyIdentity uses stable provider ids for BYOK memories', () => {
  assert.equal(picker.familyIdentity({ byok: false, providerName: 'Devin' }), 'devin');
  assert.equal(picker.familyIdentity({ byok: true, providerId: 'p1', providerName: 'Magpie' }), 'b:p1');
  assert.equal(picker.familyIdentity({ byok: true, providerId: null, providerName: 'Devin' }), null);
  assert.equal(picker.familyIdentity({ byok: true, providerId: 'p1', providerName: 'Renamed' }), 'b:p1',
    'a provider rename does not change the memory identity');
});

test('slotCardKey resolves occupancy across lead and sidekick candidate cards', () => {
  const leadCandidates = [
    { ref: { kind: 'native', uid: 'native-opus-lead-only' }, label: 'Claude Opus 5.5 High', providerName: 'Devin',
      effort: 'High', effortOrder: 2, familyLabel: 'Claude Opus 5.5', familyKey: 'claude-opus-5-5' },
  ];
  const sidekickCandidates = [
    { ref: { kind: 'byok', uid: 'dmp-p-opus' }, label: 'Claude Opus 5.5', providerName: 'Magpie',
      effort: null, familyLabel: 'Claude Opus 5.5', familyKey: 'byok:p:claude-opus-5-5' },
  ];
  const leadCards = picker.groupFusion(leadCandidates, new Map());
  const sidekickCards = picker.groupFusion(sidekickCandidates, new Map());
  assert.equal(picker.slotCardKey(leadCandidates[0].ref, leadCards, sidekickCards), 'opus|5.5|');
  assert.equal(picker.slotCardKey(sidekickCandidates[0].ref, sidekickCards, leadCards), 'opus|5.5|',
    'lead-only native and sidekick BYOK variants resolve to the same card key');
  assert.equal(picker.slotCardKey({ kind: 'native', uid: 'missing' }, leadCards, sidekickCards), null);
  assert.equal(picker.slotCardKey(null, leadCards, sidekickCards), null);
});

test('reorderShared keeps off-screen keys in their existing positions', () => {
  assert.deepEqual(picker.reorderShared(['gemini', 'opus', 'kimi'], ['opus', 'kimi'], 1, 0, 'before'),
    ['gemini', 'kimi', 'opus']);
});

test('dropSubset scopes reordering to the source favorite group', () => {
  const visible = [
    { prefKey: 'B', favorite: true },
    { prefKey: 'C', favorite: true },
    { prefKey: 'A', favorite: false },
  ];
  assert.deepEqual(picker.dropSubset(visible, 'C'), ['B', 'C']);
  const subset = picker.dropSubset(visible, 'C');
  assert.deepEqual(picker.reorderShared(['A', 'X', 'B', 'C'], subset, subset.indexOf('C'), subset.indexOf('B'), 'before'),
    ['A', 'X', 'C', 'B'], 'only the visible favorites swap slots; filtered and non-favorite keys keep theirs');
});

test('migrateLegacyKeys uses the first candidate per family and avoids effort-label collisions', () => {
  const baseDefault = { ref: { kind: 'byok', uid: 'dmp-p-sol-0' }, label: 'P · GPT-5.6 Sol', providerName: 'P',
    familyKey: 'byok:p:gpt-5.6-sol', familyLabel: 'GPT-5.6 Sol', effort: null };
  const baseHigh = { ...baseDefault, ref: { kind: 'byok', uid: 'dmp-p-sol-1' }, label: 'P · GPT-5.6 Sol High Thinking',
    familyLabel: 'GPT-5.6 Sol High Thinking', effort: 'high' };
  const preset = { ref: { kind: 'byok', uid: 'dmp-p-sol-high-0' }, label: 'P · GPT-5.6 Sol High', providerName: 'P',
    familyKey: 'byok:p:gpt-5.6-sol-high', legacyFamilyLabel: 'GPT-5.6 Sol High Thinking', familyLabel: 'GPT-5.6 Sol High Thinking', effort: null };
  const legacyKey = 'sol|5.6|high thinking';
  const prefs = { order: [], favorites: [], hidden: [], aliases: {} };
  const legacy = { favorites: [legacyKey], aliases: { [legacyKey]: 'Sol High' } };
  assert.equal(picker.migrateLegacyKeys(prefs, legacy, { leads: [baseDefault, baseHigh], sidekicks: [preset] }), true);
  assert.deepEqual(prefs.favorites, ['sol|5.6|high'], 'the separate preset receives the favorite');
  assert.equal(prefs.aliases['sol|5.6|high'], 'Sol High');
  assert.equal(prefs.favorites.includes('sol|5.6|'), false,
    'the suffixed effort label does not leak the favorite onto the base model');
  assert.deepEqual(legacy, { favorites: [], aliases: {} }, 'migrated legacy entries are consumed');
});

test('migrateLegacyKeys fans one shared legacy key out to every matching family', () => {
  const candidateA = { ref: { kind: 'byok', uid: 'dmp-p-deepseek-chat-0' }, label: 'P · DeepSeek V3.2',
    familyKey: 'byok:p:deepseek-chat', legacyFamilyLabel: 'DeepSeek V3.2', familyLabel: 'DeepSeek V3.2' };
  const candidateB = { ref: { kind: 'byok', uid: 'dmp-p-deepseek-exp-0' }, label: 'P · DeepSeek V3.2',
    familyKey: 'byok:p:deepseek-v3.2-exp', legacyFamilyLabel: 'DeepSeek V3.2', familyLabel: 'DeepSeek V3.2' };
  const keyA = picker.cardKey(picker.cardName('deepseek-chat'));
  const keyB = picker.cardKey(picker.cardName('deepseek-v3.2-exp'));
  assert.notEqual(keyA, keyB);
  const legacyKey = 'deepseek|3.2|';
  const prefs = { order: [], favorites: [], hidden: [], aliases: { [keyB]: 'Existing Wins' } };
  const legacy = { favorites: [legacyKey], aliases: { [legacyKey]: 'Legacy Alias' } };
  assert.equal(picker.migrateLegacyKeys(prefs, legacy, { leads: [candidateA], sidekicks: [candidateB] }), true);
  assert.deepEqual(prefs.favorites, [keyA, keyB], 'both display-name twins receive the favorite');
  assert.equal(prefs.aliases[keyA], 'Legacy Alias');
  assert.equal(prefs.aliases[keyB], 'Existing Wins', 'an existing alias on one target wins only there');
  assert.deepEqual(legacy, { favorites: [], aliases: {} }, 'the shared legacy entry is consumed once');
});

test('migrateLegacyKeys preserves candidate-order priority when legacy labels overlap', () => {
  const alphaKey = picker.cardKey(picker.cardName('Alpha'));
  const betaKey = picker.cardKey(picker.cardName('Beta'));
  const keyX = picker.cardKey(picker.cardName('model-x'));
  const keyY = picker.cardKey(picker.cardName('model-y'));
  const candidateA = { ref: { kind: 'byok', uid: 'dmp-pa-model-x-0' }, label: 'PA · Alpha',
    familyKey: 'byok:pa:model-x', legacyFamilyLabel: 'Alpha' };
  const candidateB = { ref: { kind: 'byok', uid: 'dmp-pb-model-y-0' }, label: 'PB · Beta',
    familyKey: 'byok:pb:model-y', legacyFamilyLabel: 'Beta' };
  const candidateC = { ref: { kind: 'byok', uid: 'dmp-pc-model-y-0' }, label: 'PC · Alpha',
    familyKey: 'byok:pc:model-y', legacyFamilyLabel: 'Alpha' };
  const prefs = { order: [], favorites: [], hidden: [], aliases: {} };
  const legacy = { favorites: [], aliases: { [alphaKey]: 'a', [betaKey]: 'b' } };
  assert.equal(picker.migrateLegacyKeys(prefs, legacy, { leads: [candidateA, candidateB, candidateC], sidekicks: [] }), true);
  assert.equal(prefs.aliases[keyX], 'a');
  assert.equal(prefs.aliases[keyY], 'b', 'the earlier Beta candidate wins model-y before Alpha is fanned out');
  assert.deepEqual(legacy, { favorites: [], aliases: {} }, 'both overlapping legacy entries are consumed');
});

test('migrateLegacyKeys keeps absent models until they reappear and never resurrects user edits', () => {
  const candidate = { ref: { kind: 'byok', uid: 'dmp-p-deepseek-chat-0' }, label: 'P · DeepSeek V3.2',
    providerName: 'P', familyKey: 'byok:p:deepseek-chat', legacyFamilyLabel: 'DeepSeek V3.2', familyLabel: 'DeepSeek V3.2' };
  const candidates = { leads: [candidate], sidekicks: [] };
  const newKey = picker.cardKey(picker.cardName('deepseek-chat'));
  const legacyKey = 'deepseek|3.2|';
  const prefs = { order: [], favorites: [], hidden: [], aliases: {} };
  const legacy = { favorites: [legacyKey], aliases: { [legacyKey]: '深度求索' } };
  assert.equal(picker.migrateLegacyKeys(prefs, legacy, { leads: [], sidekicks: [] }), false,
    'a disabled/absent model is left in the persistent legacy store');
  assert.deepEqual(legacy.favorites, [legacyKey]);
  assert.equal(legacy.aliases[legacyKey], '深度求索');
  assert.equal(picker.migrateLegacyKeys(prefs, legacy, candidates), true);
  assert.deepEqual(prefs.favorites, [newKey]);
  assert.equal(prefs.aliases[newKey], '深度求索');
  assert.deepEqual(legacy, { favorites: [], aliases: {} });

  prefs.favorites = prefs.favorites.filter(key => key !== newKey);
  assert.equal(picker.migrateLegacyKeys(prefs, legacy, candidates), false,
    'a consumed favorite is not re-added after the user un-favorites it');
  assert.deepEqual(prefs.favorites, []);

  const aliased = { order: [], favorites: [], hidden: [], aliases: { [newKey]: 'New Wins' } };
  const aliasLegacy = { favorites: [], aliases: { [legacyKey]: 'Legacy Loses' } };
  assert.equal(picker.migrateLegacyKeys(aliased, aliasLegacy, candidates), true,
    'consuming the legacy alias changes the store even though the new alias wins');
  assert.equal(aliased.aliases[newKey], 'New Wins', 'an existing alias on the new key wins');
  assert.deepEqual(aliasLegacy.aliases, {}, 'the legacy alias is still consumed');

  const same = { order: [], favorites: [], hidden: [], aliases: {} };
  const sameLegacy = { favorites: [legacyKey], aliases: { [legacyKey]: '深度求索' } };
  const sameCandidate = { ...candidate, familyKey: 'byok:p:deepseek-v3.2' };
  assert.equal(picker.migrateLegacyKeys(same, sameLegacy, { leads: [sameCandidate], sidekicks: [] }), false,
    'nothing changes when the legacy and modelId keys are equal');
  assert.deepEqual(same, { order: [], favorites: [], hidden: [], aliases: {} });
  assert.deepEqual(sameLegacy, { favorites: [legacyKey], aliases: { [legacyKey]: '深度求索' } },
    'an equal-key entry is already covered by the shared prefs and is not consumed');
});

test('fusion cards expose a canonical prefKey shared with single mode', () => {
  const candidates = [
    { ref: { kind: 'native', uid: 'opus-low' }, label: 'Claude Opus 5.5', providerName: 'Devin',
      familyKey: 'fam-opus', familyLabel: 'Claude Opus 5.5', effort: 'low', effortOrder: 1 },
    { ref: { kind: 'native', uid: 'opus-high' }, label: 'Claude Opus 5.5', providerName: 'Devin',
      familyKey: 'fam-opus', familyLabel: 'Claude Opus 5.5', effort: 'high', effortOrder: 3 },
  ];
  const fusion = picker.groupFusion(candidates, new Map());
  assert.equal(fusion.length, 1);
  assert.equal(fusion[0].prefKey, 'opus|5.5|', 'prefKey = single-mode cardKey');
  assert.equal(fusion[0].cardKey, fusion[0].prefKey, 'cardKey is the same canonical key');
  const single = picker.groupCards([
    { modelUid: 'opus-high', label: 'Claude Opus 5.5 High', familyUid: 'fam-opus',
      familyLabel: 'Claude Opus 5.5', familyMetadata: { Effort: { order: 3, name: 'High' } } },
  ], {});
  assert.equal(single[0].prefKey, fusion[0].prefKey, 'prefs apply across both modes');
});

test('hidden prefs only hide Devin families: a same-named BYOK model keeps the card alive', () => {
  const hidden = new Set(['kimi|3.1|pro']);
  const native = { prefKey: 'kimi|3.1|pro', families: [{ byok: false }] };
  const mixed = { prefKey: 'kimi|3.1|pro', families: [{ byok: false }, { byok: true, providerId: 'magpie' }] };
  const byokOnly = { prefKey: 'kimi|3.1|pro', families: [{ byok: true, providerId: 'magpie' }] };
  assert.equal(picker.hidesCard(native, hidden), true);
  assert.equal(picker.hidesCard(mixed, hidden), false);
  assert.equal(picker.hidesCard(byokOnly, hidden), false);
  assert.equal(picker.hidesCard({ prefKey: 'kimi|3.1|pro', families: [{ byok: false }] }, hidden), true,
    'a native-only fusion family hides');
  assert.equal(picker.hidesCard({ prefKey: 'kimi|3.1|pro', families: [{ byok: true }] }, hidden), false,
    'a BYOK fusion family stays visible');
  const arranged = picker.arrangeCards([
    { ...native, cardKey: 'kimi|3.1|pro' },
    { prefKey: 'kimi|3.1|pro', families: [{ byok: true }], cardKey: 'kimi|3.1|pro' },
  ], { order: [], favorites: [], hidden: ['kimi|3.1|pro'], aliases: {} }, false);
  assert.equal(arranged.length, 1);
  assert.equal(arranged[0].families[0].byok, true);
});

test('single-mode families know they are BYOK from the uid even before /picker/state loads', () => {
  const nativeModel = { modelUid: 'kimi-k3-1-pro-high', label: 'Kimi K3.1 Pro High', familyUid: 'kimi-k3-1-pro', familyLabel: 'Kimi K3.1 Pro',
    familyMetadata: { Effort: { order: 1, name: 'High' } }, displayOption: 'standard-picker' };
  const byokModel = { modelUid: 'dmp-magpie-kimi-k3-1-pro-0123456789abcdef', label: 'Magpie · Kimi K3.1 Pro', displayOption: 'standard-picker' };
  const cards = picker.groupCards([nativeModel, byokModel], null);
  const families = cards.flatMap(card => card.families);
  const byokFamily = families.find(family => family.byok === true);
  const nativeFamily = families.find(family => family.byok === false);
  assert.ok(byokFamily);
  assert.ok(nativeFamily);
  const byokVariant = byokFamily.variants[0];
  const nativeVariant = nativeFamily.variants[0];
  assert.equal(byokVariant.native, false, 'dmp- uid is BYOK before state.byok exists');
  assert.equal(byokVariant.model, undefined, 'BYOK never carries a native model for getCostTag');
  assert.equal(byokFamily.providerName, 'Magpie', 'label prefix is the chip before /picker/state arrives');
  assert.notEqual(byokFamily.providerName, 'Devin');
  assert.equal(nativeFamily.providerName, 'Devin');
  assert.equal(nativeVariant.native, true);
  assert.equal(nativeVariant.model, nativeModel);
  const seen = [];
  const located = { host: { getCostTag(model) {
    seen.push(model?.modelUid);
    return { label: String(model?.modelUid || '').startsWith('dmp-') ? 'API' : '1x' };
  } } };
  const tagFor = variant => variant?.native === true ? picker.costTagFor(located, variant.model) : null;
  assert.equal(tagFor(byokVariant), null, 'first render must not show the native API tripwire on BYOK');
  assert.deepEqual(tagFor(nativeVariant), { label: '1x', tooltip: undefined });
  assert.deepEqual(seen, [nativeModel.modelUid], 'getCostTag is never called with a dmp- model');
});

test('BYOK provider chips never fall through to Devin when picker state is missing or empty', () => {
  const prefixed = { modelUid: 'dmp-workbuddy-minimax-1', label: 'WorkBuddy · MiniMax M2' };
  const bare = { modelUid: 'dmp-trae-minimax-1', label: 'MiniMax M2' };
  const dotted = { modelUid: 'dmp-relay-opus-1', label: 'Relay · Pro · Claude Opus 5.5' };
  const native = { modelUid: 'minimax-native', label: 'MiniMax M2', familyUid: 'fam-mm' };
  for (const state of [null, undefined, {}, { byok: {} }]) {
    const cards = picker.groupCards([prefixed, bare, dotted, native], state);
    const families = cards.flatMap(card => card.families);
    const workbuddy = families.find(family => family.variants.some(variant => variant.uid === prefixed.modelUid));
    const trae = families.find(family => family.variants.some(variant => variant.uid === bare.modelUid));
    const relayPro = families.find(family => family.variants.some(variant => variant.uid === dotted.modelUid));
    const nativeFamily = families.find(family => family.variants.some(variant => variant.uid === native.modelUid));
    assert.equal(workbuddy.byok, true);
    assert.equal(workbuddy.providerName, 'WorkBuddy', `prefix survives ${JSON.stringify(state)}`);
    assert.notEqual(workbuddy.providerName, 'Devin');
    assert.equal(trae.byok, true);
    assert.equal(trae.providerName, 'BYOK', 'a dmp- uid with no Provider · prefix still is not Devin');
    assert.equal(relayPro.byok, true);
    assert.equal(relayPro.providerName, 'Relay · Pro',
      'a provider name that itself contains · is kept before state loads');
    assert.equal(nativeFamily.byok, false);
    assert.equal(nativeFamily.providerName, 'Devin');
    assert.equal(picker.familyProviderLabel(workbuddy), 'WorkBuddy');
    assert.equal(picker.familyProviderLabel(trae), 'BYOK');
    assert.equal(picker.familyProviderLabel(relayPro), 'Relay · Pro');
    assert.equal(picker.familyProviderLabel(nativeFamily), 'Devin');
  }
  const loaded = picker.groupCards([prefixed], { byok: {
    'dmp-workbuddy-minimax-1': { providerId: 'workbuddy', providerName: 'WorkBuddy Cloud',
      modelId: 'minimax-m2', label: 'WorkBuddy · MiniMax M2', effort: null },
  } });
  assert.equal(loaded.flatMap(card => card.families).find(family => family.byok).providerName, 'WorkBuddy Cloud',
    'loaded catalog providerName wins over the visible label prefix');
  assert.equal(picker.byokProviderName(
    { providerName: 'Trae · 新名', label: 'Trae · MiniMax M2' }, prefixed), 'Trae · 新名');
  assert.equal(picker.byokProviderName(undefined, prefixed), 'WorkBuddy');
  assert.equal(picker.byokProviderName(undefined, bare), 'BYOK');
  assert.equal(picker.byokProviderName(undefined, dotted), 'Relay · Pro');
  assert.equal(picker.byokProviderName({ label: 'Relay · Opus' }, prefixed), 'Relay');
  assert.equal(picker.familyProviderLabel({ byok: true }), 'BYOK');
  assert.equal(picker.familyProviderLabel({ byok: false }), 'Devin');
});

test('viewMode defaults to cards, honors classic, tolerates garbage input', () => {
  assert.equal(picker.viewMode(undefined), 'cards');
  assert.equal(picker.viewMode(null), 'cards');
  assert.equal(picker.viewMode({}), 'cards');
  assert.equal(picker.viewMode('classic'), 'cards', 'a bare string is not the LS data object');
  assert.equal(picker.viewMode({ view: 'classic' }), 'classic');
  assert.equal(picker.viewMode({ view: 'cards' }), 'cards');
  assert.equal(picker.viewMode({ view: 'weird' }), 'cards');
  assert.equal(picker.viewMode({ view: 0 }), 'cards');
});

test('costTagFor asks the host callback and never guesses', () => {
  const located = model => ({ host: { getCostTag: () => model } });
  assert.deepEqual(picker.costTagFor(located({ label: '2.5x', tooltip: 'Devin Credits：按量' }), { m: 1 }),
    { label: '2.5x', tooltip: 'Devin Credits：按量' });
  assert.deepEqual(picker.costTagFor(located({ label: 'free' }), { m: 1 }), { label: 'free', tooltip: undefined });
  assert.equal(picker.costTagFor(located({ label: '  ' }), { m: 1 }), null, 'blank labels render nothing');
  assert.equal(picker.costTagFor(located(undefined), { m: 1 }), null, 'undefined return → no tag');
  assert.equal(picker.costTagFor(located(null), { m: 1 }), null);
  assert.equal(picker.costTagFor(located('1x'), { m: 1 }), null, 'a non-object return is ignored');
  assert.equal(picker.costTagFor(located({ label: 42 }), { m: 1 }), null, 'non-string labels are ignored');
  assert.equal(picker.costTagFor({ host: { getCostTag: () => { throw new Error('host bug'); } } }, { m: 1 }),
    null, 'a throwing callback stays quiet');
  assert.equal(picker.costTagFor({ host: { getCostTag: 'not-a-fn' } }, { m: 1 }), null, 'non-function → no call');
  assert.equal(picker.costTagFor({ host: {} }, { m: 1 }), null, 'missing callback → no tag');
  assert.equal(picker.costTagFor({ host: { getCostTag: () => ({ label: '1x' }) } }, null),
    null, 'no model → never called');
  assert.equal(picker.costTagFor(null, { m: 1 }), null);
  let calls = 0;
  picker.costTagFor({ host: { getCostTag: () => { calls++; } } }, undefined);
  assert.equal(calls, 0, 'the callback is never invoked without a model');
});

test('groupCards variants keep the native model; BYOK variants carry none', () => {
  const nativeModel = { modelUid: 'native-other', label: 'Other Model', familyUid: 'fam-o',
    provider: 'openai', modelCost: { type: 'credit', multiplier: 2.5 } };
  const cards = picker.groupCards([
    { modelUid: 'dmp-p-model-x-1', label: 'P · Model X' },
    nativeModel,
  ], { byok: { 'dmp-p-model-x-1': { providerId: 'p', providerName: 'P', modelId: 'model-x',
    label: 'P · Model X', effort: null } } });
  const byokVariant = cards.find(card => card.families.some(family => family.byok))
    .families.find(family => family.byok).variants[0];
  const nativeVariant = cards.find(card => card.families.every(family => !family.byok)).families[0].variants[0];
  assert.equal(nativeVariant.native, true);
  assert.equal(nativeVariant.model, nativeModel, 'the visibleModelConfigs entry is passed by reference');
  assert.equal(byokVariant.native, false);
  assert.equal(byokVariant.model, undefined, 'BYOK never reaches the native cost callback');
});

test('groupFusion variants keep native models via the nativeIndex; BYOK stays isolated', () => {
  const nativeModel = { modelUid: 'nat-1', label: 'N One', familyUid: 'fam-n',
    modelCost: { type: 'credit', multiplier: 1 } };
  const cards = picker.groupFusion([
    { ref: { kind: 'byok', uid: 'dmp-p-m-1' }, label: 'Model X', providerName: 'P',
      effort: null, familyKey: 'byok:p:m' },
    { ref: { kind: 'native', uid: 'nat-1' }, label: 'N One', providerName: 'Devin', effort: null, familyKey: 'fam-n' },
  ], new Map([['nat-1', nativeModel]]));
  const nativeFamily = cards.flatMap(card => card.families).find(family => !family.byok);
  const byokFamily = cards.flatMap(card => card.families).find(family => family.byok);
  assert.equal(nativeFamily.variants[0].native, true);
  assert.equal(nativeFamily.variants[0].model, nativeModel, 'same ref from the nativeIndex');
  assert.equal(byokFamily.variants[0].native, false);
  assert.equal(byokFamily.variants[0].model, undefined);
});

test('selectedVariant prefers live, then the card state match, then the default', () => {
  const family = { variants: [
    { uid: 'a', effortOrder: 1, toggles: {}, isDefault: true },
    { uid: 'b', effortOrder: 3, toggles: {} },
    { uid: 'c', effortOrder: 5, toggles: { thinking: 1 } },
  ], cells: [{ order: 1 }, { order: 3 }, { order: 5 }], toggles: ['thinking'] };
  assert.equal(picker.selectedVariant(family, { effortOrder: 3, toggles: {} }, family.variants[1]).uid, 'b',
    'the live selection always wins');
  assert.equal(picker.selectedVariant(family, { effortOrder: 5, toggles: { thinking: 1 } }, null).uid, 'c',
    'effort + toggles pick their variant when nothing is live');
  assert.equal(picker.selectedVariant(family, { effortOrder: 2, toggles: {} }, null).uid, 'a',
    'no match falls back to the family default');
  assert.equal(picker.selectedVariant(family, null, null).uid, 'a', 'no state at all still resolves');
});

test('priceInfo renders explicit prices with Chinese labels and a shared denominator', () => {
  const model = { costs: [
    { label: 'Input', value: 2, denominator: '1M tokens' },
    { label: 'Cached Input', value: 0.1, denominator: '1M tokens' },
    { label: 'Output', value: 10, denominator: '1M tokens' },
    { label: 'Effort', text: 'Higher effort consumes more tokens' },
  ] };
  const info = picker.priceInfo(model);
  assert.equal(info.text, '输入 $2 · 缓存输入 $0.1 · 输出 $10 / 1M');
  assert.equal(info.title, '输入：$2 / 1M tokens\n缓存输入：$0.1 / 1M tokens\n输出：$10 / 1M tokens');
  assert.equal(info.items.length, 3, 'the text note is dropped');
});

test('priceInfo drops text/fuzzy/non-finite metrics and returns null without priced entries', () => {
  const info = picker.priceInfo({ costs: [
    { label: 'Note', text: 'dimension note' },
    { label: 'Input', value: 1, denominator: '1M tokens', fuzzy: true },
    { label: 'Input', value: NaN, denominator: '1M tokens' },
    { label: 'Input', denominator: '1M tokens' },
    { value: 9, denominator: '1M tokens' },
    { label: 'Output', value: 3, denominator: '1M tokens' },
  ] });
  assert.equal(info.text, '输出 $3 / 1M');
  assert.equal(picker.priceInfo(null), null);
  assert.equal(picker.priceInfo({}), null);
  assert.equal(picker.priceInfo({ costs: [] }), null);
  assert.equal(picker.priceInfo({ costs: [{ label: 'x', text: 'note' }] }), null);
});

test('priceInfo: unit metrics skip the $ sign, mixed denominators print per item', () => {
  const unit = picker.priceInfo({ costs: [
    { label: 'Requests', value: 0.05, unit: 'per request', denominator: '1K requests' },
  ] });
  assert.equal(unit.text, 'Requests 0.05 / 1K requests');
  const mixed = picker.priceInfo({ costs: [
    { label: 'Input', value: 2, denominator: '1M tokens' },
    { label: 'Output', value: 10, denominator: '1K tokens' },
  ] });
  assert.equal(mixed.text, '输入 $2 / 1M · 输出 $10 / 1K');
  const infoTitle = picker.priceInfo({ costs: [
    { label: 'Input', value: 2, denominator: '1M tokens', info: 'cached reads billed' },
  ] });
  assert.equal(infoTitle.title, '输入：$2 / 1M tokens（cached reads billed）');
});

test('priceInfo: unknown labels pass through, cache-write maps to 缓存写入', () => {
  const info = picker.priceInfo({ costs: [
    { label: 'Batch Input', value: 1, denominator: '1M tokens' },
    { label: 'Cache Write', value: 1.25, denominator: '1M tokens' },
    { label: 'Cache Creation', value: 6, denominator: '1M tokens' },
  ] });
  assert.equal(info.text, 'Batch Input $1 · 缓存写入 $1.25 · 缓存写入 $6 / 1M');
});

test('classic view is wired into the capture listeners and the switch affordances exist', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../media/picker.js'), 'utf8');
  const listeners = source.slice(source.indexOf("['pointerdown', 'mousedown', 'click']"));
  assert.ok(listeners.includes("view === 'classic'"), 'pointer/mouse/click capture bails on classic view');
  assert.ok(listeners.includes('data-dmp-native-switch'), 'capture yields to the switch before the trigger check');
  assert.ok(source.includes('data-dmp-native-switch') && source.includes('经典选择器'), 'both switch entries exist');
  const classicBody = source.slice(source.indexOf('function openClassic'), source.indexOf('function nativeSwitch'));
  assert.ok(classicBody.includes('openChangeFor(trigger'), 'the public onOpenChange is the primary path');
  assert.ok(classicBody.indexOf('openChangeFor(trigger') < classicBody.indexOf('dispatchEvent'),
    'event replay is only the no-callback fallback');
});

test('Enter and Space on the classic switch skip first-card hotkeys', () => {
  const switchBtn = { tagName: 'BUTTON', classList: { contains: name => name === 'dmp-classic' },
    closest: sel => sel === '.dmp-classic' ? switchBtn : null };
  const switchChild = { tagName: 'SPAN', classList: { contains: () => false },
    closest: sel => sel === '.dmp-classic' ? switchBtn : null };
  const card = { tagName: 'DIV', classList: { contains: () => false }, closest: () => null };
  assert.equal(picker.skipsPanelHotkeys(switchBtn), true);
  assert.equal(picker.skipsPanelHotkeys(switchChild), true);
  assert.equal(picker.skipsPanelHotkeys(card), false);
  assert.equal(picker.skipsPanelHotkeys({ tagName: 'INPUT' }), true);
  assert.equal(picker.skipsPanelHotkeys({ tagName: 'TEXTAREA' }), true);
  assert.equal(picker.skipsPanelHotkeys({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(picker.skipsPanelHotkeys(null), false);
  const source = fs.readFileSync(path.resolve(__dirname, '../media/picker.js'), 'utf8');
  const onKey = source.slice(source.indexOf('const onKey = event'), source.indexOf("document.addEventListener('keydown', onKey"));
  assert.ok(onKey.includes('skipsPanelHotkeys'), 'panel key handler consults skipsPanelHotkeys');
  assert.ok(onKey.indexOf('skipsPanelHotkeys') < onKey.indexOf("event.key === 'Enter'"),
    'view switch is skipped before first-card Enter');
  assert.ok(onKey.indexOf('skipsPanelHotkeys') < onKey.indexOf('event.key.length === 1'),
    'view switch is skipped before Space/typeahead steals focus');
  assert.ok(!onKey.includes('onModelSelect'), 'the key handler never selects a model itself');
});

test('verify-classic.py launches default Playwright Chromium with an env override', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../dev/verify-classic.py'), 'utf8');
  assert.ok(source.includes("os.environ.get('DMP_CHROMIUM')"), 'DMP_CHROMIUM overrides the executable');
  assert.ok(source.includes('pw.chromium.launch(**chromium_launch_kwargs())'),
    'launch uses kwargs so a missing Windows path does not crash');
  assert.ok(source.includes('return {}'), 'no override and no Windows cache → default Chromium');
});

test('groupFusion assigns accurate vendor keys instead of hardcoding windsurf/other', () => {
  const cards = picker.groupFusion([
    { ref: { kind: 'native', uid: 'claude-opus-5-5-medium' }, label: 'Claude Opus 5.5 Medium', providerName: 'Devin', familyLabel: 'Claude Opus 5.5', familyKey: 'claude-opus-5-5' },
    { ref: { kind: 'native', uid: 'gpt-5-6-sol-low' }, label: 'GPT-5.6 Sol Low', providerName: 'Devin', familyLabel: 'GPT-5.6 Sol', familyKey: 'gpt-5.6-sol' },
    { ref: { kind: 'native', uid: 'gemini-3-8-flash-low' }, label: 'Gemini 3.8 Flash Low', providerName: 'Devin', familyLabel: 'Gemini 3.8 Flash', familyKey: 'gemini-3-8-flash' },
    { ref: { kind: 'byok', uid: 'dmp-p-glm-1' }, label: 'Relay · GLM-5.3 High', providerName: 'Relay', effort: 'High', familyLabel: 'GLM-5.3', familyKey: 'byok:p:glm-5-3' },
    { ref: { kind: 'native', uid: 'swe-2-high' }, label: 'SWE-2 High', providerName: 'Devin', familyLabel: 'SWE-2', familyKey: 'swe-2' },
  ]);
  const byName = {};
  for (const family of cards.flatMap(card => card.families)) byName[family.familyLabel] = family.vendor;
  assert.equal(byName['Claude Opus 5.5'], 'anthropic');
  assert.equal(byName['GPT-5.6 Sol'], 'openai');
  assert.equal(byName['Gemini 3.8 Flash'], 'google');
  assert.equal(byName['GLM-5.3'], 'zai');
  assert.equal(byName['SWE-2'], 'windsurf');
});

test('fusion slot text strips a BYOK effort suffix before appending the compact label', () => {
  const ref = { kind: 'byok', uid: 'dmp-p-reasoner-high' };
  assert.equal(picker.fusionSlotText(
    { familyLabel: 'DeepSeek Reasoner High', label: 'Magpie · DeepSeek Reasoner High', effort: 'high' }, ref),
    'DeepSeek Reasoner H');
  assert.equal(picker.fusionSlotText(
    { familyLabel: 'DeepSeek Reasoner', effort: 'high' }, ref),
    'DeepSeek Reasoner H');
  assert.equal(picker.fusionSlotText(
    { label: 'Magpie · DeepSeek Reasoner High', effort: 'high' }, ref),
    'DeepSeek Reasoner H', 'label fallback also strips High before appending H');
  assert.equal(picker.fusionSlotText(
    { familyLabel: 'Claude Opus 5.5', effort: 'High' }, { kind: 'native', uid: 'claude-opus-5-5-high' }),
    'Opus 5.5 H');
  const source = fs.readFileSync(path.resolve(__dirname, '../media/picker.js'), 'utf8');
  const chip = source.slice(source.indexOf('function slotChip'), source.indexOf('function rerenderGrid'));
  assert.ok(chip.includes('fusionSlotText'), 'slot chips use fusionSlotText');
  assert.ok(!chip.includes('parsed.name'), 'slot chips no longer compose cardName + effort inline');
});

test('clipboardStatus reports success only after writeText resolves', async () => {
  const ok = await picker.clipboardStatus(async uid => { assert.equal(uid, 'dmp-1'); }, 'dmp-1');
  assert.deepEqual(ok, { ok: true, text: '已复制模型 ID：dmp-1' });
  const missing = await picker.clipboardStatus(undefined, 'dmp-1');
  assert.equal(missing.ok, false);
  assert.equal(missing.text, '复制失败');
  const rejected = await picker.clipboardStatus(async () => { throw new Error('denied'); }, 'dmp-1');
  assert.equal(rejected.ok, false);
  const syncThrow = await picker.clipboardStatus(() => { throw new Error('nope'); }, 'dmp-1');
  assert.equal(syncThrow.ok, false);
  const source = fs.readFileSync(path.resolve(__dirname, '../media/picker.js'), 'utf8');
  const action = source.slice(source.indexOf("label: '复制模型 ID'"), source.indexOf("label: '管理供应商"));
  assert.ok(action.includes('clipboardStatus'));
  assert.ok(action.includes('.then'), 'toast waits for clipboardStatus');
  assert.ok(!action.includes("?.catch?.(() => {})"), 'failed writes are no longer swallowed before the toast');
});

test('DOM regression: trigger label clears data-devin-zh-skip on single model and fusion cards hide badges when blocked', async () => {
  const { createDomSandbox, flush, clickTrigger } = createPickerDomHarness();

  // 1) Official Fusion A sets text and data-devin-zh-skip; switching back to single model clears it.
  const { sandbox, body, winListeners } = createDomSandbox();
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../dev/fixture.js'), 'utf8'), sandbox);
  const fiber = sandbox.DMP_FIBER({ visibleModelConfigs: sandbox.DMP_FIXTURE.visibleModelConfigs });
  const pairA = 'fusion-claude-opus-5-5-high-sidekick-swe-2-high';
  fiber.hostProps.onModelSelect({ modelUid: pairA });
  body.appendChild(fiber.button);
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../media/picker.js'), 'utf8'), sandbox);
  const fixtureModels = sandbox.DMP_FIXTURE.visibleModelConfigs;
  const fixtureState = sandbox.DMP_FIXTURE.state;
  const fixtureNativeIndex = new Map(fixtureModels.map(model => [model.modelUid, model]));
  const prefilledOrder = [...new Set([
    ...picker.groupCards(fixtureModels, fixtureState).map(card => card.prefKey),
    ...picker.groupFusion(fixtureState.fusionCandidates?.leads || [], fixtureNativeIndex).map(card => card.prefKey),
    ...picker.groupFusion(fixtureState.fusionCandidates?.sidekicks || [], fixtureNativeIndex).map(card => card.prefKey),
  ])];
  sandbox.localStorage.setItem(picker.LS_KEY, JSON.stringify({
    prefs: { order: prefilledOrder, favorites: [], hidden: [], aliases: {} },
    fusionPrefs: { lead: { favorites: ['legacy||absent'], aliases: { 'legacy||absent': 'Legacy Absent' } },
      sidekick: { favorites: [], aliases: {} } },
  }));
  const rawSetItem = sandbox.localStorage.setItem;
  let storageWrites = 0;
  sandbox.localStorage.setItem = (key, value) => { storageWrites++; rawSetItem(key, value); };

  assert.equal(fiber.button.querySelector('[data-label]').textContent, 'Claude Opus 5.5 High + SWE-2 High');
  assert.equal(fiber.button.hasAttribute('data-devin-zh-skip'), true);

  clickTrigger(winListeners, fiber.button);
  await flush();
  const panel = body.querySelector('.dmp-panel');
  assert.ok(panel, 'fixture panel opened');
  const conversionWrites = storageWrites;
  const convertedStorage = JSON.parse(sandbox.localStorage.getItem(picker.LS_KEY));
  assert.equal(conversionWrites, 3, 'the initial writes are the fusionPrefs conversion plus both live variant memories');
  assert.equal(convertedStorage.fusionPrefs, undefined, 'the conversion write consumes fusionPrefs');
  assert.deepEqual(convertedStorage.fusionLegacy, { favorites: ['legacy||absent'], aliases: { 'legacy||absent': 'Legacy Absent' } });
  assert.deepEqual(convertedStorage.variant, {
    'fusion|opus|5.5||devin': { effort: 'High', toggles: {} },
    'fusion|swe|2||devin': { effort: 'High', toggles: {} },
  }, 'live fusion variants seed the remembered variant store');
  [...panel.querySelectorAll('.dmp-seg button')].find(b => b.textContent === '单模型').click();
  panel.querySelectorAll('.dmp-card').find(c =>
    c.querySelector('.dmp-name')?.textContent === 'SWE' && c.querySelector('.dmp-ver')?.textContent === '2' && !c.querySelector('.dmp-var')).click();
  await flush();
  assert.equal(fiber.button.querySelector('[data-label]').textContent, 'SWE-2 High');
  assert.equal(fiber.button.hasAttribute('data-devin-zh-skip'), false,
    'switching back to a single model must clear data-devin-zh-skip');

  // Repeated migration passes with nothing left to migrate must not rewrite storage.
  [...panel.querySelectorAll('.dmp-seg button')].find(b => b.textContent === '供应商').click();
  await flush();
  const magpieItem = panel.querySelectorAll('.dmp-pitem').find(item =>
    item.querySelector('.pname')?.textContent === 'Magpie');
  assert.ok(magpieItem, 'Magpie provider is listed');
  magpieItem.click();
  await flush();
  assert.ok(panel.querySelector('.dmp-pdetail select'), 'provider detail rendered');
  const rawFetch = sandbox.fetch;
  let statePolls = 0;
  storageWrites = 0;
  sandbox.fetch = async (url, options) => {
    if (String(url).endsWith('/picker/state')) statePolls++;
    return rawFetch(url, options);
  };
  for (let i = 0; i < 2; i++) {
    const format = panel.querySelector('.dmp-pdetail select');
    assert.ok(format, 'provider format selector remains rendered');
    format.dispatchEvent({ type: 'change' });
    await flush();
  }
  assert.ok(statePolls >= 2, 'both catalog edits drove migration polling passes');
  assert.equal(storageWrites, 0, 'unchanged legacy migration does not write localStorage');

  // 2) Open panel in Fusion mode with real-data snapshot + fixture to inspect blocked lead card and official/unofficial sidekick cards.
  const { sandbox: sandboxReal, body: bodyReal, winListeners: realWinListeners } = createDomSandbox();
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../dev/real-data.js'), 'utf8'), sandboxReal);
  const override = sandboxReal.DMP_STATE_OVERRIDE;
  override.fusionCandidates.sidekicks = override.fusionCandidates.sidekicks
    .filter(item => item.ref.uid !== 'claude-opus-5-5-medium');
  override.fusionCandidates.sidekicks.unshift({ ref: { kind: 'native', uid: 'claude-opus-5-5-low' },
    label: 'Claude Opus 5.5 Low', providerName: 'Devin', effort: 'Low', effortOrder: 0,
    familyLabel: 'Claude Opus 5.5', familyKey: 'claude-opus-5-5', officialLeads: [] });
  override.fusionCandidates.leads.push({ ref: { kind: 'byok', uid: 'dmp-magpie-legacy-new-id-0' },
    label: 'Magpie · Legacy Display Name', providerName: 'Magpie', effort: null,
    familyKey: 'byok:magpie:legacy-new-id', legacyFamilyLabel: 'Legacy Display Name' });
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../dev/fixture.js'), 'utf8'), sandboxReal);
  const fiberReal = sandboxReal.DMP_FIBER({ visibleModelConfigs: sandboxReal.DMP_FIXTURE.visibleModelConfigs });
  fiberReal.hostProps.onModelSelect({ modelUid: 'claude-opus-5-5-medium' });
  bodyReal.appendChild(fiberReal.button);
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../media/picker.js'), 'utf8'), sandboxReal);
  sandboxReal.localStorage.setItem(picker.LS_KEY, JSON.stringify({
    prefs: { order: [], favorites: [], hidden: [], aliases: {} },
    fusionPrefs: { lead: { favorites: ['legacy||display name', 'legacy||absent'],
      aliases: { 'legacy||display name': 'Legacy Display', 'legacy||absent': 'Legacy Absent' } },
      sidekick: { favorites: [], aliases: { 'legacy||display name': 'Sidekick Loses' } } },
  }));

  clickTrigger(realWinListeners, fiberReal.button);
  await flush();
  const realPanel = bodyReal.querySelector('.dmp-panel');
  assert.ok(realPanel, 'real-data panel opened');
  const storedAfterOpen = JSON.parse(sandboxReal.localStorage.getItem(picker.LS_KEY));
  assert.equal(storedAfterOpen.fusionPrefs, undefined, 'legacy fusionPrefs are consumed on the first save');
  assert.deepEqual(storedAfterOpen.fusionLegacy, { favorites: ['legacy||absent'], aliases: { 'legacy||absent': 'Legacy Absent' } },
    'entries for absent BYOK candidates persist in fusionLegacy');
  assert.ok(storedAfterOpen.prefs.favorites.includes('legacy||new id'),
    'the reappearing candidate migrates its favorite onto the modelId key');
  assert.equal(storedAfterOpen.prefs.aliases['legacy||new id'], 'Legacy Display');
  [...realPanel.querySelectorAll('.dmp-seg button')].find(b => b.textContent === 'Fusion').click();
  await flush();

  realPanel.querySelectorAll('.dmp-slot')[0].click();
  const leadOpusCards = realPanel.querySelectorAll('.dmp-card').filter(c =>
    c.querySelector('.dmp-name')?.textContent === 'Opus');
  assert.equal(leadOpusCards.length, 1, 'fusion has exactly one unified Opus card');
  const realLeadOpus = leadOpusCards[0];
  assert.ok(realLeadOpus.querySelector('.dmp-prov')?.textContent.startsWith('Devin'),
    'the unified Opus card starts on the Devin family');
  [...realLeadOpus.querySelectorAll('.dmp-eff button')].find(b => b.textContent === 'M').click();

  realPanel.querySelectorAll('.dmp-slot')[1].click();
  const realSideCards = realPanel.querySelectorAll('.dmp-card');
  const sideOpusCards = realSideCards.filter(c => c.querySelector('.dmp-name')?.textContent === 'Opus');
  assert.equal(sideOpusCards.length, 1, 'sidekick grid also has exactly one unified Opus card');
  const heldOpus = sideOpusCards[0];
  assert.ok(heldOpus.classList.contains('dmp-held'), 'lead-occupied card is marked held, not unavailable');
  assert.ok(!heldOpus.classList.contains('dmp-off'), 'occupancy no longer uses dmp-off');
  assert.ok(heldOpus.classList.contains('dmp-sel'), 'the held lead card keeps the selected role border');
  assert.ok(!heldOpus.classList.contains('dmp-sel-sk'), 'the lead role is not teal');
  assert.equal(heldOpus.querySelector('.dmp-role')?.textContent, '主模型');
  assert.equal(heldOpus.querySelector('.dmp-pair'), null, 'held card must NOT show 官方/非官方 badge');
  const sideSlotTextBefore = realPanel.querySelectorAll('.dmp-slot')[1].textContent;
  heldOpus.click();
  assert.equal(realPanel.querySelectorAll('.dmp-slot')[1].textContent, sideSlotTextBefore,
    'clicking a held card does not fill or change the slots');

  const sweCard = realSideCards.find(c =>
    c.querySelector('.dmp-name')?.textContent === 'SWE' && c.querySelector('.dmp-ver')?.textContent === '2' && !c.querySelector('.dmp-var'));
  assert.ok(sweCard, 'SWE-2 sidekick card exists');
  assert.equal(realPanel.querySelector('.dmp-card .dmp-pair-warn'), null,
    'unofficial noise is not rendered on individual cards');
  const pairBadge = sweCard.querySelector('.dmp-pair');
  assert.ok(pairBadge, 'official sidekick card renders its green pairing badge');
  assert.equal(pairBadge.textContent, '官方');
  assert.ok(pairBadge.classList.contains('dmp-pair-ok'));

  const maxBtn = [...sweCard.querySelectorAll('.dmp-eff button')].find(b => b.textContent === 'Max');
  assert.ok(maxBtn, 'Max effort cell exists on SWE-2 card');
  maxBtn.click();
  const warn = realPanel.querySelector('.dmp-slot .dmp-pair.dmp-pair-warn');
  assert.ok(warn, 'unofficial pair shows a warning tag inside the sidekick slot');
  assert.equal(warn.textContent, '非官方');
  assert.equal(realPanel.querySelector('.dmp-foot .dmp-warn'), null, 'footer warning is gone');

  // 3) Apply Official Pair -> switch to single model and confirm data-devin-zh-skip clears on trigger.
  const sweAfter = realPanel.querySelectorAll('.dmp-card').find(c =>
    c.querySelector('.dmp-name')?.textContent === 'SWE' && c.querySelector('.dmp-ver')?.textContent === '2' && !c.querySelector('.dmp-var'));
  const highBtn = [...sweAfter.querySelectorAll('.dmp-eff button')].find(b => b.textContent === 'H');
  assert.ok(highBtn, 'High effort cell exists on SWE-2 card');
  highBtn.click();
  const sweHeld = realPanel.querySelectorAll('.dmp-card').find(c =>
    c.querySelector('.dmp-name')?.textContent === 'SWE' && c.querySelector('.dmp-ver')?.textContent === '2' && !c.querySelector('.dmp-var'));
  assert.ok(sweHeld.classList.contains('dmp-sel-sk'), 'the sidekick-held card uses the teal role');
  assert.ok(sweHeld.classList.contains('dmp-sel'), 'the sidekick-held card keeps the selected border');
  assert.equal(sweHeld.querySelector('.dmp-role')?.textContent, '辅助模型');
  const applyBtn = realPanel.querySelector('.dmp-slots .dmp-apply');
  assert.ok(applyBtn && !applyBtn.disabled, 'apply button lives in the slot bar and is enabled for official pair');
  applyBtn.click();
  await flush();
  assert.equal(fiberReal.button.querySelector('[data-label]').textContent, 'Claude Opus 5.5 Medium + SWE-2 High');
  assert.equal(fiberReal.button.hasAttribute('data-devin-zh-skip'), true);

  // selectModel keeps the panel open; switch straight back to single-model tab on realPanel.
  [...realPanel.querySelectorAll('.dmp-seg button')].find(b => b.textContent === '单模型').click();
  const singleSwe = realPanel.querySelectorAll('.dmp-card').find(c =>
    c.querySelector('.dmp-name')?.textContent === 'SWE' && c.querySelector('.dmp-ver')?.textContent === '2' && !c.querySelector('.dmp-var'));
  singleSwe.click();
  await flush();
  assert.equal(fiberReal.button.querySelector('[data-label]').textContent, 'SWE-2 Medium');
  assert.equal(fiberReal.button.hasAttribute('data-devin-zh-skip'), false,
    'switching back to a single model must clear data-devin-zh-skip from the trigger');
});


test('card memory restores efforts across panel opens and preserves BYOK null defaults', async () => {
  const { createDomSandbox, flush, clickTrigger } = createPickerDomHarness();
  const { sandbox, body, winListeners } = createDomSandbox();
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../dev/fixture.js'), 'utf8'), sandbox);
  const fiber = sandbox.DMP_FIBER({ visibleModelConfigs: sandbox.DMP_FIXTURE.visibleModelConfigs });
  body.appendChild(fiber.button);
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../media/picker.js'), 'utf8'), sandbox);

  const openPicker = async () => {
    clickTrigger(winListeners, fiber.button);
    await flush();
    const opened = body.querySelector('.dmp-panel');
    assert.ok(opened, 'picker panel opened');
    return opened;
  };
  const closePicker = async () => {
    clickTrigger(winListeners, fiber.button);
    await flush();
    assert.equal(body.querySelector('.dmp-panel'), null, 'picker panel closed');
  };
  const card = (panel, key) => {
    const found = panel.querySelector('[data-dmp-key="' + key + '"]');
    assert.ok(found, key + ' card rendered');
    return found;
  };
  const effort = (node, label) => [...node.querySelectorAll('.dmp-eff button')]
    .find(button => button.textContent === label);

  let panel = await openPicker();
  const max = effort(card(panel, 'swe|2|'), 'Max');
  assert.ok(max, 'SWE-2 Max effort cell exists');
  max.click();
  await flush();
  assert.equal(fiber.hostProps.selectedModels[0], 'swe-2-max');

  card(panel, 'muse||wonder').click();
  await flush();
  assert.equal(fiber.hostProps.selectedModels[0], 'muse-wonder-high',
    'selecting another card moves the live selection away from SWE-2');

  await closePicker();
  panel = await openPicker();
  const reopenedSwe = card(panel, 'swe|2|');
  assert.ok(effort(reopenedSwe, 'Max').classList.contains('dmp-on'),
    'the reopened SWE-2 card shows the remembered Max effort');
  reopenedSwe.click();
  await flush();
  assert.equal(fiber.hostProps.selectedModels[0], 'swe-2-max',
    'clicking the reopened SWE-2 card selects Max rather than the default High');
  let stored = JSON.parse(sandbox.localStorage.getItem(picker.LS_KEY));
  assert.equal(stored.variant['single|swe|2||devin'].effort, 'Max');

  await closePicker();
  const terraDefault = 'dmp-magpie-gpt-6-1-terra-8';
  fiber.hostProps.onModelSelect({ modelUid: terraDefault });
  panel = await openPicker();
  card(panel, 'muse||wonder').click();
  await flush();
  assert.equal(fiber.hostProps.selectedModels[0], 'muse-wonder-high');

  await closePicker();
  panel = await openPicker();
  const terra = card(panel, 'terra|6.1|');
  const activeEfforts = [...terra.querySelectorAll('.dmp-eff button')]
    .filter(button => button.classList.contains('dmp-on')).map(button => button.textContent);
  assert.deepEqual(activeEfforts, [], 'the null-effort BYOK default has no effort cell active');
  terra.click();
  await flush();
  assert.equal(fiber.hostProps.selectedModels[0], terraDefault,
    'clicking the reopened BYOK card selects the null-effort provider default');
  stored = JSON.parse(sandbox.localStorage.getItem(picker.LS_KEY));
  assert.equal(stored.variant['single|terra|6.1||b:magpie'].effort, null);
});

test('DOM: BYOK chips stay off Devin while /picker/state is missing or failed, then show the real provider', async () => {
  const { createDomSandbox, flush, clickTrigger } = createPickerDomHarness();
  const { sandbox, body, winListeners } = createDomSandbox();
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../dev/fixture.js'), 'utf8'), sandbox);
  const fiber = sandbox.DMP_FIBER({ visibleModelConfigs: sandbox.DMP_FIXTURE.visibleModelConfigs });
  body.appendChild(fiber.button);
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../media/picker.js'), 'utf8'), sandbox);

  const byokOnlyKey = 'terra|6.1|';
  const nativeOnlyKey = 'swe|2|';
  const chipOf = (panel, key) => {
    const card = panel.querySelector('[data-dmp-key="' + key + '"]');
    assert.ok(card, key + ' card rendered');
    const chip = card.querySelector('.dmp-prov');
    assert.ok(chip, key + ' has a source chip');
    return chip;
  };
  const assertByokChip = (panel, expected, message) => {
    assert.equal(chipOf(panel, byokOnlyKey).textContent, expected, message);
    assert.ok(!chipOf(panel, byokOnlyKey).textContent.includes('Devin'), message);
    assert.ok(chipOf(panel, nativeOnlyKey).textContent.startsWith('Devin'), 'native chips still say Devin');
  };
  const openPicker = async () => {
    clickTrigger(winListeners, fiber.button);
    await flush();
    const opened = body.querySelector('.dmp-panel');
    assert.ok(opened, 'picker panel opened');
    return opened;
  };
  const closePicker = async () => {
    clickTrigger(winListeners, fiber.button);
    await flush();
    assert.equal(body.querySelector('.dmp-panel'), null, 'picker panel closed');
  };

  const rawFetch = sandbox.fetch;
  let stateMode = 'hang';
  sandbox.fetch = async (url, options) => {
    if (String(url).endsWith('/picker/state')) {
      if (stateMode === 'hang') return new Promise(() => {});
      if (stateMode === 'fail') throw new TypeError('fetch failed');
      if (stateMode === 'http-fail') return new sandbox.Response('nope', { status: 500 });
    }
    const response = await rawFetch(url, options);
    if (String(url).endsWith('/picker/state') && stateMode === 'ok') {
      const data = JSON.parse(await response.text());
      for (const entry of Object.values(data.byok || {})) {
        if (entry.providerId === 'magpie') entry.providerName = 'Magpie Cloud';
      }
      return new sandbox.Response(JSON.stringify(data), { status: 200 });
    }
    return response;
  };

  let panel = await openPicker();
  assertByokChip(panel, 'Magpie', 'missing-state BYOK chip uses the visibleModelConfigs label prefix');
  await closePicker();

  stateMode = 'fail';
  panel = await openPicker();
  assertByokChip(panel, 'Magpie', 'thrown /picker/state still does not paint Devin on BYOK');
  await closePicker();

  stateMode = 'http-fail';
  panel = await openPicker();
  assertByokChip(panel, 'Magpie', 'non-OK /picker/state still does not paint Devin on BYOK');
  await closePicker();

  stateMode = 'ok';
  panel = await openPicker();
  assertByokChip(panel, 'Magpie Cloud',
    'loaded catalog providerName wins over the still-old visible label prefix');
  const opus = panel.querySelector('[data-dmp-key="opus|5.5|"]');
  assert.ok(opus?.querySelector('.dmp-prov'), 'source chip is still rendered once state loads');
  const prov = opus.querySelector('.dmp-prov');
  assert.ok(prov.textContent.includes('▾'), 'the unified Opus card keeps its source dropdown');
  prov.click();
  const pop = opus.querySelector('.dmp-pop');
  assert.ok(pop, 'clicking the source chip opens the provider dropdown');
  const names = pop.querySelectorAll('button').map(button => button.textContent);
  assert.ok(names.includes('Magpie Cloud'), 'dropdown lists the catalog providerName');
  assert.ok(names.includes('Relay'));
  assert.ok(names.includes('Devin'));
});

// Devin's devin-desktop-shadow-dom host: an open root holding the composer
// (with the model trigger) and the Base UI menu portal.
const loadScript = (sandbox, file) =>
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8'), sandbox);
function mountShadowComposer(sandbox, { beforeRender } = {}) {
  const { document } = sandbox;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = host.attachShadow({ mode: 'open' });
  beforeRender?.(root);
  const composer = document.createElement('div');
  const portal = document.createElement('div');
  root.appendChild(composer);
  root.appendChild(portal);
  const fiber = sandbox.DMP_FIBER({ visibleModelConfigs: sandbox.DMP_FIXTURE.visibleModelConfigs }, portal);
  composer.appendChild(fiber.button);
  return { host, root, composer, portal, fiber };
}

test('DOM shadow: a trigger rendered into an open root after load opens, toggles and closes the card panel', async () => {
  const { createDomSandbox, flush } = createPickerDomHarness();
  const { sandbox, body, userClick, dispatch } = createDomSandbox();
  loadScript(sandbox, 'dev/fixture.js');
  loadScript(sandbox, 'media/picker.js');
  const { root, composer, fiber } = mountShadowComposer(sandbox);
  await flush();
  const panelOpen = () => !!body.querySelector('.dmp-panel');
  const nativeMenu = () => root.querySelector('[data-native-menu]');

  assert.ok(fiber.button.hasAttribute('data-dmp-bound'), 'the trigger inside the late root binds');
  userClick(fiber.button);
  await flush();
  assert.ok(panelOpen(), 'clicking the shadow trigger opens the card panel');
  assert.equal(nativeMenu(), null, 'the native menu stays closed');

  userClick(fiber.button);
  await flush();
  assert.equal(panelOpen(), false, 'a second click on the trigger closes the panel and does not reopen it');
  assert.equal(nativeMenu(), null);

  userClick(fiber.button);
  await flush();
  assert.ok(panelOpen());
  userClick(composer);
  await flush();
  assert.equal(panelOpen(), false, 'a click elsewhere inside the same root closes the panel');

  dispatch('keydown', fiber.button, { key: 'Enter' });
  await flush();
  assert.ok(panelOpen(), 'Enter on the shadow trigger opens the card panel');
  assert.equal(nativeMenu(), null, 'Enter does not open the native menu');
});

test('DOM shadow: a root that exists before picker.js loads is found by the initial scan', async () => {
  const { createDomSandbox, flush } = createPickerDomHarness();
  const { sandbox, body, userClick } = createDomSandbox();
  loadScript(sandbox, 'dev/fixture.js');
  const { root, fiber } = mountShadowComposer(sandbox);
  loadScript(sandbox, 'media/picker.js');
  await flush();
  assert.ok(fiber.button.hasAttribute('data-dmp-bound'), 'the pre-existing trigger binds');
  userClick(fiber.button);
  await flush();
  assert.ok(body.querySelector('.dmp-panel'), 'clicking it opens the card panel');
  assert.equal(root.querySelector('[data-native-menu]'), null);
});

test('DOM shadow: picker CSS goes only into roots that hold a switch, and survives the host replacing adoptedStyleSheets', async () => {
  const { createDomSandbox, flush } = createPickerDomHarness();
  const { sandbox, body, userClick } = createDomSandbox();
  loadScript(sandbox, 'dev/fixture.js');
  loadScript(sandbox, 'media/picker.js');
  const unrelatedHost = sandbox.document.createElement('div');
  body.appendChild(unrelatedHost);
  const unrelated = unrelatedHost.attachShadow({ mode: 'open' });
  // Lit-style hosts assign adoptedStyleSheets right after attachShadow returns.
  const hostSheet = new sandbox.CSSStyleSheet();
  const { root, fiber } = mountShadowComposer(sandbox, { beforeRender: r => { r.adoptedStyleSheets = [hostSheet]; } });
  await flush();
  const pickerSheets = r => r.adoptedStyleSheets.filter(sheet => sheet.cssText?.includes('.dmp-native-switch'));
  assert.deepEqual(pickerSheets(unrelated), [], 'a root without a switch gets no picker CSS');

  userClick(fiber.button);
  await flush();
  body.querySelector('.dmp-classic').click();
  await flush();
  assert.ok(fiber.button.nextSibling?.hasAttribute('data-dmp-native-switch'), 'classic view puts the switch next to the shadow trigger');
  assert.equal(pickerSheets(root).length, 1, 'the root holding the switch carries the picker CSS');
  assert.ok(root.adoptedStyleSheets.includes(hostSheet), 'the host sheet is kept');
  assert.deepEqual(pickerSheets(unrelated), [], 'unrelated roots still get no picker CSS');
});

test('DOM shadow: tracking a shadow root does not keep a dropped component alive', async () => {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc');
  const { createDomSandbox, flush } = createPickerDomHarness();
  const { sandbox, body } = createDomSandbox();
  loadScript(sandbox, 'dev/fixture.js');
  loadScript(sandbox, 'media/picker.js');
  const mountAndDrop = () => {
    const host = sandbox.document.createElement('div');
    body.appendChild(host);
    const root = new WeakRef(host.attachShadow({ mode: 'open' }));
    host.remove();
    return root;
  };
  const dropped = mountAndDrop();
  await flush();
  await new Promise(resolve => setImmediate(resolve));
  gc();
  assert.equal(dropped.deref(), undefined, 'the removed host and its root are garbage collected');
});

test('DOM shadow: an icon with its own shadow root inside the trigger still opens and closes the card panel', async () => {
  const { createDomSandbox, flush } = createPickerDomHarness();
  const { sandbox, body, userClick } = createDomSandbox();
  loadScript(sandbox, 'dev/fixture.js');
  loadScript(sandbox, 'media/picker.js');
  const { root, fiber } = mountShadowComposer(sandbox);
  const icon = sandbox.document.createElement('span');
  fiber.button.appendChild(icon);
  const glyph = sandbox.document.createElement('i');
  icon.attachShadow({ mode: 'open' }).appendChild(glyph);
  await flush();
  const panelOpen = () => !!body.querySelector('.dmp-panel');
  const nativeMenu = () => root.querySelector('[data-native-menu]');

  userClick(glyph);
  await flush();
  assert.ok(panelOpen(), 'clicking the icon opens the card panel');
  assert.equal(nativeMenu(), null, 'the native menu stays closed');

  userClick(glyph);
  await flush();
  assert.equal(panelOpen(), false, 'a second click on the icon closes the panel and does not reopen it');
  assert.equal(nativeMenu(), null);
});
