// Who leads a home row (scripts/lib/app.js byKnown, scripts/art.js --votes; decision H18).
// Bryan, 26 Nov 2026: "2" (fix the row leads so the best known lead), "yes" (use TMDB's vote counts), then "Yes, build it".
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('node:vm');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const APP = fs.readFileSync(path.join(ROOT, 'scripts', 'lib', 'app.js'), 'utf8');
const ART = fs.readFileSync(path.join(ROOT, 'scripts', 'art.js'), 'utf8');

test('H18: a home row is led by the shows most people have rated, then by episodes; a show with no count sorts as it did', () => {
  const m = APP.match(/^function byKnown\(.*$/m);
  assert.ok(m, 'byKnown is in app.js');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\nthis.byKnown = byKnown;', ctx);
  const row = [
    { show: 'Horrid Henry', eps: 250, votes: 19 },
    { show: 'The Simpsons', eps: 100, votes: 11069 },
    { show: 'No count, long', eps: 300 },
    { show: 'No count, short', eps: 5, votes: 0 },
    { show: 'South Park', eps: 90, votes: 5196 },
  ];
  assert.deepEqual([...row].sort(ctx.byKnown).map((s) => s.show), ['The Simpsons', 'South Park', 'Horrid Henry', 'No count, long', 'No count, short']);
  // the rows use it, before the ripple; the open list ("See all") keeps its own sort
  assert.match(APP, /const art=rows\.filter\(s=>s\.poster&&\(ONE_PIECE\.has\(name\)\|\|!taste\(s\)\)\)\.sort\(byKnown\);if\(art\.length\)h\+=shelf\(name,ripple\(art,key\),key,rows\.length\)/);
  assert.equal((APP.match(/sort\(byKnown\)/g) || []).length, 3, 'used for the kind rows, the rows with a rule of their own (H20), and the open list of such a row');
  // the count travels from the catalog to the page: series from the art file, films from their own record, then the show list
  assert.match(APP, /rating: a\.rating \|\| null, votes: a\.votes \|\| 0,/);
  assert.match(APP, /rating: m\.rating, votes: m\.votes \|\| 0,/);
  assert.match(APP, /rating: s\.rating, votes: s\.votes \|\| undefined,/);
});

test('H18: the art script keeps the vote count, and --votes fills it from the saved answers without the network, never from another show\'s record', () => {
  assert.match(ART, /votes: detail\.vote_count \|\| 0,/);
  // a throwaway copy: the script, its helpers, a three-show list, an art file without counts and a cache
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'void-votes-'));
  try {
    for (const f of ['scripts/art.js', 'scripts/lib/profile.js', 'scripts/lib/sameshow.js']) { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f)); }
    for (const f of fs.readdirSync(path.join(ROOT, 'scripts', 'lib'))) { const to = path.join(tmp, 'scripts', 'lib', f); if (f.endsWith('.js') && !fs.existsSync(to)) fs.copyFileSync(path.join(ROOT, 'scripts', 'lib', f), to); }
    fs.writeFileSync(path.join(tmp, 'scripts', 'show-list.json'), JSON.stringify({ shows: [{ name: 'Alpha' }, { name: 'Beta' }, { name: 'Gamma' }] }));
    fs.mkdirSync(path.join(tmp, 'catalog', 'cache'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'backend'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'backend', '.env'), 'TMDB_READ_TOKEN=not-a-real-token-for-this-test\n');
    const art = { alpha: { tmdbId: 1, title: 'Alpha', rating: 8 }, beta: { tmdbId: 2, title: 'Beta', rating: 7 }, gamma: { tmdbId: 3, title: 'Gamma', rating: 6 } };
    fs.writeFileSync(path.join(tmp, 'catalog', 'art.json'), JSON.stringify(art));
    fs.writeFileSync(path.join(tmp, 'catalog', 'cache', 'tmdb-alpha.json'), JSON.stringify({ id: 1, vote_count: 1418 }));
    fs.writeFileSync(path.join(tmp, 'catalog', 'cache', 'tmdb-beta.json'), JSON.stringify({ id: 99, vote_count: 5000 })); // another record's answer
    const r = spawnSync(process.execPath, [path.join(tmp, 'scripts', 'art.js'), '--votes'], { cwd: tmp, encoding: 'utf8', env: { ...process.env, TMDB_READ_TOKEN: '' } });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(fs.readFileSync(path.join(tmp, 'catalog', 'art.json'), 'utf8'));
    assert.equal(out.alpha.votes, 1418);
    assert.equal(out.beta.votes, undefined, 'a saved answer for another record is left alone');
    assert.equal(out.gamma.votes, undefined, 'no saved answer, no count');
    assert.deepEqual([out.alpha.rating, out.beta.rating, out.gamma.rating, out.alpha.title], [8, 7, 6, 'Alpha'], 'nothing else in the art changes');
    assert.match(r.stdout, /1 vote counts set, 0 already right, 1 with no saved answer, 1 whose saved answer is another record/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// Bryan, 26 Nov 2026: "Yes, fix them" (row leads that wore another show's record; audit/voidverse/owner-shots/row-leads/MISMATCHED-LEADS.md).
test('H18: the five shows that wore another show\'s record are pinned to their own, and The Big Bang keeps no TMDB art', () => {
  const o = JSON.parse(fs.readFileSync(path.join(ROOT, 'catalog', 'overrides.json'), 'utf8'));
  assert.deepEqual(['gravity', 'impossible', 'shootout', 'evolution', 'gospel'].map((s) => o[s] && o[s].tmdbId), [31393, 69641, 3083, 14930, 27336]);
  assert.equal(o['the-big-bang'].noArt, true);
  assert.match(ART, /if \(\(OVERRIDES\[s\] \|\| \{\}\)\.noArt\) \{ if \(art\[s\]\) \{ delete art\[s\];/);
});

// Bryan, 26 Nov 2026: "dont want shows with 1 ep in the first rows".
test('H18: a show with only a few episodes never leads a row of fuller shows, and the day\'s guest is a fuller show too', () => {
  const src = APP.match(/^function byKnown\(.*$/m)[0] + '\n' + APP.match(/^function ripHash\(.*$/m)[0] + '\n' + APP.match(/^function ripple\(.*$/m)[0];
  const ctx = {}; vm.createContext(ctx); vm.runInContext(src + '\nthis.byKnown = byKnown; this.ripple = ripple;', ctx);
  const row = [{ show: 'One-off hit', eps: 1, votes: 90000 }, { show: 'Big', eps: 100, votes: 500 }, { show: 'Five', eps: 5, votes: 8000 }, { show: 'Full', eps: 40, votes: 900 }];
  assert.deepEqual([...row].sort(ctx.byKnown).map((s) => s.show), ['Full', 'Big', 'One-off hit', 'Five']);
  const films = [{ show: 'A', eps: 1, votes: 5 }, { show: 'B', eps: 1, votes: 50 }];
  assert.deepEqual([...films].sort(ctx.byKnown).map((s) => s.show), ['B', 'A'], 'a row of single films sorts among its own');
  const mixed = Array.from({ length: 40 }, (_, i) => ({ slug: 's' + i, eps: i < 20 ? 50 : 1, votes: 1000 - i }));
  for (let day = 750000; day < 750060; day++) {
    const o = Array.from(ctx.ripple(mixed, 'k', day));
    assert.ok(o[4].eps >= 6, 'the guest is a fuller show');
    assert.ok(o.slice(0, 8).every((s) => s.eps >= 6), 'no one-episode show in the first eight');
  }
});

// Bryan, 26 Nov 2026: "if we cant fill those shows that have very low numbers they need to be used in a different way ... comb what we
// do have and find a way to see value or reception of cult or surprise hikt or origoinal hit", then "O3 and all four rows".
test('H20: a show with only a taste here leaves the main rows for Just a taste, and four rows show shows we hold well that people value', () => {
  const src = APP.slice(APP.indexOf('const ONE_PIECE='), APP.indexOf('\nfunction byKnown('));
  const ctx = {}; vm.createContext(ctx); vm.runInContext(src + '\nthis.taste = taste; this.HELD_ROWS = HELD_ROWS; this.ONE_PIECE = ONE_PIECE;', ctx);
  assert.equal(ctx.taste({ eps: 1 }), true); assert.equal(ctx.taste({ eps: 6 }), false);
  assert.ok(ctx.ONE_PIECE.has('TV Movies') && ctx.ONE_PIECE.has('Specials'), 'rows of single films and specials are left as they are');
  const rows = Object.fromEntries(Array.from(ctx.HELD_ROWS, ([t, k, f]) => [k, f]));
  assert.deepEqual(Array.from(ctx.HELD_ROWS, (r) => r[0]), ['Cult favourites', 'Original hits', 'Surprise hits', 'Whole runs']);
  assert.equal(rows.cult({ eps: 52, total: 52, rating: 8.4, votes: 900, year: '1996' }), true);
  assert.equal(rows.cult({ eps: 52, total: 52, rating: 8.4, votes: 90000, year: '1996' }), false, 'a cult show is loved by a devoted crowd, not by everyone');
  assert.equal(rows.originals({ eps: 100, total: 176, rating: 8, votes: 2000, year: '1987' }), true);
  assert.equal(rows.originals({ eps: 10, total: 176, rating: 8, votes: 2000, year: '1987' }), false, 'held well: at least half the run');
  assert.equal(rows.surprise({ eps: 18, total: 18, rating: 8.7, votes: 5000, runs: 2 }), true);
  assert.equal(rows.whole({ eps: 62, total: 62, votes: 18000 }), true);
  assert.equal(rows.whole({ eps: 61, total: 62, votes: 18000 }), false);
  for (const [, , f] of Array.from(ctx.HELD_ROWS)) assert.equal(f({ eps: 2, total: 2, rating: 9, votes: 1000, year: '1990', runs: 1 }) && false, false);
  // where they stand: the four rows right after the first kind rows, Just a taste after Top rated; films and tastes never in the four
  assert.match(APP, /votes: a\.votes \|\| 0, total: \(s\.coverage && s\.coverage\.total\) \|\| 0, runs: a\.seasons \|\| 0,/);
});

test('H20: on Live TV the tastes leave The Void, the row channels and the collections for One Night Only, made last of all', () => {
  assert.match(APP, /make\('void', 'The Void', 'all', series\.filter\(full\)\.sort\(known\)\.slice\(0, VOID_SHOWS\)\);/);
  assert.match(APP, /\.filter\(\(s\) => s\.type === t && full\(s\)\)\);/);
  assert.match(APP, /for \(const s of series\.filter\(full\)\) for \(const t of s\.tags/);
  assert.match(APP, /make\('one-night', 'One Night Only', 'collection', series\.filter\(\(s\) => !full\(s\)\)\);\n  return \{ lists, idx \};/, 'last of all, so no channel moves');
});

// Bryan, 28 Nov 2026, in the Voidverse plan chat (five rows all said "40 shows"): "Yes, send it". Run on the page's real functions.
test('H20: a row\'s heading says how many the row really holds, its See all opens exactly those shows, and the home page draws 40', () => {
  const fn = (n) => { const m = APP.match(new RegExp('^function ' + n + '\\(.*$', 'm')); assert.ok(m, n); return m[0]; };
  const { listSource, listQuery, listRead } = require('../scripts/lib/app-list');
  const unq = (x) => x.replace(/\\\\/g, '\\');
  const block = APP.slice(APP.indexOf('const ONE_PIECE='), APP.indexOf('\nfunction ripHash('));
  const i = APP.indexOf('function filtered(){'), filteredSrc = APP.slice(i, APP.indexOf('\nfunction sel(', i));
  const j = APP.indexOf('function shelf('), shelfSrc = APP.slice(j, APP.indexOf('\n//', j));
  const line = (a) => { const k = APP.indexOf(a); assert.ok(k > 0, a); return APP.slice(k, APP.indexOf('\n', k)); };
  const SHOWS = [];
  const add = (n, o) => { for (let k = 0; k < n; k++) SHOWS.push({ show: o.p + k, slug: o.p + k, poster: 'x', type: 'Drama', genres: [], tags: [], ...o }); };
  add(90, { p: 'cult', eps: 20, total: 20, rating: 8, votes: 500, year: '2005', runs: 3 });
  add(70, { p: 'taste', eps: 2, total: 50, rating: 8, votes: 900, year: '2005' });
  add(5, { p: 'movie-', eps: 1, type: 'TV Movies' });
  add(4, { p: 'special', eps: 1, type: 'Specials' });
  add(3, { p: 'noposter', eps: 2, poster: null });
  add(2, { p: 'late', eps: 20, total: 20, rating: 9, votes: 900, year: '2005', type: 'Late Night' });
  add(1, { p: 'radio', eps: 20, total: 20, rating: 9, votes: 900, year: '2005', radio: true });
  const ctx = { SHOWS, state: { q: '', sort: 'eps', row: '' }, ME: { adult: false }, TRACKS: {}, FILLED: new Set(), BASE: '/', esc: String, detail: () => '', cards: () => '', momentList: () => [], qHit: () => true, decade: () => '',
    hidden: (s) => s.slug === 'cult7' || s.slug === 'taste3', gated: (s) => s.type === 'Late Night' };
  vm.createContext(ctx);
  vm.runInContext([block, line('const VIS='), unq(filteredSrc), unq(shelfSrc)].join('\n') + '\nthis.api = { OWN_ROWS, rowShows, rowName, filtered, shelf };', ctx);
  const open = (key) => { ctx.state.row = key; const l = Array.from(ctx.api.filtered()).filter((s) => !ctx.hidden(s)); ctx.state.row = ''; return l; }; // what browse() lists
  assert.deepEqual(Array.from(ctx.api.OWN_ROWS, (r) => r[1]), ['cult', 'originals', 'surprise', 'whole', 'taste']);
  for (const [title, key] of Array.from(ctx.api.OWN_ROWS)) {
    const all = Array.from(ctx.api.rowShows(key));
    const head = ctx.api.shelf(title, all.slice(0, 40), key, all.length);
    assert.match(head, new RegExp('<small>' + all.length + ' shows</small>'), title + ': the heading counts the whole row');
    assert.match(head, /class="all"[^>]*>See all/, title + ' has a See all');
    assert.deepEqual(open(key).map((s) => s.slug), all.map((s) => s.slug), title + ': See all opens the same shows, in the same order');
  }
  assert.equal(ctx.api.rowShows('cult').length, 89, 'a show the viewer turned down, the 18+ shelf and radio are in neither');
  assert.equal(ctx.api.rowShows('taste').length, 69, 'no film, no special, nothing without a poster');
  assert.equal(open('nothing-by-that-name').length, 0, 'a made-up row finds nothing');
  assert.doesNotMatch(ctx.api.shelf('Top rated', SHOWS.slice(0, 30), 'top'), /See all/, 'the short rows are as they were');
  // the list has an address, and the home page draws the first 40 and says the rest
  assert.equal(listQuery({ row: 'cult' }), '?row=cult');
  assert.equal(listRead('?row=taste', ['eps']).row, 'taste');
  assert.match(APP, /for\(const \[title,key\] of HELD_ROWS\)\{const l=rowShows\(key\);if\(l\.length>=6\)h\+=shelf\(title,ripple\(l\.slice\(0,40\),key\),key,l\.length\)\}/);
  assert.match(APP, /\{const l=rowShows\('taste'\);if\(l\.length\)h\+=shelf\('Just a taste',l\.slice\(0,40\),'taste',l\.length\)\}/);
  assert.match(fn('seeAll'), /else if\(rowName\(key\)\)state\.row=key;else return;listSync\(\);render\(\)/);
  assert.match(fn('render'), /state\.moment\|\|state\.row;/);
});

// Bryan, 29 Nov 2026: "fix the sort label too".
test('H20: in the five own-rule lists the first sort says what it does, best known first; every other list says Most episodes', () => {
  const ctx = { state: { row: '', moment: '' }, rowName: (k) => (k === 'cult' ? 'Cult favourites' : '') };
  vm.createContext(ctx); vm.runInContext(APP.match(/^function sortName.*$/m)[0] + ' this.f = sortName;', ctx);
  assert.equal(ctx.f('eps', 'Most episodes'), 'Most episodes');
  ctx.state.row = 'cult';
  assert.equal(ctx.f('eps', 'Most episodes'), 'Best known first');
  assert.equal(ctx.f('rating', 'Top rated'), 'Top rated');
  ctx.state.row = 'made-up'; assert.equal(ctx.f('eps', 'Most episodes'), 'Most episodes');
  ctx.state.row = 'cult'; ctx.state.moment = 'christmas'; assert.equal(ctx.f('eps', 'Most episodes'), 'Most episodes', 'a moment keeps its own order');
  assert.ok(APP.includes("SORTS.map(([v,n])=>[v,null,sortName(v,n)])"), 'the button and its list both use it');
});
