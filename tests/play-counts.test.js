// PLAY, Card games and Trivia Night counts (Bryan, 21 Dec 2026: "I'd like to see what people are using on Play I need to have
// better analytics built into the page so I can tell what's not working if things are working", then "Build it").
// Run: node --test tests/play-counts.test.js
// Checks, with the real files: the counter (play/src/count.js) in a bare vm with a fake page; the real intake (functions/api/e.js)
// taking the new events and refusing free text; every PLAY, cards and trivia page loading the counter first; the hooks in the game
// page, the card table, Trivia and the phone pad; HQ's reports and adding up (scripts/lib/cfa.js, scripts/lib/playcounts.js); and
// the doctor's light. No browser, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const REPO = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(REPO, f), 'utf8');
const COUNT = read('play/src/count.js');

// The counter in a fake page: a host and path, a storage, a beacon that records what it was handed.
function page(host, pathname, search = '', stored = {}) {
  const store = { ...stored }, beacons = [], listeners = {};
  const win = {
    location: { hostname: host, pathname, search },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    navigator: { sendBeacon: (url, blob) => { beacons.push({ url, blob }); return true; } },
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); },
  };
  win.navigator.sendBeacon = (url, blob) => { beacons.push({ url, body: blob.__text }); return true; };
  const ctx = vm.createContext({
    window: win, URLSearchParams, JSON, Math, Date, Number, String, Set, Object, setTimeout: () => 0, clearTimeout: () => {},
    Blob: class { constructor(parts) { this.__text = parts.join(''); } },
    document: { hidden: false, addEventListener: () => {} }, fetch: () => Promise.resolve(),
  });
  Object.assign(win, { document: ctx.document });
  vm.runInContext(COUNT.replace(/\(typeof window !== 'undefined' \? window : globalThis\)\s*;?\s*$/, '(window);'), ctx);
  return { C: win.VoidCount, store, beacons, fire: (t, ev) => (listeners[t] || []).forEach((f) => f(ev)) };
}

test('the counter names each page as the intake knows it', () => {
  const { C } = page('voidtv.net', '/play/');
  const want = { '/play/': 'play', '/play/index.html': 'play', '/play/game.html': 'game', '/play/game': 'game', '/play/pad.html': 'pad', '/join': 'join',
    '/play/join.html': 'join', '/cards/': 'cards', '/cards/hand.html': 'hand', '/trivia/': 'trivia', '/trivia/phone.html': 'phone', '/': '', '/show/x': '' };
  for (const [p, w] of Object.entries(want)) assert.equal(C.pageOf(p), w, p);
});

test('on voidtv.net a page view and a game start are queued and sent as one beacon to /api/e, with no name in them', () => {
  const p = page('voidtv.net', '/play/game.html', '?game=doom-1993');
  p.C.game('start', 'doom-1993');
  p.C.flush();
  assert.equal(p.beacons.length, 1);
  assert.equal(p.beacons[0].url, '/api/e');
  const sent = JSON.parse(p.beacons[0].body);
  assert.deepEqual(sent.map((e) => [e.t, e.page, e.slug, e.x]), [['view', 'game', '', ''], ['game', 'game', 'doom-1993', 'start']]);
  assert.match(sent[0].sid, /^[a-z0-9]{8,32}$/);
  assert.equal(Object.keys(sent[1]).sort().join(','), 'page,sid,slug,t,x');
  // The visit id is the TV pages' own, kept for the month.
  assert.equal(JSON.parse(p.store['voidtv:sid']).id, sent[0].sid);
});

test('the owner switch, Kids, a sister site and a local server send nothing, and off voidtv.net nothing is kept in the browser', () => {
  const off = page('voidtv.net', '/play/', '', { 'voidtv:nocount': '1' });
  off.C.game('start', 'x'); off.C.flush();
  assert.equal(off.beacons.length, 0);
  const turned = page('voidtv.net', '/play/', '?nocount=1');
  turned.C.flush();
  assert.equal(turned.beacons.length, 0);
  assert.equal(turned.store['voidtv:nocount'], '1');
  for (const host of ['kids.voidtv.net', 'hindi.voidtv.net', 'localhost', '127.0.0.1', 'voidtv.pages.dev']) {
    const p = page(host, '/games/game.html', '?nocount=0');
    p.C.game('start', 'x'); p.C.flush();
    assert.equal(p.beacons.length, 0, host);
    assert.deepEqual(p.store, {}, host + ' keeps nothing');
    assert.equal(p.C.log.length, 1, host + ' still keeps its own list for a test to read');
  }
});

