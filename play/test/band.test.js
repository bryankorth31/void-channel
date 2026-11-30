// One band (Bryan, 29 Nov 2026: "once a group is connected. They need to be able to switch games and stay connected", "One band",
// "Yes, build it"): the relay moves a room between kinds, the tab carries the code and key, and PLAY's screen asks for its
// room back when its line drops. Run: node --test "play/test/*.test.js"
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const R = require('../rooms/room.js'), B = require('../src/band.js');
const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8').replace(/\r\n/g, '\n');
const KEY = 'k'.repeat(32), T = (c) => c.repeat(20);

function made(kind) {
  const clock = { t: 1e6 }, got = new Map(), shut = new Map();
  const room = R.createRoom({ code: 'KX7P', kind, key: KEY, now: () => clock.t, send: (s, t) => { if (!got.has(s)) got.set(s, []); got.get(s).push(JSON.parse(t)); }, close: (s, c) => { if (!shut.has(s)) shut.set(s, c); } });
  return { room, clock, got: (s) => got.get(s) || [], shut };
}

test('the relay: a room moves between the kinds of the band, every phone is told, and each takes its own seat again', () => {
  assert.deepEqual(R.BAND, ['pad', 'trivia', 'cards']);
  for (const from of R.BAND) for (const to of R.BAND.filter((k) => k !== from)) {
    const h = made(from), say = from + ' to ' + to;
    h.room.addHost('s1'); h.room.addPhone('a', T('a')); h.room.addPhone('b', T('b')); h.room.drop('s1');
    assert.ok(h.room.reclaim('s2', KEY, to, 1), say);
    assert.equal(h.room.kind, to); assert.equal(h.got('s2')[0].kind, to); assert.equal(h.got('s2')[0].code, 'KX7P');
    for (const p of ['a', 'b']) { assert.deepEqual(h.got(p).at(-1), { type: 'moved', kind: to }, say); assert.ok(!h.got(p).some((m) => m.type === 'host-back')); }
    assert.ok(!h.got('s2').some((m) => m.type === 'join'), 'a phone still on the old page is not announced to the new one');
    h.room.drop('a'); h.room.drop('b'); h.room.addPhone('b2', T('b')); h.room.addPhone('a2', T('a'));
    assert.deepEqual(h.got('a2')[0], { type: 'hello', seat: 1, kind: to }); assert.deepEqual(h.got('b2')[0], { type: 'hello', seat: 2, kind: to });
    assert.deepEqual(h.got('s2').filter((m) => m.type === 'join').map((m) => m.from), [2, 1]);
  }
});

test('the relay: the same kind is a plain take-back; a wrong key, or a kind outside the band, moves nothing', () => {
  const h = made('pad'); h.room.addHost('s1'); h.room.addPhone('a', T('a')); h.room.drop('s1');
  assert.equal(h.room.reclaim('x', 'y'.repeat(32), 'trivia', 9), false); assert.equal(h.room.kind, 'pad'); assert.deepEqual(h.got('a').at(-1), { type: 'host-away' });
  assert.ok(h.room.reclaim('s2', KEY, 'pad', 1)); assert.deepEqual(h.got('a').at(-1), { type: 'host-back' });
  for (const kind of R.KINDS) for (const as of R.KINDS) {
    if (!R.LIMITS[kind].screenHoldMs || (R.BAND.includes(kind) && R.BAND.includes(as))) continue;
    const o = made(kind); o.room.addHost('s1'); o.room.drop('s1'); assert.ok(o.room.reclaim('s2', KEY, as, 1)); assert.equal(o.room.kind, kind, kind + ' stays, asked for ' + as);
  }
  const p = made('trivia'); p.room.addHost('s1'); p.room.drop('s1'); p.room.reclaim('s2', KEY, undefined, 1); assert.equal(p.room.kind, 'trivia', 'a page that names no kind moves nothing');
  const u = made('trivia'); u.room.addHost('s1'); u.room.drop('s1'); assert.ok(u.room.reclaim('s2', KEY, 'pad')); assert.equal(u.room.kind, 'trivia', 'a try without a number moves nothing');
});

