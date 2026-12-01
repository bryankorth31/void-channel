// Trivia's phone page: its own line asked whether it is alive (F37), the same phone in a new tab (F38), a phone turned away by
// the lock (F39), and a nickname that comes along when the group moves (Bryan, 29 Nov 2026: "all, finish pls").
// Run: node --test tests/trivia-phone.test.js
// The real phone page's script runs here with a stand-in page, a pretend clock and stand-in lines. Not covered here: the
// relay (tests/trivia-band.test.js), a browser, a real phone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const G = require('../trivia/src/game');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const PHONE = read('trivia/src/phone.js'), BAND = read('play/src/band.js'), MEMORY = read('assets/brand/memory/memory.js');
const CODE = 'KX7P';

// One browser: what it keeps for good. Each tab has its own storage beside it.
const box = (m = new Map(), o = {}) => ({ m, getItem: (k) => { if (o.deny) throw new Error('denied'); return m.has(k) ? m.get(k) : null; }, setItem: (k, v) => { if (o.deny) throw new Error('denied'); m.set(k, String(v)); }, removeItem: (k) => { if (o.deny) throw new Error('denied'); m.delete(k); } });
const browser = (o) => ({ local: box(new Map(), o), tab: () => box(new Map(), o), clock: { now: 1e12 } });
function open(b, o = {}) {
  const els = {}, jobs = [], lines = [], on = {}, went = [], tab = o.tab || b.tab(), clock = b.clock;
  const el = (id) => els[id] || (els[id] = { id, hidden: id !== 'note', textContent: '', value: '', className: '', style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener: (n, f) => { on[id + ' ' + n] = f; }, removeAttribute() {}, setAttribute() {}, appendChild() {}, append() {}, focus() {}, pause() {}, load() {}, play: async () => {} });
  const doc = { hidden: false, getElementById: el, querySelectorAll: () => [], createElement: () => el('x' + Math.random()), addEventListener: (n, f) => { (on['doc ' + n] = on['doc ' + n] || []).push(f); } };
  const at = (f, ms, every) => { jobs.push({ f, t: clock.now + ms, every, on: true }); return jobs.length; };
  class FakeDate extends Date { static now() { return clock.now; } }
  const ctx = { document: doc, location: { search: '?r=' + (o.code || CODE), protocol: 'https:', host: 'x', replace: (u) => went.push(u), reload() {} }, navigator: {}, sessionStorage: tab, localStorage: b.local, crypto: require('crypto').webcrypto, URLSearchParams, console, Date: FakeDate,
    addEventListener: (n, f) => { (on[n] = on[n] || []).push(f); }, setTimeout: (f, ms) => at(f, ms, 0), setInterval: (f, ms) => at(f, ms, ms), clearTimeout: (n) => { if (jobs[n - 1]) jobs[n - 1].on = false; }, clearInterval: (n) => { if (jobs[n - 1]) jobs[n - 1].on = false; },
    WebSocket: function (u) { const l = this; l.url = u; l.sent = []; l.readyState = 1; l.closed = false; l.send = (t) => l.sent.push(JSON.parse(t)); l.close = () => { l.closed = true; l.readyState = 3; }; lines.push(l); } };
  ctx.window = ctx.self = ctx; ctx.TriviaGame = G; vm.createContext(ctx); vm.runInContext(BAND, ctx); if (!o.noBlock) vm.runInContext(MEMORY, ctx); vm.runInContext(PHONE, ctx);
  const p = { el, lines, went, tab, doc, get line() { return lines[lines.length - 1]; }, on,
    say: (m, l) => { const x = l || p.line; if (x.onmessage) x.onmessage({ data: JSON.stringify(m) }); }, drop: (code, l) => { const x = l || p.line; x.readyState = 3; if (x.onclose) x.onclose({ code }); },
    go: (ms) => { for (const end = clock.now + ms; clock.now < end;) { clock.now += 250; for (const j of jobs.slice()) if (j.on && j.t <= clock.now) { if (j.every) j.t += j.every; else j.on = false; j.f(); } } },
    sleep: (ms) => { clock.now += ms; }, look: () => { doc.hidden = false; for (const f of on['doc visibilitychange'] || []) f(); }, hide: () => { doc.hidden = true; for (const f of on['doc visibilitychange'] || []) f(); },
    pings: (l) => (l || p.line).sent.filter((m) => m.type === 't-ping').length, pong: () => p.say({ type: 't-pong' }), token: () => new URL(p.line.url).searchParams.get('t'),
    name: (v) => { el('name-i').value = v; on['name-f submit']({ preventDefault() {} }); }, skip: () => on['skip click'](), shown: () => ['note', 'name', 'wait', 'ask', 'res', 'end'].filter((id) => !el(id).hidden).join(), his: () => lines.flatMap((l) => l.sent).filter((m) => m.type === 't-hi').map((m) => m.name),
    join: (named) => { p.say({ type: 'hello', seat: 1, kind: 'trivia' }); p.say({ type: 't-you', seat: 1, name: 'Player 1', named: !!named }); p.say({ type: 't-wait', text: 'You are in. The game starts soon.' }); } };
  return p;
}

