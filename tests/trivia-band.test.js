// One band, Trivia's half (Bryan, 29 Nov 2026: "once a group is connected. They need to be able to switch games and stay
// connected", "One band", "A, build it": the phones come along as Trivia opens). Run: node --test tests/trivia-band.test.js
// The big screen's own phone-room lines (trivia/src/host.js) and the real phone page's script run here against the real relay
// (play/rooms) over real sockets on this PC, with a stand-in page and one tab's storage. Not covered here: a browser, the
// Cloudflare Worker, a real phone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const vm = require('vm');
const G = require('../trivia/src/game');
const W = require('../trivia/src/words');
const { createRooms } = require('../play/rooms/local');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const HOST = read('trivia/src/host.js'), PHONE = read('trivia/src/phone.js'), BAND = read('play/src/band.js');
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 200; i++) { if (f()) return; await nap(20); } assert.fail('never: ' + what); };
const cut = (a, b) => { const i = HOST.indexOf(a), j = HOST.indexOf(b, i); assert.ok(i >= 0 && j > i, 'host.js still has: ' + a); return HOST.slice(i, j); };

async function relay(run) {
  const rooms = createRooms(), all = [];
  const srv = http.createServer((q, r) => rooms.lookup(q, r, q.url.split('/').pop()));
  srv.on('upgrade', (q, s) => rooms.upgrade(q, s));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const host = '127.0.0.1:' + srv.address().port;
  const line = (p) => { const ws = new WebSocket('ws://' + host + '/api/room/' + p, { headers: { origin: 'http://' + host } }); all.push(ws); ws.got = []; ws.codes = []; ws.addEventListener('message', (e) => ws.got.push(JSON.parse(e.data))); ws.addEventListener('close', (e) => ws.codes.push(e.code)); ws.addEventListener('error', () => {}); return ws; };
  const R = { pages: [], rooms, host, line, all, get only() { return [...rooms.rooms.values()][0]; }, phone: (code, t) => line(code + '/join?t=' + t.repeat(20)), heard: (ws) => ws.got.map((m) => m.type) };
  try { await run(R); } finally { for (const p of R.pages) p.stop(); for (const w of all) try { w.close(); } catch (e) { /* fine */ } srv.closeAllConnections(); srv.close(); }
}
// One tab's storage, and a script's band on it (a new page in the same tab reads the same store).
const tab = () => new Map();
function bandOf(store) {
  const win = { sessionStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } };
  vm.runInNewContext(BAND, { self: win }); return win.VoidBand;
}
// The screen's page in PLAY: opens the room, keeps its key in the tab, as play/src/phones.js does.
async function playPage(R, store) {
  const band = bandOf(store), k = band.kept(), ws = R.line('open?kind=pad' + (k ? band.ask(k) : ''));
  await until(() => ws.got.length || ws.codes.length, 'PLAY hears'); const r = ws.got[0]; if (r) band.keep({ code: r.code, key: r.key }); return { ws, r, band };
}
// Trivia's page: the phone room's own lines of host.js.
function triviaPage(R, store, o = {}) {
  const els = {}, on = {}, log = [], urls = [], el = (id) => els[id] || (els[id] = { hidden: false, textContent: '', innerHTML: '', title: '', disabled: false, classList: { add() {}, remove() {}, toggle() {} }, appendChild() {}, focus() {}, addEventListener() {} });
  const win = { VoidBand: o.noBand ? undefined : bandOf(store), PlayQR: { svg: (u) => 'QR ' + u } };
  const doc = { visibilityState: 'visible', getElementById: el, createElement: () => ({ addEventListener() {} }), addEventListener: (n, f) => { (on['document ' + n] = on['document ' + n] || []).push(f); } };
  const add = (n, f) => { (on[n] = on[n] || []).push(f); };
  const code = cut('  // ---------- the phone room ----------', '  function fromPhone(seat, msg)') + cut('  function present()', '  function removePlayer(seat)');
  const page = new Function('$', 'G', 'W', 'window', 'document', 'location', 'addEventListener', 'matchMedia', 'fetch', 'WebSocket', 'setInterval', 'clearInterval', 'log', 'me', `
    let phase = 'setup', game = null; const opts = () => ({ band: 'family' }), reveal = () => {}, questionMsg = () => ({ type: 't-q' }), endMsg = () => ({}), betAsk = () => ({}), pickerLine = () => '', showBets = () => {}, picker = () => null;
    const fromPhone = (seat, msg) => log.push(['phone', seat, msg]);
    ${code}
    return { room, openRoom, lostRoom, arrive: typeof arrive === 'function' ? arrive : () => {}, reclaiming: () => !!reclaiming, stop: () => { gen++; room.ws = room.key = room.code = null; }, setPhase: (p, g) => { phase = p; game = g === undefined ? game : g; }, stateFor, present };`)(
    el, G, W, win, doc, { protocol: 'http:', host: R.host, origin: 'http://' + R.host, pathname: '/trivia/' }, add, () => ({ matches: !!o.touch }), (u) => fetch('http://' + R.host + u).catch(() => Promise.reject(new Error('no'))),
    class extends WebSocket { constructor(u) { super(u, { headers: { origin: 'http://' + R.host } }); R.all.push(this); urls.push(String(u)); } }, () => 0, () => {}, log);
  Object.assign(page, { urls }); R.pages.push(page); page.el = el; page.store = store; page.log = log;
  page.fire = (n, e = {}) => { for (const f of on[n] || []) f(e); };
  // The page goes: what a link, a closed tab or the browser's own keeping of a page looks like from inside.
  page.click = (a) => page.fire('click', { button: 0, defaultPrevented: false, target: { closest: (s) => (s === 'a[href]' ? { origin: 'http://' + R.host, pathname: '/play/', target: '', hasAttribute: () => false, ...a } : null) }, ...(a && a.event) });
  page.leave = (e = {}) => page.fire('pagehide', { persisted: false, ...e });
  return page;
}
const inGroup = async (R, store, seats) => { const p = await playPage(R, store), phones = []; for (const t of seats) { const ph = R.phone(p.r.code, t); await until(() => ph.got.length, 'phone in'); phones.push(ph); } return { play: p, phones, code: p.r.code }; };

