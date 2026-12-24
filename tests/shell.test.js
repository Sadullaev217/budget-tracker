const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('the service worker stores every script and stylesheet the page loads', () => {
  const page = read('index.html'), worker = read('sw.js');
  const files = [...page.matchAll(/<script src="([^"]+)"|<link rel="stylesheet" href="([^"]+)"/g)]
    .map(m => m[1] || m[2]).filter(f => !f.includes('fonts.googleapis.com'));
  assert.ok(files.length >= 12);
  files.forEach(f => {
    const stored = f.startsWith('https:') ? f : './' + f.split('?')[0];
    assert.ok(worker.includes("'" + stored + "'"), stored + ' is missing from APP_SHELL in sw.js');
  });
});

test('all local files in the page have the same version', () => {
  const versions = new Set([...read('index.html').matchAll(/\?v=(\d+)/g)].map(m => m[1]));
  assert.equal(versions.size, 1);
});
