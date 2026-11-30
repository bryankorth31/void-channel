// One band, Card games' half (Bryan, 29 Nov 2026: "once a group is connected. They need to be able to switch games and stay connected", "One
// band"; his go for this half in the Card games chat: "Yes, build it"). The table's own line (cards/src/screen.js tableLine), its
// dealer, and phones that follow the hand page's own rules run here against the real relay (play/rooms) over real sockets on this PC, with
// one tab's storage and PLAY's and Trivia's way of asking (play/src/band.js). Not covered here: a browser, the Cloudflare Worker, a
// real phone. Run: node --test cards/test/band.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const { createRooms } = require('../../play/rooms/local.js');
const RELAY = require('../../play/rooms/room.js');
const C = require('../src/cards.js');
const D = require('../src/dealer.js');
const H = require('../src/hand.js');
const S = require('../src/screen.js');
const CE = require('../games/crazy-eights.js');
const ROOT = path.join(__dirname, '..', '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8').replace(/\r\n/g, '\n');
const BAND = read('play', 'src', 'band.js'), SCREEN = read('cards', 'src', 'screen.js'), HAND = read('cards', 'src', 'hand.js');
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 400; i++) { if (f()) return; await nap(10); } assert.fail('never: ' + what); };

const tab = () => new Map();
function bandOf(store) {
  const win = { sessionStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } };
  vm.runInNewContext(BAND, { self: win });
  return win.VoidBand;
}
async function relay(run) {
  const rooms = createRooms(), all = [], stops = [];
  const srv = http.createServer((q, r) => rooms.lookup(q, r, q.url.split('/').pop()));
  srv.on('upgrade', (q, s) => rooms.upgrade(q, s));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const host = '127.0.0.1:' + srv.address().port, origin = 'http://' + host;
  const line = (p) => { const w = new WebSocket('ws://' + host + p, { headers: { origin } }); all.push(w); w.got = []; w.codes = []; w.addEventListener('message', (e) => w.got.push(JSON.parse(e.data))); w.addEventListener('close', (e) => w.codes.push(e.code)); return w; };
  const R = { rooms, line, origin, stops, get open() { return [...rooms.rooms.values()].filter((r) => r.open); }, get only() { assert.equal(rooms.rooms.size, 1, 'one room'); return [...rooms.rooms.values()][0]; } };
  try { await run(R); } finally { for (const s of stops) s(); for (const w of all) try { w.close(); } catch (e) { /* fine */ } srv.closeAllConnections(); srv.close(); }
}
// A screen's page in PLAY or Trivia: asks for the tab's room as its own kind, or opens one, and keeps the key in the tab.
async function other(R, store, kind) {
  const band = bandOf(store), k = band.kept();
  for (let i = 0; i < 40; i++) {
    const ws = R.line('/api/room/open?kind=' + kind + (k ? band.ask(k) : ''));
    await until(() => ws.got.length || ws.codes.length, kind + ' hears');
    if (!ws.got.length) { await nap(50); continue; }
    band.keep({ code: ws.got[0].code, key: ws.got[0].key });
    return { ws, band, room: ws.got[0] };
  }
  return assert.fail(kind + ' never got the room');
}
// The card table's page: the real line and the real dealer, with this tab's band.
function table(R, store, o = {}) {
  const T = { states: [], urls: [], room: null, sent: [], band: o.noBand ? null : bandOf(store) };
  const timers = new Set(); let over = false;
  T.d = D.create({ games: { 'crazy-eights': CE }, rand: C.seeded(5), send: (to, msg) => { T.sent.push([to, msg.type]); T.line.send(to, msg); } });
  T.line = S.tableLine({
    socket: (p) => { if (over) throw new Error('over'); T.urls.push(p); return R.line(p); },
    here: (code) => fetch(R.origin + '/api/room/' + code).then((r) => (r.status === 404 ? false : r.ok ? true : null)).catch(() => null),
    schedule: (fn, ms) => { if (over) return 0; const t = setTimeout(() => { timers.delete(t); fn(); }, Math.max(1, ms / (o.fast || 20))); timers.add(t); return t; }, cancel: (t) => { clearTimeout(t); timers.delete(t); },
    now: () => Date.now() * (o.fast || 20), band: T.band,
    room: (m) => { T.room = m; }, message: (m) => T.d.relay(m), state: (s) => T.states.push(s),
  });
  R.stops.push(() => { over = true; for (const t of timers) clearTimeout(t); T.line.handOn(); });
  T.on = () => until(() => T.states[T.states.length - 1] === 'on', 'the table has its room');
  T.names = () => T.d.snapshot().players.filter((p) => p.here).map((p) => p.name).sort();
  return T;
}
// A phone, kept through every page it goes to: one seat token, one player key a room, the hand page's own greeting and its own way on.
function phone(R, code, i, name) {
  const P = { page: 'pad', went: [], frames: [], you: null, hand: null, codes: [] };
  const band = bandOf(tab());
  let ws = null;
  const open = () => {
    P.codes = [];
    ws = R.line('/api/room/' + code + '/join?t=' + ('t' + i).repeat(8));
    const mine = ws;
    ws.addEventListener('message', (e) => {
      if (ws !== mine) return;
      const m = JSON.parse(e.data); P.frames.push(m);
      if (m.type === 'moved' || m.type === 'hello') {
        const go = band.next(m.kind, P.page, code);
        if (go) { P.went.push(go); P.page = m.kind; P.you = P.hand = null; ws = null; mine.close(); setTimeout(open, 20); return; }
      }
      if (P.page === 'cards' && H.greets(m.type)) mine.send(JSON.stringify({ type: 'c-hi', key: ('k' + i).repeat(10), name }));
      if (m.type === 'c-you') P.you = m;
      if (m.type === 'c-hand') P.hand = m.m;
    });
    ws.addEventListener('close', (e) => { if (ws === mine) P.codes.push(e.code); });
  };
  P.cards = () => (P.hand && P.you && typeof P.you.me === 'number' ? P.hand.zones['hand:' + P.you.me].cards.slice() : []);
  P.heard = (type) => P.frames.some((m) => m.type === type);
  P.seat = () => { const h = P.frames.filter((m) => m.type === 'hello').pop(); return h && h.seat; };
  P.drop = () => { const w = ws; ws = null; w.close(); };
  P.back = open;
  open();
  return P;
}
// A group: a room opened in PLAY or Trivia, with phones in it.
async function group(R, store, kind, names) {
  const scr = await other(R, store, kind), phones = [];
  for (let i = 0; i < names.length; i++) { const p = phone(R, scr.room.code, i + 1, names[i]); p.page = kind; await until(() => p.heard('hello'), 'phone in'); phones.push(p); }
  return { scr, phones, code: scr.room.code };
}

