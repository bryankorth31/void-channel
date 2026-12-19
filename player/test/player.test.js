// Tests for the page side of the VOID player (player.js): what load() does around the Archive server lookup, and
// when the end-of-play summary is sent. Run:  node --test "player/test/*.test.js"
// The real core.js and player.js run in a bare vm with a fake page (a proxy that answers every DOM call, plus a
// recording <video>) and a fetch that the test answers when it says so. No network, no browser, nothing is played.
const { test, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8').replace(/\r\n/g, '\n');
const BUNDLE = ['core.js', 'icons.js', 'player.js'].map(read).join('\n;\n');

// A stand-in for any DOM node: every property is the same stub, every call returns it, a few names are overridden.
function fakeNode(own, onSet) {
  const store = Object.assign({}, own);
  const node = new Proxy(function () {}, {
    get(t, k) {
      if (Object.prototype.hasOwnProperty.call(store, k)) return store[k];
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === 'then') return undefined;
      if (k === 'length') return 0;
      return node;
    },
    set(t, k, v) { store[k] = v; if (onSet) onSet(k, v); return true; },
    apply() { return node; },
  });
  return node;
}

const file = (n, tag) => ({ url: 'https://archive.org/download/item' + (tag || '') + n + '/f' + n + '.mp4', item: 'item' + (tag || '') + n, path: 'f' + n + '.mp4', format: 'MPEG4' });
const episode = (id, n, tag) => ({ id, title: id, show: 'Show', files: Array.from({ length: n || 1 }, (_, i) => file(i + 1, tag)) }); // a tag gives the episode items of its own, so its lookup is not answered from the cache

