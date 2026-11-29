// The table's line to its room (cards/src/screen.js tableLine): when the line is lost, the table takes the same room back and
// the game goes on (Bryan, 28 Nov 2026: "Yes, build it"). Played over the relay's own room (play/rooms/room.js), with a clock
// that is moved by hand and lines that can drop, die without a word, or hang.
// Run: node --test "cards/test/*.test.js"
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const R = require('../../play/rooms/room.js');
const C = require('../src/cards.js');
const D = require('../src/dealer.js');
const H = require('../src/hand.js');
const P = require('../src/practice.js');
const S = require('../src/screen.js');
const CE = require('../games/crazy-eights.js');
const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

// A world with one room, one table and some phones. net.up: can a new line be opened. A line is dropped (both ends hear), or
// made silent (nothing passes and nobody hears, as when a phone is locked) until the relay gives up on it (notice).
async function world(o = {}) {
  let t = 1e12, n = 0;
  const jobs = new Map(), net = { up: true, hang: false, lookup: 'real' }, log = { states: [], dials: [], asked: 0 };
  const schedule = (fn, ms) => { jobs.set(++n, { at: t + ms, fn }); return n; }, cancel = (id) => jobs.delete(id);
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  async function pass(ms) {
    const end = t + ms;
    for (;;) {
      await settle();
      const next = [...jobs].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      jobs.delete(next[0]); t = Math.max(t, next[1].at); next[1].fn();
    }
    t = end; await settle();
  }
  let room = null;
  // Both ends of a line, as the relay and the page see it.
  const wire = () => { const s = { readyState: 0, silent: false, sent: [], onmessage: null, onclose: null }; return s; };
  const toPage = (s, text) => schedule(() => { if (!s.silent && s.readyState === 1 && s.onmessage) s.onmessage({ data: text }); }, 0);
  const heard = (s, code) => schedule(() => { if (s.silent || s.readyState === 3) return; s.readyState = 3; if (s.onclose) s.onclose({ code }); }, 0);
  const fresh = () => R.createRoom({ code: 'KX7P', kind: 'cards', key: 'k'.repeat(32), now: () => t, send: (s, x) => { s.sent.push(x); toPage(s, x); }, close: (s, code) => heard(s, code) });
  function socket(url) {
    const s = wire(), u = new URL(url, 'http://x'); log.dials.push(u.search);
    s.send = (x) => { if (!s.silent && s.readyState === 1 && room) room.message(s, x); };
    // The page's own close: the live relay was seen not to answer one, so the page never hears it here either.
    s.close = () => { if (s.readyState < 2) { s.readyState = 2; if (!s.silent && room) room.drop(s); } };
    if (net.hang) return s;
    schedule(() => {
      if (s.readyState !== 0) return;
      if (!net.up) return heard(s, 1006);
      s.readyState = 1;
      if (u.searchParams.get('key')) { if (room) room.reclaim(s, u.searchParams.get('key')); else heard(s, 4404); } else { room = fresh(); room.addHost(s, 'http://x'); }
    }, 0);
    return s;
  }
  const here = () => { log.asked++; if (net.lookup === 'throw') return Promise.reject(new Error('no')); if (net.lookup === 'never') return new Promise(() => {}); return Promise.resolve(net.lookup !== 'real' ? net.lookup : !!(room && room.open)); };
  let line = null;
  const d = D.create({ games: { 'crazy-eights': CE }, rand: C.seeded(5), send: (to, msg) => { if (o.deliver && o.deliver(to, msg)) return; line.send(to, msg); } });
  line = S.tableLine({ socket, here, schedule, cancel, room: () => {}, message: (m) => d.relay(m), state: (s) => { log.states.push(s); if (o.onState) o.onState(s); } });
  line.open(); await pass(10);
  // A phone that follows the hand page's own rule for when it says who it is.
  function phone(i, name) {
    const s = wire(), ph = { s, i, you: null, hand: null, frames: [], blocked: false, no: [] };
    s.readyState = 1;
    s.send = (m) => room.message(s, JSON.stringify(m));
    s.onmessage = (e) => {
      const m = JSON.parse(e.data); ph.frames.push(m);
      if (H.greets(m.type)) { ph.blocked = false; s.send({ type: 'c-hi', key: ('k' + i).repeat(10), name }); }
      if (m.type === 'host-away') ph.blocked = true;
      if (m.type === 'c-you') ph.you = m;
      if (m.type === 'c-hand') ph.hand = m.m;
      if (m.type === 'c-no') ph.no.push(m.error);
    };
    ph.cards = () => (ph.hand ? ph.hand.zones['hand:' + ph.you.me].cards : []);
    ph.leave = () => { s.readyState = 3; room.drop(s); };
    ph.seat = room.addPhone(s, ('t' + i).repeat(8));
    return ph;
  }
  const host = () => line.socket();
  return { pass, net, log, d, phone, line, host, get room() { return room; },
    drop() { const s = host(); s.readyState = 3; room.drop(s); if (s.onclose) s.onclose({ code: 1006 }); },
    silence() { const s = host(); s.silent = true; return s; },
    notice(s) { room.drop(s); }, gone() { room = null; } };
}
// Two phones dealt in, and the one whose turn it is.
async function dealt(o) {
  const w = await world(o), ann = w.phone(1, 'Ann'), ben = w.phone(2, 'Ben');
  await w.pass(20);
  assert.equal(w.d.start(), null); await w.pass(20);
  return { w, ann, ben, mover: () => [ann, ben].find((p) => w.d.snapshot().view.turn.includes(p.you.me)) };
}

