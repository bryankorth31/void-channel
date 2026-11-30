// Trivia's room: taking it back after a dropped line, and a phone's wait for its screen (Bryan, 27 Nov 2026: "the qr code not
// directing towards the trivia"; 28 Nov: "Yes, fix them"). Run: node --test tests/trivia-room.test.js
// These run the code: G.retake against made-up answers, G.retake against the real relay (play/rooms) over real sockets on
// this PC, and the real phone page's script with a stand-in page and clock. Not covered here: the Cloudflare Worker, and a
// real iPhone. The big screen's page itself (host.js) is checked in a browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const vm = require('vm');
const G = require('../trivia/src/game');
const { createRooms } = require('../play/rooms/local');
const HOST = fs.readFileSync(path.join(__dirname, '..', 'trivia', 'src', 'host.js'), 'utf8');
// A tab of its own: the band's script on that tab's storage, and the big screen's own lines (host.js) that say what a try is asked with.
function tab(store = new Map()) {
  const box = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const win = { sessionStorage: box }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'play', 'src', 'band.js'), 'utf8'), { self: win });
  const at = HOST.indexOf('  const keyQuery ='), src = HOST.slice(at, HOST.indexOf('\n', at));
  return { win, store, query: (room) => new Function('window', 'room', src + '\nreturn keyQuery(room);')(win, room) };
}

// Each dial answers with the next item: 'ok', or a close code it was refused with (0 = the line never opened).
function fake(dials, o = {}) {
  let t = 0, i = 0;
  const said = { dials: 0, asked: 0, waits: [] };
  return { said, d: {
    dial: async () => { said.dials++; const x = dials[Math.min(i++, dials.length - 1)]; if (x !== 'ok') { const e = new Error('no'); e.code = x; throw e; } },
    stands: async () => { said.asked++; return typeof o.stands === 'function' ? o.stands(said) : o.stands; },
    alive: () => (o.alive ? o.alive(said) : true), now: () => t, until: () => (o.until === undefined ? 330000 : o.until),
    wait: async (ms) => { said.waits.push(ms); t += ms; } } };
}

test('retake: the first try can bring the room back', async () => {
  const f = fake(['ok']); assert.equal(await G.retake(f.d), 'back'); assert.equal(f.said.dials, 1);
});
test('retake: refused while the room still stands (a dead line not noticed yet) is not the end', async () => {
  const f = fake([4404, 4404, 4404, 'ok'], { stands: true }); assert.equal(await G.retake(f.d), 'back'); assert.equal(f.said.dials, 4);
});
test('retake: refused and the room does not stand: gone at once', async () => {
  const f = fake([4404], { stands: false }); assert.equal(await G.retake(f.d), 'gone'); assert.deepEqual([f.said.dials, f.said.waits.length], [1, 0]);
});
test('retake: refused and nobody answers whether it stands: keeps trying', async () => {
  const f = fake([4404, 4404, 'ok'], { stands: null }); assert.equal(await G.retake(f.d), 'back');
});
test('retake: another screen has it (4411): stops, asks nothing more', async () => {
  const f = fake([4411, 'ok'], { stands: true }); assert.equal(await G.retake(f.d), 'taken'); assert.deepEqual([f.said.dials, f.said.asked], [1, 0]);
});
test('retake: a line that never opens is tried for the whole time, slowing down, then gone', async () => {
  const f = fake([0], { stands: true }); assert.equal(await G.retake(f.d), 'gone');
  assert.ok(f.said.waits.reduce((a, b) => a + b, 0) >= 330000, 'as long as it was given, not 2 minutes');
  assert.ok(f.said.dials < 90, 'and not hammering: ' + f.said.dials); assert.deepEqual([f.said.waits[0], f.said.waits[20]], [1000, 5000]);
});
test('retake: the line will not open, and the room is asked and no longer stands: gone, no promise kept up', async () => {
  const f = fake([0], { stands: false }); assert.equal(await G.retake(f.d), 'gone'); assert.equal(f.said.dials, 1);
});
test('retake: closed here on purpose while it tries: stopped', async () => {
  const f = fake([0], { alive: (s) => s.dials < 2 }); assert.equal(await G.retake(f.d), 'stopped'); assert.equal(f.said.dials, 2);
});