// The real player in a fake page. `cached` maps an item to server info already in the session cache.
function open(opts) {
  opts = opts || {};
  const seen = { src: [], play: 0, removed: 0 }, events = [], asked = [], pending = [];
  const listeners = {}, html = [], live = new Map(); let rid = 0, cancelled = 0; // the video's listeners, the markup the player wrote, the frame callbacks outstanding
  const created = { n: 0 }, docL = {}, rootL = {}; // page nodes the player made; the listeners it put on the document and on its root
  const on = (map) => (ev, fn) => { (map[ev] = map[ev] || []).push(fn); };
  const video = fakeNode(Object.assign({
    paused: true, ended: false, readyState: 0, networkState: 0, volume: 1, muted: false, currentTime: 0, duration: NaN, buffered: { length: 0 }, playbackRate: 1,
    seeking: false, videoWidth: 0, textTracks: [], getVideoPlaybackQuality: undefined, requestVideoFrameCallback: undefined,
    play() { seen.play++; return Promise.resolve(); }, pause() {}, load() {},
    getAttribute(k) { return k === 'src' && seen.src.length ? seen.src[seen.src.length - 1] : null; },
    removeAttribute(k) { if (k === 'src') seen.removed++; }, canPlayType() { return 'maybe'; }, addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); }, removeEventListener() {}, querySelectorAll() { return []; },
    requestVideoFrameCallback: opts.rvfc ? (cb) => { live.set(++rid, cb); return rid; } : undefined, cancelVideoFrameCallback: opts.rvfc ? (id) => { cancelled++; live.delete(id); } : undefined,
  }, opts.video), (k, v) => { if (k === 'src') seen.src.push(v); });
  // opts.video: extra properties for the video (a test names what this browser's video can do, e.g. requestPictureInPicture: undefined for one that cannot)
  const rootNode = fakeNode({ querySelector: (sel) => (sel === 'video' ? video : fakeNode()), querySelectorAll: () => [], remove() {}, clientWidth: opts.width, addEventListener: on(rootL), removeEventListener() {} }, (k, v) => { if (k === 'innerHTML') html.push(v); });
  const ctx = {
    document: Object.assign({ createElement: () => { created.n++; return rootNode; }, activeElement: null, fullscreenElement: null, hidden: false, addEventListener: on(docL), removeEventListener() {} }, opts.doc),
    navigator: Object.assign({ userAgent: 'test', hardwareConcurrency: 4 }, opts.nav), screen: { width: 1, height: 1 }, performance,
    localStorage: { getItem: () => null, setItem() {} },
    sessionStorage: { getItem: (k) => (opts.cached && opts.cached[k.replace('voidplayer:srv:', '')]) ? JSON.stringify(Object.assign({ at: Date.now() }, opts.cached[k.replace('voidplayer:srv:', '')])) : null, setItem() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, AbortController, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, addEventListener() {}, removeEventListener() {}, devicePixelRatio: 1,
    // The Archive's metadata API: item2 lives on another host than the rest, so a test can tell whose servers were used.
    // A lookup that is aborted (the player's time limit) rejects, as a real fetch does.
    fetch: (url, init) => new Promise((resolve, reject) => {
      asked.push(url);
      if (init && init.signal) init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      const item = (/metadata\/([^/]+)\//.exec(url) || [])[1] || 'x', host = item === 'item2' ? 'ia800002.us.archive.org' : 'ia800000.us.archive.org';
      pending.push((ok) => resolve(ok ? { ok: true, json: async () => (/dir$/.test(url) ? { result: '/1/items/' + item } : { result: [host] }) } : { ok: false, json: async () => null }));
    }),
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(BUNDLE, ctx);
  const player = ctx.VoidPlayer.create(fakeNode(), Object.assign({ resolveServers: true, metadataTimeoutMs: opts.timeout || 5000, onEvent: (e) => events.push(e) }, opts.options));
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
  const answer = async (ok) => { pending.splice(0).forEach((f) => f(ok !== false)); await settle(); };
  // Run every frame callback that is outstanding, as the browser does for a presented frame (media time, display time).
  const deliver = (mediaTime) => { const cbs = [...live.values()]; live.clear(); cbs.forEach((cb) => cb(0, { mediaTime: mediaTime || 0, expectedDisplayTime: performance.now() + 16 })); return cbs.length; };
  const x = { player, video, seen, events, asked, answer, settle, listeners, html, live, deliver, cancelled: () => cancelled, kinds: (t) => events.filter((e) => e.type === t), doc: ctx.document, rootNode, created, docL, rootL };
  opened.push(x);
  return x;
}
const opened = [];
afterEach(() => { for (const x of opened.splice(0)) { try { x.player.destroy(); } catch (e) { /* already destroyed */ } } }); // a failed test must not leave the player's timer running
const J = (v) => JSON.parse(JSON.stringify(v)); // arrays made inside the vm are not the same realm as the test's
// Give the core some play time (as if it had been watched), so a summary carries figures that tell episodes apart.
function watch(player, seconds) {
  const t0 = performance.now(); let t = 0;
  for (let i = 0; i <= seconds * 4; i++) { t += 0.25; player.core.sample({ now: t0 + i * 250, t, paused: false, seeking: false, ended: false, ready: 4, hidden: false, hasVideo: true, frames: i * 6, dropped: 0, totalFrames: i * 6, ahead: 20 }); }
}

test('SP-026: the first source starts when the first copy\'s lookup answers; only that lookup is asked', async () => {
  const x = open(); x.player._ctx = { slug: 'a' };
  x.player.load(episode('a/1x1', 3), { autoplay: true });
  await x.settle();
  assert.strictEqual(x.asked.length, 2, 'workable_servers and dir for the first copy only (not for copies 2 and 3)');
  assert.ok(x.asked.every((u) => u.includes('item1')));
  assert.strictEqual(x.seen.src.length, 0, 'nothing starts before the answer');
  await x.answer(true);
  assert.strictEqual(x.seen.src.length, 1);
  assert.ok(x.seen.src[0].includes('ia800000.us.archive.org'), 'the first source is the first copy on its primary server');
  assert.deepStrictEqual(J(x.kinds('load')[0].sources), ['copy1@primary', 'copy1@archive', 'copy2@archive', 'copy3@archive'], 'later copies get the Archive link only');
  x.player.destroy();
});

test('SP-026: a later copy whose servers are already in the session cache keeps them (no network)', async () => {
  const x = open({ cached: { item2: { hosts: ['ia800001.us.archive.org'], dir: '/2/items/item2' } } });
  x.player.load(episode('a/1x1', 2), { autoplay: true });
  await x.settle(); await x.answer(true);
  assert.deepStrictEqual(J(x.kinds('load')[0].sources), ['copy1@primary', 'copy1@archive', 'copy2@primary', 'copy2@archive']);
  assert.strictEqual(x.asked.length, 2, 'still only the first copy was looked up');
  x.player.destroy();
});

test('SP-026: when the first lookup fails the player says so once and starts on the Archive link', async () => {
  const x = open(); x.player.load(episode('a/1x1', 1), { autoplay: true });
  await x.settle(); await x.answer(false);
  assert.strictEqual(x.kinds('lookup-failed').length, 1);
  assert.strictEqual(x.kinds('lookup-failed')[0].item, 'item1');
  assert.strictEqual(x.seen.src.length, 1);
  assert.ok(x.seen.src[0].startsWith('https://archive.org/download/item1/'));
  x.player.destroy();
});

test('SP-026: a player destroyed during the lookup never gets a source, never plays, and says nothing', async () => {
  const x = open(); x.player.load(episode('a/1x1', 1), { autoplay: true });
  await x.settle();
  x.player.destroy();
  await x.answer(false); // the Archive answers late (and badly)
  assert.deepStrictEqual(J(x.seen.src), []);
  assert.strictEqual(x.seen.play, 0);
  assert.strictEqual(x.kinds('lookup-failed').length, 0, 'a destroyed player reports no lookup');
  assert.strictEqual(x.kinds('load').length, 0);
  assert.strictEqual(x.kinds('summary').length, 0, 'nothing played, so no end-of-play figures either (the core never held this episode)');
});

test('SP-026: a load that a newer load replaced stays silent and the newer one starts', async () => {
  const x = open(); x.player.load(episode('a/1x1', 1), { autoplay: true }); await x.settle();
  x.player.load(episode('b/1x1', 1), { autoplay: true }); await x.settle();
  await x.answer(false); // both lookups fail
  assert.strictEqual(x.kinds('lookup-failed').length, 1, 'only the load that is still current says its lookup failed');
  assert.deepStrictEqual(J(x.kinds('load').map((e) => e.id)), ['b/1x1']);
  assert.strictEqual(x.seen.src.length, 1);
  x.player.destroy();
});

test('SP-020: loading an episode ends an unfinished "Up next" countdown (it would skip the new one 10 s later)', async () => {
  const x = open(); x.player.load(episode('a/1x1', 1), { autoplay: true }); await x.settle(); await x.answer(true);
  const next = x.player.upNext('The next one', 10);
  x.player.load(episode('b/1x1', 1), { autoplay: true });
  assert.strictEqual(await next, false, 'the countdown ended without playing the next episode');
  x.player.destroy();
});

// ---------- the end-of-play summary on a reused player (SP-022) ----------
test('SP-022: a reused player sends the replaced episode\'s summary once, under that episode, with its own figures', async () => {
  const x = open();
  x.player._ctx = { slug: 'a', ep: '1x1' }; x.player.load(episode('a/1x1', 1), { autoplay: true }); await x.settle(); await x.answer(true);
  watch(x.player, 20); // A is watched for 20 s
  x.player._ctx = { slug: 'b', ep: '2x2' }; x.player.load(episode('b/2x2', 1), { autoplay: true }); // the host names the next item first, as Live TV does
  const sums = x.kinds('summary');
  assert.strictEqual(sums.length, 1, 'sent as the next episode loads');
  assert.strictEqual(sums[0].episode, 'a/1x1');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sums[0].ctx)), { slug: 'a', ep: '1x1' }, 'the ctx the host had put on for A, not the one for B');
  assert.ok(sums[0].summary.watchMs >= 19000, 'figures are the ones from the item that played: ' + sums[0].summary.watchMs);
  await x.settle(); await x.answer(true);
  x.player.destroy();
  const all = x.kinds('summary');
  assert.strictEqual(all.length, 2);
  assert.strictEqual(all[1].episode, 'b/2x2');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(all[1].ctx)), { slug: 'b', ep: '2x2' });
  assert.strictEqual(all[1].summary.watchMs, 0, 'B starts from zero, A\'s figures are not repeated under B');
});