test('the relay: a locked room stays locked through a move, its own phones come back and a stranger does not; the new kind\'s limits hold', () => {
  const h = made('trivia'); h.room.addHost('s1'); h.room.addPhone('a', T('a')); h.room.message('s1', JSON.stringify({ relay: 'lock', on: true })); h.room.drop('s1');
  h.room.reclaim('s2', KEY, 'pad', 1); assert.ok(h.got('s2').some((m) => m.type === 'locked' && m.on));
  h.room.drop('a'); assert.equal(h.room.addPhone('a2', T('a')), 1); assert.equal(h.room.addPhone('x', T('x')), null); assert.equal(h.shut.get('x'), R.CLOSE.locked);
  const n = made('trivia'); n.room.addHost('s1'); for (let i = 0; i < 20; i++) n.room.addPhone('p' + i, 'tokentokentoken' + String.fromCharCode(97 + i)); n.room.drop('s1'); n.room.reclaim('s2', KEY, 'pad', 1);
  for (let i = 0; i < 20; i++) n.room.drop('p' + i);
  assert.equal([...Array(20).keys()].filter((i) => n.room.addPhone('q' + i, 'tokentokentoken' + String.fromCharCode(97 + i)) !== null).length, R.LIMITS.pad.phones);
  // The note of a moved room is the moved room's.
  n.room.drop('s2'); assert.equal(n.room.note().kind, 'pad');
});

test('the relay: the screen asks whether its line is alive and is answered; asking is not use of the room', () => {
  const h = made('pad'); h.room.addHost('s1'); h.room.addPhone('a', T('a'));
  for (let i = 0; i < 40; i++) { h.clock.t += 60 * 1000; h.room.message('s1', JSON.stringify({ relay: 'ping' })); if (i < 29) assert.equal(h.room.tick(), null); }
  assert.deepEqual(h.got('s1').at(-1), { type: 'pong' }); assert.equal(h.room.tick(), 'ended', 'an idle room still ends');
  const p = made('pad'); p.room.addHost('s1'); p.room.addPhone('a', T('a')); p.room.message('a', JSON.stringify({ relay: 'ping' })); assert.ok(![...p.got('a'), ...p.got('s1')].some((m) => m.type === 'pong'), 'a phone has no such question');
});

test('the Worker and the local server hand the page\'s own kind to the room', () => {
  assert.ok(read('rooms', 'worker', 'worker.js').includes("room.reclaim(server, url.searchParams.get('key'), url.searchParams.get('kind') || undefined, Number(url.searchParams.get('n')) || 0)"));
  assert.ok(read('rooms', 'local.js').includes("back.reclaim(conn, u.searchParams.get('key'), kind, Number(u.searchParams.get('n')) || 0)"));
  assert.ok(fs.readFileSync(path.join(ROOT, '..', 'functions', 'api', 'room', '[[path]].js'), 'utf8').includes("'https://room/open?code=' + back + '&kind=' + kind + '&key=' + key + (/^[1-9][0-9]{0,8}$/.test(n) ? '&n=' + n : '')"), 'the door passes both on, and only a plain number');
});