// ---------- the real relay, real sockets, this PC ----------
async function relay(run) {
  const rooms = createRooms();
  const srv = http.createServer((q, r) => rooms.lookup(q, r, q.url.split('/').pop()));
  srv.on('upgrade', (q, s) => rooms.upgrade(q, s));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const host = '127.0.0.1:' + srv.address().port, all = [];
  const line = (p) => { const ws = new WebSocket('ws://' + host + '/api/room/' + p, { headers: { origin: 'http://' + host } }); const got = []; all.push(ws);
    ws.onmessage = (e) => got.push(JSON.parse(e.data)); ws.over = new Promise((r) => { ws.onclose = (e) => r(e.code); }); ws.got = got;
    ws.first = new Promise((ok, no) => { ws.addEventListener('message', (e) => ok(JSON.parse(e.data)), { once: true }); ws.over.then((code) => no(Object.assign(new Error('closed'), { code }))); }); ws.first.catch(() => {}); return ws; };
  try { await run({ rooms, host, line }); } finally { for (const w of all) try { w.close(); } catch (e) { /* fine */ } srv.closeAllConnections(); srv.close(); }
}
const until = async (f, what) => { for (let i = 0; i < 100; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 20)); } assert.fail('never: ' + what); };
const retakeOn = (R, room, o = {}, t = tab()) => G.retake({ dial: () => R.line('open?kind=trivia' + t.query(room)).first,
  stands: () => fetch('http://' + R.host + '/api/room/' + room.code).then((r) => r.status === 200), alive: () => true,
  now: () => Date.now(), until: ((end) => () => end)(Date.now() + 2000), wait: () => new Promise((r) => setTimeout(r, 30)), ...o });