test('SP-022: loads that are replaced during the lookup never send a summary of their own, and never repeat the last one', async () => {
  const x = open();
  x.player._ctx = { slug: 'a' }; x.player.load(episode('a/1x1', 1), { autoplay: true }); await x.settle(); await x.answer(true);
  watch(x.player, 10);
  x.player._ctx = { slug: 'b' }; x.player.load(episode('b/1x1', 1, 'b'), { autoplay: true }); await x.settle(); // lookup pending
  x.player._ctx = { slug: 'c' }; x.player.load(episode('c/1x1', 1, 'c'), { autoplay: true }); await x.settle(); // replaced before it answered
  assert.deepStrictEqual(J(x.kinds('summary').map((e) => e.episode)), ['a/1x1'], 'only A, once: B never played, the core still held A\'s figures');
  x.player.destroy(); // destroyed while C is still waiting for its lookup
  assert.deepStrictEqual(J(x.kinds('summary').map((e) => e.episode)), ['a/1x1'], 'nothing more for C either');
});

test('SP-022: pagehide, ended and destroy together send one summary per episode', async () => {
  const x = open();
  x.player.load(episode('a/1x1', 1), { autoplay: true }); await x.settle(); await x.answer(true); watch(x.player, 5);
  x.player._emitSummary(); x.player._emitSummary(); x.player.destroy();
  assert.strictEqual(x.kinds('summary').length, 1);
});

test('SP-022: loading the same episode object again reports the first play once, then the second under its own figures', async () => {
  const x = open(); const ep = episode('a/1x1', 1);
  x.player.load(ep, { autoplay: true }); await x.settle(); await x.answer(true); watch(x.player, 8);
  x.player.load(ep, { autoplay: true }); await x.settle(); // its lookup is already cached, so the core is reloaded at once
  assert.strictEqual(x.kinds('summary').length, 1);
  assert.ok(x.kinds('summary')[0].summary.watchMs >= 7000);
  x.player.destroy();
  assert.strictEqual(x.kinds('summary').length, 2);
  assert.strictEqual(x.kinds('summary')[1].summary.watchMs, 0, 'the first play is not reported twice');
});

test('SP-022: the same episode object loaded again while its lookup is pending reports nothing extra', async () => {
  const x = open(); const ep = episode('a/1x1', 1, 'z'); // an item of its own: nothing is cached yet
  x.player.load(ep, { autoplay: true }); await x.settle(); await x.answer(true); watch(x.player, 8);
  const ep2 = Object.assign({}, ep, { files: [file(1, 'y')] }); // a new item, so the lookup is pending
  x.player.load(ep2, { autoplay: true }); await x.settle();
  x.player.destroy(); // destroyed while waiting
  assert.strictEqual(x.kinds('summary').length, 1, 'only the play that happened');
});

test('SP-022: a player that never started a load sends no summary', () => {
  const x = open(); x.player.destroy();
  assert.strictEqual(x.kinds('summary').length, 0);
});

// ---------- SP-026: the other copies' servers are looked up the first time the core moves onto the copy ----------
// An episode with two copies. The first press looks up copy 1 only. A decode error on copy 1 makes the core move to
// copy 2, whose servers are then unknown: the player looks them up at that moment.
async function toCopy2(opts) {
  const x = open(opts);
  x.player.load(episode('a/1x1', 2), { autoplay: true });
  await x.settle(); await x.answer(true); // copy 1's lookup answers, copy 1 starts
  assert.strictEqual(x.seen.src.length, 1);
  x.removedBeforeHop = x.seen.removed;
  x.player.core.event('error', performance.now(), { code: 3 }); // copy 1 cannot be decoded: on to copy 2
  await x.settle();
  return x;
}
const lookups = (x, item) => x.asked.filter((u) => u.includes('/' + item + '/')).length;

test('SP-026: a hop to copy 2 looks its servers up then (fast answer): it starts on copy 2\'s primary server', async () => {
  const x = await toCopy2();
  assert.strictEqual(lookups(x, 'item2'), 2, 'copy 2 was looked up when the core moved onto it, not before');
  assert.strictEqual(x.seen.src.length, 1, 'nothing starts until the lookup answers');
  assert.ok(x.seen.removed > x.removedBeforeHop, 'the source being left is dropped at once, not 2.5 s later');
  await x.answer(true);
  assert.strictEqual(x.seen.src.length, 2);
  assert.ok(x.seen.src[1].includes('ia800002.us.archive.org'), 'copy 2 on its own primary server: ' + x.seen.src[1]);
  assert.strictEqual(x.player.core.source.label, 'copy2@primary');
  assert.ok(x.player.core.log.some((e) => e.did === 'servers' && /copy2@primary/.test(e.to)), 'the core was told');
  assert.strictEqual(x.kinds('lookup-failed').length, 0);
});

test('SP-026: while copy 2 is being looked up the core is told the page is between sources, not paused', async () => {
  const x = await toCopy2();
  const told = []; const real = x.player.core.sample;
  x.player.core.sample = (s) => { told.push(s.paused); return real(s); };
  x.player._sample();
  assert.deepStrictEqual(J(told), [false], 'not paused: a pause would wipe the pause measurement and look like the viewer');
  await x.answer(true);
  x.player._sample();
  assert.strictEqual(told[told.length - 1], true, 'once the source is set the video reports as it is');
});