test('a reason is kept to plain words: no web address, no long number, at most 80 characters', () => {
  const { C } = page('voidtv.net', '/play/game.html');
  assert.equal(C.words('The game did not arrive from https://archive.org/download/x in time.'), 'The game did not arrive from in time.');
  assert.equal(C.words('code 123456789 <b>bad</b>'), 'code # b bad /b');
  assert.equal(C.words('x'.repeat(200)).length, 80);
  assert.equal(C.slugOf('Doom (1993)'), 'doom-1993');
});

test('a script error on the page is counted with its file and line, each message once, at most five', () => {
  const p = page('voidtv.net', '/cards/');
  p.fire('error', { message: 'x is not defined', filename: 'https://voidtv.net/cards/src/screen.js?v=abc', lineno: 42 });
  p.fire('error', { message: 'x is not defined', filename: 'https://voidtv.net/cards/src/screen.js?v=abc', lineno: 42 });
  for (let i = 0; i < 9; i++) p.fire('error', { message: 'other ' + i, filename: 'a.js', lineno: i });
  const errs = p.C.log.filter((e) => e.t === 'perr');
  assert.equal(errs.length, 5);
  assert.equal(errs[0].x, 'screen.js:42');
  const q = page('voidtv.net', '/cards/');
  q.fire('error', { message: 'long', filename: 'https://voidtv.net/a/' + 'very-long-file-name-'.repeat(4) + '.js', lineno: 1234 });
  assert.match(q.C.log.filter((e) => e.t === 'perr').pop().x, /^very-long-file-name-[\w.-]*:1234$/, 'the line number survives a long file name');
  assert.equal(errs[0].q, 'x is not defined');
});

// ---- the real intake ----------------------------------------------------------------------------------------------------
const toRequest = (events) => {
  const body = JSON.stringify(events);
  const h = { 'content-length': String(Buffer.byteLength(body)), 'user-agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36', 'sec-fetch-site': 'same-origin' };
  return { headers: { get: (n) => h[n.toLowerCase()] ?? null }, json: async () => JSON.parse(body), cf: { country: 'US', region: 'Ohio', city: 'Columbus', colo: 'ORD', timezone: 'America/New_York' } };
};
async function intake(events) {
  const { onRequestPost } = await import(pathToFileURL(path.join(REPO, 'functions', 'api', 'e.js')).href);
  const points = [];
  const res = await onRequestPost({ request: toRequest(events), env: { VOIDTV_EVENTS: { writeDataPoint: (p) => points.push(p) } } });
  assert.equal(res.status, 204);
  return points;
}

test('the intake takes game, room and page-error counts from the PLAY, cards and trivia pages', async () => {
  const sid = 'abc123';
  const pts = await intake([
    { t: 'view', sid, page: 'game', slug: '' },
    { t: 'game', sid, page: 'game', slug: 'doom-1993', x: 'arrived', dur: 5300 },
    { t: 'game', sid, page: 'game', slug: 'doom-1993', x: 'fail', q: 'The game did not arrive from the Internet Archive in time.', dur: 60000 },
    { t: 'room', sid, page: 'cards', slug: 'hearts', x: 'finish', n: 4 },
    { t: 'room', sid, page: 'phone', slug: 'trivia', x: 'join' },
    { t: 'perr', sid, page: 'hand', x: 'hand.js:120', q: 'Cannot read properties of undefined (reading x)' },
  ]);
  assert.equal(pts.length, 6);
  const b = (p) => [p.blobs[0], p.blobs[1], p.blobs[3], p.blobs[13], p.blobs[11]];
  assert.deepEqual(b(pts[1]), ['game', 'doom-1993', 'game', 'arrived', '']);
  assert.equal(pts[1].doubles[1], 5300);
  assert.deepEqual(b(pts[2]), ['game', 'doom-1993', 'game', 'fail', 'The game did not arrive from the Internet Archive in time.']);
  assert.deepEqual(b(pts[3]), ['room', 'hearts', 'cards', 'finish', '']);
  assert.equal(pts[3].doubles[2], 4);
  assert.deepEqual(b(pts[5]), ['perr', '', 'hand', 'hand.js:120', 'Cannot read properties of undefined (reading x)']);
});