test('relay: nobody has joined yet (the QR screen): a cut line comes back on the same code', async () => relay(async (R) => {
  const tv = R.line('open?kind=trivia'); const room = await tv.first; tv.close(); await tv.over;
  await until(() => R.rooms.rooms.get(room.code).waiting, 'the room waits');
  assert.equal(await retakeOn(R, room), 'back'); assert.equal(R.rooms.rooms.get(room.code).waiting, false);
}));
test('relay: the old line still counts as open when the screen asks: it gets the room, and the old line is told 4411', async () => relay(async (R) => {
  const tv = R.line('open?kind=trivia'); const room = await tv.first;
  const ph = R.line(room.code + '/join?t=' + 'p'.repeat(20)); await ph.first;
  assert.equal(await retakeOn(R, room), 'back'); assert.equal(await tv.over, 4411);
  assert.equal(R.rooms.rooms.get(room.code).phones, 1, 'the phone kept its seat');
}));
test('relay: a try without a number is told no while the old line still counts as open (the page before this one), and nobody is closed', async () => relay(async (R) => {
  const tv = R.line('open?kind=trivia'); const room = await tv.first;
  const t = R.line('open?kind=trivia&code=' + room.code + '&key=' + room.key); assert.equal(await t.over, 4404);
  assert.equal(R.rooms.rooms.get(room.code).waiting, false); assert.equal(tv.readyState, 1);
}));
test('relay: a try given up that lands late is told no, and the line that has the room keeps it (the Cards chat, 29 Nov 2026)', async () => relay(async (R) => {
  const tv = R.line('open?kind=trivia'); const room = await tv.first; tv.close(); await tv.over;
  await until(() => R.rooms.rooms.get(room.code).waiting, 'the room waits');
  const t = tab(), late = t.query(room), good = R.line('open?kind=trivia' + t.query(room)); assert.equal((await good.first).back, true);
  assert.equal(await R.line('open?kind=trivia' + late).over, 4404);
  good.send(JSON.stringify({ relay: 'lock', on: false })); await until(() => good.got.some((m) => m.type === 'locked'), 'the good line still answers');
}));
test('host.js: every try of one take-back has a number of its own, rising, for the room it began with', async () => {
  const at = HOST.indexOf('  const keyQuery ='), line = HOST.slice(at, HOST.indexOf('\n', at)), from = HOST.indexOf('  function takeBack('), body = HOST.slice(from, HOST.indexOf('\n  }\n', from) + 5);
  const t = tab(), asked = [], room = { code: 'ABCD', key: 'k'.repeat(24) }, key = room.key;
  await new Function('window', 'room', 'dial', 'done', `let gen = 0, reclaiming = null, retakeUntil = 0, nudge = null; const RETAKE = { limit: 1e9 };
    const roomNote = () => {}, showWhere = () => {}, lostRoom = () => {}; let end;
    const G = { retake: async (d) => { for (let i = 0; i < 3; i++) { await d.dial(); room.code = null; room.key = null; } end(); return 'stopped'; } };
    ${line}\n${body}\nreturn new Promise((r) => { end = r; takeBack(); });`)(t.win, room, async (q) => { asked.push(q); });
  assert.deepEqual(asked, [1, 2, 3].map((n) => '&code=ABCD&key=' + key + '&n=' + n));
  assert.equal(t.store.size, 0, 'the key is not put in the browser by this');
});
test('host.js: without the band script the room is still asked for, without a number, and never as a new room', () => {
  const t = tab(); delete t.win.VoidBand; assert.equal(t.query({ code: 'ABCD', key: 'k'.repeat(24) }), '&code=ABCD&key=' + 'k'.repeat(24));
  const odd = tab(); odd.win.VoidBand.ask = () => ''; assert.match(odd.query({ code: 'ABCD', key: 'x' }), /^&code=ABCD&key=x$/);
});
test('the big screen loads the band script before its own', () => {
  const h = fs.readFileSync(path.join(__dirname, '..', 'trivia', 'index.html'), 'utf8'), a = h.indexOf('<script src="/play/src/band.js"></script>');
  assert.ok(a > 0 && a < h.indexOf('<script src="src/host.js"></script>'));
});
test('relay: the room ended while the screen was away: gone', async () => relay(async (R) => {
  const tv = R.line('open?kind=trivia'); const room = await tv.first; tv.send(JSON.stringify({ relay: 'end' })); await tv.over;
  assert.equal(await retakeOn(R, room), 'gone');
}));