// ---------- F37: is this phone's line alive ----------
test('F37: the phone asks the screen when it is told who it is, and then every 25 s in view', () => {
  const p = open(browser()); p.join(); assert.equal(p.pings(), 1); p.pong(); p.go(24000); assert.equal(p.pings(), 1); p.go(2000); assert.equal(p.pings(), 2); p.pong(); p.go(26000); assert.equal(p.pings(), 3); assert.equal(p.lines.length, 1);
});
test('F37: a line that died with nobody told: asked on looking at the phone again, 5 s of silence, then a new line with the same seat', () => {
  const p = open(browser()), seat = p.token(); p.join(); p.pong(); const old = p.line; p.go(3000); p.look(); p.go(5500); assert.equal(p.lines.length, 2); assert.equal(old.closed, true); assert.equal(p.token(), seat);
  assert.equal(old.onclose, null, 'the dead line cannot say anything later'); p.join(true); assert.equal(p.shown(), 'wait'); p.pong(); p.go(5500); assert.equal(p.lines.length, 2);
});
test('F37: an answered question is alive, and anything heard is an answer', () => {
  const p = open(browser()); p.join(); p.pong(); p.go(3000); p.look(); p.go(1000); p.pong(); p.go(10000); assert.equal(p.lines.length, 1); p.go(20000); p.say({ type: 't-wait', text: 'x' }); p.go(4000); assert.equal(p.lines.length, 1);
});
test('F37: a screen that does not answer these (an older page) is never judged', () => { const p = open(browser()); p.join(); p.go(120000); p.look(); p.go(60000); assert.equal(p.lines.length, 1); });
test('F37: a new line is judged only after its own first answer, so a screen gone quiet does not make it loop', () => {
  const p = open(browser()); p.join(); p.pong(); p.go(3000); p.look(); p.go(5500); assert.equal(p.lines.length, 2); p.say({ type: 'hello', seat: 1, kind: 'trivia' }); p.go(300000); p.look(); p.go(60000); assert.equal(p.lines.length, 2);
});
test('F37: while the screen has stepped away nothing is asked, and its line is not called dead; asked again when it is back', () => {
  const p = open(browser()); p.join(); p.pong(); p.say({ type: 'host-away' }); const n = p.pings(); p.go(120000); p.look(); p.go(20000); assert.equal(p.pings(), n); assert.equal(p.lines.length, 1);
  p.say({ type: 'host-back' }); p.join(true); p.look(); assert.ok(p.pings() > n); p.go(6000); assert.equal(p.lines.length, 2);
});
test('F37: the question asked just before the screen stepped away is not held against the line', () => { const p = open(browser()); p.join(); p.pong(); p.go(3000); p.look(); p.say({ type: 'host-away' }); p.go(20000); assert.equal(p.lines.length, 1); });
test('F37: out of view nothing is asked, and a phone nobody has touched for 20 minutes stops asking (asking keeps a room open)', () => {
  const p = open(browser()); p.join(); p.pong(); p.hide(); const n = p.pings(); p.go(300000); assert.equal(p.pings(), n); p.look(); p.pong();
  const answer = (ms) => { for (let i = 0; i < ms; i += 1000) { p.go(1000); p.pong(); } }; answer(21 * 60 * 1000); const m = p.pings(); answer(5 * 60 * 1000); assert.equal(p.pings(), m); for (const f of p.on.pointerdown || []) f(); answer(60000); assert.ok(p.pings() > m);
});
test('F37: a page that slept through the wait asks again instead of calling a live line dead', () => { const p = open(browser()); p.join(); p.pong(); p.go(3000); p.look(); p.sleep(120000); p.go(500); assert.equal(p.lines.length, 1); p.pong(); p.go(10000); assert.equal(p.lines.length, 1); });
test('F37: a line the browser already knows is closed, with the page not told, is opened again', () => { const p = open(browser()); p.join(); p.pong(); p.line.readyState = 3; p.look(); p.go(1000); assert.equal(p.lines.length, 1, 'the reason may still be on its way'); p.go(3000); assert.equal(p.lines.length, 2); p.line.readyState = 3; p.look(); p.go(4000); assert.equal(p.lines.length, 3, 'before any answer too'); });
// A page that wakes up can see its line closed before the browser hands it the reason. Seen on real pages on this PC, 30 Nov
// 2026: the phone opened a new line at once, never heard that it was removed, and was back in.
for (const [what, code, says] of [['removed', 4403, /removed this phone/], ['another tab took the seat', 4411, /another tab/], ['the screen closed', 4410, /closed/], ['the game is gone', 4404, /No game/]])
  test('F37: waking up with the line closed and the reason still on its way (' + what + '): it waits for the reason and goes by it', () => {
    for (const wake of ['look', 'beat', 'slept through the wait']) {
      const p = open(browser()); p.join(); p.pong(); if (wake === 'slept through the wait') { p.go(3000); p.look(); p.sleep(120000); p.line.readyState = 3; p.go(250); } else { p.line.readyState = 3; if (wake === 'look') p.look(); else p.go(5250); }
      assert.equal(p.lines.length, 1, wake); p.drop(code); p.go(60000); p.look(); p.go(60000); assert.equal(p.lines.length, 1, wake); assert.match(p.el('note-h').textContent, says);
    }
  });
