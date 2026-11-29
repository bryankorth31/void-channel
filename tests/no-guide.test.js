// HQ, Hidden, "Playing with no guide" (Bryan, 29 Nov 2026: "All 446, still playing", "B, tick off"). Run: node --test tests/no-guide.test.js
// The list itself on made-up grids; the page's own buttons run for real in a bare context over the real patchOverride from scripts/hq.js, so
// what a press writes is what the list reads back. No network; nothing in the real catalog is touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const { noGuideShows } = require('../scripts/lib/hidden');
const PAGE = fs.readFileSync(path.join(ROOT, 'scripts/hq/index.html'), 'utf8').replace(/\r\n/g, '\n');
const HQ = fs.readFileSync(path.join(ROOT, 'scripts/hq.js'), 'utf8').replace(/\r\n/g, '\n');
const f = (why, item, more = {}) => ({ why, item, playable: true, ...more });
const show = (slug, files, more = {}) => ({ slug, show: slug, seasons: [{ season: 1, episodes: files.map((x, i) => ({ number: i + 1, file: x })) }], ...more });
const SELF = 'self-listed: named in the file';
const GRIDS = () => [
  show('small', [f(SELF, 'a')]),
  show('known', [f(SELF, 'a'), f(SELF, 'b'), f(SELF, 'b')], { tvmazeWeak: { name: 'Known' } }),
  show('guided', [f('S/E in filename', 'a')]),
  show('guesses', [f('sequence guess: file 1 of 4', 'a')]),
  show('silent', [f(SELF, 'a', { playable: false }), f(SELF, 'a', { langRisk: true }), null]),
  show('accepted', [f('accepted in HQ | ' + SELF, 'a')]),
];
const list = (overrides) => noGuideShows({ grids: new Map(GRIDS().map((g) => [g.slug, g])).values(), overrides, art: { known: { votes: 900 } } });

test('the list holds only shows playing from a self-listed file, best known first, with its counts', () => {
  assert.deepEqual(list({}), [
    { slug: 'known', show: 'known', episodes: 3, uploads: 2, guide: 'aside', votes: 900, verdict: null },
    { slug: 'small', show: 'small', episodes: 1, uploads: 1, guide: 'none', votes: 0, verdict: null },
  ]);
});
test('a show hidden for another reason is not listed, so Undo can never put it back', () => {
  assert.deepEqual(list({ known: { hidden: true } }).map((r) => r.slug), ['small']);
  assert.deepEqual(list({ known: { hidden: true, listChecked: 'right' } }).map((r) => r.slug), ['small']);
});
test('shown on the site again from its own page: a taken-off show is back on To do', () => {
  assert.equal(list({ known: { listChecked: 'off' } })[0].verdict, null);
});

// the buttons
const cut = (src, from, to) => { const a = src.indexOf(from); assert.ok(a >= 0, from); const b = src.indexOf(to, a); assert.ok(b > a, to); return src.slice(a, b); };
function desk(OV) {
  const ctx = { store: OV, MAPS: {}, FILES: {}, calls: [], toasts: [] };
  ctx.readJson = () => JSON.parse(JSON.stringify(ctx.store));
  ctx.toast = (m) => ctx.toasts.push(m);
  vm.createContext(ctx);
  const server = cut(HQ, 'function patchOverride(slug, body) {', '\n}\n') + '\n}\n';
  const writer = /\n  (write\w*)\(FILES\.overrides, ?OV/.exec(server);
  assert.ok(writer, 'patchOverride still writes the overrides by one named call');
  ctx[writer[1]] = (_, o) => { ctx.store = JSON.parse(JSON.stringify(o)); };
  vm.runInContext(server + cut(PAGE, "let NG={", 'let MV={').replace(/^async function hiddenNoGuide[\s\S]*?(?=^function drawNoGuide)/m, '').replace(/^function drawNoGuide[\s\S]*?(?=^async function noGuideSet)/m, 'function drawNoGuide(){}\n')
    + ";async function api(u,b){calls.push([u,b]);return{overrides:patchOverride(decodeURIComponent(u.slice(14)),b)}};globalThis.press=async(rows,slug,v)=>{NG.rows=NG.view=rows;await noGuideSet(rows.findIndex(r=>r.slug===slug),v);return rows.find(r=>r.slug===slug).verdict};", ctx);
  return ctx;
}
const plain = (x) => JSON.parse(JSON.stringify(x));
for (const [name, start] of [['a show with no entry', {}], ['a show with other choices kept', { known: { aliases: ['K'] } }]]) {
  test('Looks right, Take it off and Undo write and unwrite only their own words: ' + name, async () => {
    const c = desk(plain(start));
    assert.equal(await c.press(list(c.store), 'known', 'right'), 'right');
    assert.equal(c.store.known.listChecked, 'right'); assert.equal(c.store.known.hidden, undefined, 'it keeps playing');
    assert.equal(list(c.store)[0].verdict, 'right');
    await c.press(list(c.store), 'known', null);
    assert.deepEqual(plain(c.store), start);
    assert.equal(await c.press(list(c.store), 'known', 'off'), 'off');
    assert.equal(c.store.known.hidden, true, 'the next publish drops it'); assert.equal(list(c.store)[0].verdict, 'off');
    await c.press(list(c.store), 'known', null);
    assert.deepEqual(plain(c.store), start, 'Undo leaves nothing behind');
    assert.ok(c.calls.every(([, b]) => b.rematch === false), 'no matcher job starts');
  });
}
test('the tab, its way back and its route are on the page, and no em dash', () => {
  assert.ok(PAGE.includes("['noguide','Playing with no guide','#hidden/noguide']"));
  assert.ok(PAGE.includes('<a href="#hidden/noguide">← playing with no guide</a>'));
  assert.ok(HQ.includes("p === '/api/hidden/noguide'"));
  assert.doesNotMatch(cut(PAGE, 'let NG={', 'let MV={'), new RegExp(String.fromCharCode(0x2014)));
});
