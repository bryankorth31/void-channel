// Start here (decision H26; Bryan, 23 Dec 2026, from three pictures: "B, beside it"): three shows most people know next to the live
// picture, one tap to episode 1. The build chooses the pool (pickPool, carried in data/tv.json as pk); the page's own picksHtml line
// shows three a day. Runs both on a made-up catalog, and reads the layout rules.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pickPool } = require('../scripts/lib/app');
const APP = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'lib', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
// The page code sits in a template literal, so its backslashes are written twice in the file.
const block = (start) => { const lines = APP.split('\n'), i = lines.findIndex((l) => l.startsWith(start)); assert.ok(i >= 0, start); const out = [lines[i]]; for (let j = i + 1; lines[j].startsWith(' '); j++) out.push(lines[j]); return out.join('\n').replace(/\\\\/g, '\\'); };

function show(slug, votes, over) {
  return Object.assign({ slug, show: slug.toUpperCase(), votes, eps: 20, total: 20, type: 'Drama', backdrop: 'https://img/' + slug + '.jpg', genres: ['Drama'] }, over);
}

test('H26: the build picks the best-known shows held well, with a wide picture, in English, never Late Night or kept off Live TV', () => {
  const shows = [
    show('known1', 9000), show('known2', 8000), show('known3', 7000),
    show('spanish', 99999), show('kept', 99998), show('anime', 99997, { type: 'Anime' }), show('world', 99996, { type: 'World TV' }),
    show('late', 99995, { type: 'Late Night' }), show('latetag', 99994, { tags: ['Late Night'] }), show('adult', 99993, { adult: true }),
    show('taste', 99992, { eps: 3, total: 3 }), show('thin', 99991, { eps: 8, total: 60 }), show('noart', 99990, { backdrop: '' }),
    show('movie-x', 99989), show('special', 99988, { type: 'Specials' }), show('radio', 99987, { radio: {} }), show('lost', 99986),
  ];
  assert.deepEqual(pickPool(shows, new Set(['spanish']), new Set(['kept']), new Set(['lost'])), ['known1', 'known2', 'known3'], 'a show that lost an upload plays from backups, so it is no first pick');
  const many = Array.from({ length: 40 }, (_, i) => show('s' + String(i).padStart(2, '0'), 1000 - i));
  assert.equal(pickPool(many).length, 24, 'a pool of 24');
  assert.match(APP, /\n  if \(PROFILE\.name === 'voidtv'\) \{\n    const OFF = readJson\(path\.join\(PROFILE\.catalogDir, 'live-tv-off\.json'\), \{ shows: \{\} \}\), DEAD = readJson\(path\.join\(PROFILE\.catalogDir, 'dead-files\.json'\), \{\}\) \|\| \{\};\n    tv\.pk = pickPool\(shows, foreign, new Set\(Object\.keys\(OFF\.shows \|\| \{\}\)\), new Set\(Object\.values\(DEAD\)\.map\(\(d\) => d && d\.slug\)\.filter\(Boolean\)\)\);/, 'data/tv.json carries the pool on voidtv.net, with the language and Live TV lists the channels use and the retired files');
  const LC = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'linkcheck.js'), 'utf8');
  assert.match(LC, /const fromPool = poolItems\(\);\n  for \(const item of fromPool\) \{ if \(overBudget\(\)\) \{ partial = true; break; \} await retireItem\(item, at, newlyDead\); \}/, 'the nightly link check asks about each pick\'s first upload, right after the uploads viewers failed on');
  assert.match(LC, /path\.join\(PROFILE\.siteDir, 'data', 'tv\.json'\)/, 'from the pool of the last build');
  assert.match(APP, /PICKS=j\.pk\|\|\[\];const A=TVG\.adopt\(/, 'the page takes the pool when it loads the TV');
});