test('SP-026: a slow lookup is given up at the time limit: copy 2 starts on its Archive link and lookup-failed is sent', async () => {
  const x = await toCopy2({ timeout: 60 });
  assert.strictEqual(x.seen.src.length, 1);
  await new Promise((r) => setTimeout(r, 200)); // nobody answers: the player's own limit aborts the lookup
  await x.settle();
  assert.strictEqual(x.seen.src.length, 2, 'the hop was not held back longer than the limit');
  assert.strictEqual(x.seen.src[1], 'https://archive.org/download/item2/f2.mp4');
  assert.strictEqual(x.player.core.source.label, 'copy2@archive');
  assert.deepStrictEqual(J(x.kinds('lookup-failed').map((e) => e.item)), ['item2']);
});

test('SP-026: a failed lookup keeps the Archive link, says so once, and is never asked again (no loop)', async () => {
  const x = await toCopy2();
  await x.answer(false);
  assert.strictEqual(x.seen.src[1], 'https://archive.org/download/item2/f2.mp4');
  assert.strictEqual(x.kinds('lookup-failed').length, 1);
  const asked = x.asked.length;
  x.player.core.event('error', performance.now(), { code: 3 }); // copy 2 fails too: nothing left, the card
  await x.settle(); await x.answer(true);
  assert.strictEqual(x.asked.length, asked, 'no second lookup for copy 2');
  assert.strictEqual(x.kinds('lookup-failed').length, 1);
  assert.strictEqual(x.kinds('failed').length, 1);
  // the viewer presses Try again and copy 1 fails again: copy 2 is entered a second time, and still not looked up again
  x.player.core.event('retry', performance.now()); await x.settle();
  x.player.core.event('error', performance.now(), { code: 3 }); await x.settle(); await x.answer(true);
  assert.strictEqual(x.player.core.source.label, 'copy2@archive');
  assert.strictEqual(x.asked.length, asked, 'the copy is marked done: never looked up twice');
});

test('SP-026: if the core moves on while copy 2 is being looked up (Try again), the late answer starts nothing', async () => {
  const x = await toCopy2();
  x.player.core.event('retry', performance.now()); // back to copy 1, which starts again
  await x.settle();
  const started = x.seen.src.length;
  await x.answer(true); // copy 2's lookup answers late
  assert.strictEqual(x.seen.src.length, started, 'nothing started on top of the source the core is now using');
  assert.strictEqual(x.player.core.source.label, 'copy1@primary');
});

test('SP-026: a player destroyed during the lazy lookup starts nothing, plays nothing, and says nothing', async () => {
  const x = await toCopy2();
  x.player.destroy();
  await x.answer(true);
  assert.strictEqual(x.seen.src.length, 1, 'no source for copy 2 on the detached video');
  assert.strictEqual(x.seen.play, 1, 'only the first copy ever played');
  assert.strictEqual(x.kinds('lookup-failed').length, 0);
  assert.ok(!x.player.core.log.some((e) => e.did === 'servers'), 'the core was not changed either');
});

test('SP-026: a load that replaces the episode during the lazy lookup wins; the old lookup starts nothing', async () => {
  const x = await toCopy2();
  x.player.load(episode('b/1x1', 1, 'b'), { autoplay: true });
  await x.settle(); await x.answer(true);
  assert.strictEqual(x.seen.src.length, 2, 'copy 1 of the old episode, then the new episode; never copy 2 of the old one');
  assert.ok(!x.seen.src.some((u) => u.includes('ia800002')));
  assert.ok(x.seen.src[1].includes('/1/items/itemb1/'), 'the new episode started: ' + x.seen.src[1]);
});

test('SP-026: a later copy that is already in the session cache needs no lookup when the core moves onto it', async () => {
  const x = await toCopy2({ cached: { item2: { hosts: ['ia800002.us.archive.org'], dir: '/2/items/item2' } } });
  assert.strictEqual(lookups(x, 'item2'), 0);
  assert.strictEqual(x.seen.src.length, 2, 'started at once');
  assert.ok(x.seen.src[1].includes('ia800002.us.archive.org'));
});

// ---------- A-022: the "Out of sync?" control, the frame feed's lifetime, what the core is told ----------
test('A-022: the control row has no "Out of sync?" button by default; with syncButton it has one, keyboard reachable like the other controls', () => {
  const off = open(); assert.ok(!off.html.join('').includes('avsync'), 'not in the normal control row, for viewers');
  const x = open({ options: { syncButton: true } }); const html = x.html.join('');
  assert.ok(/<button type="button" data-a="avsync"[^>]*>Out of sync\?<\/button>/.test(html), 'a real button in the bar');
  assert.ok(html.indexOf('data-a="avsync"') > html.indexOf('class="vpx-row"') && html.indexOf('data-a="avsync"') < html.indexOf('data-a="fs"'), 'inside the control row, which the arrow keys and Tab walk');
  assert.ok(!/class=/.test(html.match(/<button[^>]*data-a="avsync"[^>]*>/)[0]), 'no class of its own, so no class without the vpx- prefix');
});

test('A-022: pressing it stamps the moment once, changes nothing about playback, and twice within 10 s stamps once', async () => {
  const x = open(); x.player._ctx = { slug: 'a' };
  x.player.load(episode('a/1x1', 2), { autoplay: true }); await x.settle(); await x.answer(true);
  watch(x.player, 20);
  const src0 = x.seen.src.length, play0 = x.seen.play, acts0 = x.player.core.log.length;
  x.player._do('avsync'); // what a click on the button runs
  const e = x.kinds('user-avsync');
  assert.strictEqual(e.length, 1);
  assert.strictEqual(e[0].source, 'copy1@primary'); assert.strictEqual(e[0].server, 'ia800000.us.archive.org'); assert.strictEqual(e[0].episode, 'a/1x1');
  for (const k of ['position', 'duration', 'frames', 'sourceFps', 'presentedFps', 'decodedFps', 'droppedShare', 'gaps', 'hitches', 'throttles', 'measure', 'state', 'rate', 'size', 'when']) assert.ok(k in e[0], 'the stamp has ' + k);
  assert.ok(Array.isArray(e[0].gaps) && Array.isArray(e[0].hitches));
  assert.ok(!('events' in e[0]) && !('decisions' in e[0]), 'a small stamp, not the whole diagnostics');
  assert.strictEqual(x.player.core.summary().outOfSyncPresses, 1);
  x.player._do('avsync'); x.player._do('avsync');
  assert.strictEqual(x.kinds('user-avsync').length, 1, 'again within 10 s: still one');
  assert.strictEqual(x.player.core.summary().outOfSyncPresses, 1);
  x.player._avAt -= 11000; x.player._do('avsync');
  assert.strictEqual(x.kinds('user-avsync').length, 2, 'after 10 s it stamps again');
  assert.strictEqual(J(x.player.diagnostics().avStamps).length, 2, 'the stamps are in the diagnostics too');
  assert.deepStrictEqual([x.seen.src.length, x.seen.play, x.player.core.log.filter((d) => d.did !== 'user-avsync').length], [src0, play0, acts0], 'no seek, reload, hop or restart: it only records');
  x.player.destroy();
});