test('the intake refuses a stage not on its list, free text with markup, and a page it does not know', async () => {
  const sid = 'abc123';
  const pts = await intake([
    { t: 'game', sid, page: 'game', slug: 'doom', x: 'hacked' },
    { t: 'game', sid, page: 'game', slug: 'doom', x: 'fail', q: '<script>alert(1)</script>' },
    { t: 'room', sid, page: 'cards', slug: 'hearts', x: 'open', q: 'see http://spam.example' + ' '.repeat(0) + '\u0000' },
    { t: 'perr', sid, page: 'hand', x: 'a b c.js:1' },
    { t: 'game', sid, page: 'casino', slug: 'doom', x: 'start' },
    { t: 'game', sid, page: 'game', slug: 'Doom 1993', x: 'start' },
    { t: 'game', sid, page: 'game', slug: 'doom', x: 'start' },
  ]);
  assert.deepEqual(pts.map((p) => p.blobs[13]), ['start']);
});

test('the TV pages\' own events still go through as before', async () => {
  const pts = await intake([{ t: 'search', sid: 'a', page: 'home', q: 'anime', n: 0 }, { t: 'act', sid: 'a', page: 'show', slug: 'x', x: 'some <free> text' }]);
  assert.equal(pts.length, 2);
  assert.equal(pts[1].blobs[13], 'some <free> text');
});

// ---- the pages and their hooks --------------------------------------------------------------------------------------------
test('every PLAY, cards and trivia page loads the counter before its other scripts', () => {
  for (const f of ['play/index.html', 'play/game.html', 'play/pad.html', 'play/join.html', 'cards/index.html', 'cards/hand.html', 'trivia/index.html', 'trivia/phone.html']) {
    const html = read(f);
    const first = html.indexOf('<script');
    assert.ok(first >= 0, f);
    assert.match(html.slice(first, first + 60), /^<script src="(\/play\/)?src\/count\.js"><\/script>/, f + ' loads count.js first');
  }
});