function page(shows, opts) {
  const o = Object.assign({ remote: true, day: 0, air: -1, pool: shows.map((s) => s.slug) }, opts);
  const ctx = {
    REMOTE_ON: o.remote, SHOWS: shows, TV: [{ id: 'void' }], PICKS: o.pool,
    VIS: () => shows.filter((s) => !s.hidden), lastChan: () => '', chanNow: () => (o.air >= 0 ? { a: { s: o.air } } : null),
    isAdult: (s) => !!s.adult, esc: (s) => String(s), cgc: () => '#fff', rippleDay: () => o.day, tracked: [], watched: [],
  };
  vm.createContext(ctx);
  vm.runInContext([block('function picksHtml('), block('function pickShow(')].join('\n') + '\nthis.picksHtml=picksHtml;this.pickShow=pickShow;', ctx);
  ctx.track = (t, d) => ctx.tracked.push([t, d]);
  ctx.watch = (slug) => ctx.watched.push(slug);
  return ctx;
}
const slugs = (html) => [...html.matchAll(/pickShow\('([^']+)'\)/g)].map((m) => m[1]);

test('H26: three tiles, each with its wide picture, a line and a hover tip, under "Start here"', () => {
  const html = page([show('known1', 9), show('known2', 8), show('known3', 7)]).picksHtml(0);
  assert.deepEqual(slugs(html), ['known1', 'known2', 'known3']);
  assert.match(html, /^<h2>Start here<small>/);
  assert.match(html, /<div class="picks">/);
  assert.match(html, /<img src="https:\/\/img\/known1\.jpg" alt="">/, 'the wide picture, loaded at once (it is on the first screen)');
  assert.match(html, /<small>20 episodes · Drama<\/small>/);
  assert.match(html, /title="Start KNOWN1 from episode 1"/, 'a hover tip says what a tap does');
});

test('H26: the show on the playing channel and a hidden show are left out, and the three of the day turn each day', () => {
  const shows = Array.from({ length: 24 }, (_, i) => show('s' + String(i).padStart(2, '0'), 10000 - i));
  assert.deepEqual(slugs(page(shows, { air: 0 }).picksHtml(0)), ['s01', 's02', 's03'], 'the show on the air is not a pick');
  shows[1].hidden = true;
  assert.deepEqual(slugs(page(shows).picksHtml(0)), ['s00', 's02', 's03'], 'a show hidden since the build is not a pick');
  delete shows[1].hidden;
  const days = Array.from({ length: 8 }, (_, d) => slugs(page(shows, { day: d }).picksHtml(0)));
  assert.deepEqual(days[0], ['s00', 's01', 's02']);
  assert.deepEqual(days[1], ['s03', 's04', 's05']);
  assert.equal(new Set(days.flat()).size, 24, 'eight days show the 24 shows of the pool, each once');
  assert.deepEqual(slugs(page(shows, { day: 8 }).picksHtml(0)), days[0], 'then the turn starts again');
});

test('H26: voidtv.net only, and nothing when fewer than three shows are left', () => {
  const shows = [show('a', 3), show('b', 2), show('c', 1)];
  assert.equal(page(shows, { remote: false }).picksHtml(0), '', 'no picks on Kids, a sister site or an embed');
  assert.equal(page(shows, { pool: ['a', 'b'] }).picksHtml(0), '');
  assert.equal(page(shows, { pool: [] }).picksHtml(0), '', 'a build without the pool shows none');
});

test('H26: one tap counts the pick and starts the show from its first episode', () => {
  const ctx = page([show('a', 3), show('b', 2), show('c', 1)]);
  ctx.pickShow('a');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.tracked)), [['act', { slug: 'a', x: 'home-pick' }]]);
  assert.deepEqual([...ctx.watched], ['a']);
  assert.match(APP, /\nasync function watch\(slug\)\{await go\(slug\);const s=state\.show;if\(s&&s\.slug===slug&&s\.seasons\)\{const r=resume\(s\);play\(r\.se,r\.e\)\}\}/, 'watch() opens the show and plays from where the visitor is, episode 1 for someone new');
});

test('H26: the picks sit at the top of On now, so they are next to the picture in every layout', () => {
  assert.match(APP, /return picksHtml\(now\)\+\(tiles\?'<h2>On now<small>/, 'On now\'s box opens with Start here');
  const wide = APP.slice(APP.indexOf('@media(min-width:1000px) and (min-aspect-ratio:8/5){\n.home-top{'));
  const css = wide.slice(0, wide.indexOf('\n}\n'));
  assert.ok(css.includes('.home-top .picks{flex:none;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));'), 'beside the TV: three across at the top of the column, On now scrolls under them');
  assert.match(APP, /@media\(max-width:700px\)\{[^\n]*\.picks\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\);/, 'on a phone: three across under the picture, no sideways scroll');
  assert.match(APP, /\n\.picks\{display:flex;gap:12px;overflow-x:auto;padding:4px 20px 12px;scrollbar-width:none\}\n/, 'elsewhere: a row under the picture, like On now');
});

test('H26: the guess is written before it goes live', () => {
  const { GUESSES } = require('../scripts/lib/newvisitors');
  const g = GUESSES.find((x) => /Start here/.test(x.change));
  assert.ok(g && g.measure === 'chose' && g.guess && g.was);
});