// ---- the shared block ----
function tab(store, f) {
  const was = global.sessionStorage;
  global.sessionStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  try { return f(); } finally { if (was === undefined) delete global.sessionStorage; else global.sessionStorage = was; }
}
test('the band in the tab: code and key and nothing else, under the name PLAY has always used; a spoiled one is none', () => {
  assert.deepEqual(Object.keys(B.PAGES), R.BAND, 'the same rooms as the relay');
  const join = read('join.html'); for (const k of R.BAND) assert.ok(join.includes(k + ": '" + B.PAGES[k] + "'"), k + ': the same page /join opens');
  assert.equal(B.KEY, 'voidtv-play-room', 'never renamed: a tab open across the push keeps its phones');
  const store = {};
  tab(store, () => {
    B.keep({ code: 'KX7P', key: KEY, extra: 1 }); assert.deepEqual(JSON.parse(store[B.KEY]), { code: 'KX7P', key: KEY }); assert.deepEqual(B.kept(), { code: 'KX7P', key: KEY });
    for (const bad of ['', '{', 'null', '{"code":"KX7","key":"x"}', '{"code":"KX7P"}', '{"code":"KX7P","key":5}']) { store[B.KEY] = bad; assert.equal(B.kept(), null, bad); }
    B.keep({ code: 'KX7P', key: KEY }); B.keep(null); assert.ok(!(B.KEY in store));
  });
  assert.equal(B.next('trivia', 'pad', 'KX7P'), '/trivia/phone?r=KX7P'); assert.equal(B.next('pad', 'trivia', 'KX7P'), '/play/pad.html?r=KX7P'); assert.equal(B.next('cards', 'pad', 'KX7P'), '/cards/hand?r=KX7P');
  for (const [k, h, c] of [['pad', 'pad', 'KX7P'], ['lesson', 'pad', 'KX7P'], ['talk', 'pad', 'KX7P'], ['remote', 'pad', 'KX7P'], ['pad', 'talk', 'KX7P'], ['trivia', 'pad', 'K7'], ['trivia', 'pad', '//x.'], ['constructor', 'pad', 'KX7P'], [undefined, 'pad', 'KX7P']]) assert.equal(B.next(k, h, c), null, [k, h, c].join());
});

test('PLAY\'s pages load the band before what uses it, and the pad goes with the screen', () => {
  for (const f of ['index.html', 'game.html']) assert.ok(read(f).includes('<script src="src/band.js"></script>\n<script src="src/phones.js"></script>'), f);
  assert.ok(read('pad.html').includes('<script src="src/band.js"></script>'));
  const pad = read('src', 'phonepad.js');
  assert.ok(pad.includes("(m.type === 'moved' || m.type === 'hello') && Band ? Band.next(m.kind, 'pad', code) : null"), 'told at once, or on joining again');
  assert.ok(pad.includes("if (go) { ended = true; letGo();"), 'nothing stays held, and the old page stops asking');
  assert.ok(!/opening the game/.test(pad), 'it says only what it knows (the walk, 29 Nov 2026)');
});