// May a card room be taken from a line that still looks open (play/rooms/room.js REPLACES)? The table holds with either answer, so a test that
// turns on it says which one it means, and puts the relay's own back after.
const relayThat = (takes) => async (fn) => {
  const was = RELAY.REPLACES.slice(), set = (l) => RELAY.REPLACES.splice(0, RELAY.REPLACES.length, ...l);
  set(was.filter((k) => k !== 'cards').concat(takes ? ['cards'] : [])); try { await fn(); } finally { set(was); }
};
const takesOver = relayThat(true), refuses = relayThat(false);

// ---------- arriving ----------
for (const kind of ['pad', 'trivia']) {
  test('a group comes from ' + kind + ': the table takes its room, the phones follow to their hands and sit at it, one scan for the night', () => relay(async (R) => {
    const s = tab(), g = await group(R, s, kind, ['Ann', 'Ben']);
    g.scr.ws.close(); await until(() => R.only.waiting, 'let go');
    const t = table(R, s); t.line.open(); await t.on();
    assert.equal(t.room.code, g.code); assert.equal(R.only.kind, 'cards');
    await until(() => t.names().length === 2, 'both at the table');
    assert.deepEqual(t.names(), ['Ann', 'Ben']); for (const p of g.phones) assert.deepEqual(p.went, ['/cards/hand?r=' + g.code]);
    assert.deepEqual(g.phones.map((p) => p.seat()), [1, 2], 'in their own seats');
    assert.equal(t.d.start(), null); await until(() => g.phones.every((p) => p.cards().length), 'dealt');
    assert.equal(new Set(g.phones.flatMap((p) => p.cards())).size, 14, 'seven each, no card twice');
  }));
}

test('the screen says what it is doing while it brings the group, and shows no other code meanwhile', () => relay(async (R) => {
  const s = tab(), g = await group(R, s, 'pad', ['Ann']); g.scr.ws.close(); await until(() => R.only.waiting, 'let go');
  const t = table(R, s); t.line.open();
  assert.deepEqual(t.states, ['coming']); assert.equal(t.urls.length, 1); assert.match(t.urls[0], /^\/api\/room\/open\?kind=cards&code=[2-9A-Z]{4}&key=[^&]+&n=\d+$/);
  await t.on(); assert.deepEqual(t.states, ['coming', 'on']);
}));

test('the old page\'s line is not noticed going yet, and the relay waits for that: the table keeps asking until the group is its own', () => refuses(() => relay(async (R) => {
  const s = tab(), g = await group(R, s, 'cards', ['Ann']);
  const t = table(R, s); t.line.open(); await nap(150);
  assert.equal(t.room, null); assert.equal(R.rooms.rooms.size, 1, 'no second room while the group\'s stands');
  g.scr.ws.close(); await t.on(); assert.equal(t.room.code, g.code);
})));
test('the old page\'s line is not noticed going yet, and the relay gives the room to a numbered try: the group comes at once, and the old line is closed with 4411', () => takesOver(() => relay(async (R) => {
  const s = tab(), g = await group(R, s, 'cards', ['Ann']); const t = table(R, s); t.line.open(); await t.on();
  assert.equal(t.room.code, g.code); assert.deepEqual(t.states, ['coming', 'on']); await until(() => g.scr.ws.codes.length, 'the old line'); assert.equal(g.scr.ws.codes[0], 4411); assert.ok(!g.phones[0].heard('host-gone'));
})));

test('no group in the tab: a room opens as it always did, and from then on it is the group\'s', () => relay(async (R) => {
  const s = tab(), t = table(R, s); t.line.open(); await t.on();
  assert.deepEqual(t.urls, ['/api/room/open?kind=cards']); assert.deepEqual(t.states, ['on']);
  assert.equal(bandOf(s).kept().code, t.room.code); assert.equal(t.line.holds(), true);
}));

test('the group ended while the screen was away: forgotten, and a new room opens by itself', () => relay(async (R) => {
  const s = tab(), g = await group(R, s, 'trivia', ['Ann']); g.scr.ws.send(JSON.stringify({ relay: 'end' })); await until(() => !R.open.length, 'ended');
  const t = table(R, s); t.line.open(); await t.on();
  assert.notEqual(t.room.code, g.code); assert.equal(bandOf(s).kept().code, t.room.code); assert.ok(!t.states.includes('lost'));
  assert.equal(t.urls.length, 2, 'asked for once, told it is gone, and its own opened: nobody waits a minute for a code');
}));

test('the group\'s room stands but is never given: after a minute the table opens its own, and leaves the other alone', () => refuses(() => relay(async (R) => {
  const s = tab(), g = await group(R, s, 'cards', ['Ann']), t = table(R, s, { fast: 400 }); t.line.open();
  await t.on(); assert.notEqual(t.room.code, g.code); assert.equal(g.scr.ws.codes.length, 0); assert.equal(R.open.length, 2);
  assert.equal(bandOf(s).kept().code, t.room.code);
})));

test('a relay that gives the room back as it was: it is left as it is, not ended, and the table opens its own', () => relay(async (R) => {
  const s = tab(), g = await group(R, s, 'pad', ['Ann']); g.scr.ws.close(); await until(() => R.only.waiting, 'waits');
  const real = R.only.reclaim; R.only.reclaim = function (sock, k, as, n) { return real.call(this, sock, k, undefined, n); };
  const t = table(R, s); t.line.open(); await t.on();
  assert.notEqual(t.room.code, g.code); await until(() => R.rooms.rooms.get(g.code).waiting, 'it waits again'); assert.equal(R.rooms.rooms.get(g.code).kind, 'pad');
  assert.ok(!g.phones[0].heard('host-gone'));
}));

