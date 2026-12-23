// The site's search forgives apostrophes, dots, dashes and accents, and a search that finds no show offers PLAY's games
// (Bryan, 23 Dec 2026). Runs the page's own qFold, qHit and gameHits lines.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const APP = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'lib', 'app.js'), 'utf8');
// The page code sits in a template literal, so its backslashes are written twice in the file.
const line = (start) => { const m = APP.split('\n').find((l) => l.startsWith(start)); assert.ok(m, start); return m.replace(/\\\\/g, '\\'); };

function page(extra) {
  const ctx = Object.assign({ setTimeout: () => 0 }, extra || {});
  vm.createContext(ctx);
  vm.runInContext([line('const qFold='), line('const qHit='), line('const SYS='), 'let GAMES=null;', line('function gamesSlot('), line('async function gameHits(')].join('\n') + '\nthis.qFold=qFold;this.qHit=qHit;this.gameHits=gameHits;this.gamesSlot=gamesSlot;', ctx);
  return ctx;
}
const show = (name, over) => Object.assign({ show: name, genres: [], network: '', tags: [], people: '' }, over);

test('apostrophes, dots, dashes, accents and & do not stop a search', () => {
  const { qHit } = page();
  assert.ok(qHit(show("That's So Raven"), 'thats so raven'));
  assert.ok(qHit(show("That's So Raven"), "that's so"));
  assert.ok(qHit(show('Mr. Bean'), 'mr bean'));
  assert.ok(qHit(show('X-Men: The Animated Series'), 'x men'));
  assert.ok(qHit(show('Pokémon'), 'pokemon'));
  assert.ok(qHit(show('Law & Order'), 'law and order'));
  assert.ok(qHit(show('Anything', { genres: ['Sci-Fi & Fantasy'] }), 'sci fi'));
  assert.ok(qHit(show('Anything', { people: 'Roseanne Barr' }), 'roseanne'));
  assert.ok(!qHit(show('Roseanne'), 'friends'));
  assert.ok(!qHit(show('Roseanne'), '!!'), 'nothing left to look for finds nothing');
});

test('the page still asks qHit the same way, and the no-match page offers the games', () => {
  assert.match(APP, /&&\(!q\|\|qHit\(s,q\)\)\);/);
  assert.match(APP, /near\.map\(s=>card\(s,'grid'\)\)\.join\(''\)\+'<\/div>':''\)\+gamesSlot\(q\)\}/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'site.js'), 'utf8'), /path\.join\(OUT, 'data', 'games\.json'\)/);
});

test('a game name gets PLAY links, only on voidtv.net, and each opens PLAY\'s own search', async () => {
  const el = { innerHTML: '' };
  const games = [['Contra: Hard Corps', 'genesis'], ['Contra', 'nes'], ['Super Mario Bros.', 'nes']];
  const ctx = page({ REMOTE_ON: true, BASE: '/', state: { q: 'contra hard corps' }, $: () => el, esc: (s) => String(s), nearTitles: () => [], fetch: async () => ({ ok: true, json: async () => games }) });
  assert.equal(ctx.gamesSlot('contra hard corps'), '<div id="gamehits"></div>');
  await ctx.gameHits('contra hard corps');
  assert.match(el.innerHTML, /href="\/play\/\?q=Contra%3A%20Hard%20Corps">Contra: Hard Corps <small>Genesis<\/small>/);
  assert.ok(!el.innerHTML.includes('Super Mario'));
  const off = page({ REMOTE_ON: false });
  assert.equal(off.gamesSlot('contra'), '', 'no PLAY links where PLAY is not');
});
