// VoidTV cards: the big-screen table page's code. Licence: GPL-2.0-or-later (play/LICENSE).
// Bryan picked the round table from pictures (22 Nov 2026, "table A"): everyone sits round an oval and cards land in the middle.
// Two parts. The pure part (seatSpots, turnLine, winnerLine, trickSeat, joinHost) is tested in Node. The page part runs
// only where there is a document: it opens a room on the phone relay, makes the dealer, and draws from the dealer's
// snapshot and nothing else. The page never reads a game's state, so a hand cannot show here (see cards/README.md).
// Of the dealer it uses five things only: relay, pick, start, stop and snapshot. A practice hand (src/practice.js) plays the
// empty seats through relay too, as phones would.
(function (root) {
  'use strict';

  // The one donation setting for this page. It is shown on the game-over panel and nowhere else.
  const DONATE_URL = 'https://square.link/u/bJl9PGAC';
  const DONATE_LINE = 'If you found this service helpful, please think of donating to keep it running and to make more services like this possible. Every donation goes to CASH (cashvalues.org) and feeds its mission in the real world.';

  // ---------- the pure part ----------

  // Where the name plates sit, in percent of the screen: evenly round an ellipse, the first at the bottom centre and the
  // rest clockwise. Made for 1 to 16 players.
  const RING = { cx: 50, cy: 50, rx: 39, ry: 32 };
  // The table on an upright screen (a tablet held up, a phone; Bryan, 29 Nov 2026, from pictures: "B, stand it up"). Its stage is w by
  // h units (cards/table.css, orientation:portrait), so a percent of it is not a unit, and the seats go round a taller oval in
  // even steps along its edge: steps of even angle, right for a wide oval, would crowd the plates at the top and the bottom.
  const TALL = { w: 64.5, h: 103.2, ring: { cx: 50, cy: 49, rx: 39, ry: 35 } };
  function tallSpots(count) {
    const R = TALL.ring, N = 2880, at = (i) => { const a = Math.PI / 2 + (i * 2 * Math.PI) / N; return { x: R.cx + R.rx * Math.cos(a), y: R.cy + R.ry * Math.sin(a) }; };
    const far = [0];
    for (let i = 1; i <= N; i++) { const a = at(i - 1), b = at(i); far.push(far[i - 1] + Math.hypot((b.x - a.x) * TALL.w, (b.y - a.y) * TALL.h)); }
    const out = [];
    for (let k = 0, i = 0; k < count; k++) {
      while (far[i] < (far[N] * k) / count - 1e-9) i++;
      const p = at(i);
      out.push({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });
    }
    return out;
  }
  function seatSpots(n, tall) {
    const count = Math.max(1, Math.min(16, Math.floor(n) || 1)), out = [];
    if (tall) return tallSpots(count);
    for (let i = 0; i < count; i++) {
      const a = Math.PI / 2 + (i * 2 * Math.PI) / count;
      out.push({ x: Math.round((RING.cx + RING.rx * Math.cos(a)) * 100) / 100, y: Math.round((RING.cy + RING.ry * Math.sin(a)) * 100) / 100 });
    }
    return out;
  }
  // How big a plate is, in percent of the screen, for a table of n (a crowded table gets smaller words).
  const plateBox = (n) => ({ w: 11, h: n > 8 ? 9 : 10 });

  const nameAt = (players, i) => (players && players[i] && players[i].name) || 'Player ' + (i + 1);
  // "Sam", "Sam and Kim", "Sam, Kim and Lee".
  function joinNames(names) {
    if (names.length < 2) return names.join('');
    return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }
  // The big line over the table: who may act now.
  function turnLine(view, players) {
    if (!view || !Array.isArray(view.turn) || !view.turn.length) return '';
    if (view.n > 1 && view.turn.length >= view.n) return 'Everyone to play';
    return joinNames(view.turn.map((p) => nameAt(players, p))) + ' to play';
  }
  // The game-over line.
  function winnerLine(view, players) {
    const w = view && view.over && Array.isArray(view.over.winners) ? view.over.winners : [];
    if (!w.length) return '';
    return joinNames(w.map((p) => nameAt(players, p))) + (w.length === 1 ? ' wins' : ' win');
  }
  // Which player laid the i-th card of the trick on the table (the trick is counted from whoever led), or null.
  function trickSeat(view, i) {
    if (!view || !view.pub || !Number.isInteger(view.pub.led) || !(view.n > 0)) return null;
    return (view.pub.led + i) % view.n;
  }
  // The trick that has just been taken, from the events of one move: its cards, who led it and who won it; or null. A game
  // says it with { ev: 'trick', won, led } (see cards/README.md); the cards are in the move of the trick to the taker, which
  // carries them because every card of a trick lies face up (an event shows only what everyone could see).
  function heldTrick(events) {
    let done = null, cards = null;
    for (const e of Array.isArray(events) ? events : []) {
      if (!e || typeof e !== 'object') continue;
      if (e.ev === 'trick' && Number.isInteger(e.won) && Number.isInteger(e.led)) done = e;
      else if (e.ev === 'move' && e.from === 'trick' && Array.isArray(e.cards) && e.cards.length > 1) cards = e.cards;
    }
    return done && cards ? { cards: cards.slice(), led: done.led, won: done.won } : null;
  }
  // What lies in front of the seats, as [{ card, seat }]: the trick being played, else the one just taken (held for a moment
  // so the last card and the winner can be seen), else nothing.
  function trickCards(view, held) {
    const z = view && view.zones && view.zones.trick, live = z && Array.isArray(z.cards) ? z.cards : [], n = view && view.n > 0 ? view.n : 0;
    if (live.length) return live.map((card, i) => ({ card, seat: trickSeat(view, i) })).filter((x) => x.seat !== null);
    if (held && n) return held.cards.map((card, i) => ({ card, seat: (held.led + i) % n }));
    return [];
  }
  // "voidtv.net/join" from the join address the relay gives.
  function joinHost(joinUrl) {
    try { return new URL(joinUrl).host + '/join'; } catch (e) { return 'voidtv.net/join'; }
  }

  // A zone that holds several groups (sets and runs) cut into them. sizes is the game's own list for the zone, from
  // s.pub.cuts: the size of each group in order. A size that is not a whole number above 0 is skipped; cards past the
  // last cut make one more group; with no sizes at all the whole zone is one group.
  function cutGroups(cards, sizes) {
    const list = Array.isArray(cards) ? cards : [], out = [];
    let at = 0;
    for (const k of Array.isArray(sizes) ? sizes : []) {
      if (!Number.isInteger(k) || k < 1 || at >= list.length) continue;
      out.push(list.slice(at, at + k));
      at += k;
    }
    if (at < list.length) out.push(list.slice(at));
    return out;
  }
  // The one line a game gives for a player's seat ("Bid 3, took 2"), or ''. hasNotes: does this game give lines at all.
  const hasNotes = (view) => !!(view && view.pub && Array.isArray(view.pub.notes));
  function seatNote(view, i) {
    const x = hasNotes(view) ? view.pub.notes[i] : '';
    return typeof x === 'string' ? x.trim() : '';
  }
  // A player's side when the game has partners ([0, 1, 0, 1]), or null.
  function seatSide(view, i) {
    const t = view && view.pub && Array.isArray(view.pub.teams) ? view.pub.teams[i] : null;
    return Number.isInteger(t) && t >= 0 ? t : null;
  }
  // What the middle of the table shows, in the order it is drawn, from the public view alone: the pack, any zone of the
  // table that is cut into groups (Rummy's sets and runs), the pile's top card or else the card on offer (Conquian, an empty
  // place when nothing is on offer), and the waste pile with its top card.
  function centreItems(view) {
    const z = (view && view.zones) || {}, cuts = (view && view.pub && view.pub.cuts) || {}, out = [];
    if (z.draw && z.draw.n > 0) out.push({ kind: 'pack', n: z.draw.n });
    for (const id of Object.keys(cuts)) {
      if (id.includes(':') || !z[id] || !Array.isArray(z[id].cards) || !z[id].cards.length) continue;
      out.push({ kind: 'groups', id, groups: cutGroups(z[id].cards, cuts[id]) });
    }
    if (z.discard && z.discard.top) out.push({ kind: 'pile', card: z.discard.top });
    else if (z.offer) out.push({ kind: 'offer', card: Array.isArray(z.offer.cards) && z.offer.cards.length ? z.offer.cards[0] : null });
    if (z.waste && z.waste.n > 0) out.push({ kind: 'waste', top: z.waste.top || null, n: z.waste.n });
    return out;
  }
  // The cards a player has laid face up, as groups (their zone laid:p, cut by the game's cuts), or [].
  function laidGroups(view, i) {
    const id = 'laid:' + i, z = view && view.zones && view.zones[id];
    if (!z || !Array.isArray(z.cards) || !z.cards.length) return [];
    return cutGroups(z.cards, view.pub && view.pub.cuts && view.pub.cuts[id]);
  }
  // Where a player's laid groups sit beside their plate, in percent of the stage: on the plate's inner side (towards the
  // middle column, to the right for a seat in the middle column), starting 1 off the plate's edge, wrapping inside max.
  // units: how wide that is in the stage's own unit, for laidScale (on a wide screen a percent is a unit).
  function laidAnchor(spot, tall) {
    const gap = tall ? 650 / TALL.w : 6.5;
    const right = spot.x > 52, edge = right ? 100 - spot.x + gap : spot.x + gap, middle = Math.abs(spot.x - 50) <= 12;
    // Upright, a seat at the side has the room up to the middle and no more: the pack lies there, or the cards of the seat across.
    const max = tall ? (middle ? 24 : Math.floor(Math.min(23, (Math.abs(spot.y - 50) > 16 ? 49 : 44) - edge) * 10) / 10) : middle ? 31 : 22;
    return { side: right ? 'right' : 'left', edge: Math.round(edge * 100) / 100, max, units: tall ? Math.round(max * TALL.w) / 100 : max };
  }

  // How big the cards beside a plate are, as a share of the stage unit: the largest size at which all of a player's groups
  // fit within 14 units of height (a plate's own height and a little more), wrapping in the width they are given (max).
  // A few groups keep the usual size; a Go Fish table full of pairs or books gets smaller cards, never a tower of rows.
  // The widths are in a card's em: a card is 5 wide and 7 tall, each further card in a group shows 2.3, a group's frame
  // adds 0.7, the gap between groups is 2, and a row with its gap is 8.8 tall.
  function laidScale(groups, max) {
    for (const sc of [0.7, 0.6, 0.5, 0.42, 0.36, 0.3]) {
      const room = max / sc;
      let rows = 1, x = 0;
      for (const g of groups || []) {
        const w = 5.7 + (g.length - 1) * 2.3;
        if (x && x + 2 + w > room) { rows++; x = w; } else x += (x ? 2 : 0) + w;
      }
      if ((rows * 8.8 - 1.1) * sc <= 14) return sc;
    }
    return 0.3;
  }

  // The table's line to its room on the phone relay. When the line is lost (a phone that is the table goes to Messages or locks,
  // the Wi-Fi blinks), the table asks for the same room back by its code and key while the relay holds it, and the game goes
  // on: the deck and the hands never left this page (Bryan, 28 Nov 2026: "Yes, build it"). Tested over the relay's own room:
  // cards/test/line.test.js. Three rules:
  // 1. A lost line forgets every phone's seat at once, before a new line can send anything. While the line was dead the relay
  //    may have given a player's seat to a stranger, so a hand goes out again only to a phone that says who it is (c-hi).
  // 2. A refusal (4404) is not yet the end: the relay gives the same one for a room that is gone and for a room whose old line
  //    it still thinks is alive. The table asks whether the room is there, and stops only on a plain no.
  // 3. Nothing waits long to hear its own close: the live relay was seen to leave one unanswered.
  // 4. Replaced (4411) means another page has the room, so this table stops, says so and forgets the key, or the two would take it
  //    from each other for ever (Bryan, 29 Nov 2026: "Yes, build it", then "Hold for one band"). A try of its own that was given up
  //    and lands late is not that: every try has a number, and the relay turns away one that is behind (play/src/band.js).
  // One band (Bryan, 29 Nov 2026: "One band", and for this half "Yes, build it"): the room's code and key are kept for the tab, so a
  // group that comes from PLAY or Trivia is taken over with its phones in their seats, and the next page here takes it on. The
  // table's game does not travel: nothing is sent to anyone until the relay gives the room, and then only to a phone that says who it is.
  // o: { socket(path), here(code) -> true, false or null for no answer, schedule, cancel, now, band, room(m), message(m), state(s), lock() }.
  // The states: 'coming' (bringing the tab's group over), 'on', 'away' (asking for the room back), 'lost' (the room is gone), 'moved'
  // (another page has it), 'never' (it did not open); 'held' (handed on) and 'ended' (goodbye said) are the page's going, not shown.
  const LINE = { every: 2000, dial: 8000, answer: 4000, coming: 60 * 1000, reason: 3000, replaced: 4411 };
  function tableLine(o) {
    let ws = null, code = null, key = null, state = 'opening', timer = 0, asked = 0, until = 0, locked = false, closing = null;   // closing: the line whose reason is waited for; asked: answers still owed to check()
    const seats = new Set(), band = o.band || null, now = o.now || (() => Date.now());
    // Is the room this table's line is for the one the tab keeps? Only then can another page here take it on, and only then is it ours to forget.
    const holds = () => { const k = band ? band.kept() : null; return !!(k && key && k.code === code && k.key === key); };
    const unkeep = () => { if (holds()) band.keep(null); };
    const set = (s) => { if (s !== state) { state = s; o.state(s); } };
    const rest = () => { if (timer) o.cancel(timer); timer = 0; };
    const arm = (fn, ms) => { rest(); timer = o.schedule(() => { timer = 0; fn(); }, ms); };
    // Let a line go without waiting to hear that it closed.
    function letGo() { const w = ws; ws = null; if (!w) return; w.onmessage = w.onclose = null; try { w.close(); } catch (e) { /* gone */ } }
    function dial() {
      let w;
      rest();
      try { w = o.socket('/api/room/open?kind=cards' + (!key ? '' : (band && band.ask({ code, key })) || '&code=' + encodeURIComponent(code) + '&key=' + encodeURIComponent(key))); }
      catch (e) { failed(0); return; }
      ws = w; asked = 0;
      if (key) arm(() => { letGo(); failed(0); }, LINE.dial);
      w.onmessage = (e) => {
        if (ws !== w) return;
        let m; try { m = JSON.parse(e.data); } catch (x) { return; }
        if (!m || typeof m !== 'object') return;
        if (m.type === 'pong') { if (asked && !--asked) rest(); return; }
        if (m.type === 'locked') { locked = !!m.on; if (o.lock) o.lock(); return; }
        if (m.type === 'room') {
          rest();
          // A relay that did not move the room here: it is another game's, and is left as it is.
          if (m.kind && m.kind !== 'cards') { letGo(); if (state === 'coming') fresh(); else { unkeep(); set('lost'); } return; }
          code = m.code; key = typeof m.key === 'string' ? m.key : null; locked = false;
          if (band && key) band.keep({ code, key });
          o.room(m); set('on'); return;
        }
        if (Number.isInteger(m.from)) { if (m.type === 'leave') seats.delete(m.from); else seats.add(m.from); }
        o.message(m);
      };
      w.onclose = (e) => {
        if (ws !== w) return;
        const why = e && e.code;
        ws = null; rest();
        if (why === LINE.replaced && state === 'coming') { fresh(); return; }
        if (why === LINE.replaced && key) { forget(); unkeep(); set('moved'); return; }
        if (state === 'on') dropped(); else failed(why);
      };
    }
    // Nobody is in any seat until a phone says who it is.
    function forget() {
      const had = [...seats];
      seats.clear();
      for (const s of had) o.message({ type: 'leave', from: s });
    }
    // The tab's group could not be brought over: it is forgotten, never ended, and this table opens a room of its own.
    function fresh() { rest(); unkeep(); code = key = null; set('opening'); dial(); }
    function dropped() {
      forget();
      if (!key) { set('lost'); return; }
      set('away');
      dial();
    }
    // The line says nothing. A page that wakes can see it closed before it is told why, so a closed one is given three seconds for its
    // reason and no more: without it 4411 is lost, and this table takes the room back from the page that has it (found by the Trivia
    // Night owner, 30 Nov 2026). An open one is let go.
    function silent() {
      if (ws && ws.readyState !== 1 && closing !== ws) { closing = ws; arm(silent, LINE.reason); return; }
      letGo();
      dropped();
    }
    // A try that did not get the room.
    function failed(why) {
      if (state === 'opening') { set('never'); return; }
      if (state === 'coming' && now() >= until) { fresh(); return; }
      arm(dial, why === 4404 ? LINE.dial : LINE.every);
      if (why !== 4404) return;
      const of = code;
      Promise.resolve(o.here(code)).catch(() => null).then((yes) => {
        if ((state !== 'away' && state !== 'coming') || ws || of !== code) return;
        if (yes !== false) { arm(dial, LINE.every); return; }
        rest();
        if (state === 'coming') fresh(); else { unkeep(); set('lost'); }
      });
    }
    return {
      // A group the tab holds is taken over as this table opens; with none a room is opened, and is the group's from then on.
      open() {
        const k = band ? band.kept() : null;
        if (k) { code = k.code; key = k.key; until = now() + LINE.coming; set('coming'); }
        dial();
      },
      holds,
      locked: () => locked,
      socket: () => ws,
      send(to, msg) { if (state === 'on' && ws && ws.readyState === 1) ws.send(JSON.stringify({ to, msg })); },
      // The page is in front again, or the network is back. A line can die without a word while a phone sleeps, so one that
      // says it is open is asked for an answer: the relay's ping, which it answers and does not take for use of the room, and which
      // leaves a room that was locked in another game locked. Only that answer counts: a message held since before the phone slept
      // says nothing of the line now. Asked on coming back only.
      check() {
        // A page the browser had kept and shows again. It goes by what the tab holds now: its own group, or nothing.
        if (state === 'held' && holds()) { set('away'); dial(); return; }
        if (state === 'ended' || state === 'held') { set('lost'); return; }
        if (state === 'away' || state === 'coming') { if (!ws) dial(); return; }
        if (state !== 'on') return;
        if (!ws) { dropped(); return; }
        if (ws.readyState !== 1) { if (closing !== ws) silent(); return; }
        asked++;
        ws.send(JSON.stringify({ relay: 'ping' }));
        arm(silent, LINE.answer);
      },
      // The group goes on with the screen: the line is closed without a goodbye, the relay holds the room for the tab's next page, and
      // the key stays in the tab. This page keeps no line open behind its back, and knows nobody's seat from here on.
      handOn() {
        if (state !== 'on' && state !== 'away' && state !== 'coming') return;
        rest();
        letGo();
        state = 'held';   // before the seats are forgotten: what that says is said to nobody
        forget();
      },
      // The table is leaving for good and says so, so its phones hear that it closed at once (W6 of the 29 Nov walk; Bryan, 29 Nov 2026:
      // "Yes, fix it"). Nothing is shown: the page is on its way out. When it is said is the page's to decide, below.
      end() {
        if (state === 'lost' || state === 'never' || state === 'moved' || state === 'ended' || state === 'held') return;
        if (ws && ws.readyState === 1) ws.send(JSON.stringify({ relay: 'end' }));
        unkeep();
        rest();
        letGo();
        state = 'ended';
      },
    };
  }

  const api = { tableLine, TALL, laidScale, seatSpots, plateBox, turnLine, winnerLine, trickSeat, heldTrick, trickCards, joinHost, cutGroups, hasNotes, seatNote, seatSide, centreItems, laidGroups, laidAnchor, DONATE_URL };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VoidScreen = api;

  // ---------- the page part ----------

  if (typeof document === 'undefined') return;
  // The phone's hand page loads this file for the pure part only (its Table button draws the table from the same helpers).
  if (!root.VoidDealer) return;
  // On a phone this page shows the games first instead, and opens no room (src/phone.js; Bryan, 24 Nov 2026: "B games first").
  if (root.VoidCardsPhone && root.VoidCardsPhone.take && root.VoidCardsPhone.take()) return;

  const CLOSED ='The phone room is closed. Reload this page to open a new one.';
  const NOT_SET_UP = 'Phone rooms are not set up on this site yet.';
  const BACK = 'The connection dropped. Getting the table back.';
  const COMING = 'Bringing the phones over.';
  const MOVED = 'This table is open on another page. Reload this page to open a new one.';
  const LEAVE = 'Leave this table and go to voidtv.net? The game stops here.';
  const room = { code: null, join: null };
  let line = null, problem = '', note = '', warn = '';

  const toPhones = (to, msg) => { if (line) line.send(to, msg); };
  // What the dealer says goes to the phones, except what it says to a seat the table plays in a practice hand, which stays
  // on this page (src/practice.js).
  const send = (to, msg) => { if (practice && practice.deliver(to, msg)) return; toPhones(to, msg); };
  // The dealer's settings: opts is a game's own practice settings while a practice hand is dealt (Hearts and Spades end after
  // one deal), and nothing otherwise.
  const dealing = {
    games: root.VoidGames, send, opts: {},
    cleanName: (raw) => root.TriviaWords.cleanName(raw, 'family'),
    onChange: (events) => changed(events),
    warn: (w) => { console.warn(w); count('error', { q: w }); },
  };
  let practice = null, tip = '';
  const dealer = root.VoidDealer.create(dealing);
  practice = root.VoidPractice.create({ dealer, games: root.VoidGames, stuck: (seat) => console.warn('The table could not move for ' + seat) });

  const app = document.getElementById('app');
  // Is the screen upright? Turning it draws the table again, in the other shape.
  const standing = root.matchMedia ? root.matchMedia('(orientation: portrait)') : null;
  const upright = () => !!(standing && standing.matches);
  if (standing && standing.addEventListener) standing.addEventListener('change', () => { if (!PHONES) render(); });
  // Everything typed by a phone goes in with textContent. Only the QR's own SVG goes in as markup.
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  const plural = (k, one, many) => k + ' ' + (k === 1 ? one : many);
  // tip: a name a screen reader reads and the words shown on hover, for a button whose face is a symbol or needs a word more.
  function button(text, onClick, cls, tip) {
    const b = el('button', cls || '', text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    if (tip) { b.title = tip; if (!/\w/.test(text)) b.setAttribute('aria-label', tip); }
    return b;
  }
  function qr(cls) {
    const box = el('div', cls);
    if (room.join) box.innerHTML = root.PlayQR.svg(room.join, 8);
    return box;
  }

  // The counts for HQ's PLAY page (/play/src/count.js; Bryan, 21 Dec 2026: "so I can tell what's not working"): the room opening or
  // failing, each deal, each game played to its end, and a rule file's fault.
  function count(stage, o) {
    if (!root.VoidCount) return;
    let id = 'cards'; try { id = dealer.snapshot().game.id || id; } catch (e) { /* before the dealer is set up */ }
    root.VoidCount.room(stage, id, o);
  }
  function deal() {
    if (practice.on) { practiceDeal(); return; }
    note = dealer.start() || '';
    if (note) render();
    if (note) count('error', { q: note }); else count('start');   // a note means the deal did not happen (too few players)
  }
  // The phones are told whether a practice hand is on, so each can show its own player's tips.
  const tellPractice = () => toPhones('all', { type: 'c-practice', on: practice.on });
  // A practice hand (Bryan, 23 Nov 2026, "practice C"): whoever has joined plays with tips, the table plays the empty seats.
  function practiceDeal() {
    if (practice.on) practice.end();
    if (dealer.snapshot().phase !== 'lobby') dealer.stop();
    const s = dealer.snapshot(), game = root.VoidGames[s.game.id];
    if (!s.players.length) { note = 'Join with a phone first, then press Practice hand.'; render(); return; }
    tip = '';
    practice.begin(game, s.players.length);
    dealing.opts = (game.practice && game.practice.opts) || {};
    note = dealer.start() || '';
    dealing.opts = {};
    if (note) { practice.end(); tip = ''; }
    tellPractice();
    render();
  }
  // Back to the lobby to pick a game; a practice hand ends with it.
  function stopGame() {
    if (practice.on) { practice.end(); tip = ''; tellPractice(); }
    dealer.stop();
  }
  function pickBy(step) {
    const s = dealer.snapshot();
    if (s.phase === 'play' || s.games.length < 2) return;
    const at = s.games.findIndex((g) => g.id === s.game.id);
    note = '';
    dealer.pick(s.games[(at + step + s.games.length) % s.games.length].id);
  }

  // ---------- the lobby ----------
  // All of the lobby's drawing is here, so it can be replaced without touching the table.
  function drawLobby(stage, s) {
    stage.append(el('div', 'lobby-title', 'Card games'));
    const left = el('div', 'lobby-join');
    left.append(qr('qr qr-big'), el('div', 'join-say', line && line.locked() ? 'Locked: no new phones' : 'Scan to join'), el('div', 'join-host', room.join ? joinHost(room.join) : ''), el('div', 'join-code', room.code || ''));
    const right = el('div', 'lobby-info');
    const names = el('div', 'lobby-players');
    if (s.players.length) for (const p of s.players) names.append(el('div', 'lobby-name' + (p.here ? '' : ' away'), p.name));
    else names.append(el('div', 'lobby-empty', 'Waiting for players'));
    const g = s.game, range = g.min === g.max ? g.min + ' players' : g.min + ' to ' + g.max + ' players';
    const pick = el('div', 'lobby-pick');
    pick.append(button('‹', () => pickBy(-1), 'arrow', 'Previous game'), el('div', 'lobby-game', g.name), button('›', () => pickBy(1), 'arrow', 'Next game'));
    right.append(names, pick, el('div', 'lobby-range', range));
    // The rules card for the game being picked (Bryan, 23 Nov 2026, "Rules B"): four pictures, each with a line.
    const card = root.VoidRules.draw(root.VoidGames[g.id]);
    if (card) { const box = el('div', 'lobby-rules'); box.append(el('div', 'lobby-rules-h', 'How to play'), card); right.append(box); }
    const go = el('div', 'lobby-buttons');
    go.append(button('Deal', deal, 'big-button', 'Deal this game to everyone who has joined'), button('Practice hand', practiceDeal, 'big-button quiet', 'Play a hand with tips; the table plays the empty seats'));
    right.append(go, el('div', 'lobby-hint', 'A practice hand has tips. The table plays the empty seats.'), el('div', 'lobby-note', note));
    stage.append(left, right);
  }

  // ---------- the table ----------
  function cardIn(cls, card) {
    const w = el('div', cls);
    w.append(card);
    return w;
  }
  const toward = (spot, k) => ({ x: 50 + (spot.x - 50) * k, y: 50 + (spot.y - 50) * k });
  function place(e, x, y) { e.style.left = x + '%'; e.style.top = y + '%'; return e; }
  // Groups of small cards (sets and runs) with a gap between groups: each group a row of overlapped cards, in a box that
  // wraps. cls is 'laid' (beside a plate) or 'melds' (in the middle of the felt).
  function drawGroups(groups, cls) {
    const box = el('div', cls + ' groups'), F = root.VoidFace;
    for (const g of groups) {
      const row = el('div', 'group');
      for (const id of g) row.append(cardIn('cardbox small', F.card(id)));
      box.append(row);
    }
    return box;
  }

  function drawTable(stage, s) {
    const v = s.view, n = v.n, tall = upright(), spots = seatSpots(n, tall), zones = v.zones, F = root.VoidFace, C = root.VoidCards;
    stage.append(el('div', 'turnline', turnLine(v, s.players)), el('div', 'felt'));

    // The middle, from centreItems: the pack, sets and runs on the table, the pile or the card on offer, the waste, and a
    // suit that was called.
    // Each place in the middle carries its zone's name (data-zone), so a card in motion can find where it flies from or to.
    const mid = el('div', 'centre'), at = (e, zone) => { e.dataset.zone = zone; return e; };
    for (const it of centreItems(v)) {
      const item = el('div', 'centre-item' + (it.kind === 'groups' ? ' centre-groups' : ''));
      if (it.kind === 'pack') item.append(at(cardIn('cardbox big', F.back()), 'draw'), el('div', 'count', it.n + ' left'));
      else if (it.kind === 'groups') item.append(at(drawGroups(it.groups, 'melds'), it.id), el('div', 'count', plural(it.groups.length, 'set or run', 'sets and runs')));
      else if (it.kind === 'pile') item.append(at(cardIn('cardbox big', F.card(it.card)), 'discard'));
      else if (it.kind === 'offer') item.append(at(it.card ? cardIn('cardbox big offer', F.card(it.card)) : el('div', 'slot'), 'offer'), el('div', 'count', it.card ? 'On offer' : 'Nothing on offer'));
      else if (it.kind === 'waste') item.append(at(it.top ? cardIn('cardbox mid', F.card(it.top)) : el('div', 'slot slot-mid'), 'waste'), el('div', 'count', it.n + ' passed'));
      mid.append(item);
    }
    const top = zones.discard && zones.discard.top;
    const suit = v.pub && v.pub.suit;
    if (suit && top && C.suitOf(top) !== suit && F.GLYPH[suit]) {
      const mark = el('div', 'centre-item');
      mark.append(el('div', 'suitmark' + (suit === 'H' || suit === 'D' ? ' red' : ''), F.GLYPH[suit]), el('div', 'count', C.SUIT_NAMES[suit].charAt(0).toUpperCase() + C.SUIT_NAMES[suit].slice(1) + ' called'));
      mid.append(mark);
    }
    stage.append(mid);

    // The trick: each card in front of the seat that played it. A trick just taken stays for a moment (see changed), so the
    // last card and the winner can be seen, and no card is drawn that the public table does not show.
    const taken = trickCards(v, held);
    for (const t of taken) {
      if (!spots[t.seat]) continue;
      const at = toward(spots[t.seat], 0.58);
      stage.append(place(cardIn('cardbox trick', F.card(t.card)), at.x, at.y));
    }
    const heldNow = !!(held && taken.length && !(zones.trick && zones.trick.cards && zones.trick.cards.length));

    // A plate for each player: name, cards and score, the game's own line for the seat ("Bid 3, took 2") when it gives
    // lines, and who is to play. A side's plates are tinted alike when the game has partners. Then the cards laid face up.
    spots.forEach((spot, i) => {
      const p = s.players[i], hand = zones['hand:' + i], won = zones['won:' + i], side = seatSide(v, i), line = seatNote(v, i);
      const mine = v.turn.includes(i), takes = heldNow && held.won === i, winner = !!(v.over && Array.isArray(v.over.winners) && v.over.winners.includes(i));
      const plate = el('div', 'plate' + (mine ? ' turn' : '') + (takes ? ' takes' : '') + (winner ? ' won' : '') + (p && !p.here ? ' away' : '') + (n > 8 ? ' tight' : '') + (side !== null ? ' side side' + (side % 4) : ''));
      plate.dataset.seat = i;
      // The cards held and the score are two lines: "13 cards, score -70" does not fit a plate (found in the browser with Spades).
      const score = v.pub && Array.isArray(v.pub.scores) && v.pub.scores[i] !== undefined ? 'score ' + v.pub.scores[i] : '';
      const tags = [];
      if (won && won.n > 0 && !line && !takes) tags.push(won.n + ' taken');   // the plate holds about 16 letters: the count waits while "takes it" shows
      if (p && !p.here) tags.push('away');
      if (takes) tags.push('takes it');
      if (mine) tags.push('to play');
      plate.append(el('div', 'pname', nameAt(s.players, i)), el('div', 'pmeta', hand ? plural(hand.n, 'card', 'cards') : ''));
      if (score) plate.append(el('div', 'pscore', score));
      if (hasNotes(v)) plate.append(el('div', 'pnote', line));
      plate.append(el('div', 'ptags', tags.join(', ')));
      stage.append(place(plate, spot.x, spot.y));
      const groups = laidGroups(v, i);
      if (groups.length) {
        const at = laidAnchor(spot, tall), row = drawGroups(groups, 'laid');
        row.style.top = spot.y + '%'; row.style.maxWidth = at.max + '%';
        row.style.setProperty('--ls', String(laidScale(groups, at.units)));
        row.style[at.side] = at.edge + '%';
        if (at.side === 'right') row.classList.add('laid-right');
        stage.append(row);
      }
    });

    // In a practice hand a tip for the room takes the status line's place, and the table says it is practice.
    if (practice.on) {
      stage.append(el('div', 'practice-tag', 'Practice hand'));
      if (tip && s.phase === 'play') { const t = el('div', 'tip'); t.append(el('b', '', 'Tip'), el('span', '', tip)); stage.append(t); return; }
    }
    stage.append(el('div', 'status', s.status || ''));
  }

  // ---------- game over ----------
  // fresh: the game has just ended, so the panel comes in calmly (once; it is drawn again when a phone joins).
  function drawOver(stage, s, fresh) {
    const v = s.view, over = v.over || {}, panel = el('div', 'over');
    if (fresh && !root.VoidMotion.still()) { panel.classList.add('arrive'); stage.classList.add('arrive'); }
    // A game that ends with no winner (Conquian, the pack run out) still has a headline, as on the phone.
    panel.append(el('div', 'over-win', winnerLine(v, s.players) || 'Game over'));
    if (over.note) panel.append(el('div', 'over-note', over.note));
    const rows = el('div', 'over-rows');
    for (let i = 0; i < v.n; i++) {
      const bits = [];
      if (Array.isArray(over.left) && over.left[i] !== undefined) bits.push(plural(over.left[i], 'point left', 'points left'));
      if (Array.isArray(over.scores) && over.scores[i] !== undefined) bits.push('score ' + over.scores[i]);
      if (!bits.length) continue;   // a game with nothing to say about a player leaves them out of the list
      const row = el('div', 'over-row');
      row.append(el('span', 'over-name', nameAt(s.players, i)), el('span', 'over-what', bits.join(', ')));
      rows.append(row);
    }
    const buttons = el('div', 'over-buttons');
    buttons.append(button(practice.on ? 'Practice again' : 'Deal again', deal, 'big-button'), button('Change game', stopGame, 'big-button quiet'));
    const donate = el('div', 'donate', DONATE_LINE + ' ');
    const link = el('a', '', 'Donate');
    link.href = DONATE_URL; link.target = '_blank'; link.rel = 'noopener';
    donate.append(link);
    panel.append(rows, buttons, el('div', 'lobby-note', note), donate);
    stage.append(panel);
  }

  // ---------- the whole page ----------
  function drawCorner(stage, s) {
    if (!room.join) return;
    const corner = el('div', 'corner');
    corner.append(qr('qr qr-small'), el('div', 'corner-code', 'Join: ' + (room.code || '')));
    if (s.waiting > 0) corner.append(el('div', 'corner-wait', s.waiting + ' waiting for the next game'));
    stage.append(corner);
  }

  // ---------- phones only ----------
  // Bryan, 24 Nov 2026: "Card games needs pure phone mode"; he picked "B, hand first". /cards/?phones opens the table on a phone,
  // with no TV. This page then draws the start screen (the code, who is in, the game, Deal) in place of the table. The host
  // plays from the same hand page every phone uses, laid over this one and joined to this room through the relay, and every
  // phone is told it is phones only, so each shows the whole table behind its Table button (src/hand.js).
  const PHONES = /[?&]phones(?:[=&]|$)/.test(location.search);
  const HOST_NAME = 'voidtv-cards-host';
  let hostName = '', hostFrame = null, awake = null;
  try { hostName = localStorage.getItem(HOST_NAME) || ''; } catch (e) { /* asked again next time */ }
  const tellMode = () => { if (PHONES) toPhones('all', { type: 'c-mode', phones: true }); };
  function ensureFrame() {
    if (hostFrame || !room.code || !hostName) return;
    hostFrame = el('iframe', 'host-hand');
    hostFrame.title = 'Your hand';
    hostFrame.src = '/cards/hand?r=' + room.code + '&name=' + encodeURIComponent(hostName);
    document.body.append(hostFrame);
  }
  // The host's phone is the table: its screen stays on while a game is dealt.
  async function stayAwake() {
    try { if (navigator.wakeLock && !awake) { awake = await navigator.wakeLock.request('screen'); awake.addEventListener('release', () => { awake = null; }); } } catch (e) { /* not allowed here */ }
  }
  document.addEventListener('visibilitychange', () => { if (PHONES && !document.hidden && dealer.snapshot().phase !== 'lobby') stayAwake(); });
  // The way back (Bryan's rule: a visible way back on every page; 24 Nov 2026, a player could not get out on a phone): the same header
  // as the games page, with the voidtv.net areas menu. Drawn once, outside #app, so the menu survives every redraw. Leaving with
  // players at the table asks first, since the game stops there.
  let hostTop = null;
  function drawHostTop() {
    if (hostTop) return;
    hostTop = el('header', 'ph-top');
    const menu = el('span'), mark = el('a', 'ph-mark');
    menu.setAttribute('data-void-areas-menu', '');
    mark.href = '/'; mark.setAttribute('aria-label', 'voidtv.net home');
    mark.append(el('span', 'v', 'voidtv'), el('span', 'n', '.net'));
    mark.addEventListener('click', (e) => { if (dealer.snapshot().players.length && !confirm(LEAVE)) e.preventDefault(); });
    hostTop.append(menu, mark, el('span', 'ph-here', 'Card games'));
    document.body.insertBefore(hostTop, app);
  }
  function drawPhones(s) {
    document.documentElement.classList.add('phones-host');
    drawHostTop();
    ensureFrame();
    const inGame = !(s.phase === 'lobby' || !s.view);
    if (hostFrame) hostFrame.classList.toggle('on', inGame && !!room.code);   // a lost table's words are not left behind the hand
    const page = el('main', 'host' + (inGame ? ' playing' : ''));
    if (!inGame) {
      page.append(el('p', 'host-kick', 'Phones only'), el('h1', '', room.code ? 'Your table is open' : 'Opening your table'));
      const code = el('div', 'host-code');
      code.append(el('small', '', line && line.locked() ? 'Locked: no new phones' : 'Everyone types this code at voidtv.net/cards'), el('b', '', room.code || '....'));
      page.append(code);
      if (!hostName) {
        const f = el('form', 'host-name'), i = el('input');
        i.maxLength = 16; i.placeholder = 'Your name'; i.autocomplete = 'off';
        i.setAttribute('aria-label', 'Your name'); i.setAttribute('autocapitalize', 'words'); i.spellcheck = false;
        const go = el('button', 'host-deal', 'Sit down'); go.type = 'submit';
        f.append(el('label', '', 'You play too. Your name for the others:'), i, go);
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          const v = i.value.trim().slice(0, 16);
          if (!v) { i.focus(); return; }
          hostName = v;
          try { localStorage.setItem(HOST_NAME, v); } catch (x) { /* asked again next time */ }
          render();
        });
        page.append(f);
      }
      const who = el('div', 'host-who'), ul = el('ul');
      who.append(el('h2', '', 'At the table'));
      for (const p of s.players) {
        const me = !!hostName && p.name === hostName, li = el('li', (me ? 'me' : '') + (p.here ? '' : ' away'), p.name);
        if (me) li.append(el('em', '', 'you, the host'));
        ul.append(li);
      }
      ul.append(el('li', 'wait', s.players.length ? 'waiting for more...' : 'waiting for players...'));
      who.append(ul);
      const g = s.game, range = g.min === g.max ? g.min + ' players' : g.min + ' to ' + g.max + ' players';
      const pick = el('div', 'host-pick'), name = el('div');
      name.append(el('b', '', g.name), el('small', '', range));
      pick.append(button('‹', () => pickBy(-1), 'arrow', 'Previous game'), name, button('›', () => pickBy(1), 'arrow', 'Next game'));
      page.append(who, pick, button('Deal', () => { stayAwake(); deal(); }, 'host-deal', 'Deal this game to everyone at the table'),
        el('p', 'host-note', note || 'Your phone is the table and your hand. Keep this page open while you play.'));
    } else if (s.phase === 'over') {
      const bar = el('div', 'host-bar'), btns = el('div', 'host-btns');
      btns.append(button('Deal again', () => { stayAwake(); deal(); }, 'host-deal'), button('Change game', stopGame, 'host-quiet'));
      bar.append(el('b', '', winnerLine(s.view, s.players) || 'Game over'), btns);
      if (note) bar.append(el('p', 'host-note', note));
      page.append(bar);
    }
    if (problem) page.append(el('div', 'problem', problem));
    app.textContent = '';
    app.append(page);
  }

  // The way back on a TV, laptop or tablet (Bryan's rule: a visible way back on every page; the voidverse audit, 24 Nov 2026: the
  // lobby was a dead end on every screen but a phone, though every room's menu lists Card games): the voidtv.net areas menu and the
  // wordmark at the top left, over the lobby only (a game in play keeps the whole screen). Drawn once, outside #app, so the menu
  // survives every redraw. Leaving with phones at the table asks first, since the table closes for them.
  let tvTop = null;
  function drawTvTop(show) {
    if (!tvTop) {
      tvTop = el('header', 'tv-top');
      const menu = el('span'), mark = el('a', 'tv-mark');
      menu.setAttribute('data-void-areas-menu', '');
      mark.href = '/'; mark.setAttribute('aria-label', 'voidtv.net home');
      mark.append(el('span', 'v', 'voidtv'), el('span', 'n', '.net'));
      mark.addEventListener('click', (e) => { if (dealer.snapshot().players.length && !confirm(LEAVE)) e.preventDefault(); });
      tvTop.append(menu, mark);
      document.body.insertBefore(tvTop, app);
    }
    tvTop.hidden = !show;
  }

  let lastPhase = '';
  function render() {
    if (PHONES) { drawPhones(dealer.snapshot()); return; }
    const s = dealer.snapshot(), stage = el('div', 'stage');
    // The room round the table (cards/table.css, body.room): the table's own page only, never a phone's.
    document.body.classList.add('room');
    document.body.classList.toggle('playing', s.phase !== 'lobby' && !!s.view);
    drawTvTop(s.phase === 'lobby' || !s.view);
    if (s.phase === 'lobby' || !s.view) drawLobby(stage, s);
    else {
      drawTable(stage, s);
      drawCorner(stage, s);
      if (s.phase === 'over') drawOver(stage, s, lastPhase !== 'over');
      if (s.phase === 'over' && lastPhase !== 'over') count('finish', { n: (s.players || []).length });
    }
    lastPhase = s.phase;
    if (problem) stage.append(el('div', 'problem', problem));
    else if (warn) stage.append(el('div', 'problem warn', warn));
    app.textContent = '';
    app.append(stage);
  }

  // The last trick is held on the table for a moment after it is taken, so the cards in front of the seats and the winner can
  // be seen; then it goes to the player who took it (src/motion.js). A card played to the next trick, or a new deal, ends
  // the hold at once.
  let held = null, heldTimer = 0;
  const HOLD_MS = 2600, M = root.VoidMotion;
  function letGo() {
    if (!held) return;
    const won = held.won;
    held = null; clearTimeout(heldTimer);
    M.sweep(app, won);
  }
  // Every change of the game: the page is drawn again, then whatever the change's events moved flies from where it was.
  function changed(events) {
    note = '';
    if (!(events || []).length) tellMode();   // someone joined or came back: on a phones-only table their phone is told so
    if (practice && practice.on) {
      // The tip for the room is made from what the big screen may draw (the public view) and what everyone saw happen.
      const s = dealer.snapshot(), g = root.VoidGames[s.game.id];
      try { const t = s.view && g && g.teach ? g.teach.table(s.view, events || [], (i) => nameAt(s.players, i)) : ''; if (t) tip = t; } catch (e) { console.warn(e); }
      if (!(events || []).length) tellPractice();   // someone joined or came back: tell their phone too
    }
    const before = M.snap(app), h = heldTrick(events);
    if (h) { held = h; clearTimeout(heldTimer); heldTimer = setTimeout(() => { letGo(); render(); }, HOLD_MS); }
    else if (held && (events || []).some((e) => e && (e.ev === 'deal' || (e.ev === 'move' && (e.to === 'trick' || e.to === 'draw'))))) letGo();
    render();
    const v = dealer.snapshot().view;
    M.run(M.plan(events, v ? v.n : 0), before, app);
  }

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const phase = dealer.snapshot().phase, onButton = !!(e.target && e.target.closest && e.target.closest('button, a'));   // a focused link or button does its own thing
    if (e.key === 'ArrowLeft' && phase === 'lobby') { e.preventDefault(); pickBy(-1); }
    else if (e.key === 'ArrowRight' && phase === 'lobby') { e.preventDefault(); pickBy(1); }
    else if (e.key === 'Enter' && !onButton && phase !== 'play') { e.preventDefault(); deal(); }
    else if (e.key === 'Escape' && phase === 'over') { e.preventDefault(); stopGame(); }
  });

  const counted = { open: false };
  function openRoom() {
    line = tableLine({
      socket: (path) => new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + path),
      here: (code) => fetch('/api/room/' + code, { cache: 'no-store' }).then((r) => (r.status === 404 ? false : r.ok ? true : null)).catch(() => null),
      schedule: (fn, ms) => setTimeout(fn, ms), cancel: (t) => clearTimeout(t),
      room: (m) => { room.code = m.code; room.join = m.join; },
      message: (m) => dealer.relay(m),
      band: root.VoidBand || null,
      lock: () => render(),
      state(now) {
        if (now === 'on' && !counted.open) { counted.open = true; count('open'); }
        if (now === 'lost' || now === 'never') count('error', { q: 'room ' + now });
        if (now === 'lost' || now === 'never' || now === 'moved') { room.code = null; room.join = null; }
        problem = { opening: '', coming: COMING, on: '', away: BACK, lost: CLOSED, moved: MOVED, never: problem }[now];
        // The room never opened. Is the room service on this site at all? A 503 means it has not been set up. (Asked only now:
        // asking first, as the page did, left a red 404 for the made-up room in the console on every open, found by the
        // voidverse audit's sweep, 23 Nov 2026.)
        if (now === 'never') {
          fetch('/api/room/2222', { cache: 'no-store' })
            .then((r) => { problem = r.status === 503 ? NOT_SET_UP : CLOSED; render(); })
            .catch(() => { problem = CLOSED; render(); });
        }
        render();
      },
    });
    line.open();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) line.check(); });
  // However the page goes, the room waits for it (Bryan, 30 Nov 2026, from pictures: "B, hold the door", as Trivia does; before that, "A,
  // goodbye now"). A page cannot tell a Reload from a closed tab or from a link, so each of them leaves the room waiting (the relay holds a
  // card room 45 seconds) with its key in the tab, and the next page here takes it: this one after a Reload, with the group at the table
  // and the hand gone, or another game's. If none does, the phones hear that the table closed. A tab that keeps nothing has nothing to
  // come back with, so there a computer says goodbye at once. A touch screen never does: nobody knows whether an iPhone going to Messages
  // fires pagehide, and a goodbye there would end the game the line takes back. This is the only pagehide listener.
  addEventListener('pagehide', (e) => {
    if (e.persisted || line.holds()) line.handOn();
    else if (!matchMedia('(pointer: coarse)').matches) line.end();
  });
  addEventListener('pageshow', () => line.check());
  addEventListener('online', () => line.check());
  // The browser's Back (Bryan, 29 Nov 2026: the hand ends and the group stays together; from pictures, "B, warn first"). Back on a page that
  // goes holds the room like any other way of going; what is kept from a slip here is the hand. The first press on this page leaves a step in
  // the tab's history (a page may, once it has been touched, and Deal is a press), so Back comes to the page first. During a hand the first
  // Back warns and steps forward again; another within four seconds ends the hand, and the group goes on to the page behind. With no hand on
  // there is nothing to lose and it goes at once. Not on a phones-only table.
  const STEP = 'voidtv-cards-table', AGAIN = 4000, GOING = 10000;
  const onStep = () => !!(history.state && history.state.step === STEP);
  let stepped = onStep(), warned = 0, warnTimer = 0;
  const behind = history.length > (stepped ? 2 : 1);   // is there a page before this one in the tab?
  const step = () => { if (PHONES || stepped) return; try { history.pushState({ step: STEP }, ''); stepped = true; } catch (e) { /* Back is as it was */ } };
  for (const n of ['click', 'keydown']) addEventListener(n, step, true);
  addEventListener('pageshow', () => { stepped = onStep(); });   // a page the browser kept stands before its step, or on it
  const unwarn = () => { clearTimeout(warnTimer); warned = 0; if (warn) { warn = ''; render(); } };
  addEventListener('popstate', () => {
    if (onStep() || !stepped) return;
    const hand = dealer.snapshot().phase === 'play';
    if (hand && Date.now() - warned > AGAIN) {
      warned = Date.now(); warn = 'Press Back again to leave. This hand ends.'; render();
      clearTimeout(warnTimer); warnTimer = setTimeout(unwarn, AGAIN);
      history.forward();
      return;
    }
    unwarn();
    if (hand) stopGame();
    if (!behind) { history.forward(); return; }   // nowhere to go back to: the group is still at the table
    history.back();
    // Still here after that: there was nothing behind after all. The next press leaves a step again.
    setTimeout(() => { stepped = false; }, GOING);
  });

  // The game the phone's games page started (?game=hearts: a tile's Start a game; phone to phone is the default, 24 Nov 2026).
  // The dealer takes only a game it has; anything else leaves the first game picked. Here, once everything a change draws with exists.
  if (PHONES) { const want = new URLSearchParams(location.search).get('game'); if (want) dealer.pick(want); }
  render();
  document.body.focus();
  openRoom();
})(typeof self !== 'undefined' ? self : this);