test('a browser that keeps nothing for the tab, or a page without the band: a table as before', () => relay(async (R) => {
  const broken = { has: () => false, get: () => null, set() { throw new Error('private'); }, delete() {}, size: 0 };
  for (const t of [table(R, broken), table(R, tab(), { noBand: true })]) {
    t.line.open(); await t.on(); assert.equal(t.line.holds(), false);
    t.line.socket().close(); await until(() => t.states.slice(-1)[0] === 'away' || t.states.length > 2, 'noticed'); await t.on();
    assert.equal(t.urls.length, 2); assert.match(t.urls[1], /&code=[2-9A-Z]{4}&key=/);
  }
}));

// ---------- a hand is never dealt to a wrong phone ----------
test('PRIVACY: while the group comes over nothing is sent, and a phone in a player\'s old seat hears no hand until it says who it is', () => relay(async (R) => {
  const s = tab(), g = await group(R, s, 'trivia', ['Ann', 'Ben']); g.scr.ws.close(); await until(() => R.only.waiting, 'waits');
  const t = table(R, s); t.line.open(); assert.equal(t.d.snapshot().players.length, 0); assert.deepEqual(t.sent, []);
  await t.on(); await until(() => t.names().length === 2, 'both'); t.d.start(); await until(() => g.phones.every((p) => p.cards().length), 'dealt');
  const [ann, ben] = g.phones, annHad = ann.cards().join(), seat = ann.seat();
  ann.drop(); await until(() => t.names().length === 1, 'gone');
  const real = RELAY.LIMITS.holdMs; RELAY.LIMITS.holdMs = 0;
  try {
    ben.drop(); await until(() => !t.names().length, 'both gone'); await nap(5);
    const w = R.line('/api/room/' + g.code + '/join?t=' + 'stranger'.repeat(3)); await until(() => w.got.length, 'a stranger'); await nap(120);
    assert.ok([1, 2].includes(w.got[0].seat), 'it was given a player\'s old seat'); void seat;
    assert.deepEqual(w.got.filter((m) => m.type === 'c-hand'), [], 'and no hand with it');
  } finally { RELAY.LIMITS.holdMs = real; }
  ann.back(); await until(() => t.names().includes('Ann'), 'Ann is back'); await until(() => ann.cards().join() === annHad, 'her own hand, and hers alone');
}));

test('PRIVACY: a table that handed the group on forgets every seat at once, so a late move of its own reaches nobody', () => relay(async (R) => {
  const s = tab(), t = table(R, s); t.line.open(); await t.on();
  const ann = phone(R, t.room.code, 1, 'Ann'), ben = phone(R, t.room.code, 2, 'Ben'); ann.page = ben.page = 'cards';
  await until(() => t.names().length === 2, 'both'); t.d.start(); await until(() => ann.cards().length && ben.cards().length, 'dealt');
  t.line.handOn(); assert.deepEqual(t.names(), [], 'nobody is in any seat');
  const n = ann.frames.length; t.line.send('all', { type: 'c-table' }); t.line.send(1, { type: 'c-hand', m: {} }); await nap(60);
  assert.deepEqual(ann.frames.slice(n).map((m) => m.type).filter((x) => x[0] === 'c'), []);
}));

// ---------- leaving ----------
for (const kind of ['pad', 'trivia']) {
  test('the group goes on from Card games to ' + kind + ': one room, the phones told and in their seats, and back again to new hands', () => relay(async (R) => {
    const s = tab(), t = table(R, s); t.line.open(); await t.on();
    const ann = phone(R, t.room.code, 1, 'Ann'), ben = phone(R, t.room.code, 2, 'Ben'); ann.page = ben.page = 'cards';
    await until(() => t.names().length === 2, 'both'); t.d.start(); await until(() => ann.cards().length, 'dealt'); const was = ann.cards().join();
    t.line.handOn(); await until(() => R.only.waiting, 'it waits'); await until(() => ann.heard('host-away'), 'told'); assert.ok(!ann.heard('host-gone'));
    const p = await other(R, s, kind); assert.equal(p.room.code, t.room.code); assert.equal(R.only.kind, kind);
    const at = kind === 'pad' ? '/play/pad.html?r=' : '/trivia/phone?r=';
    await until(() => ann.went.length && ben.went.length, 'they follow'); assert.deepEqual([ann.went, ben.went], [[at + t.room.code], [at + t.room.code]]);
    await until(() => p.ws.got.filter((m) => m.type === 'join').length === 2, 'both there'); assert.deepEqual(p.ws.got.filter((m) => m.type === 'join').map((m) => m.from).sort(), [1, 2]);
    p.ws.close(); await until(() => R.only.waiting, 'waits again');
    const t2 = table(R, s); t2.line.open(); await t2.on(); await until(() => t2.names().length === 2, 'both at the new table');
    assert.deepEqual(t2.names(), ['Ann', 'Ben']); assert.equal(t2.d.snapshot().phase, 'lobby'); assert.notEqual(t2.d.start(), undefined);
    await until(() => ann.cards().length === 7 && ben.cards().length === 7, 'new hands'); assert.ok(was.length > 0);
  }));
}

