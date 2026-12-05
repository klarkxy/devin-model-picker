'use strict';

const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = path.resolve(__dirname, '..');

test('package.json maintains zero runtime dependencies and legal notices exist', () => {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(Object.keys(pkg.dependencies ?? {}).length, 0, 'expected zero runtime dependencies');
  assert.ok(existsSync(path.join(ROOT, 'LICENSE')), 'LICENSE must exist');
  assert.ok(existsSync(path.join(ROOT, 'THIRD_PARTY_NOTICES.md')), 'THIRD_PARTY_NOTICES.md must exist');
});

test('bilingual READMEs have no broken relative links or images', () => {
  const linkRe = /!?\[[^\]]*\]\(([^)\s]+)\)/g;
  for (const rel of ['README.md', 'README.zh-CN.md']) {
    const abs = path.join(ROOT, rel);
    const text = readFileSync(abs, 'utf8').replace(/```[\s\S]*?```/g, '');
    for (const m of text.matchAll(linkRe)) {
      const target = m[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const filePart = target.split('#')[0];
      if (!filePart) continue;
      assert.ok(existsSync(path.resolve(path.dirname(abs), filePart)), `${rel}: broken link -> ${target}`);
    }
  }
});