test('the line drops in mid-game: the table takes the same room back and every phone has its own hand again', async () => {
  const { w, ann, ben, mover } = await dealt(), before = [ann.cards(), ben.cards()].map((x) => x.join());
  w.drop(); await w.pass(30);
  assert.deepEqual(w.log.states, ['on', 'away', 'on']);
  assert.equal(w.log.dials[1], '?kind=cards&code=KX7P&key=' + 'k'.repeat(32));
  ann.frames.length = ben.frames.length = 0; ann.hand = ben.hand = null;
  w.drop(); await w.pass(30);
  assert.deepEqual([ann.cards(), ben.cards()].map((x) => x.join()), before, 'each phone was dealt its own cards again after the second drop');
  assert.ok(!ann.blocked && !ben.blocked);
  assert.deepEqual(w.d.snapshot().players.map((p) => [p.name, p.here]), [['Ann', true], ['Ben', true]]);
  const p = mover(), turn = w.d.snapshot().view.turn.join(), m = P.candidates(CE, p.hand, w.d.snapshot().view, p.you.me, C.seeded(1));
  for (const move of m) { p.s.send({ type: 'c-move', move }); await w.pass(150); if (w.d.snapshot().view.turn.join() !== turn) break; }
  assert.notEqual(w.d.snapshot().view.turn.join(), turn, 'the game goes on from where it was');
});

test('while the line is down nothing is sent, and nothing is sent on a new line until the relay gives the room back', async () => {
  const { w, ann } = await dealt();
  w.net.hang = true; w.drop(); await w.pass(10);
  const s = w.host(); let sent = 0; s.send = () => { sent++; }; s.readyState = 1;   // open, but not yet given the room
  w.line.send('all', { type: 'c-table' }); w.line.send(ann.seat, { type: 'c-hand' });
  assert.equal(sent, 0);
});