test('a Reload: the group is back at the table by itself, in its own seats and with its names, and the hand is gone', () => relay(async (R) => {
  const s = tab(), t = table(R, s); t.line.open(); await t.on();
  const ann = phone(R, t.room.code, 1, 'Ann'), ben = phone(R, t.room.code, 2, 'Ben'); ann.page = ben.page = 'cards';
  await until(() => t.names().length === 2, 'both'); t.d.start(); await until(() => ann.cards().length && ben.cards().length, 'dealt');
  const n = ann.frames.length; t.line.handOn(); await until(() => R.only.waiting, 'it waits');
  const t2 = table(R, s); t2.line.open(); await t2.on(); assert.equal(t2.room.code, t.room.code, 'the same code, no scan');
  await until(() => t2.names().length === 2, 'both back'); assert.deepEqual(t2.names(), ['Ann', 'Ben']); assert.equal(t2.d.snapshot().phase, 'lobby');
  assert.deepEqual([ann.seat(), ben.seat()], [1, 2]); assert.deepEqual(ann.went.concat(ben.went), [], 'they stayed on their page');
  const heard = ann.frames.slice(n).map((m) => m.type); assert.ok(heard.indexOf('host-away') >= 0 && heard.indexOf('host-back') > heard.indexOf('host-away')); assert.ok(!heard.includes('host-gone'));
  assert.equal(heard.filter((x) => x === 'c-hand').length, 0, 'nothing of the old hand comes after'); assert.equal(t2.d.start(), null); await until(() => ann.cards().length === 7 && ben.cards().length === 7, 'a new hand');
}));
test('closed for the night: the phones read that the table stepped away, and when its wait is over that it closed', () => relay(async (R) => {
  const s = tab(), t = table(R, s); t.line.open(); await t.on(); const ann = phone(R, t.room.code, 1, 'Ann'); ann.page = 'cards'; await until(() => t.names().length === 1, 'in');
  const real = RELAY.LIMITS.cards.screenHoldMs; assert.equal(real, 45 * 1000); RELAY.LIMITS.cards.screenHoldMs = 40;
  try { const room = R.only; t.line.handOn(); await until(() => ann.heard('host-away'), 'told it stepped away'); assert.ok(!ann.heard('host-gone')); await nap(60); room.tick(); await until(() => ann.heard('host-gone'), 'told it closed'); }
  finally { RELAY.LIMITS.cards.screenHoldMs = real; }
}));

test('a goodbye, where there is one: every phone hears that the table closed, and the tab keeps no key to it', () => relay(async (R) => {
  const s = tab(), t = table(R, s); t.line.open(); await t.on(); const ann = phone(R, t.room.code, 1, 'Ann'); ann.page = 'cards'; await until(() => t.names().length === 1, 'in');
  t.line.end(); await until(() => ann.heard('host-gone'), 'told'); assert.equal(R.open.length, 0); assert.equal(s.size, 0); assert.ok(!ann.heard('host-away'));
}));

test('the tab now holds another group\'s key: this table\'s goodbye leaves that one alone', () => relay(async (R) => {
  const s = tab(), t = table(R, s); t.line.open(); await t.on(); bandOf(s).keep({ code: 'ZZ99', key: 'q'.repeat(32) });
  assert.equal(t.line.holds(), false, 'what it would hand on is not its own'); t.line.end(); assert.equal(bandOf(s).kept().code, 'ZZ99');
}));

test('the browser kept the page and shows it again: it takes the group back if it still holds it, and says it is closed if it does not', () => relay(async (R) => {
  const s = tab(), t = table(R, s); t.line.open(); await t.on(); const ann = phone(R, t.room.code, 1, 'Ann'); ann.page = 'cards'; await until(() => t.names().length === 1, 'in');
  t.line.handOn(); await until(() => R.only.waiting, 'waits'); const p = await other(R, s, 'pad'); await until(() => ann.page === 'pad', 'she went'); p.ws.close(); await until(() => R.only.waiting, 'waits');
  t.line.check(); await t.on(); assert.equal(R.only.kind, 'cards'); await until(() => t.names().length === 1, 'she is back');
  t.line.handOn(); const q = await other(R, s, 'pad'); q.ws.send(JSON.stringify({ relay: 'end' })); q.band.keep(null); await until(() => !R.open.length, 'ended there');
  const n = t.urls.length; t.line.check(); await nap(60); assert.equal(t.states.slice(-1)[0], 'lost'); assert.equal(t.urls.length, n, 'nothing asked for');
}));

test("an answer about the group's room that comes late is not taken for one about the table's own", async () => {
  const says = [], socks = [], jobs = [], keeps = []; let t = 0;
  const line = S.tableLine({ socket: () => { const s = { readyState: 1, send() {}, close() {} }; socks.push(s); return s; }, here: () => new Promise((r) => says.push(r)), schedule: (fn) => { jobs.push(fn); return jobs.length; }, cancel() {}, now: () => t,
    band: { kept: () => ({ code: 'KX7P', key: 'k'.repeat(32) }), keep: (k) => keeps.push(k), ask: () => '&code=KX7P&key=k&n=1' }, room() {}, message() {}, state: (s) => seen.push(s) });
  const seen = []; line.open(); socks[0].onclose({ code: 4404 }); t = 61000; socks.length = 1; jobs[jobs.length - 1]();   // asked again, a minute on
  socks[1].onclose({ code: 4404 });   // given up: a room of its own
  assert.deepEqual(keeps, [null], 'and the group it gave up on is forgotten there and then, whether or not its own room opens');
  socks[2].onmessage({ data: JSON.stringify({ type: 'room', code: 'ZZ99', kind: 'cards', key: 'z'.repeat(32) }) }); socks[2].onclose({ code: 1006 }); socks[3].onclose({ code: 1006 });
  says[0](false); await nap(5); assert.deepEqual(seen, ['coming', 'opening', 'on', 'away'], 'its own room is still asked for');
});

test('handing on while it is still asking for the room stops the asking', () => refuses(() => relay(async (R) => {
  const s = tab(), g = await group(R, s, 'cards', ['Ann']), t = table(R, s); t.line.open(); await nap(60); t.line.handOn();
  const n = t.urls.length; await nap(200); assert.equal(t.urls.length, n); g.scr.ws.close(); await nap(60); assert.equal(R.only.waiting, true, 'the group waits for the page that took it');
  assert.equal(bandOf(s).kept().code, g.code, 'and the tab still holds it');
})));

// ---------- taken by another page ----------