test('F37: many looks while it waits for the reason open one line, not many', () => { const p = open(browser()); p.join(); p.pong(); p.line.readyState = 3; for (let i = 0; i < 5; i++) { p.look(); p.go(200); } p.go(4000); assert.equal(p.lines.length, 2); });
test('F37: an ended page stays ended', () => { for (const code of [4403, 4410, 4408]) { const p = open(browser()); p.join(); p.pong(); p.drop(code); p.look(); p.go(120000); assert.equal(p.lines.length, 1, String(code)); } });

test('F37: a game going on is use of the phone: a question that comes keeps it asking', () => {
  const p = open(browser()); p.join(); p.pong(); for (let i = 0; i < 30 * 60; i++) { p.go(1000); p.pong(); if (i % 60 === 0) p.say({ type: 't-q', n: i / 60, of: 30, q: 'x', kind: 'year', min: 1950, max: 2020, secs: 20 }); } const m = p.pings(); for (let i = 0; i < 60; i++) { p.go(1000); p.pong(); } assert.ok(p.pings() > m);
});

// ---------- F38: the same phone in a new tab ----------
test('F38: the same phone opening the link in a new tab takes its own seat, and the first tab says so and stops', () => {
  const b = browser(), a = open(b), seat = a.token(); a.join(); const c = open(b); assert.equal(c.token(), seat); a.drop(4411); assert.equal(a.shown(), 'note'); assert.match(a.el('note-h').textContent, /another tab/i); a.go(120000); a.look(); a.go(60000); assert.equal(a.lines.length, 1);
});
test('F38: another game, another seat; and nothing that names the phone is kept past a night', () => {
  const b = browser(), a = open(b), seat = a.token(); assert.notEqual(open(b, { code: 'ABCD' }).token(), seat); const b2 = browser(), x = open(b2), s = x.token(); b2.clock.now += 5 * 3600 * 1000; assert.notEqual(open(b2).token(), s);
  assert.equal([...b2.local.m.keys()].join(), 'voidtv:trivia-seat');
});
test('F38: the tab\'s own seat comes first (a seat that came along from PLAY), and a new tab then has that one', () => {
  const b = browser(), t = b.tab(); t.setItem('voidtv-seat', 'p'.repeat(24)); const a = open(b, { tab: t }); assert.equal(a.token(), 'p'.repeat(24)); assert.equal(open(b).token(), 'p'.repeat(24));
});
test('F38: a seat that does not look like one is not used', () => { for (const v of ['{', '{}', 'null', JSON.stringify({ code: CODE, t: 'x', at: 1e12 }), JSON.stringify({ code: CODE, t: '<b>' + 'a'.repeat(20), at: 1e12 })]) { const b = browser(); b.local.setItem('voidtv:trivia-seat', v); assert.match(open(b).token(), /^[0-9a-f]{32}$/, v); } });
test('F38: a browser that keeps nothing still plays', () => { const b = browser({ deny: true }), a = open(b); assert.match(a.token(), /^[0-9a-f]{32}$/); a.join(); assert.equal(a.shown(), 'name'); a.name('Sam'); assert.deepEqual(a.his(), ['Sam']); });

