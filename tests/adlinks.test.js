// HQ's Ad links table (scripts/lib/adlinks.js). Bryan, 29 Nov 2026: "A, plain table". No network: the counts are made up here.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const A = require('../scripts/lib/adlinks');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('every link the site knows has a line and a room in words; days add up and the last day is kept', () => {
  const go = A.links(read('scripts/lib/app.js'));
  for (const k of ['play', 'cards', 'learn', 'xmas-voidtv', 'opt-world-cards']) assert.ok(go[k], k);
  const counted = [['go:play', '2026-11-28 00:00:00', '2'], ['go:play', '2026-11-29 00:00:00', '3'], ['go:old-ad', '2026-11-20', 1], ['share:copied:/tv', '', 2], ['share:copied:/', '', 1], ['share:shared:/', '', 1]].map(([x, day, n]) => ({ x, day, n }));
  const r = A.rows(counted, go, { play: 4, typo: 1 });
  assert.deepEqual(r.rows[0], { link: 'play', opens: 'PLAY', posts: 4, n: 5, last: '2026-11-29' });
  assert.deepEqual(r.share, { copied: 3, shared: 1 });
  for (const k of Object.keys(go)) { const x = r.rows.find((y) => y.link === k); assert.ok(x, k); assert.doesNotMatch(x.opens, /[/:]/, k + ' says its room in words'); }
  assert.equal(r.rows.find((x) => x.link === 'old-ad').opens, 'not a link on the site');
  assert.equal(r.rows.find((x) => x.link === 'typo').opens, 'not a link on the site', 'a post with a mistyped link shows up');
});

test('a post counts once for a link; with no ads folder the number is unknown, never 0', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'adlinks-'));
  try {
    for (const [n, t] of [['a', 'voidtv.net/go/play and voidtv.net/go/play'], ['b', 'voidtv.net/go/play'], ['c', 'kids.voidtv.net']]) { fs.mkdirSync(path.join(d, n)); fs.writeFileSync(path.join(d, n, 'post.txt'), t); }
    assert.deepEqual(A.posts(d), { play: 2 });
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  assert.equal(A.posts(d), null);
  assert.equal(A.rows([], { play: '/play/' }, null).rows[0].posts, null);
});

test('the page draws it, escapes it, and a failed read is said without breaking the page', () => {
  const html = read('scripts/hq/index.html');
  const fn = /^function adLinksTable\(.*$/m.exec(html)[0];
  const ctx = { esc: (s) => String(s).replace(/</g, '&lt;'), fmt: String };
  vm.createContext(ctx); vm.runInContext(fn + '\nthis.f = adLinksTable;', ctx);
  const row = (link, opens, posts, n, last) => ({ link, opens, posts, n, last });
  const out = ctx.f({ rows: [row('play', 'PLAY', 4, 5, '2026-11-29'), row('cards', 'Card games', 6, 0, ''), row('learn', 'University', 0, 0, ''), row('<b>', 'x', 0, 1, '')], share: { copied: 3 } });
  assert.match(out, /<td>cards<\/td>.*nobody yet/);
  assert.match(out, /In no post, nobody yet: learn/);
  assert.match(out, /3 copied/);
  assert.match(out, /came is an estimate..*0 does not mean nobody came/, 'Bryan, 29 Nov 2026: "add the estimates line"');
  assert.doesNotMatch(out, /<td><b>/);
  assert.match(ctx.f({ error: 'no line' }), /Could not read the ad link counts/);
  assert.match(html, /await api\('\/api\/adlinks\?days='\+DAYS\)\}catch\(e\)\{return \{error:/);
  assert.match(A.QUERY(7), /^SELECT /);
  assert.doesNotMatch(A.QUERY('7; DROP'), /DROP/);
});