test('a copied tab takes the room: this table stops, says so once, forgets the seats and the key, and asks no more', () => takesOver(() => relay(async (R) => {
  const s = tab(), t = table(R, s); t.line.open(); await t.on(); const ann = phone(R, t.room.code, 1, 'Ann'); ann.page = 'cards'; await until(() => t.names().length === 1, 'in');
  const copy = new Map(s), o = await other(R, copy, 'cards'); await until(() => t.states.slice(-1)[0] === 'moved', 'stopped');
  assert.equal(s.size, 0); assert.deepEqual(t.names(), []); const n = t.urls.length;
  for (let i = 0; i < 5; i++) { t.line.check(); await nap(40); } assert.equal(t.urls.length, n); assert.equal(o.ws.codes.length, 0, 'the room is the other page\'s and goes on');
  assert.deepEqual(t.states, ['on', 'moved']);
})));

test('its own try that was given up and lands late moves nothing: every try has a number, and a late one is behind', () => takesOver(() => relay(async (R) => {
  const s = tab(), t = table(R, s); t.line.open(); await t.on(); const b = bandOf(s), k = b.kept(), late = b.ask(k);   // asked, and stuck somewhere
  t.line.socket().close(); await until(() => t.states.length >= 2, 'noticed'); await t.on(); assert.ok(Number(/n=(\d+)/.exec(t.urls.slice(-1)[0])[1]) > Number(/n=(\d+)/.exec(late)[1]));
  const w = R.line('/api/room/open?kind=pad' + late); await until(() => w.codes.length, 'refused'); assert.equal(w.codes[0], 4404); assert.equal(R.only.kind, 'cards');
  await nap(50); assert.equal(t.states.slice(-1)[0], 'on');
})));

test('two pages with one room\'s key never trade it: one 4411 and it is over', () => takesOver(() => relay(async (R) => {
  const s = tab(), t = table(R, s); t.line.open(); await t.on(); const copy = new Map(s), u = table(R, copy); u.line.open(); await u.on(); await until(() => t.states.slice(-1)[0] === 'moved', 'the first stopped');
  for (let i = 0; i < 10; i++) { t.line.check(); u.line.check(); await nap(30); } assert.equal(u.states.slice(-1)[0], 'on'); assert.equal(t.urls.length + u.urls.length, 2);
})));

test('a copied tab brings the same group over at the same moment: one of them gets it, the other stops, and nobody asks again', () => takesOver(() => relay(async (R) => {
  const s = tab(), g = await group(R, s, 'pad', ['Ann']); g.scr.ws.close(); await until(() => R.only.waiting, 'waits');
  const copy = new Map(s); bandOf(copy).ask(bandOf(copy).kept()); bandOf(copy).ask(bandOf(copy).kept());   // the copy is ahead
  const u = table(R, copy); u.line.open(); await u.on();
  const t = table(R, s); t.line.open(); await until(() => [t, u].filter((x) => x.states.slice(-1)[0] === 'on').length === 1 && [t, u].some((x) => x.states.slice(-1)[0] === 'moved'), 'one has it, one stopped');
  const n = t.urls.length + u.urls.length; for (let i = 0; i < 5; i++) { t.line.check(); u.line.check(); await nap(40); } assert.equal(t.urls.length + u.urls.length, n); assert.equal(R.only.code, g.code);
})));

// A page that wakes can see that its line is closed before it is told why (found by the Trivia Night owner, 30 Nov 2026; the PLAY lead passed it
// on). Asking for the room again at once would lose the reason, and 4411 with it, and take the room back from the page that has it.
function woken() {
  const W = { socks: [], jobs: [], states: [], keeps: [], t: 0, k: { code: 'KX7P', key: 'k'.repeat(32) } };
  const line = W.line = S.tableLine({ socket: (u) => { const s = { u, readyState: 1, sent: [], send: (x) => s.sent.push(x), close() { s.closed = true; } }; W.socks.push(s); return s; }, here: async () => true,
    schedule: (fn, ms) => W.jobs.push({ fn, at: W.t + ms }), cancel: (n) => { if (W.jobs[n - 1]) W.jobs[n - 1].at = Infinity; }, now: () => W.t,
    band: { kept: () => (W.keeps.length && W.keeps[W.keeps.length - 1]) || null, keep: (k) => W.keeps.push(k), ask: () => '&code=KX7P&key=k&n=2' }, room() {}, message() {}, state: (s) => W.states.push(s) });
  W.pass = (ms) => { W.t += ms; for (const j of W.jobs) if (j.at <= W.t) { const f = j.fn; j.at = Infinity; f(); } };
  line.open(); W.socks[0].onmessage({ data: JSON.stringify(Object.assign({ type: 'room', kind: 'cards' }, W.k)) });
  W.wake = (state = 3) => { W.socks[0].readyState = state; line.check(); };
  W.told = (code) => { if (W.socks[0].onclose) W.socks[0].onclose({ code }); };
  return W;
}
test('a page that wakes and sees its line closed waits for the reason: told 4411, it stops, forgets the key and asks for nothing', () => {
  for (const state of [2, 3]) { const w = woken(); w.wake(state); w.told(4411); w.pass(60000); assert.deepEqual(w.states, ['on', 'moved']); assert.equal(w.socks.length, 1, 'no new line'); assert.equal(w.keeps[w.keeps.length - 1], null); }
});
test('asked three ways at once, as a page shown again asks, it still hears the reason', () => { const w = woken(); w.wake(); w.line.check(); w.line.check(); w.told(4411); w.pass(60000); assert.deepEqual(w.states, ['on', 'moved']); assert.equal(w.socks.length, 1); });
test('asked while a question is still out, it still hears the reason', () => { const w = woken(); w.line.check(); assert.equal(w.socks[0].sent.length, 1); w.wake(); w.pass(2000); w.told(4411); assert.deepEqual(w.states, ['on', 'moved']); assert.equal(w.socks.length, 1); });
test("it slept with a question out, and its time is up before it is told why: the reason is still heard", () => { const w = woken(); w.line.check(); w.socks[0].readyState = 3; w.pass(4100); assert.deepEqual(w.states, ['on']); w.told(4411); w.pass(60000); assert.deepEqual(w.states, ['on', 'moved']); assert.equal(w.socks.length, 1); });
test('a line that is open and does not answer is let go at once, as before', () => { const w = woken(); w.line.check(); w.pass(4100); assert.deepEqual(w.states, ['on', 'away']); assert.equal(w.socks.length, 2); assert.ok(w.socks[0].closed); });
test('told any other reason, it asks for the room back as before', () => { const w = woken(); w.wake(); w.told(1006); assert.deepEqual(w.states, ['on', 'away']); assert.equal(w.socks.length, 2); });
test('never told, it does not wait for ever: three seconds, and asking again does not make them longer', () => {
  const w = woken(); w.wake(); w.pass(1500); w.line.check(); assert.deepEqual(w.states, ['on']); w.pass(1400); w.line.check(); assert.equal(w.socks.length, 1); w.pass(200); assert.deepEqual(w.states, ['on', 'away']); assert.equal(w.socks.length, 2);
});
test('while it waits for the reason nothing is sent', () => { const w = woken(); w.wake(); const n = w.socks[0].sent.length; w.line.send('all', { type: 'c-table' }); w.line.check(); assert.equal(w.socks[0].sent.length, n); });
test('a page that goes while it waits hands on quietly and asks for nothing after', () => { const w = woken(); w.wake(); w.line.handOn(); w.pass(60000); assert.equal(w.socks.length, 1); assert.deepEqual(w.states, ['on']); });

