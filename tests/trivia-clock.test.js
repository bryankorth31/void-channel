// Trivia's answering clock, with clips and with Pause (Bryan, 29 Nov 2026: "Yes, fix both"). Run: node --test tests/trivia-clock.test.js
// The big screen's own lines for clips, the clock, Pause and the time a phone is credited with (trivia/src/host.js) are lifted
// out and run on a pretend clock with a stand-in video. Not covered here: a real video, a real browser, a real phone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const G = require('../trivia/src/game');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'trivia', 'src', 'host.js'), 'utf8');
const cut = (a, b) => { const i = SRC.indexOf(a), j = SRC.indexOf(b, i); assert.ok(i >= 0 && j > i, 'host.js still has: ' + a); return SRC.slice(i, j); };
const CLIP = { kind: 'video', url: 'https://archive.org/download/x/y.mp4', start: 300, end: 310 };

// One big screen asking questions. The video plays when told, its time moving with the pretend clock, and says so as a real one does.
function screen(o = {}) {
  let now = 100000, jobs = [], frame = null; const log = [], els = {}, secs = o.secs === undefined ? 20 : o.secs;
  const el = (id) => els[id] || (els[id] = { hidden: false, textContent: '', style: {}, classList: { add() {}, remove() {}, toggle() {} }, removeAttribute() {}, load() {} });
  const vid = el('vid'); Object.assign(vid, { on: false, currentTime: 0, plays: 0, pause() { this.on = false; }, async play() { if (o.dead) return; this.on = true; this.plays++; if (this.onplaying) this.onplaying(); } });
  const at = (f, ms, every) => { jobs.push({ f, t: now + ms, every, id: jobs.length + 1 }); return jobs.length; };
  const code = cut('  let timer = null,', '  let clip = null;').split('\n').filter((l) => /let timer = null|const clk =/.test(l)).join('\n')
    + cut('  function stopClock()', '  // ---------- clips') + cut('  const vid = $(', '  // The question as a phone gets it') + cut('  function tick()', '  // MOVING ON BY ITSELF') + cut('  function pause() {', '  function reveal() {');
  const s = new Function('$', 'G', 'performance', 'setTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'log', 'game', `
    let phase = 'ask', after = null;
    function reveal() { if (phase !== 'ask') return; phase = 'reveal'; stopClock(); log.push('shown'); }
    ${code}
    return { ask(m) { phase = 'ask'; paused = false; stopMedia(); stopClock(); ${/\n( +clk\.set\(secs \* 1000\);)\n/.exec(SRC) ? 'const secs = game.opts.secs; clk.set(secs * 1000);' : ''} if (m) showMedia(m); else if (game.opts.secs) startClock(); },
      pause, phase: () => phase, paused: () => paused, waiting: () => clockWaiting, credit: () => ${/p\.msLeft = (game\.opts\.secs \? .*?);\n/.exec(SRC)[1]} };`)(
    el, G, { now: () => now }, (f, ms) => at(f, ms, 0), (f, ms) => at(f, ms, ms), (id) => { if (jobs[id - 1]) jobs[id - 1].dead = true; }, (f) => { frame = f; return 1; }, () => { frame = null; }, log, { opts: { secs } });
  s.go = (ms) => { for (const end = now + ms; now < end;) { now += 100; if (vid.on) { vid.currentTime += 0.1; if (vid.ontimeupdate) vid.ontimeupdate(); }
    for (const j of jobs) if (!j.dead && j.t <= now) { if (j.every) j.t += j.every; else j.dead = true; j.f(); } if (frame) { const f = frame; frame = null; f(); } } };
  s.clip = (m = CLIP) => { s.ask(m); if (!o.dead) vid.onloadeddata(); };
  s.score = () => G.points(true, s.credit(), secs * 1000); s.vid = vid; s.log = log; return s;
}
// A screen that has already run one question's clock right out, as every question after the first is.
const second = (o) => { const s = screen(o); s.ask(null); s.go(25000); assert.deepEqual(s.log.splice(0), ['shown']); return s; };

test('a right answer while the clip still plays scores in full, whatever the question before did', () => {
  const s = second(); s.clip(); s.go(4000); assert.equal(s.score(), 1000); assert.equal(s.waiting(), true);
});
test('a quicker right answer never scores less than a slower one, through the clip and the clock', () => {
  const s = second(); s.clip(); let last = 1e9; for (let i = 0; i < 28; i++) { s.go(1000); const p = s.score(); assert.ok(p <= last, 'at ' + (i + 1) + ' s: ' + p + ' after ' + last); last = p; }
  assert.ok(last <= 550, 'and it does run down: ' + last);
});
test('the clock is the full time, and starts when the clip has played', () => {
  const s = second(); s.clip(); s.go(9500); assert.equal(s.waiting(), true); s.go(1500); assert.equal(s.waiting(), false); s.go(18000); assert.deepEqual(s.log, []); s.go(2500); assert.deepEqual(s.log, ['shown']);
});
test('Pause in the clip, then Go on: no answer shown, the clip goes on from where it was, then the full time', () => {
  const s = second(); s.clip(); s.go(3000); s.pause(); const held = s.vid.currentTime; s.go(1000); assert.equal(s.vid.on, false); assert.equal(s.vid.currentTime, held);
  s.pause(); s.go(500); assert.deepEqual(s.log, []); assert.equal(s.vid.on, true); assert.ok(s.vid.currentTime > held); s.go(8000); assert.equal(s.waiting(), false); s.go(18000); assert.deepEqual(s.log, []); s.go(3000); assert.deepEqual(s.log, ['shown']);
});
test('Pause in the clip, left for ten minutes: nothing starts and nothing is shown', () => {
  const s = second(); s.clip(); s.go(3000); s.pause(); s.go(600000); assert.deepEqual(s.log, []); assert.equal(s.waiting(), true); assert.equal(s.score(), 1000);
  s.pause(); s.go(5000); assert.equal(s.waiting(), true, 'the time it was paused does not count against the clip'); s.go(5000); assert.equal(s.waiting(), false);
});
test('Pause before the file has loaded: it does not start playing under the pause', () => {
  const s = second(); s.ask(CLIP); s.pause(); s.vid.onloadeddata(); s.go(60000); assert.equal(s.vid.on, false); assert.deepEqual(s.log, []); s.pause(); s.go(1000); assert.equal(s.vid.on, true); assert.ok(s.vid.currentTime >= 300);
});
test('Pause on the running clock holds it, more than once', () => {
  const s = screen(); s.ask(null); s.go(5000); for (let i = 0; i < 3; i++) { s.pause(); const a = s.credit(); s.go(60000); assert.equal(s.credit(), a); s.pause(); s.go(1000); } assert.ok(Math.abs(s.credit() - 12000) < 400, String(s.credit())); assert.deepEqual(s.log, []);
});
test('Pause on a picture question, and a pause is not carried to the next question', () => {
  const s = second(); s.clip({ ...CLIP, kind: 'still' }); assert.equal(s.waiting(), false); s.go(5000); s.pause(); s.go(60000); assert.equal(s.score(), G.points(true, 15000, 20000)); s.ask(null); s.go(2000); assert.ok(s.credit() < 18500);
});
test('a file that never starts gives the clock after 15 s; a pause does not use that time up', () => {
  const s = second({ dead: true }); s.clip(); s.go(10000); s.pause(); s.go(60000); s.pause(); s.go(3000); assert.equal(s.waiting(), true); s.go(3500); assert.equal(s.waiting(), false); s.go(21000); assert.deepEqual(s.log, ['shown']);
});
test('a clip that starts after the clock did gives the full time again after it', () => {
  const s = second(); s.ask(CLIP); s.go(18000); assert.equal(s.waiting(), false); s.vid.onloadeddata(); assert.equal(s.waiting(), true); assert.equal(s.score(), 1000); s.go(11500); assert.ok(s.credit() > 17000, String(s.credit())); assert.deepEqual(s.log, []);
});
test('No clock: a clip plays, nothing is ever shown by itself, and a right answer is worth 1,000', () => {
  const s = screen({ secs: 0 }); s.clip(); s.go(120000); assert.deepEqual(s.log, []); assert.equal(s.score(), 1000);
});