// ---------- what is kept is taken away again (Bryan, 30 Nov 2026: "Yes, fix both") ----------
const seatKept = (b) => b.local.m.has('voidtv:trivia-seat'), nameKept = (p) => p.tab.m.has('voidtv:trivia-name');
test('kept: the game ends for this phone, in every way it can: the browser keeps no seat and the tab no nickname', () => {
  for (const how of [(p) => p.say({ type: 'host-gone' }), (p) => { p.say({ type: 't-bye' }); p.say({ type: 'host-gone' }); }, (p) => p.drop(4410), (p) => p.drop(4408), (p) => p.drop(4404), (p) => p.drop(4403)]) {
    const b = browser(), p = open(b); p.join(); p.name('Sam'); assert.ok(seatKept(b) && nameKept(p)); how(p); assert.equal(seatKept(b), false, String(how)); assert.equal(nameKept(p), false, String(how)); p.go(60000); p.look(); p.go(60000); assert.equal(seatKept(b), false, 'and it stays away'); assert.equal(p.lines.length, 1);
  }
});
test('kept: a line that only drops, a lock, a full room, a screen that stepped away or another tab takes nothing away', () => {
  for (const how of [(p) => p.drop(1006), (p) => p.drop(4423), (p) => p.drop(4409), (p) => p.drop(4411), (p) => { p.say({ type: 'host-away' }); p.go(6 * 60 * 1000); }]) { const b = browser(), p = open(b); p.join(); p.name('Sam'); how(p); assert.ok(seatKept(b), String(how)); assert.ok(nameKept(p), String(how)); }
});
test('kept: a page of an ended game does not take away the seat of the next game, which another tab is playing', () => {
  const b = browser(), p = open(b); p.join(); const n = open(b, { code: 'ABCD' }); p.drop(4410); assert.ok(seatKept(b)); assert.equal(JSON.parse(b.local.getItem('voidtv:trivia-seat')).code, 'ABCD'); n.drop(4410); assert.equal(seatKept(b), false);
});
test('kept: one left from an earlier night is gone as soon as the page opens, even where no code was given or the code is wrong', () => {
  for (const code of ['', 'x', 'ABCD']) { const b = browser(); b.local.setItem('voidtv:trivia-seat', JSON.stringify({ code: CODE, t: 'q'.repeat(32), at: b.clock.now - 5 * 3600 * 1000 })); open(b, { code }); const v = b.local.getItem('voidtv:trivia-seat'); assert.ok(!v || !v.includes('q'.repeat(32)), code + ' ' + v); }
  const b = browser(); b.local.setItem('voidtv:trivia-seat', 'rubbish'); open(b, { code: 'x' }); assert.equal(seatKept(b), false);
});
test('kept: one of tonight\'s other game is left alone by a page with no code', () => { const b = browser(), p = open(b); p.join(); open(b, { code: 'x' }); assert.ok(seatKept(b)); });