// ---------- the question whether the line is alive ----------
test('a room that was locked in another game stays locked: the table asks its line with a ping, never with the lock', () => relay(async (R) => {
  const s = tab(), g = await group(R, s, 'trivia', ['Ann']); g.scr.ws.send(JSON.stringify({ relay: 'lock', on: true })); await until(() => g.scr.ws.got.some((m) => m.type === 'locked'), 'locked'); g.scr.ws.close(); await until(() => R.only.waiting, 'waits');
  const t = table(R, s, { fast: 4 }); t.line.open(); await t.on(); t.line.check(); t.line.check(); await nap(120);
  assert.deepEqual(t.states, ['coming', 'on'], 'the line answered'); const w = R.line('/api/room/' + g.code + '/join?t=' + 'newcomer'.repeat(3)); await until(() => w.codes.length, 'turned away'); assert.equal(w.codes[0], 4423);
  assert.equal(t.line.locked(), true);
}));

// ---------- the page ----------
const page = SCREEN.slice(SCREEN.indexOf('// ---------- the page part ----------'));
test('both pages load the band script before their own, and the table\'s line is given it', () => {
  for (const [f, own] of [['index.html', '/cards/src/screen.js'], ['hand.html', '/cards/src/hand.js']]) { const h = read('cards', f), a = h.indexOf('<script src="/play/src/band.js"></script>'); assert.ok(a > 0 && a < h.indexOf('<script src="' + own + '">'), f); }
  assert.match(read('cards', 'serve.js'), /'\/play\/src\/band\.js'/, 'and the local server sends it');
  assert.match(page, /band: root\.VoidBand \|\| null/); assert.ok(!/sessionStorage/.test(SCREEN), 'the key is kept by the band and nowhere else');
});

// How the page goes (Bryan, 30 Nov 2026, from pictures: "B, hold the door", as Trivia does): a Reload, a closed tab, a link and Back all leave the
// room waiting with its key in the tab. Run with a stand-in page. what: 'hand' (the room waits), 'end' (the goodbye) or nothing.
const GOES = ["  addEventListener('pagehide'", "  // The game the phone's games page started"];
function going({ holds = true, touch = false } = {}) {
  const i = page.indexOf(GOES[0]), j = page.indexOf("  addEventListener('pageshow'", i); assert.ok(i >= 0 && j > i, 'screen.js still has its leaving line');
  const on = {}, did = [], add = (n, f) => { (on[n] = on[n] || []).push(f); };
  new Function('line', 'addEventListener', 'matchMedia', page.slice(i, j))({ end: () => did.push('end'), handOn: () => did.push('hand'), holds: () => holds }, add, () => ({ matches: touch }));
  return { did, hide: (persisted = false) => { for (const f of on.pagehide || []) f({ persisted }); } };
}
test('however the page goes, the room waits for it: a slip throws nobody out', () => {
  for (const touch of [false, true]) for (const persisted of [false, true]) { const p = going({ touch }); p.hide(persisted); assert.deepEqual(p.did, ['hand'], JSON.stringify({ touch, persisted })); }
});
test('a tab that keeps nothing has nothing to come back with: a computer says goodbye at once; a phone that may only be switching apps ends nothing', () => {
  const p = going({ holds: false }); p.hide(); assert.deepEqual(p.did, ['end']);
  const q = going({ holds: false, touch: true }); q.hide(); assert.deepEqual(q.did, []);
  const k = going({ holds: false }); k.hide(true); assert.deepEqual(k.did, ['hand'], 'a page the browser keeps holds no line behind its back');
});
test('there is one rule and one listener for it: no link is asked what it is, and the hand in the host\'s frame tells the page nothing', () => {
  assert.equal(page.split("addEventListener('pagehide'").length, 2); assert.ok(!/closest\('a\[href\]'\)/.test(page)); assert.ok(!/VoidTableLeave/.test(SCREEN + HAND));
});