test('A-022: pressing it with nothing loaded stamps nothing, and with an episode loaded it does', async () => {
  const x = open(); x.player._do('avsync'); assert.strictEqual(x.kinds('user-avsync').length, 0);
  x.player.load(episode('a/1x1', 1), { autoplay: true }); await x.settle(); await x.answer(true);
  x.player._do('avsync'); assert.strictEqual(x.kinds('user-avsync').length, 1); x.player.destroy();
});

test('A-022: the button, when asked for, hides below 720 px of player width (no room), shows above', () => {
  const narrow = open({ width: 500, options: { syncButton: true } }); narrow.player._fit(); assert.strictEqual(narrow.player.ui.sync.style.display, 'none');
  const wide = open({ width: 1000, options: { syncButton: true } }); wide.player._fit(); assert.strictEqual(wide.player.ui.sync.style.display, '');
});

test('A-022: the frame feed is one callback at a time, passes the display time and the drawing beat, and stops on replace, ended and destroy', async () => {
  const x = open({ rvfc: true });
  const frames = []; const real = x.player.core.frame; x.player.core.frame = (...a) => { frames.push(a); return real(...a); };
  assert.strictEqual(x.live.size, 1, 'armed when the player is built');
  assert.strictEqual(x.deliver(12.5), 1); assert.strictEqual(x.live.size, 1, 'renewed after each frame: one outstanding, never two');
  assert.strictEqual(frames.length, 1); assert.strictEqual(frames[0].length, 5); assert.strictEqual(frames[0][0], 12.5); assert.ok(frames[0][3] > 0, 'expectedDisplayTime'); assert.strictEqual(typeof frames[0][4], 'number', 'the drawing beat');
  // replace: the old episode's callback is cancelled at once and a late one does nothing; the new episode arms its own after the lookup
  const old = [...x.live.values()][0];
  x.player.load(episode('a/1x1', 1), { autoplay: true });
  assert.strictEqual(x.live.size, 0, 'cancelled the moment the episode is replaced'); assert.ok(x.cancelled() >= 1);
  old(0, { mediaTime: 1, expectedDisplayTime: 1 }); assert.strictEqual(frames.length, 1, 'a callback that was already queued does nothing'); assert.strictEqual(x.live.size, 0, 'and does not renew itself');
  await x.settle(); await x.answer(true);
  assert.strictEqual(x.live.size, 1, 'the new episode is fed');
  // ended: stopped; play: started again
  x.listeners.ended.forEach((f) => f()); assert.strictEqual(x.live.size, 0, 'stopped when the video ends');
  x.listeners.play.forEach((f) => f()); assert.strictEqual(x.live.size, 1, 'and again on play'); x.listeners.playing.forEach((f) => f()); assert.strictEqual(x.live.size, 1, 'never two');
  // destroy: stopped for good
  const last = [...x.live.values()][0]; x.player.destroy();
  assert.strictEqual(x.live.size, 0); const n = frames.length; last(0, { mediaTime: 2, expectedDisplayTime: 2 });
  assert.strictEqual(frames.length, n); assert.strictEqual(x.live.size, 0, 'a destroyed player is never fed or re-armed');
  x.listeners.play.forEach((f) => f()); assert.strictEqual(x.live.size, 0, 'not even by a late play event');
});

test('A-022: a browser without requestVideoFrameCallback arms nothing and the core is told there is no per-frame timing', async () => {
  const x = open(); assert.strictEqual(x.live.size, 0);
  const told = []; const real = x.player.core.sample; x.player.core.sample = (s) => { told.push(s); return real(s); };
  x.player._sample();
  assert.strictEqual(told[0].rvfc, false);
  assert.strictEqual(x.player.core.summary().avMeasure, 'unavailable');
  x.player.destroy();
});

test('A-022: the sample tells the core the speed and why the page may be away (hidden, off screen, picture-in-picture, not drawing)', () => {
  const x = open({ rvfc: true }); const told = []; const real = x.player.core.sample; x.player.core.sample = (s) => { told.push(s); return real(s); };
  x.player._sample();
  const s = told[0];
  assert.strictEqual(s.rvfc, true); assert.ok('rate' in s && 'docHidden' in s && 'offscreen' in s && 'pip' in s && 'raf' in s);
  assert.strictEqual(s.docHidden, false); assert.strictEqual(s.pip, false);
  x.player.destroy();
});

test('A-022: the page going away or coming back is told to the core (visibility, picture-in-picture)', () => {
  const x = open({ rvfc: true }); const told = []; const real = x.player.core.event; x.player.core.event = (n, t, i) => { told.push(n); return real(n, t, i); };
  x.listeners.enterpictureinpicture.forEach((f) => f()); x.listeners.leavepictureinpicture.forEach((f) => f());
  assert.deepStrictEqual(told, ['away', 'away']);
  x.player.destroy();
});