// ---- PLAY's screen and its line ----
const PH = require('../src/phones.js');
// The screen's timers run on a clock the test moves by hand. They used to race real waits of a few milliseconds, and lost whenever the
// PC was busy (the Trivia Night owner, 29 Nov 2026): a slow machine is no answer about the code. After each millisecond everything
// that is ready to run is run, however long that really takes.
const REAL = { set: global.setTimeout, clear: global.clearTimeout };
const hand = { t: 0, n: 0, due: new Map() };
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };
async function sleep(ms) {
  await settle();
  for (const end = hand.t + ms; hand.t < end;) {
    hand.t++;
    for (;;) { const next = [...hand.due].filter(([, d]) => d.at <= hand.t).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]; if (!next) break; hand.due.delete(next[0]); next[1].f(); await settle(); }
  }
}
// A promise that needs the clock to move before it is kept.
async function soon(p) { let done = false; const mark = () => { done = true; }; p.then(mark, mark); for (let i = 0; i < 2000 && !done; i++) await sleep(1); assert.ok(done, 'nothing came of it in two seconds of the hand clock'); return p; }
async function screen(opts, f) {
  const was = { ws: global.WebSocket, loc: global.location, ss: global.sessionStorage }, store = {}, socks = [], lost = [];
  let t = 0, answer = (s) => s.room();
  hand.due.clear(); global.setTimeout = (f, ms) => { hand.due.set(++hand.n, { f, at: hand.t + Math.max(1, ms || 0) }); return hand.n; }; global.clearTimeout = (n) => { hand.due.delete(n); };
  global.sessionStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };
  global.location = { protocol: 'https:', host: 'voidtv.net' };
  global.WebSocket = class { constructor(u) { this.url = u; this.readyState = 1; this.sent = []; socks.push(this); setImmediate(() => answer(this)); }
    send(x) { this.sent.push(JSON.parse(x)); } close() { this.readyState = 3; this.closed = true; }
    say(m) { if (this.onmessage) this.onmessage({ data: JSON.stringify(m) }); } room(kind) { this.say({ type: 'room', code: 'KX7P', kind: kind || 'pad', join: 'j', key: KEY, back: /key=/.test(this.url) }); }
    end(code) { this.readyState = 3; if (this.onclose) this.onclose({ code }); } };
  const p = PH.create(Object.assign({ now: () => t, againMs: 2, reclaimMs: 1, answerMs: 6, reasonMs: 12, lookup: async () => true, lost: (how) => lost.push(how) }, opts));
  try { await f({ p, socks, lost, store, last: () => socks.at(-1), answer: (g) => { answer = g; }, pass: (ms) => { t += ms; } }); } finally { p.close(); global.setTimeout = REAL.set; global.clearTimeout = REAL.clear; hand.due.clear(); global.WebSocket = was.ws; global.location = was.loc; global.sessionStorage = was.ss; }
}
test('a dropped line: the screen asks for the same room until it has it, and its phones are back', async () => {
  await screen({}, async (w) => {
    await w.p.open(); w.last().say({ type: 'join', from: 1 }); assert.equal(w.p.list().length, 1);
    let n = 0; w.answer((s) => (++n < 4 ? s.end(n < 3 ? 1006 : 4404) : s.room()));
    w.last().end(1006); assert.equal(w.p.list().length, 0); assert.equal(w.p.room, null);
    await sleep(60); assert.equal(n, 4); assert.equal(w.p.room.code, 'KX7P'); assert.ok(w.last().url.includes('code=KX7P&key=' + KEY));
    w.last().say({ type: 'join', from: 1, back: true }); assert.equal(w.p.list().length, 1); assert.deepEqual(w.lost, []);
  });
});
test('a network that is out says nothing about the room: the key is kept past any time, and only the relay\'s own "no room" ends it', async () => {
  let is = null;
  await screen({ lookup: async () => { if (is === null) throw new Error('offline'); return is; } }, async (w) => {
    await w.p.open(); w.answer((s) => s.end(1006)); w.last().end(1006); w.pass(60 * 60 * 1000); await sleep(40);
    assert.ok(w.store[B.KEY], 'an hour offline'); assert.deepEqual(w.lost, []);
    is = false; await sleep(40); assert.deepEqual(w.lost, ['ended']); assert.ok(!w.store[B.KEY]);
    const n = w.socks.length; await sleep(20); assert.equal(w.socks.length, n, 'and it stops asking');
  });
  // The room still stands, held by a line the relay thinks is alive, and stays refused: past the wait it is given up.
  await screen({ againFor: 100 }, async (w) => { await w.p.open(); w.answer((s) => s.end(4404)); w.last().end(1006); await sleep(30); assert.deepEqual(w.lost, []); w.pass(1000); await sleep(30); assert.deepEqual(w.lost, ['ended']); });
});
test('taken by another page (4411) or ended (4408): the key is forgotten and the screen never asks again', async () => {
  for (const [code, how] of [[4411, 'taken'], [4408, 'ended']]) await screen({}, async (w) => {
    await w.p.open(); w.last().end(code); await sleep(25); assert.deepEqual(w.lost, [how]); assert.equal(w.socks.length, 1); assert.ok(!w.store[B.KEY]); w.p.sense(); await sleep(15); assert.equal(w.socks.length, 1);
  });
});
test('a relay that does not know the band gives another kind\'s room back unchanged: it is ended, and this page has none', async () => {
  await screen({}, async (w) => {
    w.store[B.KEY] = JSON.stringify({ code: 'KX7P', key: KEY }); let n = 0; w.answer((s) => s.room(++n === 1 ? 'trivia' : 'pad'));
    const first = w.p.open(true); await sleep(30); assert.deepEqual(w.socks[0].sent, [], 'left waiting, not ended'); assert.ok(w.socks[0].closed);
    await soon(first); assert.ok(!w.socks[0].onmessage);
  });
});
test('a line that died without a word: asked on return, dropped when not answered, and the room taken back; an older relay is never judged', async () => {
  await screen({}, async (w) => {
    await w.p.open(); const late = w.socks[0].onclose; assert.deepEqual(w.last().sent, [{ relay: 'ping' }], 'asked as it opens'); w.p.sense(); assert.equal(w.last().sent.length, 2); await sleep(25); assert.equal(w.socks.length, 1, 'never answered before: an older relay');
    w.p.sense(); w.last().say({ type: 'pong' }); await sleep(25); assert.equal(w.socks.length, 1, 'answered: alive');
    w.p.sense(); await sleep(40); assert.equal(w.socks.length, 2, 'silent: a new line'); assert.deepEqual(w.last().sent, [{ relay: 'ping' }], 'and the new line is asked too');
    w.p.sense(); await sleep(25); assert.equal(w.socks.length, 2, 'the new line has not answered yet: it may be another relay'); assert.ok(w.socks[0].closed); assert.equal(w.p.room.code, 'KX7P');
    assert.equal(w.socks[0].onclose, null); assert.equal(w.socks[0].onmessage, null);
    late({ code: 4408 }); assert.ok(w.p.room && w.store[B.KEY], 'even called, it changes nothing'); w.socks[0].end(1006); await sleep(15); assert.equal(w.socks.length, 2, 'the dead line\'s own close, late, changes nothing');
    w.last().readyState = 2; w.p.sense(); await sleep(3); assert.equal(w.socks.length, 2, 'a line stuck closing is given its time'); await sleep(15); assert.equal(w.socks.length, 3, 'and is then a dropped one');
  });
  await screen({}, async (w) => { await w.p.open(); w.last().say({ type: 'pong' }); w.p.sense(); await sleep(40); assert.equal(w.socks.length, 2, 'the first silence ever is caught (found on the real pages, 29 Nov 2026)'); });
  await screen({ answerMs: 5000 }, async (w) => { await w.p.open(); w.last().readyState = 2; w.p.sense(); await sleep(15); assert.equal(w.socks.length, 2, 'on any relay'); });
});
test('leaving the page: the room is left waiting with its key, nothing asks for it, and ending it on purpose says so', async () => {
  await screen({}, async (w) => { await w.p.open(); w.p.close(); assert.equal(w.p.room, null); assert.ok(w.socks[0].closed); assert.ok(w.store[B.KEY]); assert.equal(w.socks[0].onclose, null); assert.equal(w.socks[0].onmessage, null); w.socks[0].end(1000); w.p.sense(); await sleep(20); assert.equal(w.socks.length, 1); assert.deepEqual(w.lost, []); });
  await screen({}, async (w) => { await w.p.open(); w.p.end(); assert.deepEqual(w.socks[0].sent, [{ relay: 'ping' }, { relay: 'end' }]); assert.ok(!w.store[B.KEY]); });
});
test('the panels never leave up a code that leads nowhere', () => {
  for (const [f, fn] of [['shelf-phones.js', 'lost'], ['play.js', 'phonesLost']]) { const s = read('src', f); assert.ok(s.includes('function ' + fn + '(how) {\n    $(\'phones-code\').textContent = \'\'; $(\'phones-qr\').innerHTML = \'\';'), f); }
});