test('PLAY to Trivia: the page that opens takes the group, the phones are told at once, and come back in their own seats', async () => relay(async (R) => {
  const s = tab(), g = await inGroup(R, s, ['a', 'b']); g.play.ws.close(); await until(() => R.only.waiting, 'PLAY let go');
  const t = triviaPage(R, s); t.arrive(); await until(() => t.room.ws && t.room.ws.readyState === 1 && !t.reclaiming(), 'Trivia has the room');
  assert.equal(t.room.code, g.code); assert.equal(R.only.kind, 'trivia'); assert.equal(R.rooms.rooms.size, 1);
  for (const ph of g.phones) await until(() => ph.got.some((m) => m.type === 'moved' && m.kind === 'trivia'), 'moved');
  const back = R.phone(g.code, 'b'); await until(() => back.got.length > 2, 'seat 2 back'); assert.equal(back.got[0].seat, 2);
  assert.deepEqual(back.got.filter((m) => m.msg || m.type === 't-you' || m.type === 't-wait').map((m) => (m.msg || m).text).filter(Boolean), ['You are in. The game is being picked.']);
  const one = R.phone(g.code, 'a'); await until(() => t.present().length === 2, 'both listed'); assert.equal(one.got[0].seat, 1);
  assert.equal(t.el('with').textContent, '2 phones with you');
}));
test('the old page has not been noticed going yet: Trivia still gets the group, and PLAY hears 4411', async () => relay(async (R) => {
  const s = tab(), g = await inGroup(R, s, ['a']); const t = triviaPage(R, s); t.arrive(); await until(() => t.room.ws && !t.reclaiming(), 'has it');
  await until(() => g.play.ws.codes.length, 'PLAY closed'); assert.equal(g.play.ws.codes[0], 4411); assert.equal(t.room.code, g.code);
}));
test('Start finds the group: the code on the QR screen is the group\'s', async () => relay(async (R) => {
  const s = tab(), g = await inGroup(R, s, ['a']); g.play.ws.close(); const t = triviaPage(R, s); t.arrive(); await until(() => t.room.ws && !t.reclaiming(), 'has it');
  assert.equal(t.el('code').textContent, g.code); assert.match(t.el('qr').innerHTML, new RegExp('r=' + g.code));
}));
test('no group: no room is opened until Start', async () => relay(async (R) => {
  const t = triviaPage(R, tab()); t.arrive(); await nap(200); assert.equal(t.urls.length, 0); assert.equal(t.room.code, null);
}));
test('the group ended while the screen was away: forgotten, nothing shown, and Start opens a room of its own', async () => relay(async (R) => {
  const s = tab(), g = await inGroup(R, s, ['a']); g.play.ws.send(JSON.stringify({ relay: 'end' })); await until(() => ![...R.rooms.rooms.values()].some((r) => r.open), 'ended');
  const t = triviaPage(R, s); t.arrive(); await until(() => !t.reclaiming() && !t.room.code, 'let go'); assert.equal(s.size, 0); assert.equal(t.el('with').textContent, '');
  await t.openRoom(); assert.equal(R.rooms.rooms.get(t.room.code).kind, 'trivia'); assert.notEqual(t.room.code, g.code); assert.equal(bandOf(s).kept().code, t.room.code, 'and that room is the group\'s from now on');
}));
test('a relay that does not move rooms: closed without ending it, forgotten, nobody asked again', async () => relay(async (R) => {
  const s = tab(), g = await inGroup(R, s, ['a']); g.play.ws.close(); await until(() => R.only.waiting, 'waits');
  const real = R.only.reclaim; R.only.reclaim = function (sock, k, as, n) { return real.call(this, sock, k, undefined, n); };
  const t = triviaPage(R, s); t.arrive(); await until(() => !t.reclaiming() && !t.room.code, 'let go'); await nap(100);
  assert.equal(R.only.kind, 'pad'); assert.equal(R.only.waiting, true, 'it waits, not ended'); assert.equal(s.size, 0);
}));
test('the same room taken by another page (a copied tab): this one stops, keeps no key, asks no more', async () => relay(async (R) => {
  const s = tab(), g = await inGroup(R, s, ['a']); g.play.ws.close(); const t = triviaPage(R, s); t.arrive(); await until(() => t.room.ws && !t.reclaiming(), 'has it');
  const copy = new Map(s), b = bandOf(copy), other = R.line('open?kind=trivia' + b.ask(b.kept())); await until(() => other.got.length, 'the copy has it'); await until(() => !t.room.ws, 'this one stopped');
  const n = t.urls.length; assert.equal(s.size, 0); await nap(1500); assert.equal(t.urls.length, n); t.fire('document visibilitychange'); await nap(100); assert.equal(t.urls.length, n); assert.equal(other.codes.length, 0);
}));