test('kept: the tab\'s own copy of the seat number goes with the browser\'s when the game this phone was in ends', () => {
  for (const how of [(p) => p.say({ type: 'host-gone' }), (p) => p.drop(4410), (p) => p.drop(4408), (p) => p.drop(4403), (p) => p.drop(4404)]) { const b = browser(), p = open(b); p.join(); assert.ok(p.tab.m.has('voidtv-seat')); how(p); assert.equal(p.tab.m.has('voidtv-seat'), false, String(how)); }
});
test('kept: the next game in the same tab gets another number', () => { const b = browser(), t = b.tab(), p = open(b, { tab: t }), was = p.token(); p.join(); p.drop(4410); assert.notEqual(open(b, { tab: t, code: 'ABCD' }).token(), was); });
test('kept: a wrong code, a full or a locked room does not take away the number of the game this tab is in', () => { for (const code of [4404, 4409, 4423]) { const b = browser(), t = b.tab(); t.setItem('voidtv-seat', 'p'.repeat(24)); const p = open(b, { tab: t, code: 'ABCD' }); p.drop(code); assert.equal(t.m.get('voidtv-seat'), 'p'.repeat(24), String(code)); } });
test('kept: a dropped line, another tab, a screen that stepped away, or a move to another room leaves the tab\'s number alone', () => {
  for (const how of [(p) => p.drop(1006), (p) => p.drop(4411), (p) => p.say({ type: 'host-away' }), (p) => p.say({ type: 'moved', kind: 'pad' })]) { const b = browser(), p = open(b); p.join(); how(p); assert.ok(p.tab.m.has('voidtv-seat'), String(how)); }
});

test('kept: a wrong code does not take away the nickname given in the game this tab is in', () => { const b = browser(), t = b.tab(), p = open(b, { tab: t }); p.join(); p.name('Sam'); open(b, { tab: t, code: 'ABCD' }).drop(4404); const c = open(b, { tab: t }); c.join(); assert.deepEqual(c.his(), ['Sam']); });

