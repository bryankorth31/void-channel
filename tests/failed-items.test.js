// The nightly link check asks first about the Archive items real viewers failed on (Bryan, 23 Dec 2026).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { failedItems } = require('../scripts/lib/failed-items');

test('the items viewers failed on, most failed first, only ones the catalog uses, at most 60', () => {
  const held = new Set(['a', 'b', 'c']);
  const rows = [{ file: 'b', n: 3 }, { file: 'a', n: 2 }, { file: 'b', n: 4 }, { file: 'show-load:network', n: 50 }, { file: 'gone', n: 9 }, { file: '', n: 1 }, { file: 'c', n: 2 }];
  assert.deepEqual(failedItems(rows, held), ['b', 'a', 'c']);
  const many = Array.from({ length: 80 }, (_, i) => ({ file: 'i' + i, n: 1 }));
  assert.equal(failedItems(many, new Set(many.map((r) => r.file))).length, 60);
  assert.deepEqual(failedItems(null, held), []);
});

test('linkcheck asks about them before its nightly sample, and retires only an item the Archive says is dark', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'linkcheck.js'), 'utf8');
  const asked = src.indexOf('for (const item of fromViewers)'), sample = src.indexOf('for (const p of picks)');
  assert.ok(asked > 0 && asked < sample, 'viewer items come first');
  assert.match(src, /await retireItem\(item, at, newlyDead\)/);
  assert.match(src, /if \(!\(await itemGone\(item\)\)\) return;/, 'retireItem retires nothing the Archive still serves');
  assert.match(src, /viewerItems: fromViewers\.length/);
});