// ---------- leaving ----------
const arrived = async (R, s, o) => { const g = await inGroup(R, s, ['a']); g.play.ws.close(); const t = triviaPage(R, s, o); t.arrive(); await until(() => t.room.ws && !t.reclaiming(), 'has it'); g.ph = R.phone(g.code, 'a'); await until(() => t.present().length === 1, 'phone in'); g.t = t; return g; };
test('leaving by a link hands the group on: PLAY takes it back, the phone is told, its seat kept', async () => relay(async (R) => {
  const s = tab(), g = await arrived(R, s); g.t.click(); g.t.leave(); await until(() => R.only && R.only.waiting, 'it waits'); await until(() => R.heard(g.ph).includes('host-away'), 'stepped away');
  const p = await playPage(R, s); assert.equal(p.r.code, g.code); assert.equal(R.only.kind, 'pad'); await until(() => g.ph.got.some((m) => m.type === 'moved' && m.kind === 'pad'), 'moved back');
  const back = R.phone(g.code, 'a'); await until(() => back.got.length, 'back'); assert.equal(back.got[0].seat, 1);
}));
test('a tab closed on a computer still ends the room at once, and keeps no key (his to choose, not changed)', async () => relay(async (R) => {
  const s = tab(), g = await arrived(R, s); g.t.leave(); await until(() => ![...R.rooms.rooms.values()].some((r) => r.open), 'ended'); await until(() => R.heard(g.ph).includes('host-gone') || g.ph.codes.includes(4410), 'the phone is told'); assert.equal(s.size, 0);
}));
test('what is not a way to another page here does not hand the group on: another site, a new tab, a stopped click, a click long ago', async () => {
  for (const a of [{ origin: 'https://kids.example' }, { target: '_blank' }, { event: { defaultPrevented: true } }, { event: { button: 1 } }, { event: { ctrlKey: true } }, { hasAttribute: () => true }, 'old'])
    await relay(async (R) => { const s = tab(), g = await arrived(R, s), real = Date.now; if (a === 'old') { Date.now = () => real() - 60000; g.t.click(); Date.now = real; } else g.t.click(a); g.t.leave(); await until(() => ![...R.rooms.rooms.values()].some((r) => r.open), 'ended: ' + JSON.stringify(a)); });
});
test('a touch screen never ends it by leaving', async () => relay(async (R) => {
  const s = tab(), g = await arrived(R, s, { touch: true }); g.t.leave(); assert.equal(R.heard(g.ph).includes('host-gone'), false); await nap(200); assert.equal(R.only.open, true); assert.equal(s.size, 1);
}));
test('a page the browser kept (Back): it takes the group again when shown, and does not take one that has ended', async () => relay(async (R) => {
  const s = tab(), g = await arrived(R, s); g.t.click(); g.t.leave({ persisted: true }); await until(() => R.only.waiting, 'waits'); const p = await playPage(R, s); assert.equal(R.only.kind, 'pad');
  assert.equal(bandOf(s).kept().code, g.code, 'the kept page did not throw the group\'s key away'); p.ws.close(); await until(() => R.only.waiting, 'PLAY gone');
  g.t.fire('pageshow', { persisted: true }); await until(() => g.t.room.ws && !g.t.reclaiming(), 'Trivia has it again'); assert.equal(R.only.kind, 'trivia'); assert.equal(g.t.room.code, g.code);
  g.t.leave({ persisted: true }); await until(() => R.only.waiting, 'waits again'); const q = await playPage(R, s); q.ws.send(JSON.stringify({ relay: 'end' })); q.band.keep(null); await until(() => ![...R.rooms.rooms.values()].some((r) => r.open), 'ended there');
  const n = g.t.urls.length; g.t.fire('pageshow', { persisted: true }); await nap(300); assert.equal(g.t.room.code, null); assert.equal(g.t.urls.length, n, 'nothing asked for');
}));
test('a page the browser kept, and the tab now holds another group: that one is taken', async () => relay(async (R) => {
  const s = tab(), g = await arrived(R, s); g.t.click(); g.t.leave({ persisted: true }); const old = R.line('open?kind=pad' + bandOf(s).ask(bandOf(s).kept())); await until(() => old.got.length, 'PLAY'); old.send(JSON.stringify({ relay: 'end' })); bandOf(s).keep(null); await until(() => ![...R.rooms.rooms.values()].some((r) => r.open), 'ended');
  const p = await playPage(R, s); p.ws.close(); await until(() => R.rooms.rooms.get(p.r.code).waiting, 'new group waits'); g.t.fire('pageshow', { persisted: true }); await until(() => g.t.room.ws && !g.t.reclaiming(), 'taken'); assert.equal(g.t.room.code, p.r.code); assert.notEqual(p.r.code, g.code);
}));
test('a browser that keeps nothing for the tab: the room is still the page\'s own, as before', async () => relay(async (R) => {
  const s = { has: () => false, get: () => null, set() { throw new Error('private'); }, delete() {}, size: 0 }, t = triviaPage(R, s); await t.openRoom(); const code = t.room.code; assert.ok(code);
  t.leave({ persisted: true }); await until(() => R.only.waiting, 'waits'); t.fire('pageshow', { persisted: true }); await until(() => t.room.ws && !t.reclaiming(), 'back'); assert.equal(t.room.code, code);
}));
test('without the band script: rooms open and are taken back as before, and nothing is asked for on arrival', async () => relay(async (R) => {
  const t = triviaPage(R, tab(), { noBand: true }); t.arrive(); assert.equal(t.room.code, null); await t.openRoom(); assert.ok(t.room.code); t.click(); t.leave(); await until(() => ![...R.rooms.rooms.values()].some((r) => r.open), 'ended: there is nobody to hand it to');
}));
test('what a phone is told while it waits: the game being picked, starting, or out loud', async () => relay(async (R) => {
  const t = triviaPage(R, tab()), p = { seat: 1 }, say = (ph, g) => { t.setPhase(ph, g); return t.stateFor(p).text; };
  assert.match(say('setup', null), /being picked/); assert.match(say('lobby', { opts: { phones: true } }), /starts soon/); assert.match(say('ask', { opts: { phones: false } }), /out loud/);
}));

