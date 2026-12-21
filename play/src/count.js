// VoidTV PLAY: the visit counter for PLAY, Card games and Trivia Night. Licence: GPL-2.0-or-later (play/LICENSE).
// Bryan, 21 Dec 2026: "I'd like to see what people are using on Play I need to have better analytics built into the page so I
// can tell what's not working if things are working", then "Build it".
//
// The same anonymous counts the TV pages send (scripts/lib/app.js track()), to the same intake (functions/api/e.js), so HQ shows
// both side by side. Each page says that it was opened; the game page says when a game starts, when its picture arrives and how
// long that took, why it failed (the sentence the player saw), each minute of play and how it ended; the card table and Trivia
// Night say when a room opens, a phone joins, a game starts and finishes, and what went wrong. A script error on any of these
// pages is counted with its file and line, so a broken page shows up in HQ before anyone writes in.
//
// What is sent names no person: the visit id is the TV pages' own random number that changes every month (voidtv:sid, listed in
// assets/brand/memory/memory.js), and the owner's own devices send nothing (voidtv:nocount, set by ?nocount=1 on any page, as on
// the TV pages). Nothing is sent from the Kids site (it keeps its own counts-only intake) or from a computer's local server.
(function (root) {
  'use strict';
  const loc = root.location || { hostname: '', pathname: '/', search: '' };
  // Only voidtv.net's own pages send: a local server or a preview has no intake, Kids sends nothing from these pages, and a
  // sister site counts in its own way.
  const LIVE = /^(www\.)?voidtv\.net$/.test(loc.hostname);

  // Which page this is, in the intake's words (functions/api/e.js PAGES).
  function pageOf(p) {
    p = String(p || '/').replace(/\.html$/, '').replace(/\/index$/, '/');
    if (/^\/play\/?$/.test(p)) return 'play';
    if (/^\/play\/game$/.test(p)) return 'game';
    if (/^\/play\/pad$/.test(p)) return 'pad';
    if (/^\/(play\/)?join$/.test(p)) return 'join';
    if (/^\/cards\/?$/.test(p)) return 'cards';
    if (/^\/cards\/hand$/.test(p)) return 'hand';
    if (/^\/trivia\/?$/.test(p)) return 'trivia';
    if (/^\/trivia\/phone$/.test(p)) return 'phone';
    return '';
  }
  const PAGE = pageOf(loc.pathname);

  const store = () => { try { return root.localStorage; } catch (e) { return null; } };
  // The owner's switch: ?nocount=1 turns counting off on this browser, ?nocount=0 on again (the TV pages read the same key).
  // Off the live site nothing is read or kept in the browser at all (Kids keeps nothing of the voidverse's).
  const NOCOUNT = !LIVE || (() => {
    try {
      const s = store(), u = new URLSearchParams(loc.search || '');
      if (u.has('nocount')) s.setItem('voidtv:nocount', u.get('nocount') === '0' ? '0' : '1');
      const v = s.getItem('voidtv:nocount');
      return (v === null ? s.getItem('void_nocount') : v) === '1';
    } catch (e) { return false; }
  })();
  // The visit id the TV pages keep: a random number, new each month.
  const SID = !LIVE ? 'local' : (() => {
    try {
      const s = store(), k = 'voidtv:sid', m = new Date().toISOString().slice(0, 7);
      let v = JSON.parse(s.getItem(k) || 'null');
      if (!v || v.m !== m || !/^[A-Za-z0-9_-]{1,32}$/.test(v.id || '')) { v = { m, id: Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10) }; s.setItem(k, JSON.stringify(v)); }
      return v.id;
    } catch (e) { return 'anon'; }
  })();

  // A game or card game id the intake takes (lower case letters, digits and dashes); anything else is sent as ''.
  const slugOf = (v) => { const s = String(v || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80); return s; };
  // A reason or an error message, in plain words only: no addresses, no numbers long enough to be anything but a count.
  const words = (v) => String(v == null ? '' : v).replace(/https?:\/\/\S+/g, '').replace(/[^\w .,:;'"()\/#?!+=&%-]+/g, ' ')
    .replace(/\d{6,}/g, '#').replace(/\s+/g, ' ').trim().slice(0, 80);   // the intake keeps 80

  const queue = [], log = [];
  let timer = null, errs = 0;
  function flush() {
    clearTimeout(timer); timer = null;
    if (!queue.length) return;
    const body = JSON.stringify(queue.splice(0, 25));
    if (NOCOUNT) return;
    let ok = false;
    try { const nav = root.navigator; ok = !!(nav && nav.sendBeacon && nav.sendBeacon('/api/e', new Blob([body], { type: 'text/plain' }))); } catch (e) { /* the next way */ }
    if (!ok) { try { root.fetch('/api/e', { method: 'POST', body, keepalive: true }).catch(() => {}); } catch (e) { /* counts never break a page */ } }
  }
  // One event. t: 'view', 'game', 'room' or 'perr'. o: { slug, x (the stage), q (the reason), dur, n }.
  function send(t, o) {
    o = o || {};
    const e = { t, sid: SID, page: PAGE, slug: slugOf(o.slug), x: String(o.x || '').slice(0, 48) };
    if (o.q) e.q = words(o.q);
    if (Number.isFinite(o.dur)) e.dur = Math.round(o.dur);
    if (Number.isFinite(o.n)) e.n = Math.round(o.n);
    log.push(e); if (log.length > 200) log.shift();
    if (NOCOUNT) return e;
    queue.push(e);
    if (queue.length >= 20) flush(); else if (!timer) timer = setTimeout(flush, 15000);
    return e;
  }

  // A script error on the page: its message and where (file and line), at most five a page load, each message once.
  const seen = new Set();
  function scriptError(msg, file, line) {
    const where = String(file || '').split(/[?#]/)[0].split('/').pop().replace(/[^\w.-]/g, '').slice(0, 40) + (line ? ':' + line : '');
    const key = msg + '|' + where;
    if (seen.has(key) || errs >= 5) return;
    seen.add(key); errs++;
    send('perr', { x: where || 'page', q: msg });
  }
  if (root.addEventListener) {
    root.addEventListener('error', (ev) => { if (ev && ev.message) scriptError(ev.message, ev.filename, ev.lineno); });
    root.addEventListener('unhandledrejection', (ev) => { const r = ev && ev.reason; scriptError('Unhandled: ' + ((r && r.message) || r || 'no reason'), r && r.fileName, r && r.lineNumber); });
    root.addEventListener('pagehide', flush);
    const doc = root.document;
    if (doc) doc.addEventListener('visibilitychange', () => { if (doc.hidden) flush(); });
  }

  const api = {
    PAGE, pageOf, words, slugOf, log,
    game: (stage, id, o) => send('game', Object.assign({}, o, { x: stage, slug: id })),
    room: (stage, id, o) => send('room', Object.assign({}, o, { x: stage, slug: id })),
    flush,
  };
  root.VoidCount = api;
  // The page was opened (no slug, so the TV pages' show counts are untouched).
  if (PAGE) send('view', {});
})(typeof window !== 'undefined' ? window : globalThis);
