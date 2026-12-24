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

test('search tags, sitemap and preview image agree with each other', () => {
  const page = read('index.html');
  const canonical = page.match(/rel="canonical" href="([^"]+)"/)[1];
  const about = JSON.parse(page.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(about.url, canonical);
  assert.ok(read('sitemap.xml').includes('<loc>' + canonical + '</loc>'));
  const image = page.match(/property="og:image" content="([^"]+)"/)[1];
  assert.ok(fs.existsSync(path.join(__dirname, '..', image.replace(canonical, ''))));
  assert.ok(page.match(/<title>([^<]+)</)[1].length <= 65);
  assert.ok(page.match(/name="description" content="([^"]+)"/)[1].length <= 165);
});
