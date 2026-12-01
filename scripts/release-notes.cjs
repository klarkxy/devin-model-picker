'use strict';

// Release notes for merged PRs: each body's `## Release notes` section (up to
// the next `## ` heading, HTML comments stripped), else "- <title> (#<n>)".
// Multiple PRs are joined with a blank line.
function releaseNotes(pr) {
  const fallback = `- ${pr.title} (#${pr.number})`;
  if (pr.body == null) return fallback;
  const body = String(pr.body).replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '');
  const lines = body.split('\n');
  const start = lines.findIndex(line => /^##[ \t]+release notes[ \t]*$/i.test(line));
  if (start < 0) return fallback;
  const section = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^## /.test(lines[i])) break;
    section.push(lines[i]);
  }
  return section.join('\n').trim() || fallback;
}

function releaseNotesFor(prs) {
  return prs.map(releaseNotes).join('\n\n');
}

module.exports = { releaseNotes, releaseNotesFor };
if (require.main === module) {
  const input = JSON.parse(require('node:fs').readFileSync(process.argv[2], 'utf8'));
  process.stdout.write((Array.isArray(input) ? releaseNotesFor(input) : releaseNotes(input)) + '\n');
}