test('the game page counts open, start, the first picture with its wait, each failure with its sentence, minutes and the end', () => {
  const p = read('play/src/play.js');
  assert.match(p, /if \(!FRAME\) count\('open'\);/);
  assert.match(p, /played\.start = Date\.now\(\); played\.picture = 0; count\('start'\);/);
  assert.match(p, /played\.picture = Date\.now\(\); count\('arrived', \{ dur: played\.picture - played\.start \}\);/);
  assert.match(p, /if \(text === ENDED\) count\('end', \{ dur: secondsPlayed\(\) \}\); else count\('fail', \{ q: text,/);
  assert.match(p, /if \(started && !paused && !document\.hidden\) count\('minute', \{ n: 1 \}\);/);
  assert.match(p, /count\('fail', \{ q: 'did not load: ' \+/);
  // The game's own Quit says the ENDED sentence, which is counted as an end, not a failure.
  assert.ok(p.includes("ended: () => { arriving = false; fail('The game has ended. Press Play again to start it over, or pick another game.'); },"));
  assert.ok(p.includes("const ENDED = 'The game has ended. Press Play again to start it over, or pick another game.';"));
});

test('the card table, the hand, Trivia and the phone pad count their rooms', () => {
  const screen = read('cards/src/screen.js'), hand = read('cards/src/hand.js'), host = read('trivia/src/host.js'), phone = read('trivia/src/phone.js'), pad = read('play/src/phonepad.js');
  assert.match(screen, /if \(note\) count\('error', \{ q: note \}\); else count\('start'\);/);
  assert.match(hand, /const SHUT = \{ 4404: 'no room with that code', 4409: 'room full', 4423: 'room locked' \};\n      if \(SHUT\[e\.code\]\) count\('error'/);
  for (const s of [hand, phone, pad]) assert.ok(!/4410: |4403: /.test(s.slice(s.indexOf('const SHUT'), s.indexOf('const SHUT') + 200)), 'a closed screen is not a problem');
  assert.match(screen, /if \(s\.phase === 'over' && lastPhase !== 'over'\) count\('finish'/);
  assert.match(screen, /if \(now === 'on' && !counted\.open\) \{ counted\.open = true; count\('open'\); \}/);
  assert.match(hand, /joinedOnce = true; count\('join'\);/);
  assert.match(host, /function firstStep\(\) \{\n[^\n]*\n    count\('start', \{ q: String\(game\.opts\.format/);
  assert.match(host, /count\('finish', \{ n: room\.players\.size \}\);/);
  assert.match(host, /count\('error', \{ q: 'room ' \+ how \}\);/);
  assert.match(phone, /joinedOnce = true; count\('join'\);/);
  assert.match(pad, /joinedOnce = true; tally\('join'\);/);
  assert.match(pad, /if \(SHUT\[e\.code\]\) tally\('error'/);
});

// ---- HQ and the doctor ------------------------------------------------------------------------------------------------------
test('HQ reads the new counts with sampled weights, and each report asks for its own type only', () => {
  const { REPORTS } = require(path.join(REPO, 'scripts', 'lib', 'cfa.js'));
  for (const k of ['games', 'gamefails', 'gamedaily', 'rooms', 'roomerrors', 'pageerrors']) {
    const q = REPORTS[k](7);
    assert.match(q, /SUM\(_sample_interval\) AS n/, k);
    assert.match(q, /blob1 = '(game|room|perr)'/, k);
  }
  assert.match(REPORTS.games(7), /SUM\(_sample_interval \* double2\) AS dur/);
});

test('each game is added up and put worst first; the doctor light goes yellow only when a game failed for everyone who tried', () => {
  const pc = require(path.join(REPO, 'scripts', 'lib', 'playcounts.js'));
  const rows = [
    { game: 'doom', stage: 'open', n: 10 }, { game: 'doom', stage: 'start', n: 8 }, { game: 'doom', stage: 'arrived', n: 6, dur: 30000 }, { game: 'doom', stage: 'fail', n: 2 },
    { game: 'myst', stage: 'start', n: 3 }, { game: 'myst', stage: 'fail', n: 3 },
    { game: 'tetris', stage: 'start', n: 20 }, { game: 'tetris', stage: 'arrived', n: 20, dur: 40000 }, { game: 'tetris', stage: 'minute', n: 300 },
  ];
  const g = pc.games(rows, [{ game: 'myst', why: 'The game did not arrive from the Internet Archive in time.', n: 3 }]);
  assert.deepEqual(g.map((o) => o.game), ['myst', 'doom', 'tetris']);
  assert.equal(g[0].allFailed, true);
  assert.equal(g[0].reasons[0].n, 3);
  assert.equal(g[1].failShare, 25);
  assert.equal(g[1].waitS, 5);
  assert.equal(g[2].waitS, 2);
  const L = pc.light(rows);
  assert.equal(L.level, 'yellow');
  assert.match(L.msg, /^1 game failed for everyone who tried in the last day: myst \(3\)$/);
  const ok = pc.light(rows.filter((r) => r.game !== 'myst'));
  assert.equal(ok.level, 'green');
  assert.equal(ok.msg, '26 of 28 game starts reached the picture in the last day');
  assert.equal(pc.light([]).msg, 'no game started in the last day');
  const rooms = pc.rooms([{ page: 'cards', game: 'hearts', stage: 'open', n: 2 }, { page: 'hand', game: 'cards', stage: 'error', n: 1 }]);
  assert.equal(rooms[0].where, 'Card games (phone)');
  assert.equal(rooms[1].open, 2);
});

test('HQ has a PLAY > Use page drawn from /api/playuse, and the doctor has its play:games light', () => {
  const hq = read('scripts/hq/index.html'), server = read('scripts/hq.js'), doctor = read('scripts/doctor.js');
  assert.match(hq, /\{k:'play',n:'PLAY',tabs:\[\['play-use','Use'\],\['play-more','Games to add'\]\]\}/);
  assert.match(hq, /'play-use':playUse,/);
  assert.match(hq, /async function playUse\(m\)\{const d=await api\('\/api\/playuse\?days='\+DAYS\)/);
  assert.match(server, /if \(p === '\/api\/playuse'\)/);
  assert.match(doctor, /add\('play:games', L\.level, L\.msg, L\.fix\)/);
});