test('PRIVACY: a stranger given a player\'s seat while the line was dead never hears that player\'s cards', async () => {
  // A practice seat of the table sits just before Ben, so when it moves the turn becomes Ben's and the dealer has news for
  // Ben's phone: the one moment at which a seat remembered from before would carry Ben's cards to whoever sits there now.
  let w = null, armed = false, atOn = null;
  const bot = {}, turn = () => w.d.snapshot().view.turn, look = () => JSON.stringify(w.d.snapshot().view);
  const deliver = (to, msg) => { if (to !== 'table-1') return false; if (msg.type === 'c-you') bot.you = msg; if (msg.type === 'c-hand') bot.mine = msg.m; return true; };
  const play = () => { for (let i = 0; i < 60 && turn().includes(bot.you.me); i++) for (const move of P.candidates(CE, bot.mine, w.d.snapshot().view, bot.you.me, C.seeded(2))) { const was = look(); w.d.relay({ from: 'table-1', msg: { type: 'c-move', move } }); if (look() !== was) break; } };
  w = await world({ deliver, onState: (s) => { if (armed && s === 'on') { play(); atOn = turn().slice(); } } });
  const ann = w.phone(1, 'Ann'); await w.pass(20);
  w.d.relay({ type: 'join', from: 'table-1' }); w.d.relay({ from: 'table-1', msg: { type: 'c-hi', key: 'voidtv-practice-table-1', name: 'Table 1' } });
  const ben = w.phone(2, 'Ben'); await w.pass(20);
  assert.deepEqual(w.d.snapshot().players.map((p) => p.name), ['Ann', 'Table 1', 'Ben']);
  assert.equal(w.d.start(), null); await w.pass(20);
  for (let i = 0; i < 40 && !turn().includes(bot.you.me); i++) {
    const p = [ann, ben].find((x) => turn().includes(x.you.me));
    for (const move of P.candidates(CE, p.hand, w.d.snapshot().view, p.you.me, C.seeded(3))) { const was = look(); p.s.send({ type: 'c-move', move }); await w.pass(1100); if (look() !== was) break; }
  }
  assert.ok(turn().includes(bot.you.me), 'it is the turn of the table\'s own seat');
  const bens = ben.cards(), old = w.silence();
  ben.leave(); await w.pass(61 * 1000);                       // Ben's phone goes, and the table never hears it
  const eve = w.phone(3, 'Eve'); await w.pass(20);
  assert.equal(eve.seat, ben.seat, 'the relay gave Ben\'s seat to a stranger');
  armed = true;
  w.line.check(); await w.pass(5000);                          // the table is back at its page and finds the line dead
  w.notice(old); await w.pass(9000);
  assert.equal(w.log.states.slice(-1)[0], 'on');
  assert.deepEqual(atOn, [ben.you.me], 'the turn became Ben\'s the moment the room was back, before the relay said who is in it');
  assert.ok(eve.frames.some((m) => m.type === 'c-you'), 'Eve is at the table, so she would have heard');
  assert.deepEqual(eve.frames.filter((m) => m.type === 'c-hand'), [], 'Eve is in no game and is sent no hand');
  for (const c of bens) assert.ok(!eve.frames.some((m) => m.type !== 'c-table' && JSON.stringify(m).includes('"' + c + '"')), c + ' of Ben\'s reached Eve');
  assert.equal(w.d.snapshot().players.find((p) => p.name === 'Ben').here, false);
  const back = w.phone(2, 'Ben'); await w.pass(20);            // and Ben, back on another seat, has his own hand
  assert.notEqual(back.seat, eve.seat); assert.deepEqual(back.cards().slice().sort(), bens.slice().sort());
});

test('a line that died without a word is found when the page comes back, and a line that is alive is left alone', async () => {
  const { w } = await dealt();
  w.line.check(); await w.pass(10 * 1000);
  assert.deepEqual(w.log.states, ['on'], 'alive: answered, so nothing changes'); assert.equal(w.log.dials.length, 1);
  const old = w.silence(); w.line.check(); await w.pass(4500);
  assert.equal(w.log.states.slice(-1)[0], 'away');
  w.notice(old); await w.pass(5000);
  assert.equal(w.log.states.slice(-1)[0], 'on');
});