test('A-022: the "Noted. Thank you." line after Out of sync? clears on its own timer, also while paused', async () => {
  const x = open(); x.player.load(episode('a/1x1', 1), { autoplay: true }); await x.settle(); await x.answer(true);
  assert.strictEqual(x.video.paused, true, 'the fake video is paused: the case the review found');
  x.player._do('avsync');
  assert.strictEqual(x.player.ui.statusT.textContent, 'Noted. Thank you.');
  await new Promise((r) => setTimeout(r, 1300)); x.player._sample(); // the sample loop alone does not clear it while paused
  assert.strictEqual(x.player.ui.statusT.textContent, 'Noted. Thank you.', 'still there inside its 2.5 s');
  x.player._do('avsync'); // pressed again: the line is renewed, not cut short by the first press's timer
  await new Promise((r) => setTimeout(r, 1500)); x.player._sample();
  assert.strictEqual(x.player.ui.statusT.textContent, 'Noted. Thank you.', 'renewed by the second press');
  await new Promise((r) => setTimeout(r, 1200));
  assert.strictEqual(x.player.ui.statusT.textContent, '', 'cleared with the player still paused');
  x.player.destroy();
});

test('A-022: a status that is not the Out of sync? line is left alone when its timer runs', async () => {
  const x = open(); x.player.load(episode('a/1x1', 1), { autoplay: true }); await x.settle(); await x.answer(true);
  x.player._do('avsync'); x.player._status('Reconnecting...');
  await new Promise((r) => setTimeout(r, 2700));
  assert.strictEqual(x.player.ui.statusT.textContent, 'Reconnecting...', 'only its own line is cleared');
  x.player._avAt -= 11000; x.player._do('avsync'); assert.strictEqual(x.player.ui.statusT.textContent, 'Noted. Thank you.');
  await new Promise((r) => setTimeout(r, 2700));
  assert.strictEqual(x.player.ui.statusT.textContent, '', 'and its own line still clears');
  x.player.destroy();
});

// ---------- the failure card's "Picture out of sync" choice (the viewer's own path to the same stamp) ----------
async function failed(opts) { // an episode loaded, then the failure card up
  const x = open(opts); x.reports = []; x.player.o.onReport = opts && opts.noReport ? null : (...a) => x.reports.push(a);
  x.player._ctx = { slug: 'a', ep: '1x1' };
  x.player.load(episode('a/1x1', 1), { autoplay: true }); await x.settle(); await x.answer(true);
  x.player._failure('freeze', 'playback');
  return x;
}
const click = (x, c) => { const btn = { dataset: { c }, textContent: '' }; x.player.ui.card.onclick({ target: { closest: () => btn } }); return btn; };

test('A-022: the failure card offers "Picture out of sync" beside Report, with the card\'s own buttons, and not without a Report handler', async () => {
  const x = await failed(); const html = x.player.ui.card.innerHTML;
  assert.ok(/<button data-c="report">[\s\S]*Report<\/button><button data-c="avsync">Picture out of sync<\/button>/.test(html), 'right beside Report');
  assert.ok(!/class=/.test(html.match(/<button data-c="avsync">/)[0]), 'no class of its own: the card styles its buttons already');
  x.player.destroy();
  const n = await failed({ noReport: true });
  n.player._failure('freeze', 'playback'); // the options are read when the card is made
  n.player.o.onReport = null; n.player._failure('freeze', 'playback');
  assert.ok(!n.player.ui.card.innerHTML.includes('avsync'), 'a host with nowhere to send it gets no such choice');
  n.player.destroy();
});

test('A-022: the failure card choice stamps once and reaches onReport with kind avsync and the stamp; pressed again it sends nothing more', async () => {
  const x = await failed();
  const btn = click(x, 'avsync');
  assert.strictEqual(x.reports.length, 1);
  const [d, p, kind] = x.reports[0];
  assert.strictEqual(kind, 'avsync'); assert.strictEqual(p, x.player);
  assert.strictEqual(d.avsync.type, 'user-avsync'); assert.strictEqual(d.avsync.episode, 'a/1x1'); assert.ok(typeof d.avsync.at === 'number'); assert.ok(d.failure && d.failure.reason === 'freeze', 'with the diagnostics, failure included');
  assert.ok(Array.isArray(d.avsync.gaps) && 'sourceFps' in d.avsync && 'droppedShare' in d.avsync);
  assert.strictEqual(x.kinds('user-avsync').length, 0, 'it leaves by one path: no second event for the host to send');
  assert.strictEqual(x.player.core.summary().outOfSyncPresses, 1); assert.strictEqual(btn.textContent, 'Noted. Thank you.');
  click(x, 'avsync'); click(x, 'avsync');
  assert.strictEqual(x.reports.length, 1, 'twice within 10 s: one stamp'); assert.strictEqual(x.player.core.summary().outOfSyncPresses, 1);
  x.player._avAt -= 11000; click(x, 'avsync');
  assert.strictEqual(x.reports.length, 2, 'a new stamp after 10 s'); assert.notStrictEqual(x.reports[1][0].avsync.at, x.reports[0][0].avsync.at, 'a different stamp, so the host can tell them apart');
  click(x, 'report'); assert.strictEqual(x.reports[2][2], undefined, 'Report itself is unchanged: no kind');
  x.player.destroy();
});

test('A-022: the failure card choice changes nothing about playback', async () => {
  const x = await failed(); const src0 = x.seen.src.length, play0 = x.seen.play, log0 = x.player.core.log.filter((e) => e.did !== 'user-avsync').length;
  click(x, 'avsync'); assert.strictEqual(x.reports.length, 1, 'it did stamp and report');
  assert.deepStrictEqual([x.seen.src.length, x.seen.play, x.player.core.log.filter((e) => e.did !== 'user-avsync').length], [src0, play0, log0]);
  x.player.destroy();
});

// ---------- Live TV: the channel buttons, the channel-name flash, and a channel change that keeps the player (and fullscreen) ----------
const TV_OPTS = () => { const calls = { next: 0, prev: 0 }; return { calls, options: { onNext: () => {}, volumeKeys: false, channelButtons: { onNext: () => { calls.next++; }, onPrev: () => { calls.prev++; } } } }; };
const keyEvent = (k, extra) => Object.assign({ key: k, target: null, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } }, extra);