// The Trivia Night owner, 29 Nov 2026, on the uncommitted half: a take-back that was given up and lands late moved the whole group.
test('a late try is turned away whoever sent it: the group, the screen and the room stay where they are', () => {
  const h = made('trivia'); h.room.addHost('s1'); h.room.addPhone('a', T('a')); h.room.drop('s1');
  assert.ok(h.room.reclaim('play', KEY, 'pad', 2)); const told = h.got('a').length;
  for (const n of [1, 2, 0, -3, 1.5, NaN, undefined, '9']) { const s = 'late' + n; assert.equal(h.room.reclaim(s, KEY, 'trivia', n), false, String(n)); assert.equal(h.shut.get(s), R.CLOSE.noRoom); }
  assert.equal(h.room.kind, 'pad'); assert.ok(!h.shut.has('play'), 'the screen keeps its line'); assert.equal(h.got('a').length, told, 'no phone is told a thing');
  // Nor while the room waits for its screen; the next true try is taken.
  h.room.drop('play'); assert.equal(h.room.reclaim('late', KEY, 'trivia', 2), false); assert.equal(h.room.kind, 'pad');
  assert.ok(h.room.reclaim('next', KEY, 'trivia', 3)); assert.equal(h.room.kind, 'trivia');
  // The number outlives the relay forgetting the room.
  h.room.drop('next'); const note = h.room.note(); assert.equal(note.tried, 3);
  const r = R.createRoom({ code: 'KX7P', kind: note.kind, key: KEY, saved: note, now: () => h.clock.t, send() {}, close() {} });
  assert.equal(r.reclaim('late', KEY, 'pad', 3), false); assert.ok(r.reclaim('true', KEY, 'pad', 4)); assert.equal(r.kind, 'pad');
  // A page from before the numbers still takes back a waiting room of its own kind.
  const o = made('cards'); o.room.addHost('s1'); o.room.drop('s1'); assert.ok(o.room.reclaim('s2', KEY, 'cards', 0)); o.room.drop('s2'); assert.ok(o.room.reclaim('s3', KEY, 'cards'));
  for (const kind of R.REPLACES) { const z = made(kind); z.room.addHost('s1'); assert.equal(z.room.reclaim('late', KEY, kind), false); assert.ok(!z.shut.has('s1'), 'its own late try cannot close its own good line'); assert.ok(z.room.reclaim('s2', KEY, kind, 1)); assert.equal(z.shut.get('s1'), R.CLOSE.replaced); }
});
test('the tab counts its tries: each is above the last, on the next page too, and another room starts its own count', () => {
  const store = {};
  tab(store, () => {
    const n = (q) => Number(/&n=(\d+)/.exec(q)[1]);
    B.keep({ code: 'KX7P', key: KEY }); const a = n(B.ask(B.kept())), b = n(B.ask(B.kept())); assert.ok(a >= 1 && b === a + 1);
    assert.ok(B.ask(B.kept()).startsWith('&code=KX7P&key=' + KEY + '&n=')); assert.deepEqual(B.kept(), { code: 'KX7P', key: KEY });
    B.keep({ code: 'KX7P', key: KEY }); assert.equal(JSON.parse(store[B.KEY]).n, b + 1, 'keeping the same room again loses no count');
    // The next page is another copy of the script: it counts on from what the tab holds.
    delete require.cache[require.resolve('../src/band.js')]; const B2 = require('../src/band.js'); assert.equal(n(B2.ask(B2.kept())), b + 2);
    B2.keep({ code: 'KX7Q', key: KEY }); assert.ok(!('n' in JSON.parse(store[B.KEY])));
    const k = { code: 'KX7Q', key: KEY }; global.sessionStorage.setItem = () => { throw new Error('full'); };   // a browser that keeps nothing still counts on this page
    assert.ok(n(B2.ask(k)) < n(B2.ask(k)));
    assert.equal(B2.ask(null), ''); assert.equal(B2.ask({ code: 'x' }), '');
  });
  assert.ok(read('src', 'phones.js').includes('const q = k ? Band.ask(k) : \'\';'), 'PLAY asks with it');
});

