// tools/label-screenshots.html loads app scripts and its own as classic scripts sharing one global scope, where a
// repeated top-level const/let/function/class name stops the later script entirely (the page then never starts).
// This checks every script the page loads for repeated top-level names.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const page = path.resolve(__dirname, '..', 'tools', 'label-screenshots.html');
const scripts = [...fs.readFileSync(page, 'utf8').matchAll(/<script src="([^"]+)"/g)].map(match =>
  path.resolve(path.dirname(page), match[1])
);
assert.ok(scripts.length >= 2, 'found the page’s scripts');

const declaredIn = new Map();
const repeats = [];
for (const file of scripts) {
  const source = fs.readFileSync(file, 'utf8');
  // Top-level declarations start at column 0 in these Prettier-formatted files.
  for (const match of source.matchAll(/^(?:const|let|class|(?:async )?function\*?)\s+([A-Za-z_$][\w$]*)/gm)) {
    const name = match[1];
    const where = path.relative(path.dirname(page), file);
    if (declaredIn.has(name)) repeats.push(`${name} (${declaredIn.get(name)} and ${where})`);
    else declaredIn.set(name, where);
  }
}
assert.deepEqual(repeats, [], 'names declared twice across the label page’s scripts');
console.log(`Passed label page: ${scripts.length} scripts, ${declaredIn.size} top-level names, none repeated.`);
