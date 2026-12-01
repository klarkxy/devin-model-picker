'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { releaseNotes, releaseNotesFor } = require('../scripts/release-notes.cjs');

const pr = body => ({ title: 'Fallback title', number: 42, body });

test('releaseNotes extracts the basic Release notes section', () => {
  assert.equal(releaseNotes(pr('## Summary\n- code\n\n## Release notes\n\n- Added the thing\n- Fixed the other thing\n')),
    '- Added the thing\n- Fixed the other thing');
});

test('releaseNotes keeps ### subheadings inside the section', () => {
  assert.equal(releaseNotes(pr('## Release notes\n### Added\n- A\n### Fixed\n- B\n')),
    '### Added\n- A\n### Fixed\n- B');
});

test('releaseNotes stops at the next level-two heading', () => {
  assert.equal(releaseNotes(pr('## Release notes\n- visible\n## Details\n- hidden\n')),
    '- visible');
});

test('releaseNotes normalizes CRLF bodies', () => {
  assert.equal(releaseNotes(pr('## Summary\r\n- code\r\n## Release notes\r\n- line one\r\n- line two\r\n')),
    '- line one\n- line two');
});

test('releaseNotes strips multiline comments and falls back for a comment-only section', () => {
  assert.equal(releaseNotes(pr('## Release notes\n<!-- write notes here\nacross multiple lines -->\n')),
    '- Fallback title (#42)');
});

test('releaseNotes falls back when the section is missing', () => {
  assert.equal(releaseNotes(pr('## Summary\n- code\n## Other\n- notes-looking text\n')),
    '- Fallback title (#42)');
});

test('releaseNotes falls back for a null body', () => {
  assert.equal(releaseNotes(pr(null)), '- Fallback title (#42)');
});

test('releaseNotes matches the heading case-insensitively', () => {
  assert.equal(releaseNotes(pr('## rELeAsE NoTeS\n- case-insensitive\n')), '- case-insensitive');
});

test('releaseNotesFor joins multiple PR notes with a blank line', () => {
  assert.equal(releaseNotesFor([
    { title: 'Documented change', number: 7, body: '## Release notes\n- documented\n' },
    { title: 'Fallback change', number: 8, body: null },
  ]), '- documented\n\n- Fallback change (#8)');
});

test('releaseNotesFor with one PR equals releaseNotes for that PR', () => {
  const single = { title: 'Single change', number: 9, body: '## Release notes\n- single\n' };
  assert.equal(releaseNotesFor([single]), releaseNotes(single));
});