test('a message that was waiting since before the phone slept is not taken for a live line; only the answer is', async () => {
  const { w, ann } = await dealt(), s = w.host(), old = w.silence(), moved = () => JSON.stringify(w.d.snapshot().view);
  w.line.check();
  s.onmessage({ data: JSON.stringify({ from: ann.seat, msg: { type: 'c-name', name: 'Annie' } }) });   // held by the phone while it slept
  assert.equal(w.d.snapshot().players[0].name, 'Annie', 'what it said is still heard');
  await w.pass(4500);
  assert.equal(w.log.states.slice(-1)[0], 'away');
  w.notice(old); await w.pass(9000);
  assert.equal(w.log.states.slice(-1)[0], 'on');
  // Asked three times at once (a page shown again says so three ways), an old answer to one of them is not enough.
  const s2 = w.host(), old2 = w.silence(), was = moved();
  w.line.check(); w.line.check(); w.line.check();
  s2.onmessage({ data: JSON.stringify({ type: 'locked', on: false }) });
  assert.equal(moved(), was);
  await w.pass(4500);
  assert.equal(w.log.states.slice(-1)[0], 'away');
  w.notice(old2); await w.pass(9000);
  w.line.check(); w.line.check(); await w.pass(9000);
  assert.deepEqual(w.log.states, ['on', 'away', 'on', 'away', 'on'], 'and the new line, asked twice and answering twice, is left alone');
});

test('the answer to the table\'s question goes no further: it is nothing to the dealer', async () => {
  const heard = [];
  let s = null;
  const line = S.tableLine({ socket: () => (s = { readyState: 1, send() {}, close() {} }), here: async () => true, schedule: () => 1, cancel() {}, room() {}, message: (m) => heard.push(m), state() {} });
  line.open(); s.onmessage({ data: JSON.stringify({ type: 'room', code: 'KX7P', key: 'k'.repeat(32) }) });
  line.check(); s.onmessage({ data: JSON.stringify({ type: 'locked', on: false }) });
  assert.deepEqual(heard, []);
});

test('a closing line whose close is never heard is not waited for', async () => {
  const { w } = await dealt();
  w.host().close(); await w.pass(10);
  assert.deepEqual(w.log.states, ['on'], 'the page has not been told');
  w.line.check(); await w.pass(50);
  assert.deepEqual(w.log.states, ['on', 'away', 'on']);
});

test('refused because the relay has not noticed yet: the table asks whether the room is there and keeps trying', async () => {
  const { w } = await dealt(), old = w.silence();
  w.line.check(); await w.pass(60 * 1000);
  assert.equal(w.log.states.slice(-1)[0], 'away'); assert.ok(w.log.asked > 3 && w.log.asked < 40, 'asked now and then: ' + w.log.asked);
  w.notice(old); await w.pass(5000);
  assert.equal(w.log.states.slice(-1)[0], 'on');
});

for (const [how, lookup] of [['answers nothing it can use', null], ['fails', 'throw'], ['never answers', 'never']]) {
  test('refused, and the lookup ' + how + ': that is not a room that is gone, so it keeps trying', async () => {
    const { w } = await dealt(), old = w.silence();
    w.net.lookup = lookup; w.line.check(); await w.pass(40 * 1000);
    assert.equal(w.log.states.slice(-1)[0], 'away'); assert.ok(w.log.asked >= 2, 'it asked: ' + w.log.asked);
    w.notice(old); await w.pass(9000);
    assert.equal(w.log.states.slice(-1)[0], 'on');
  });
}

test('the room is really gone: said once, and no more tries', async () => {
  const { w } = await dealt();
  w.gone(); const s = w.host(); s.readyState = 3; s.onclose({ code: 1006 }); await w.pass(5000);
  assert.deepEqual(w.log.states, ['on', 'away', 'lost']);
  const n = w.log.dials.length; await w.pass(120 * 1000); w.line.check(); await w.pass(5000);
  assert.equal(w.log.dials.length, n);
});

test('no network at all: it keeps trying, a lookup that fails is not taken for a room that is gone, and it comes back', async () => {
  const { w } = await dealt();
  w.net.up = false; w.net.lookup = null; w.drop(); await w.pass(30 * 1000);
  assert.equal(w.log.states.slice(-1)[0], 'away');
  w.net.up = true; w.net.lookup = 'real'; await w.pass(3000);
  assert.equal(w.log.states.slice(-1)[0], 'on');
});

test('a try that hangs is given up and made again', async () => {
  const { w } = await dealt();
  w.net.hang = true; w.drop(); await w.pass(20);
  w.net.hang = false; await w.pass(15 * 1000);
  assert.equal(w.log.states.slice(-1)[0], 'on');
});

