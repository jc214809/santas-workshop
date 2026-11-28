// CLAUDE.md loads in every Claude Code session, so it stays short and its pointers stay real.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const ROOT = path.resolve(__dirname, '..');
const text = fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8');
const MAX_CHARS = 16_000; // about 4k tokens; feature detail belongs in docs/dev/<topic>.md

assert.ok(text.length <= MAX_CHARS,
  `CLAUDE.md is ${text.length} characters (limit ${MAX_CHARS}): move feature detail into docs/dev/<topic>.md and leave a pointer line`);

const pointers = [...text.matchAll(/`((?:docs|tests)\/[\w./-]+\.(?:md|cjs|js))`/g)].map(m => m[1]);
assert.ok(pointers.length, 'expected pointers to docs/dev notes');
assert.deepEqual(pointers.filter(p => !fs.existsSync(path.join(ROOT, p))), [], 'CLAUDE.md points to missing files');

const notes = fs.readdirSync(path.join(ROOT, 'docs', 'dev')).filter(f => f.endsWith('.md')).map(f => `docs/dev/${f}`);
assert.ok(notes.length, 'expected at least one topic note');
assert.deepEqual(notes.filter(n => !text.includes('`' + n + '`')), [], 'topic notes missing from CLAUDE.md');

console.log(`Passed CLAUDE.md checks (${text.length} characters, ${notes.length} topic notes).`);