test('Live TV: the two channel buttons are in the control row only when the host asks for them, with the exact labels', () => {
  const off = open({ options: { onNext: () => {} } });
  assert.ok(!off.html.join('').includes('data-a="chnext"') && !off.html.join('').includes('data-a="chprev"') && !off.html.join('').includes('vpx-ch'), 'no channel buttons on a show page');
  assert.ok(off.html.join('').includes('data-a="next"'), 'a show page keeps its Next episode button');
  const tv = TV_OPTS(); const x = open({ options: tv.options }); const html = x.html.join('');
  assert.ok(/<button type="button" class="vpx-ch" data-a="chprev" aria-label="Previous channel" title="Previous channel">/.test(html), 'Previous channel is a real button');
  assert.ok(/<button type="button" class="vpx-ch" data-a="chnext" aria-label="Next channel" title="Next channel">/.test(html), 'Next channel is a real button');
  const row = html.indexOf('class="vpx-row"');
  for (const a of ['chprev', 'chnext']) assert.ok(html.indexOf('data-a="' + a + '"') > row && html.indexOf('data-a="' + a + '"') < html.indexOf('data-a="fs"'), a + ' sits in the control row, so Tab and Left/Right reach it, and shows and hides with the bar');
  assert.ok(html.indexOf('data-a="chprev"') > html.indexOf('data-a="pip"') && html.indexOf('data-a="chprev"') < html.indexOf('data-a="chnext"'), 'previous then next, between picture in picture and fullscreen');
  assert.ok(!html.includes('data-a="next"'), 'on Live TV the Next episode button would only change the channel: the two channel buttons replace it');
  assert.ok(/vpx-tv/.test(String(x.rootNode.className)), 'the root says it is a Live TV player (player.css uses it on narrow screens)');
});

test('Live TV: the buttons call the host\'s callbacks; without channelButtons nothing is called', () => {
  const tv = TV_OPTS(); const x = open({ options: tv.options });
  x.player._do('chnext'); x.player._do('chnext'); x.player._do('chprev');
  assert.deepStrictEqual([tv.calls.next, tv.calls.prev], [2, 1]);
  const plain = open({ options: { onNext: () => assert.fail('a show page\'s Next episode must not run from a channel button') } });
  plain.player._do('chnext'); plain.player._do('chprev');
});

test('Live TV: ChannelUp/ChannelDown and PageUp/PageDown (TV remotes) change channel as well; Ctrl+PageUp stays the browser\'s; arrows are not taken', () => {
  const tv = TV_OPTS(); const x = open({ options: tv.options });
  const press = (k, extra) => { const e = keyEvent(k, extra); x.player._key(e); return e; };
  assert.ok(press('ChannelUp').defaultPrevented); press('PageUp'); press('ChannelDown'); press('PageDown'); press('PageDown');
  assert.deepStrictEqual([tv.calls.next, tv.calls.prev], [2, 3]);
  press('PageUp', { target: { type: 'range', matches: () => false, tagName: 'INPUT' } }); // a remote's CH+ while the volume slider has focus
  assert.strictEqual(tv.calls.next, 3);
  assert.ok(!press('PageUp', { ctrlKey: true }).defaultPrevented, 'Ctrl+PageUp is the browser\'s tab switch'); assert.strictEqual(tv.calls.next, 3);
  ['ArrowUp', 'ArrowDown'].forEach((k) => press(k)); // the page's own handler surfs with these; the player (volumeKeys off on Live TV) leaves them alone
  assert.deepStrictEqual([tv.calls.next, tv.calls.prev], [3, 3]);
  const off = open({ options: { onNext: () => {} } }); const e = keyEvent('PageUp'); off.player._key(e);
  assert.ok(!e.defaultPrevented, 'on a show page PageUp still scrolls the page'); clearTimeout(x.player._hideT); clearTimeout(off.player._hideT);
});

test('Live TV: a channel change loads into the same player: same root, same video, fullscreen untouched, one player and one video after ten changes', async () => {
  const tv = TV_OPTS(); const x = open({ options: tv.options });
  let exits = 0; x.doc.exitFullscreen = () => { exits++; return Promise.resolve(); };
  x.player.load(episode('tv/a/1x1', 1), { autoplay: true }); await x.settle(); await x.answer(true);
  x.doc.fullscreenElement = x.rootNode; // the viewer went fullscreen on the player
  const root0 = x.player.root, video0 = x.player.v, markup0 = x.html.length;
  for (let i = 1; i <= 10; i++) {
    x.player._do(i % 2 ? 'chnext' : 'chprev'); // the viewer presses a channel button; the host loads the next channel's item into this player
    x.player.load(episode('tv/c' + i + '/1x1', 1), { autoplay: true }); await x.settle();
    assert.strictEqual(x.player.root, root0, 'the same player root after change ' + i);
    assert.strictEqual(x.player.v, video0, 'the same video element');
    assert.strictEqual(x.doc.fullscreenElement, x.rootNode, 'still the fullscreen element');
  }
  assert.strictEqual(x.created.n, 1, 'the page made one player root, ever');
  assert.strictEqual(x.html.length, markup0, 'the player\'s markup was written once and never rebuilt');
  assert.strictEqual(exits, 0, 'nothing asked to leave fullscreen');
  assert.strictEqual(x.seen.src.length, 11, 'eleven episodes, all on the one video');
  assert.deepStrictEqual(J(x.kinds('load').map((e) => e.id)).slice(-2), ['tv/c9/1x1', 'tv/c10/1x1']);
  assert.deepStrictEqual([tv.calls.next, tv.calls.prev], [5, 5]);
});