// ---------- is the line alive ----------
function watched(states) {
  let t = 0; const timers = [], said = { asked: 0, dead: 0 };
  const w = G.lineWatch({ ms: 5000, now: () => t, later: (f, ms) => { timers.push({ f, at: t + ms, on: true }); return timers.length; }, cancel: (n) => { timers[n - 1].on = false; }, state: () => states.now, ask: () => { said.asked++; }, dead: () => { said.dead++; } });
  return { w, said, pass: (ms) => { t += ms; for (const x of timers) if (x.on && x.at <= t) { x.on = false; x.f(); } } };
}
test('line: asked and answered is alive; asked and silent for 5 s is dead, once', () => {
  const a = watched({ now: 1 }); a.w.check(1); a.pass(1000); a.w.heard(); a.pass(60000); assert.deepEqual(a.said, { asked: 1, dead: 0 });
  const b = watched({ now: 1 }); b.w.check(1); b.w.check(1); b.pass(5000); b.pass(60000); assert.deepEqual(b.said, { asked: 1, dead: 1 });
});
test('line: stuck closing or closed is dead once its reason has had 3 s to be heard; still opening is left alone', () => {
  for (const [state, dead] of [[0, 0], [2, 1], [3, 1]]) { const a = watched({ now: state }); a.w.check(state); a.pass(2900); a.w.check(state); assert.equal(a.said.dead, 0); a.pass(200); assert.deepEqual(a.said, { asked: 0, dead }); a.pass(60000); assert.equal(a.said.dead, dead, 'once'); }
});
test('line: after a reason was heard, a later closed line is waited for and called dead as the first would be', () => { const a = watched({ now: 3 }); a.w.check(3); a.pass(1000); a.w.heard(); a.w.check(3); a.pass(3100); assert.equal(a.said.dead, 1); });
test('line: a closed line whose reason is heard is not called dead by the watch', () => { const a = watched({ now: 3 }); a.w.check(3); a.pass(1000); a.w.heard(); a.pass(60000); assert.equal(a.said.dead, 0); });
test('line: closed while a question was out: the reason still gets its 3 s', () => { const s = { now: 1 }, a = watched(s); a.w.check(1); a.pass(4000); s.now = 3; a.w.check(3); a.pass(1500); assert.equal(a.said.dead, 0); a.pass(1600); assert.equal(a.said.dead, 1); });
test('line: the question runs out on a line that has closed meanwhile: the reason still gets its 3 s', () => { const s = { now: 1 }, a = watched(s); a.w.check(1); s.now = 3; a.pass(5000); assert.equal(a.said.dead, 0); a.pass(3000); assert.equal(a.said.dead, 1); });
test('line: opened again while it waited for the reason: the new line is asked, not called dead', () => { const s = { now: 3 }, a = watched(s); a.w.check(3); s.now = 1; a.pass(3000); assert.deepEqual(a.said, { asked: 1, dead: 0 }); });
test('line: a page that slept through the reason\'s 3 s gives it another 3 s', () => { const a = watched({ now: 3 }); a.w.check(3); a.pass(300000); assert.equal(a.said.dead, 0); a.pass(3000); assert.equal(a.said.dead, 1); });
test('line: a page that slept through the wait asks again instead of calling a live line dead', () => {
  const a = watched({ now: 1 }); a.w.check(1); a.pass(300000); assert.deepEqual(a.said, { asked: 2, dead: 0 }); a.w.heard(); a.pass(60000); assert.equal(a.said.dead, 0);
  const b = watched({ now: 1 }); b.w.check(1); b.pass(300000); b.pass(5000); assert.deepEqual(b.said, { asked: 2, dead: 1 });
});
test('line: the relay answers a lock message with the state it was sent, which is the answer the screen listens for', async () => relay(async (R) => {
  const tv = R.line('open?kind=trivia'); await tv.first; for (const on of [false, true]) { tv.send(JSON.stringify({ relay: 'lock', on })); await until(() => tv.got.some((m) => m.type === 'locked' && m.on === on), 'locked ' + on); }
}));
// The real relay's rule (it answers each lock message in order) against every way presses, questions and answers can cross.
test('lock: in every crossing of presses and questions, the room ends as the last press said, and the screen agrees', () => {
  const steps = ['press', 'ask', 'deliver', 'answer']; let runs = 0;
  (function go(plan) {
    if (plan.length === 7) {
      const L = G.lockSays(); let room = false, last = false; const out = [], back = [];
      const press = () => { last = L.press(); out.push(last); }, ask = () => { const v = L.ask(); if (v !== null) out.push(v); };
      const deliver = () => { if (out.length) { room = out.shift(); back.push(room); } }, answer = () => { if (back.length) L.heard(back.shift()); };
      for (const s of plan) ({ press, ask, deliver, answer })[s]();
      while (out.length || back.length) { deliver(); answer(); }
      runs++; assert.deepEqual([room, L.on], [last, last], plan.join(' ')); return;
    }
    for (const s of steps) go(plan.concat(s));
  })([]);
  assert.equal(runs, 4 ** 7);
});
test('lock: a line opened again owes nothing: a press lost with the old line is not sent later, and a locked room is heard', () => {
  const a = G.lockSays(); a.press(); a.fresh(); assert.equal(a.ask(), false); a.heard(false); assert.equal(a.on, false);
  const b = G.lockSays(); b.fresh(); b.heard(true); assert.deepEqual([b.on, b.ask()], [true, true]); b.heard(true); assert.equal(b.press(), false);
});
test('the big screen has one pagehide listener', () => {
  assert.equal(fs.readFileSync(path.join(__dirname, '..', 'trivia', 'src', 'host.js'), 'utf8').split("addEventListener('pagehide'").length - 1, 1);
});