// The browser's Back (Bryan, 29 Nov 2026: the hand ends and the group stays together; from pictures "B, warn first"). The page's own lines run
// with a stand-in tab: its history (a page before this one or none), the table's phase, and a clock moved by hand.
function tabWith({ slow = false, before = 1, at = null, holds = true, phones = false, phase = 'lobby', lengthSays } = {}) {
  const i = page.indexOf(GOES[0]), j = page.indexOf(GOES[1], i); assert.ok(i >= 0 && j > i);
  const on = {}, did = [], jobs = [], T = { t: 1e6, phase, gone: false, warn: '', did, hold: holds };
  const add = (n, f) => { (on[n] = on[n] || []).push(f); };
  const fire = (n, e) => { for (const f of on[n] || []) f(e); };
  const steps = [null], H = { at: 0 }; if (at) { steps.push(at); H.at = 1; }
  const go = (d) => {   // a step within the page is told to it; a step off it is the page going
    if (T.gone) return;
    const to = H.at + d;
    if (to < 0) { if (!before) return; T.gone = true; fire('pagehide', { persisted: false }); return; }
    if (to >= steps.length) return;
    H.at = to; fire('popstate', { state: steps[to] });
  };
  const history = { get state() { return steps[H.at]; }, get length() { return lengthSays || before + steps.length; }, pushState(st) { steps.length = H.at + 1; steps.push(st); H.at++; }, back: () => go(-1), forward: () => { if (!slow) go(1); } };
  const line = { end: () => did.push('end'), handOn: () => did.push('hand'), holds: () => T.hold, check: () => {} };
  const dealer = { snapshot: () => ({ phase: T.phase, view: T.phase === 'lobby' ? null : {} }) };
  new Function('line', 'root', 'document', 'addEventListener', 'matchMedia', 'location', 'Date', 'history', 'dealer', 'render', 'stopGame', 'setTimeout', 'clearTimeout', 'PHONES', 'T',
    'let warn = ""; Object.defineProperty(T, "warn", { get: () => warn });' + page.slice(i, j))(line, {}, { addEventListener: (n, f) => add('doc ' + n, f), hidden: false }, add, () => ({ matches: false }), { origin: 'https://voidtv.net', host: 'voidtv.net' }, { now: () => T.t }, history, dealer, () => did.push('draw'), () => { T.phase = 'lobby'; did.push('stop'); }, (f, ms) => jobs.push({ f, at: T.t + ms }) && jobs.length, (n) => { if (jobs[n - 1]) jobs[n - 1].at = Infinity; }, phones, T);
  return Object.assign(T, { steps, close: () => fire('pagehide', { persisted: false }), back: () => history.back(), press: (n = 'click') => fire(n, { target: { closest: () => null } }), key: () => fire('keydown', {}), show: () => fire('pageshow', { persisted: true }), pass: (ms) => { T.t += ms; for (const x of jobs) if (x.at <= T.t) { x.at = Infinity; x.f(); } }, where: () => H.at, seen: (w) => did.filter((x) => x === w).length });
}
const inHand = (o) => { const t = tabWith(o); t.press(); t.phase = 'play'; return t; };

test('Back during a hand: the first press warns and nothing else happens; the second takes the group along, the hand ended', () => {
  const t = inHand(); t.back();
  assert.equal(t.gone, false); assert.match(t.warn, /^Press Back again to leave\. This hand ends\.$/); assert.equal(t.seen('stop'), 0); assert.ok(t.seen('draw') > 0, 'and the warning is drawn'); assert.equal(t.phase, 'play');
  t.pass(2000); t.back();
  assert.equal(t.gone, true); assert.deepEqual(t.did.filter((x) => x !== 'draw'), ['stop', 'hand'], 'the hand first, then the group goes on: never the goodbye');
});
test('the warning goes by itself, the hand goes on, and Back warns again', () => {
  const t = inHand(); t.back(); t.pass(4100); assert.equal(t.warn, ''); assert.equal(t.phase, 'play'); assert.equal(t.gone, false);
  t.back(); assert.match(t.warn, /Press Back again/); assert.equal(t.gone, false); assert.equal(t.seen('stop'), 0);
  t.pass(3900); t.back(); assert.equal(t.gone, true); assert.deepEqual(t.did.filter((x) => x !== 'draw'), ['stop', 'hand']);
});
test('a hundred single presses, each a while apart, never end a hand', () => { const t = inHand(); for (let i = 0; i < 100; i++) { t.back(); t.pass(5000); } assert.equal(t.gone, false); assert.equal(t.seen('stop'), 0); assert.equal(t.steps.length, 2, 'and the tab\'s history does not grow'); });
test('with no hand on there is nothing to lose: Back goes at once, and the group goes along', () => {
  for (const phase of ['lobby', 'over']) { const t = tabWith({ phase }); t.press(); t.back(); assert.equal(t.gone, true); assert.equal(t.warn, ''); assert.deepEqual(t.did.filter((x) => x !== 'draw'), ['hand']); }
});
test('the step in the tab\'s history is left once, by the first press on the page or the first key, and never by a page nobody touched', () => {
  const t = tabWith(); assert.equal(t.steps.length, 1); t.press(); t.press(); t.key(); assert.equal(t.steps.length, 2);
  const k = tabWith(); k.key(); assert.equal(k.steps.length, 2);
  const u = tabWith(); u.back(); assert.equal(u.gone, true); assert.deepEqual(u.did, ['hand'], 'a page nobody touched cannot warn, and the group goes along all the same');
});
test('a phones-only table leaves no step and warns of nothing: a touch screen\'s room waits by itself', () => { const t = tabWith({ phones: true }); t.press(); t.phase = 'play'; assert.equal(t.steps.length, 1); });
test('a tab that keeps nothing: the second Back is a goodbye, told at once', () => { const t = inHand({ holds: false }); t.back(); t.back(); assert.equal(t.gone, true); assert.deepEqual(t.did.filter((x) => x !== 'draw'), ['stop', 'end']); });
test('nothing behind this page: the hand ends, the group is still at the table, and Back warns again in the next hand', () => {
  const t = inHand({ before: 0 }); t.back(); t.back(); assert.equal(t.gone, false); assert.deepEqual(t.did.filter((x) => x !== 'draw'), ['stop']); assert.equal(t.phase, 'lobby'); assert.equal(t.where(), 1, 'back on its step'); assert.equal(t.warn, '');
  t.pass(6000); t.phase = 'play'; t.back(); assert.match(t.warn, /Press Back again/); t.pass(11000); t.back(); assert.equal(t.seen('hand') + t.seen('end'), 0);
});
test('the tab says there is something behind and there is not: after a while a press leaves the step again', () => {
  const t = inHand({ before: 0, lengthSays: 5 }); t.back(); t.back(); assert.equal(t.gone, false); assert.equal(t.where(), 0); t.pass(10500); t.press(); assert.equal(t.where(), 1); t.phase = 'play'; t.back(); assert.match(t.warn, /Press Back again/); assert.equal(t.gone, false);
});
test('a closed tab while the warning is up holds the room like any other', () => { const t = inHand(); t.back(); t.close(); assert.deepEqual(t.did.filter((x) => x !== 'draw'), ['hand']); });
test('two presses so quick that the page is still on its way forward: the group is held, never ended', () => {
  const t = inHand({ slow: true }); t.back(); assert.equal(t.where(), 0); t.back(); assert.equal(t.gone, true); assert.deepEqual(t.did.filter((x) => x !== 'draw'), ['hand']);
});
test('come back to by the tab\'s history: standing on its step it needs no press; standing before it, it leaves a new one', () => {
  const t = tabWith({ at: { step: 'voidtv-cards-table' }, phase: 'play' }); t.back(); assert.match(t.warn, /Press Back again/); assert.equal(t.gone, false);
  const u = inHand(); u.back(); u.back(); assert.equal(u.gone, true); u.gone = false; u.show(); u.press(); assert.equal(u.where(), 1, 'a page the browser kept');
});
test('the warning is drawn over the table, in gold, and only there', () => {
  assert.match(page, /if \(problem\) stage\.append\(el\('div', 'problem', problem\)\);\n    else if \(warn\) stage\.append\(el\('div', 'problem warn', warn\)\);/);
  const css = read('cards', 'table.css'), band = /\.problem\.warn\{background:var\(--gold\);padding:calc\(var\(--u\)\*([\d.]+)\) calc\(var\(--u\)\*2\);font-size:calc\(var\(--u\)\*([\d.]+)\)\}/.exec(css);
  assert.ok(band, 'gold, and its own height');
  const tall = 2 * Number(band[1]) + 1.15 * Number(band[2]), turn = Number(/\.turnline\{[^}]*font-size:calc\(var\(--u\)\*([\d.]+)\)/.exec(css)[1]) * 1.15;
  for (const stage of [56.25, 103.2]) assert.ok(tall > 0.012 * stage + turn, 'it covers the turn line under it: nothing peeks out (seen on the real page, 29 Nov 2026)');
});