test('a room that never opened is said as that, and never tried for', async () => {
  const log = [];
  const line = S.tableLine({ socket: () => { const s = { send() {}, close() {} }; queueMicrotask(() => s.onclose({ code: 1006 })); return s; }, here: async () => false, schedule: () => 0, cancel() {}, room() {}, message() {}, state: (s) => log.push(s) });
  line.open(); await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(log, ['never']);
});

test('the phone says who it is on hello and again when the table is back, and on nothing else', () => {
  assert.ok(H.greets('hello') && H.greets('host-back'));
  for (const t of ['host-away', 'host-gone', 'c-you', 'c-hand', 'c-table', undefined]) assert.ok(!H.greets(t), String(t));
  assert.match(read('src', 'hand.js'), /if \(greets\(m\.type\)\) \{[^\n]*c-hi/, 'the page uses that rule');
});

test('the page: a page that comes back checks its line, the words are shown, and a lost table is not hidden behind the host\'s hand', () => {
  const js = read('src', 'screen.js');
  for (const ev of ['visibilitychange', 'pageshow', 'online']) assert.match(js, new RegExp("addEventListener\\('" + ev + "'[^\\n]*line\\.check\\(\\)"), ev);
  assert.match(js, /away: BACK/); assert.match(js, /The connection dropped\. Getting the table back\./);
  assert.match(js, /classList\.toggle\('on', inGame && !!room\.code\)/);
});

// W6 of the 29 Nov walk (Bryan: "Yes, fix it"): the table's page left for voidtv.net in mid-game and its phones said "The table's page is
// reloading" for 10 s and learned that it was gone only at 50 s, when the wait for its screen ran out.
test('the table leaves for good and says so: every phone hears that the table closed, at once, and the room is gone', async () => {
  const { w, ann, ben } = await dealt(), n = w.log.dials.length, frames = ann.frames.length;
  w.line.end(); await w.pass(30);
  for (const p of [ann, ben]) assert.ok(p.frames.some((m) => m.type === 'host-gone'), 'told it is gone');
  assert.equal(ann.frames.slice(frames).filter((m) => m.type === 'host-away').length, 0, 'and not that it may come back');
  assert.equal(w.room.open, false);
  assert.deepEqual(w.log.states, ['on'], 'the page is on its way out and shows nothing new');
  await w.pass(120 * 1000); w.line.check(); await w.pass(5000);
  assert.equal(w.log.dials.length, n, 'it never asks for the room again');
});

test('a table that said goodbye and is shown again (the page came back from the browser\'s memory) says it is closed, and asks for nothing', async () => {
  const { w } = await dealt();
  w.line.end(); await w.pass(30); w.line.check(); await w.pass(30);
  assert.deepEqual(w.log.states, ['on', 'lost']);
  const n = w.log.dials.length; w.line.check(); await w.pass(60 * 1000); assert.equal(w.log.dials.length, n);
});

test('saying goodbye while the line is down stops the asking', async () => {
  const { w } = await dealt();
  w.net.hang = true; w.drop(); await w.pass(20); w.line.end();
  const n = w.log.dials.length; w.net.hang = false; await w.pass(60 * 1000);
  assert.equal(w.log.dials.length, n); assert.deepEqual(w.log.states, ['on', 'away']);
});

test('a table that has no room says goodbye to nobody', async () => {
  const s = []; const line = S.tableLine({ socket: () => { const x = { readyState: 3, send: (m) => s.push(m), close() {} }; queueMicrotask(() => x.onclose({ code: 1006 })); return x; }, here: async () => false, schedule: () => 0, cancel() {}, room() {}, message() {}, state() {} });
  line.open(); await new Promise((r) => setTimeout(r, 5)); line.end(); line.end(); assert.deepEqual(s, []);
});

test('the page says goodbye when it leaves by a link, and when a TV or a computer closes it; a phone that may only be switching apps does not', () => {
  const js = read('src', 'screen.js'), hand = read('src', 'hand.js');
  const hide = /addEventListener\('pagehide', \(e\) => \{([^\n]*)\}\);/.exec(js);
  assert.ok(hide, 'one pagehide listener');
  assert.match(hide[1], /!e\.persisted/); assert.match(hide[1], /pointer: coarse/); assert.match(hide[1], /line\.end\(\)/);
  assert.equal(js.split("addEventListener('pagehide'").length, 2);
  const click = /document\.addEventListener\('click', \(e\) => \{([\s\S]*?)\n  \}\);/.exec(js);
  assert.ok(click && /e\.defaultPrevented/.test(click[1]) && /closest\('a\[href\]'\)/.test(click[1]) && /line\.end\(\)/.test(click[1]), 'a link that leaves, after its own question is answered');
  assert.match(click[1], /'_self' && a\.target !== '_top'/, 'not one that opens another tab, as Donate does'); assert.match(click[1], /startsWith\('#'\)/);
  assert.match(js, /root\.VoidTableLeave = \(\) => \{[^\n]*line\.end\(\)/);
  assert.match(hand, /if \(!confirm\(words\)\) \{ e\.preventDefault\(\); return; \}\n    if \(inFrame\) \{ try \{ window\.parent\.VoidTableLeave\(\); \} catch \(x\)/, 'the host leaves from the hand in the frame: the table page is told, after they have said yes');
});

test('over real sockets: the table\'s connection is cut from outside, it takes its room back, and both phones hold their own cards', async () => {
  const until = async (cond, what) => { for (let i = 0; i < 1500; i++) { if (cond()) return; await new Promise((r) => setTimeout(r, 5)); } assert.fail('waited too long for ' + what); };
  const port = await new Promise((ok) => { const s = require('node:net').createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const servers = require('../serve.js').start([port], '127.0.0.1'), origin = 'http://127.0.0.1:' + port, base = 'ws://127.0.0.1:' + port;
  const cut = [], opened = [], states = [];
  servers[0].on('upgrade', (req, sock) => { if (req.url.startsWith('/api/room/open')) cut.push(sock); });
  const sock = (p) => { const w = new WebSocket(base + p, { headers: { origin } }); opened.push(w); return w; };
  let line = null, room = null;
  try {
    const d = D.create({ games: { 'crazy-eights': CE }, rand: C.seeded(9), send: (to, msg) => line.send(to, msg) });
    line = S.tableLine({ socket: sock, here: (code) => fetch(origin + '/api/room/' + code).then((r) => r.status !== 404), schedule: (f, ms) => setTimeout(f, Math.min(ms, 400)), cancel: (t) => clearTimeout(t), room: (m) => { room = m; }, message: (m) => d.relay(m), state: (s) => states.push(s) });
    line.open(); await until(() => room, 'the room');
    const phones = [0, 1].map((i) => {
      const ph = { you: null, hand: null }, w = sock('/api/room/' + room.code + '/join?t=' + ('t' + i).repeat(8));
      w.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (H.greets(m.type)) w.send(JSON.stringify({ type: 'c-hi', key: ('k' + i).repeat(10), name: 'Phone ' + i })); if (m.type === 'c-you') ph.you = m; if (m.type === 'c-hand') ph.hand = m.m; });
      ph.cards = () => ph.hand.zones['hand:' + ph.you.me].cards.join();
      return ph;
    });
    await until(() => d.snapshot().players.length === 2, 'two phones'); assert.equal(d.start(), null);
    await until(() => phones.every((p) => p.hand && p.you.me !== null), 'the deal');
    const before = phones.map((p) => p.cards()), code = room.code;
    for (const p of phones) p.hand = null;
    cut[0].destroy();
    await until(() => states.join() === 'on,away,on', 'the table to take its room back (' + states + ')');
    await until(() => phones.every((p) => p.hand), 'each phone to be dealt its hand again');
    assert.equal(room.code, code); assert.ok(room.back); assert.deepEqual(phones.map((p) => p.cards()), before);
  } finally { for (const w of opened) { w.onclose = null; try { w.close(); } catch (e) { /* closed */ } } for (const s of servers) { s.closeAllConnections(); s.close(); } }
});