// ---------- H16: what is kept goes through the one block (Bryan, 30 Nov 2026: "Yes, fix both") ----------
const listed = () => { const w = {}; vm.runInNewContext(MEMORY, { window: w, localStorage: box(), sessionStorage: box() }); return new Map(w.VoidMemory.kept.map((e) => [e.key, e])); };
test('H16: Trivia\'s two keys are on the list, in the place the page keeps them', () => { const L = listed(); assert.equal(L.get('voidtv:trivia-seat').where, 'local'); assert.equal(L.get('voidtv:trivia-name').where, 'session'); for (const k of ['voidtv:trivia-seat', 'voidtv:trivia-name']) assert.equal(L.get(k).room, 'trivia'); });
test('H16: the phone page touches the browser\'s store only through the block; the one older key (voidtv-seat) is in the tab', () => {
  assert.equal((PHONE.match(/localStorage/g) || []).length, 0); const direct = [...PHONE.matchAll(/sessionStorage\.(\w+)\((\w+)/g)].map((m) => m[2]); assert.ok(direct.length >= 3); assert.deepEqual([...new Set(direct)], ['SEAT']); assert.match(PHONE, /SEAT = 'voidtv-seat'/);
  const L = listed(); for (const m of PHONE.matchAll(/'(voidtv:[a-z-]+)'/g)) assert.ok(L.has(m[1]), m[1]);
});
test('H16: the block loads before the page\'s script', () => { const h = read('trivia/phone.html'), a = h.indexOf('<script src="/assets/brand/memory/memory.js"></script>'); assert.ok(a > 0 && a < h.indexOf('<script src="src/phone.js"></script>')); });
test('H16: the block did not load: the phone plays, keeps nothing in the browser, and asks for its name', () => {
  const b = browser(), t = b.tab(), p = open(b, { tab: t, noBlock: true }); p.join(); assert.equal(p.shown(), 'name'); p.name('Sam'); assert.deepEqual(p.his(), ['Sam']); assert.equal(p.shown(), 'wait'); assert.equal(b.local.m.size, 0); assert.deepEqual([...t.m.keys()], ['voidtv-seat']); p.drop(4410); assert.equal(p.el('note-h').textContent, 'The big screen closed'); assert.equal(t.m.size, 0);
});
test('H16: what an earlier page kept directly is read through the block under the same names', () => {
  const b = browser(), t = b.tab(); b.local.setItem('voidtv:trivia-seat', JSON.stringify({ code: CODE, t: 'q'.repeat(24), at: b.clock.now - 60000 })); t.setItem('voidtv:trivia-name', JSON.stringify({ code: CODE, name: 'Sam' })); const p = open(b, { tab: t }); assert.equal(p.token(), 'q'.repeat(24)); p.join(); assert.deepEqual(p.his(), ['Sam']);
});

// ---------- F39: turned away by the lock ----------
test('F39: turned away by the lock, the phone keeps asking and comes in by itself when the room is opened', () => {
  const p = open(browser()); p.drop(4423); assert.match(p.el('note-h').textContent, /locked/i); assert.match(p.el('note-p').textContent, /keeps trying|by itself/i); p.go(9000); assert.equal(p.lines.length, 2); p.drop(4423); p.go(9000); assert.equal(p.lines.length, 3); p.join(); assert.equal(p.shown(), 'name');
});
test('F39: it does not flicker between two notes while it asks', () => { const p = open(browser()); p.drop(4423); p.go(9000); assert.match(p.el('note-h').textContent, /locked/i); });
test('F39: not asked out of view, at once on coming back, and it gives up after a while and says how to go on', () => {
  const p = open(browser()); p.drop(4423); p.hide(); p.go(60000); assert.equal(p.lines.length, 1); p.look(); p.go(500); assert.equal(p.lines.length, 2); p.drop(4423);
  for (let i = 0; i < 200; i++) { p.go(9000); if (p.line.readyState === 1) p.drop(4423); } const n = p.lines.length; assert.ok(n < 120, 'asked ' + n + ' times'); p.go(600000); assert.equal(p.lines.length, n); assert.match(p.el('note-p').textContent, /scan|open/i);
});
test('F39: the room has ended meanwhile: the phone says so and asks no more', () => { const p = open(browser()); p.drop(4423); p.go(9000); p.drop(4404); p.go(60000); assert.equal(p.lines.length, 2); assert.match(p.el('note-h').textContent, /No game/); });

// The PLAY auditor, 30 Nov 2026, on the live page: after a lock and a hidden page, every look opened another line.
for (const [what, code] of [['in a game', 0], ['in another tab', 4411], ['told good night', 4410], ['removed', 4403], ['told the game is gone', 4404], ['timed out', 4408]]) test('F39: let in after knocking with its page hidden, then ' + what + ': looking at it again opens no other line', () => {
  const p = open(browser()); p.drop(4423); p.hide(); p.go(9000); p.look(); p.go(200); assert.equal(p.lines.length, 2); p.join(); p.name('Sam'); if (code) p.drop(code); const said = p.el('note-h').textContent;
  for (let i = 0; i < 3; i++) { p.hide(); p.go(1000); p.look(); p.go(1000); } assert.equal(p.lines.length, 2); assert.equal(p.el('note-h').textContent, said);
});
test('F39: turned away again on the look itself, it goes on knocking', () => { const p = open(browser()); p.drop(4423); p.hide(); p.go(9000); p.look(); p.go(200); p.drop(4423); p.go(9000); assert.equal(p.lines.length, 3); });

// ---------- the nickname comes along ----------
test('nickname: asked once, then said by itself on the next page of the same group', () => {
  const b = browser(), t = b.tab(), a = open(b, { tab: t }); a.join(); assert.equal(a.shown(), 'name'); a.name('Sam'); const c = open(b, { tab: t }); c.join(); assert.deepEqual(c.his(), ['Sam']); assert.equal(c.shown(), 'wait'); assert.equal(c.el('wait-p').textContent, 'You are in. The game starts soon.');
});
test('nickname: Just play is remembered too, and nothing is sent for it', () => { const b = browser(), t = b.tab(), a = open(b, { tab: t }); a.join(); a.skip(); const c = open(b, { tab: t }); c.join(); assert.deepEqual(c.his(), []); assert.equal(c.shown(), 'wait'); });
test('nickname: another group asks again, and so does a new tab', () => { const b = browser(), t = b.tab(), a = open(b, { tab: t }); a.join(); a.name('Sam'); const c = open(b, { tab: t, code: 'ABCD' }); c.join(); assert.equal(c.shown(), 'name'); const d = open(b); d.join(); assert.equal(d.shown(), 'name'); });
test('nickname: a screen that will not have it: forgotten, and asked for', () => {
  const b = browser(), t = b.tab(), a = open(b, { tab: t }); a.join(); a.name('Sam'); const c = open(b, { tab: t }); c.join(); c.say({ type: 't-you', seat: 1, name: 'Player 1', named: false, refused: true }); assert.equal(c.shown(), 'name'); assert.match(c.el('name-err').textContent, /cannot go/); const d = open(b, { tab: t }); d.join(); assert.deepEqual(d.his(), []); assert.equal(d.shown(), 'name');
});
test('nickname: a phone the screen already knows says nothing', () => { const b = browser(), t = b.tab(), a = open(b, { tab: t }); a.join(); a.name('Sam'); const c = open(b, { tab: t }); c.join(true); assert.deepEqual(c.his(), []); assert.equal(c.shown(), 'wait'); });
test('nickname: a new tab that took its seat hears its name from the screen, and has it at the next room', () => { const b = browser(), t = b.tab(), c = open(b, { tab: t }); c.say({ type: 'hello', seat: 1, kind: 'trivia' }); c.say({ type: 't-you', seat: 1, name: 'Sam', named: true }); const d = open(b, { tab: t }); d.join(); assert.deepEqual(d.his(), ['Sam']); assert.equal(d.shown(), 'wait'); });
test('nickname: the screen reloaded and no longer knows it: said again by the same page, once', () => { const b = browser(), p = open(b); p.join(); p.name('Sam'); p.say({ type: 't-you', seat: 1, name: 'Sam', named: true }); const n = p.his().length; p.say({ type: 'host-away' }); p.say({ type: 'host-back' }); p.say({ type: 't-you', seat: 1, name: 'Player 1', named: false }); assert.deepEqual(p.his().slice(n), ['Sam']); p.say({ type: 't-you', seat: 1, name: 'Sam', named: true }); p.say({ type: 't-wait', text: 'You are in. The game is being picked.' }); assert.equal(p.his().length, n + 1); assert.equal(p.shown(), 'wait'); });
test('nickname: told again who it is in the middle of a question, a phone without a name stays on the question', () => { const b = browser(), p = open(b); p.join(); p.skip(); p.say({ type: 't-q', n: 0, of: 5, q: 'x', kind: 'year', min: 1950, max: 2020, secs: 20 }); assert.equal(p.shown(), 'ask'); p.say({ type: 't-you', seat: 1, name: 'Player 1', named: false }); assert.equal(p.shown(), 'ask'); });
test('nickname: it is kept for the tab only', () => { const b = browser(), a = open(b); a.join(); a.name('Sam'); assert.ok(![...b.local.m.values()].some((v) => v.includes('Sam'))); });

test('End for all: the phone says good night; a screen that only closed does not', () => {
  for (const how of ['gone', 4410]) { const p = open(browser()); p.join(); p.say({ type: 't-bye' }); if (how === 'gone') p.say({ type: 'host-gone' }); else p.drop(4410); assert.equal(p.el('note-h').textContent, 'Good night'); p.go(60000); assert.equal(p.lines.length, 1); }
  const q = open(browser()); q.join(); q.say({ type: 'host-gone' }); assert.equal(q.el('note-h').textContent, 'The big screen closed');
});

// ---------- the screen's side ----------
test('TW9: a lobby with no code does not say "Scan to play", and offers no lock', () => {
  const css = read('trivia/trivia.css'), html = read('trivia/index.html'); const rule = css.split('\n').find((l) => l.startsWith('.no-code') && l.endsWith('{display:none}')); assert.ok(rule, 'a rule');
  for (const s of ['.no-code .qr', '.no-code .code-line', '.no-code .who-side']) assert.ok(rule.slice(0, -14).split(',').includes(s), s);
  const i = html.indexOf('<div class="who-side">'), side = html.slice(i, html.indexOf('</section>', i)); for (const s of ['Scan to play', 'id="joined"', 'id="begin"', 'id="lock"', 'id="end-all"', 'Click a name']) assert.ok(side.includes(s), s + ' is on the side that goes');
  assert.ok(html.slice(html.indexOf('<div class="qr-side">'), i).includes('id="room-note"'), 'the words about the room stay');
});