test('the words for what happens are there', () => {
  assert.match(page, /coming: COMING/); assert.match(page, /const COMING = 'Bringing the phones over\.'/); assert.match(page, /moved: MOVED/); assert.match(page, /This table is open on another page\. Reload this page to open a new one\./);
  assert.match(page, /now === 'lost' \|\| now === 'never' \|\| now === 'moved'/);
});
test('a locked room says so where the code is, so nobody is told to scan a code that turns them away', () => {
  assert.match(page, /el\('div', 'join-say', line && line\.locked\(\) \? 'Locked: no new phones' : 'Scan to join'\)/);
});
test('leaving asks with words that are true of a group that goes along', () => {
  for (const js of [SCREEN, HAND]) assert.ok(!/The table closes for everyone|the table closes for everyone/.test(js));
  assert.equal(SCREEN.split("confirm(LEAVE)").length, 3); assert.match(page, /const LEAVE = 'Leave this table and go to voidtv\.net\? The game stops here\.'/);
  assert.match(HAND, /'Leave and go to voidtv\.net\? You are the host, so the game stops for everyone\.'/);
});

// ---------- the phone ----------
test('the hand: the screen moved, so this phone goes to that room\'s page with its code and does not try to come back here', () => {
  const on = HAND.slice(HAND.indexOf('  function onMessage(m) {'));
  assert.match(on, /^  function onMessage\(m\) \{\n[^\n]*\n(?:    \/\/[^\n]*\n)*    if \(!inFrame && \(m\.type === 'moved' \|\| m\.type === 'hello'\)\) \{ const go = root\.VoidBand && root\.VoidBand\.next\(m\.kind, 'cards', code\); if \(go\) \{ ended = true; location\.replace\(go\); return; \} \}/, 'before it greets anyone');
  const B = bandOf(tab());
  assert.equal(B.next('pad', 'cards', 'KX7P'), '/play/pad.html?r=KX7P'); assert.equal(B.next('trivia', 'cards', 'KX7P'), '/trivia/phone?r=KX7P');
  for (const k of ['cards', 'talk', 'remote', 'lesson', undefined, 'https://x.example']) assert.equal(B.next(k, 'cards', 'KX7P'), null);
});
test('the hand: its words are true of a table that stepped away for a moment', () => {
  assert.match(HAND, /m\.type === 'host-away'[^\n]*The table stepped away\. Stay here a moment\./); assert.ok(!/reloading/.test(HAND));
});
test('the hand: the name this phone was given at the table is kept with its key, so a group that comes back is not nameless', () => {
  const at = H.keyRecord(JSON.stringify({ room: 'KX7P', key: 'a'.repeat(32), order: ['SA'], name: 'Ann' }), 'KX7P', () => 'b'.repeat(32));
  assert.deepEqual(at, { room: 'KX7P', key: 'a'.repeat(32), order: ['SA'], name: 'Ann' });
  assert.deepEqual(H.keyRecord(JSON.stringify({ room: 'KX7P', key: 'a'.repeat(32), name: 'Ann' }), 'Q2Q2', () => 'b'.repeat(32)), { room: 'Q2Q2', key: 'b'.repeat(32), order: [], name: '' }, 'another room knows no name');
  for (const name of [5, null, {}, 'x'.repeat(17)]) assert.equal(H.keyRecord(JSON.stringify({ room: 'KX7P', key: 'a'.repeat(32), name }), 'KX7P', () => 'b'.repeat(32)).name, '');
  assert.match(HAND, /if \(m\.named && typeof m\.name === 'string'\) \{ rec\.name = m\.name\.slice\(0, 16\); saveRecord\(\); \}/, 'what the table accepted, not what was typed');
  assert.match(HAND, /const say = myName \|\| rec\.name; if \(say\) hi\.name = say;/);
});