// The PLAY auditor's two finds on 5ed7647a3 (29 Nov 2026; Bryan: "Yes, fix both").
test('the button pressed while the line is down waits for the room being got back; the panel hears of it when it is there', async () => {
  const shown = [];
  await screen({ room: (r) => shown.push(r.code) }, async (w) => {
    await w.p.open(); assert.deepEqual(shown, ['KX7P']); let n = 0, up = false; w.answer((s) => { n++; if (up) s.room(); else s.end(1006); });
    w.last().end(1006); await sleep(8); assert.ok(w.p.retrying);
    let got = null, err = null; const a = w.p.open().then((r) => { got = r; }, (e) => { err = e; }), b = w.p.open(); await sleep(15);
    assert.deepEqual([got, err], [null, null], 'no error, it waits'); assert.equal(await w.p.open(true), null, 'a page that only resumes is not held up');
    up = true; await soon(a); assert.equal(got.code, 'KX7P'); assert.equal((await soon(b)).code, 'KX7P'); assert.ok(!w.p.retrying); assert.deepEqual(shown, ['KX7P', 'KX7P']);
    const before = w.socks.length; await w.p.open(); assert.equal(w.socks.length, before, 'and there is one line, not two');
    assert.ok(w.socks.slice(1).every((s) => s.url.includes('&key=')), 'nothing opened another room meanwhile');
  });
  // It is gone for good: whoever waited gets a new room.
  let is = null;
  await screen({ lookup: async () => { if (is === null) throw new Error('offline'); return is; } }, async (w) => {
    await w.p.open(); w.answer((s) => (/key=/.test(s.url) ? s.end(1006) : s.room())); w.last().end(1006); await sleep(8);
    const a = w.p.open(); is = false; assert.equal((await soon(a)).code, 'KX7P'); assert.deepEqual(w.lost, ['ended']); assert.ok(!w.last().url.includes('key=')); assert.ok(!w.p.retrying);
  });
  // Leaving the page while it waits: nothing is asked for again, and coming back asks afresh.
  await screen({}, async (w) => { await w.p.open(); w.answer((s) => s.end(1006)); w.last().end(1006); await sleep(8); w.p.close(); const n = w.socks.length; await sleep(20); assert.equal(w.socks.length, n); assert.ok(!w.p.retrying); w.answer((s) => s.room()); assert.equal((await soon(w.p.open(true))).code, 'KX7P'); });
  // Asked while it is being asked for: no second asking beside the first.
  await screen({ againMs: 40 }, async (w) => { await w.p.open(); w.answer((s) => s.end(1006)); w.last().end(1006); await sleep(8); const n = w.socks.length; for (let i = 0; i < 5; i++) w.p.sense(); await sleep(8); assert.equal(w.socks.length, n); });
});
test('the beat asks only a relay that has answered, and an idle room ends on either', async () => {
  await screen({}, async (w) => {
    await w.p.open(); assert.equal(w.last().sent.length, 1); for (let i = 0; i < 9; i++) w.p.beat(); assert.equal(w.last().sent.length, 1, 'an older relay would count each as use');
    w.last().say({ type: 'pong' }); w.p.beat(); assert.equal(w.last().sent.length, 2);
    w.last().say({ type: 'pong' }); w.p.close(); w.p.beat(); assert.equal(w.socks.length, 1);
  });
  const js = read('src', 'phones.js'); assert.ok(js.includes('setInterval(beat, EVERY_MS);')); assert.equal(js.split('setInterval(').length - 1, 1, 'nothing else asks on a beat');
});
test('both panels draw the code whenever the page gets the room, and say so while it is being got back', () => {
  const sp = read('src', 'shelf-phones.js'), pj = read('src', 'play.js');
  assert.ok(sp.includes('change: list, lost, room: shown })') && sp.includes("if (phones && phones.retrying) $('phones-err').textContent = 'Getting the room back. One moment.';"));
  assert.ok(pj.includes('phones.open().then(phonesShown).catch') && pj.includes("if (phones.retrying) toast('Getting the room back. One moment');"));
});