test('Live TV: the channel name flashes inside the player root for about 2.5 s, again within that time renews it, then clears', async () => {
  const tv = TV_OPTS(); const x = open({ options: tv.options }); const html = x.html.join('');
  assert.ok(html.includes('class="vpx-chname"'), 'the flash element is part of the player\'s own markup, so it is inside the root and shows in fullscreen');
  assert.ok(html.indexOf('class="vpx-chname"') < html.indexOf('class="vpx-bar"'), 'and it is not in the control bar');
  assert.ok(!open({ options: { onNext: () => {} } }).html.join('').includes('vpx-chname'), 'a show page has none');
  const f = x.player.ui.chname;
  x.player.flashChannel('Cartoon Row');
  assert.strictEqual(f.textContent, 'Cartoon Row'); assert.strictEqual(f.className, 'vpx-chname vpx-on');
  await new Promise((r) => setTimeout(r, 1500));
  x.player.flashChannel('Sitcom Row'); // pressed again: the new name, a fresh 2.5 s
  await new Promise((r) => setTimeout(r, 1500));
  assert.strictEqual(f.textContent, 'Sitcom Row'); assert.strictEqual(f.className, 'vpx-chname vpx-on', 'the first press\'s timer did not cut it short');
  await new Promise((r) => setTimeout(r, 1200));
  assert.strictEqual(f.className, 'vpx-chname', 'cleared 2.5 s after the last change');
});

// A TV browser hands the video to the set's own chip, which plays the sound itself, so the browser's decoded-audio count
// stays 0 while the sound plays (Samsung Freestyle, 18 Dec 2026: every episode was called silent and ended on the "No sound" card).
test('silent check: a zero sound count means silent on a computer, but is not trusted on a Samsung or LG TV', () => {
  const TVS = [
    'Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) 94.0.4606.31/7.0 TV Safari/537.36',
    'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.128 Safari/537.36 WebAppManager',
  ];
  const DESK = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const PHONE = 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36';
  for (const ua of TVS) assert.strictEqual(open({ nav: { userAgent: ua }, video: { webkitAudioDecodedByteCount: 0 } }).player._looksSilent(), false, 'TV: ' + ua);
  assert.strictEqual(open({ nav: { userAgent: DESK }, video: { webkitAudioDecodedByteCount: 0 } }).player._looksSilent(), true, 'a computer still catches a silent copy');
  assert.strictEqual(open({ nav: { userAgent: PHONE }, video: { webkitAudioDecodedByteCount: 0 } }).player._looksSilent(), true, 'a Samsung phone is not a TV');
  assert.strictEqual(open({ nav: { userAgent: DESK }, video: { webkitAudioDecodedByteCount: 5000 } }).player._looksSilent(), false, 'sound decoded');
  assert.strictEqual(open({ nav: { userAgent: DESK }, video: { webkitAudioDecodedByteCount: undefined } }).player._looksSilent(), false, 'a browser with no count (Firefox) is never called silent');
});

// The same TV draws the picture on its own chip: the browser's frame count stalls while the picture moves, and read as a frozen
// picture it made the player reload and hop copies back to the start (Samsung Freestyle, 18 Dec 2026, The Act 1x1).
test('frame count: a TV browser gives the core no frame count (no freeze calls) and asks for no frame callbacks; a computer does', () => {
  const video = { requestVideoFrameCallback: () => 1, getVideoPlaybackQuality: () => ({ totalVideoFrames: 100, droppedVideoFrames: 0 }) };
  const seen = (ua) => {
    const x = open({ nav: { userAgent: ua }, video });
    let got; const real = x.player.core.sample; x.player.core.sample = (s) => { got = s; return real.call(x.player.core, s); };
    x.player._sample();
    return { rvfc: x.player._rvfc, frames: got.frames, total: got.totalFrames };
  };
  const tv = seen('Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) 94.0.4606.31/7.0 TV Safari/537.36');
  assert.strictEqual(tv.rvfc, false); assert.strictEqual(tv.frames, undefined); assert.strictEqual(tv.total, 100, 'the count is still reported, only not judged');
  const desk = seen('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36');
  assert.strictEqual(desk.rvfc, true); assert.strictEqual(typeof desk.frames, 'number');
});

// Fullscreen on a browser that will not give it: a Samsung Freestyle's button did nothing (18 Dec 2026). The player asks the
// standard way, then the older webkit way, and where the browser refuses or does nothing for a second it fills the window.
test('fullscreen: a refused or ignored request fills the window instead, a granted one does not, and the button or Escape leaves', async () => {
  const key = (k) => ({ key: k, target: null, preventDefault() {}, stopPropagation() {} });
  // 1. the standard request is refused: the window is filled at once, and the button leaves it
  const a = open({ nav: { userAgent: 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) TV Safari/537.36' } });
  a.rootNode.requestFullscreen = () => Promise.reject(new Error('refused'));
  a.player._do('fs'); await a.settle();
  assert.strictEqual(a.player._fill, true);
  a.player._do('fs');
  assert.strictEqual(a.player._fill, false);
  // 2. only the older webkit request, and it does nothing: asked once, then the window is filled after a second
  const b = open();
  let asked = 0;
  b.rootNode.requestFullscreen = undefined; b.rootNode.webkitRequestFullscreen = () => { asked++; };
  b.player._do('fs');
  assert.strictEqual(asked, 1); assert.ok(!b.player._fill, 'not filled before the browser has had its second');
  // 3. a browser that grants it (and says so with the webkit event only): never filled
  const c = open();
  c.rootNode.requestFullscreen = () => { c.doc.webkitFullscreenElement = c.player.root; (c.docL.webkitfullscreenchange || []).forEach((f) => f()); return Promise.resolve(); };
  c.player._do('fs'); await c.settle();
  await new Promise((r) => setTimeout(r, 1100));
  assert.strictEqual(b.player._fill, true);
  assert.ok(!c.player._fill);
  // Escape leaves the filled window; the page's own Escape (back to the shows) checks for it (scripts/lib/app.js)
  b.player._key(key('Escape'));
  assert.strictEqual(b.player._fill, false);
  // 4. no element fullscreen at all on a TV: fill, never the video-only fullscreen
  const d = open({ nav: { userAgent: 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36' }, video: { webkitEnterFullscreen: () => { throw new Error('should not be used'); } } });
  d.rootNode.requestFullscreen = undefined; d.rootNode.webkitRequestFullscreen = undefined; d.rootNode.webkitRequestFullScreen = undefined;
  d.player._do('fs');
  assert.strictEqual(d.player._fill, true);
});