// ---------- the phone ----------
function phone(search = '?r=KX7P') {
  const els = {}, lines = [], went = [], on = {};
  const el = (id) => els[id] || (els[id] = { id, hidden: id !== 'note', textContent: '', value: '', className: '', style: {}, dataset: {}, children: [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener: (n, f) => { on[id + ' ' + n] = f; }, removeAttribute() {}, setAttribute() {}, appendChild() {}, append() {}, focus() {}, pause() {}, load() {}, play: async () => {} });
  const ctx = { document: { getElementById: el, querySelectorAll: () => [], createElement: () => el('x' + Math.random()), addEventListener() {}, hidden: false }, location: { search, protocol: 'https:', host: 'x', replace: (u) => went.push(u) },
    navigator: {}, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, crypto: require('crypto').webcrypto, URLSearchParams, addEventListener() {}, console, setTimeout: () => 1, clearTimeout() {},
    WebSocket: function (u) { lines.push(this); this.url = u; this.readyState = 1; this.send = () => {}; } };
  ctx.window = ctx; ctx.self = ctx; ctx.TriviaGame = G; vm.createContext(ctx); vm.runInContext(BAND, ctx); vm.runInContext(PHONE, ctx);
  return { say: (m) => lines[0].onmessage({ data: JSON.stringify(m) }), drop: (code) => lines[0].onclose({ code }), el, went, lines, press: (id) => on[id + ' click'](), shown: () => ['note', 'name', 'wait', 'ask', 'res', 'end'].filter((id) => !el(id).hidden).join() };
}
test('phone: the screen moved: the phone goes to that room\'s page, with its code, and does not try to come back here', () => {
  for (const [kind, to] of [['pad', '/play/pad.html?r=KX7P'], ['cards', '/cards/hand?r=KX7P']]) { const p = phone(); p.say({ type: 'hello', seat: 1, kind: 'trivia' }); p.say({ type: 'moved', kind }); assert.deepEqual(p.went, [to]); p.drop(1006); assert.equal(p.lines.length, 1); assert.notEqual(p.el('note-h').textContent, 'Reconnecting'); }
});
test('phone: asleep through the move, it hears the room\'s kind as it comes back and goes then', () => { const p = phone(); p.say({ type: 'hello', seat: 1, kind: 'pad' }); assert.deepEqual(p.went, ['/play/pad.html?r=KX7P']); });
test('phone: moved while the screen had stepped away, or after the game ended, it still goes', () => {
  const p = phone(); p.say({ type: 'host-away' }); p.say({ type: 'moved', kind: 'pad' }); assert.equal(p.went.length, 1);
  const q = phone(); q.say({ type: 't-end', score: 1, place: 1, of: 1 }); q.say({ type: 'host-away' }); q.say({ type: 'moved', kind: 'pad' }); assert.equal(q.went.length, 1);
});
test('phone: it goes nowhere for its own room, a room outside the band, or a word it does not know', () => {
  for (const m of [{ type: 'hello', seat: 1, kind: 'trivia' }, { type: 'hello', seat: 1 }, { type: 'moved', kind: 'trivia' }, { type: 'moved', kind: 'talk' }, { type: 'moved', kind: 'https://x.example' }, { type: 'moved' }, { type: 'moved', kind: '__proto__' }]) { const p = phone(); p.say(m); assert.deepEqual(p.went, [], JSON.stringify(m)); }
});
test('phone: it says what the screen last said while it waits, after a nickname or none', () => {
  const p = phone(); p.say({ type: 't-you', seat: 1, name: 'Player 1', named: false }); assert.equal(p.shown(), 'name'); p.say({ type: 't-wait', text: 'You are in. The game is being picked.' }); assert.equal(p.shown(), 'name');
  p.press('skip'); assert.equal(p.shown(), 'wait'); assert.equal(p.el('wait-p').textContent, 'You are in. The game is being picked.');
});
test('both pages load the band script before their own', () => {
  for (const [f, own] of [['trivia/index.html', 'src/host.js'], ['trivia/phone.html', 'src/phone.js']]) { const h = read(f), a = h.indexOf('<script src="/play/src/band.js"></script>'); assert.ok(a > 0 && a < h.indexOf('<script src="' + own + '"></script>'), f); }
});