// A page that wakes can see its line closed before it is told why (the Trivia Night owner, 30 Nov 2026), by the question it asks on
// waking or by the answer timer it went to sleep with (the Card games chat). Either way it let itself back into a room another page
// had taken: 4411 is the band's one brake. Bryan, 30 Nov 2026: "Yes, fix both".
for (const state of [2, 3]) for (const door of ['asked on waking', 'the answer timer']) test('a closed line is given time to say why (' + state + ', ' + door + ')', async () => {
  const wake = async (w) => { await w.p.open(); w.last().say({ type: 'pong' }); const s = w.last(); if (door === 'the answer timer') { w.p.sense(); s.readyState = state; await sleep(8); } else { s.readyState = state; w.p.sense(); await sleep(2); } return s; };
  for (const [code, how] of [[4411, 'taken'], [4408, 'ended']]) await screen({}, async (w) => {
    const s = await wake(w); assert.equal(w.socks.length, 1, 'nothing is asked yet'); assert.ok(s.onclose, 'it is still listening');
    s.end(code); await sleep(60); assert.deepEqual(w.lost, [how]); assert.equal(w.socks.length, 1, 'and never asks'); assert.ok(!w.store[B.KEY]); assert.equal(w.p.room, null);
  });
  await screen({}, async (w) => { const s = await wake(w); s.end(1006); await sleep(1); assert.equal(w.socks.length, 2, 'a plain drop is asked for at once'); await sleep(60); assert.equal(w.socks.length, 2, 'once'); assert.equal(w.p.room.code, 'KX7P'); assert.deepEqual(w.lost, []); });
  // No reason ever comes: it is a dropped line, when the time is up, however often it is asked about meanwhile.
  await screen({ reasonMs: 40 }, async (w) => {
    const s = await wake(w); for (let i = 0; i < 3; i++) { await sleep(9); w.p.sense(); w.p.beat(); }
    assert.equal(w.socks.length, 1); await sleep(14); assert.equal(w.socks.length, 2, 'asking again does not lengthen it');
    assert.equal(s.onclose, null); s.end(4411); await sleep(20); assert.deepEqual(w.lost, []); assert.equal(w.p.room.code, 'KX7P');
  });
  // The button pressed meanwhile waits: it is never given the code of a closed line.
  await screen({}, async (w) => { const s = await wake(w); let got = null; const a = w.p.open().then((r) => { got = r; return r; }); await sleep(2); assert.equal(got, null); assert.equal(await w.p.open(true), null); s.end(1006); await soon(a); assert.equal(got.code, 'KX7P'); assert.ok(w.last().url.includes('key=')); });
  await screen({}, async (w) => { const s = await wake(w), a = w.p.open(); s.end(4411); await soon(a); assert.deepEqual(w.lost, ['taken']); assert.equal(w.socks.length, 2); assert.ok(!w.last().url.includes('key='), 'a room of its own, not the taken one'); });
  // Leaving the page in that time: nothing is asked for afterwards.
  await screen({}, async (w) => { await wake(w); w.p.close(); await sleep(60); assert.equal(w.socks.length, 1); assert.deepEqual(w.lost, []); assert.ok(w.store[B.KEY]); });
});
// Woken and pressed at once, before the page has asked anything: the button itself finds the line closed.
test('the button pressed on a closed line nobody has asked about waits for its reason too', async () => {
  await screen({}, async (w) => { await w.p.open(); w.last().readyState = 3; const a = w.p.open(); await sleep(1); assert.equal(w.socks.length, 1); w.last().end(4411); await soon(a); assert.deepEqual(w.lost, ['taken']); assert.ok(!w.last().url.includes('key=')); });
  await screen({}, async (w) => { await w.p.open(); w.last().readyState = 3; const r = await soon(w.p.open()); assert.equal(r.code, 'KX7P'); assert.ok(w.last().url.includes('key='), 'no reason came: its own room again'); });
});
test('an open line that does not answer is still let go at once, and a new line has its own full time', async () => {
  await screen({ reasonMs: 500 }, async (w) => { await w.p.open(); w.last().say({ type: 'pong' }); w.p.sense(); await sleep(8); assert.equal(w.socks.length, 2); });
  await screen({ reasonMs: 30 }, async (w) => { await w.p.open(); const s = w.last(); s.readyState = 3; w.p.sense(); await sleep(5); s.end(1006); await sleep(10); const n = w.last(); n.readyState = 3; w.p.sense(); await sleep(22); assert.equal(w.socks.length, 2); await sleep(12); assert.equal(w.socks.length, 3); });
  // Left and come straight back: the time the old line was given is not the new line's.
  await screen({ reasonMs: 40 }, async (w) => { await w.p.open(); w.last().readyState = 3; w.p.sense(); await sleep(5); w.p.close(); await soon(w.p.open(true)); await sleep(10); w.last().readyState = 3; w.p.sense(); await sleep(32); assert.equal(w.socks.length, 2); await sleep(12); assert.equal(w.socks.length, 3); });
  assert.match(read('src', 'phones.js'), /REASON_MS = 3000/);
});