// ---------- the phone page's own script ----------
function phone() {
  const els = {}, timers = [], lines = [];
  const el = (id) => els[id] || (els[id] = { id, hidden: id !== 'note', textContent: '', value: '', className: '', style: {}, dataset: {}, children: [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {}, removeAttribute() {}, setAttribute() {}, appendChild() {}, append() {}, focus() {}, pause() {}, load() {}, play: async () => {} });
  const ctx = { document: { getElementById: el, querySelectorAll: () => [], createElement: () => el('x' + Math.random()), addEventListener() {}, hidden: false }, location: { search: '?r=KX7P', protocol: 'https:', host: 'x' },
    navigator: {}, sessionStorage: { getItem: () => null, setItem() {} }, crypto: require('crypto').webcrypto, URLSearchParams, addEventListener() {}, console,
    setInterval: () => 1, setTimeout: (f, ms) => { timers.push({ f, ms, on: true }); return timers.length; }, clearTimeout: (n) => { if (timers[n - 1]) timers[n - 1].on = false; },
    WebSocket: function () { lines.push(this); this.readyState = 1; this.send = () => {}; } };
  ctx.window = ctx; ctx.TriviaGame = G;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'trivia', 'src', 'phone.js'), 'utf8'), ctx);
  const say = (m) => lines[0].onmessage({ data: JSON.stringify(m) });
  return { say, el, drop: (code) => lines[0].onclose({ code }), waiting: () => timers.filter((t) => t.on && t.ms > 60000), shown: () => ['note', 'name', 'wait', 'ask', 'res', 'end'].filter((id) => !el(id).hidden).join() };
}
test('phone: a screen that stepped away leaves "One moment", which ends by itself after the room\'s wait', () => {
  const p = phone(); p.say({ type: 'hello', seat: 1 }); p.say({ type: 'host-away' });
  assert.equal(p.el('note-h').textContent, 'One moment'); assert.equal(p.waiting().length, 1);
  assert.ok(p.waiting()[0].ms > 5 * 60 * 1000 && p.waiting()[0].ms < 7 * 60 * 1000, 'a little past the 5 minutes');
  p.waiting()[0].f(); assert.equal(p.el('note-h').textContent, 'The big screen did not come back'); assert.equal(p.el('note-a').hidden, false);
  p.say({ type: 't-you', seat: 1, name: 'Player 1', named: true }); p.say({ type: 't-wait', text: 'The game starts soon.' });
  assert.equal(p.shown(), 'wait', 'a screen that comes back late still brings the phone back');
});
test('phone: the screen coming back stops the wait, and a phone that was typing its name is back on its name', () => {
  const p = phone(); p.say({ type: 't-you', seat: 1, name: 'Player 1', named: false }); assert.equal(p.shown(), 'name');
  p.say({ type: 'host-away' }); assert.equal(p.shown(), 'note'); p.say({ type: 'host-back' });
  assert.equal(p.waiting().length, 0); assert.equal(p.shown(), 'name');
});
test('phone: two drops in a row still bring a phone back to its name, and its own line closing ends the wait', () => {
  const p = phone(); p.say({ type: 't-you', seat: 1, name: 'Player 1', named: false }); p.say({ type: 'host-away' }); p.say({ type: 'host-away' }); p.say({ type: 'host-back' });
  assert.equal(p.shown(), 'name'); p.say({ type: 'host-away' }); p.drop(4410);
  assert.equal(p.waiting().length, 0); assert.equal(p.el('note-h').textContent, 'The big screen closed');
});
test('phone: a finished game keeps its score when the screen goes away', () => {
  const p = phone(); p.say({ type: 't-end', score: 900, place: 1, of: 2 }); p.say({ type: 'host-away' });
  assert.equal(p.shown(), 'end'); assert.equal(p.waiting().length, 0);
});
