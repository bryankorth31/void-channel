// VoidTV Trivia Nights: the phone's side (plan T9). Joins the big screen's room on VoidTV's room relay (the PLAY lead's;
// contract ROOMS-relay-contract-2026-11-20.md), sends a nickname if one is given and one answer per question, and shows
// what the screen sends back. Nothing is kept but a random seat token for this tab (so a phone that drops keeps its seat
// for a minute). Licence: GPL-2.0-or-later.
(function () {
  'use strict';
  const G = window.TriviaGame;
  // The project's donation setting (scripts/lib/app.js DONATE_URL); tests/trivia-host.test.js keeps it the same.
  const DONATE_URL = 'https://square.link/u/bJl9PGAC';
  const DONATE_LINE = 'If you found this service helpful, please think of donating to keep it running and to make more services like this possible. Every donation goes to CASH (cashvalues.org) and feeds its mission in the real world.';
  const SHAPES = ['▲', '◆', '●', '■'];
  const LETTERS = ['A', 'B', 'C', 'D'];
  const $ = (id) => document.getElementById(id);
  for (const e of document.querySelectorAll('.donate-line')) e.textContent = DONATE_LINE;
  for (const e of document.querySelectorAll('.donate-link')) e.href = DONATE_URL;
  // The donation mark (the winged CASH cross): one setting.
  const CROSS = '/assets/brand/cash-cross.png';
  for (const e of document.querySelectorAll('.donate-cross')) e.src = CROSS;

  const code = (new URLSearchParams(location.search).get('r') || '').toUpperCase();
  let ws = null, ended = false, tries = 0, current = null, asked = false, shown = null;
  // The counts for HQ's PLAY page (/play/src/count.js; Bryan, 21 Dec 2026): this phone getting in, or why it could not.
  // Only a refusal counts as a problem: a screen that closed or removed this phone is a normal end of the game.
  const SHUT = { 4404: 'no room with that code', 4409: 'room full', 4423: 'room locked' };
  let joinedOnce = false;
  const count = (stage, o) => { if (window.VoidCount) window.VoidCount.room(stage, 'trivia', o); };
  // The right answer as "C: Friday" when this phone has that question's choices (a phone that rejoined mid-reveal may not), else "C".
  function answerText(m) {
    const word = shown && shown.n === m.n && shown.choices ? shown.choices[m.answer] : null;
    return LETTERS[m.answer] + (word ? ': ' + word : '');
  }

  function only(id) { if (id !== 'ask') dropMedia(); for (const s of ['note', 'name', 'wait', 'ask', 'res', 'end']) $(s).hidden = s !== id; }

  // The question's clip, picture or sound, played on this phone (Bryan, 26 Nov 2026: playing from another room). A picture
  // shows by itself; a clip or a sound waits for a tap, since a phone plays sound only after one, and in the same room as the
  // screen nobody needs to tap.
  const pv = $('pv');
  let media = null;
  function dropMedia() {
    media = null;
    pv.onloadeddata = pv.onplaying = pv.ontimeupdate = pv.onerror = null;
    try { pv.pause(); } catch (e) { /* fine */ }
    pv.removeAttribute('src'); try { pv.load(); } catch (e) { /* fine */ }
    $('pm').hidden = true; $('ask').classList.remove('with-media');
  }
  function showMedia(n, m) {
    if (media && media.n === n) return; // the same question again (a reconnect): leave what is playing
    dropMedia();
    if (!m || !/^https:\/\/archive\.org\//.test(m.url || '')) return;
    media = { n, ...m };
    const still = m.kind === 'still', sound = m.kind === 'audio';
    $('pm').hidden = false; $('ask').classList.add('with-media');
    $('pm').classList.toggle('listen', sound);
    $('pear').hidden = !sound;
    $('pplay').hidden = still;
    $('pplay').textContent = sound ? '\u25B6 Listen here' : '\u25B6 Play here';
    $('pnote').textContent = still ? 'Loading the picture' : (sound ? '10 seconds of sound.' : '10 seconds from the Internet Archive.') + ' Same room as the screen? Leave it.';
    pv.muted = still;
    pv.onloadeddata = () => { if (media && media.n === n && still) { $('pnote').textContent = ''; pv.pause(); } };
    pv.onplaying = () => { if (media && media.n === n && still) { pv.pause(); $('pnote').textContent = ''; } };
    pv.ontimeupdate = () => { if (media && media.n === n && !still && pv.currentTime >= m.end) { pv.pause(); $('pplay').hidden = false; $('pplay').textContent = '\u21BB Again'; } };
    pv.onerror = () => { if (media && media.n === n) { $('pnote').textContent = 'This one did not load here. Look at the big screen.'; $('pplay').hidden = true; } };
    pv.src = m.url + '#t=' + m.start + ',' + m.end;
    if (still) pv.play().catch(() => { /* the first frame still shows once loaded */ });
    else { try { pv.load(); } catch (e) { /* fine */ } }
  }
  $('pplay').addEventListener('click', () => {
    if (!media) return;
    $('pplay').hidden = true;
    try { pv.currentTime = media.start; } catch (e) { /* fine */ }
    pv.play().catch(() => { $('pplay').hidden = false; $('pnote').textContent = 'Tap again to play it.'; });
  });
  function note(h, p, link) { $('note-h').textContent = h; $('note-p').textContent = p; $('note-a').hidden = !link; only('note'); }
  const send = (m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
  const buzz = () => { try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) { /* not on this phone */ } };

  // A random seat token, sent only to its room. The tab has it (sessionStorage), and so has the browser for this one game, for
  // a night: the same phone opening the link in a new tab is the same player, not a new one (F38; Bryan, 29 Nov 2026: "all,
  // finish pls"). Both copies are taken away when the game ends for this phone, and one left in the browser from an earlier
  // night as soon as this page opens (Bryan, 30 Nov 2026: "Yes, fix both"). What is kept goes through the one block and is on its
  // list (assets/brand/memory/memory.js, decision H16); without the block nothing is kept, and the phone still plays.
  const SEAT = 'voidtv-seat', SEAT_HERE = 'voidtv:trivia-seat', NIGHT = 4 * 60 * 60 * 1000;
  const MEM = window.VoidMemory || { get: () => null, set() {}, remove() {} };
  const seatHere = () => { try { return JSON.parse(MEM.get(SEAT_HERE)); } catch (e) { return null; } };
  const dropSeat = () => MEM.remove(SEAT_HERE);
  { const k = seatHere(); if (!k || !(Date.now() - k.at < NIGHT)) dropSeat(); }
  // The tab's copy only if this phone was in this game: a wrong code must not cost the tab the seat of the game it is in.
  let wasIn = false;
  function over() {
    ended = true;
    const k = seatHere();
    if (!k || k.code === code) dropSeat();
    if (wasIn) { try { sessionStorage.removeItem(SEAT); } catch (e) { /* nothing is kept then */ } }
    if (keptName() !== null) keepName(null);
  }
  function token() {
    const good = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(t);
    let t = null;
    try { t = sessionStorage.getItem(SEAT); } catch (e) { /* private mode */ }
    if (!good(t)) { const k = seatHere(); t = k && k.code === code && Date.now() - k.at < NIGHT ? k.t : null; }
    if (!good(t)) t = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    try { sessionStorage.setItem(SEAT, t); } catch (e) { /* fine */ }
    MEM.set(SEAT_HERE, JSON.stringify({ code, t, at: Date.now() }));
    return t;
  }
  // The nickname this tab gave in this group ('' is Just play), so it is not asked for again when the group comes back here
  // from another room. The tab only: it is not kept in the browser.
  const NAME = 'voidtv:trivia-name';
  const keepName = (name) => { if (name === null) MEM.remove(NAME); else MEM.set(NAME, JSON.stringify({ code, name })); };
  function keptName() { try { const k = JSON.parse(MEM.get(NAME) || 'null'); return k && k.code === code && typeof k.name === 'string' ? k.name.slice(0, 16) : null; } catch (e) { return null; } }
  function waitHere() { $('wait-h').textContent = 'Waiting'; $('wait-p').textContent = waitText; only('wait'); }

  function drawQuestion(m) {
    current = m.n;
    shown = { n: m.n, choices: m.choices || null }; // kept so the result can say the answer in words
    $('num').textContent = 'Question ' + (m.n + 1) + ' of ' + m.of;
    $('q').textContent = m.q || 'Look at the big screen.';
    showMedia(m.n, m.media);
    const box = $('answers');
    box.textContent = '';
    if (m.kind === 'year') { drawYear(box, m); only('ask'); return; }
    box.style.gridTemplateRows = 'repeat(' + m.choices.length + ',1fr)';
    box.classList.toggle('locked', m.pick !== null && m.pick !== undefined);
    m.choices.forEach((c, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'a a' + i + (m.pick === i ? ' picked' : '');
      b.title = 'Answer ' + LETTERS[i];
      const s = document.createElement('span'); s.className = 's'; s.textContent = SHAPES[i]; s.setAttribute('aria-hidden', 'true');
      const l = document.createElement('span'); l.className = 'l'; l.textContent = LETTERS[i];
      const t = document.createElement('span'); t.textContent = c;
      b.append(s, l, t);
      b.addEventListener('click', () => {
        if (box.classList.contains('locked')) return;
        box.classList.add('locked'); b.classList.add('picked'); buzz();
        send({ type: 't-a', n: current, pick: i });
      });
      box.appendChild(b);
    });
    only('ask');
  }

  // Closest without going over: a year slider with nudge buttons and a Lock in button. One guess per question.
  function drawYear(box, m) {
    box.style.gridTemplateRows = '';
    const locked = m.guess !== null && m.guess !== undefined;
    box.classList.toggle('locked', locked);
    const mid = Math.round((m.min + m.max) / 2);
    let year = locked ? m.guess : mid;
    const wrap = document.createElement('div'); wrap.className = 'yearpick';
    const big = document.createElement('div'); big.className = 'yearbig'; big.textContent = String(year);
    const slide = document.createElement('input');
    slide.type = 'range'; slide.min = m.min; slide.max = m.max; slide.step = 1; slide.value = year; slide.disabled = locked;
    slide.setAttribute('aria-label', 'Your year');
    const row = document.createElement('div'); row.className = 'nudge';
    const set = (y) => { year = Math.max(m.min, Math.min(m.max, y)); slide.value = year; big.textContent = String(year); };
    for (const [label, d] of [['-10', -10], ['-1', -1], ['+1', 1], ['+10', 10]]) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'plain'; b.textContent = label; b.title = 'Change the year by ' + d; b.disabled = locked;
      b.addEventListener('click', () => set(year + d));
      row.appendChild(b);
    }
    slide.addEventListener('input', () => set(+slide.value));
    const go = document.createElement('button'); go.type = 'button'; go.className = 'go'; go.title = 'Send this year'; go.disabled = locked;
    go.textContent = locked ? 'Locked in: ' + m.guess : 'Lock in';
    go.addEventListener('click', () => {
      if (box.classList.contains('locked')) return;
      box.classList.add('locked'); go.disabled = true; slide.disabled = true; for (const b of row.children) b.disabled = true;
      go.textContent = 'Locked in: ' + year; buzz();
      send({ type: 't-a', n: current, year });
    });
    const note = document.createElement('p'); note.textContent = 'The closest guess that is not past the year wins.';
    wrap.append(big, slide, row, go, note);
    box.appendChild(wrap);
  }

  // The Shelf's final: bet part of your score with a slider, then lock it in. Right wins the bet; wrong loses it.
  function drawBet(m) {
    current = null;
    $('num').textContent = 'Final question';
    $('q').textContent = 'The category: ' + (m.cat || 'trivia') + '. How much do you bet?';
    const box = $('answers');
    box.textContent = '';
    box.style.gridTemplateRows = '';
    box.classList.remove('locked');
    const wrap = document.createElement('div'); wrap.className = 'yearpick';
    const big = document.createElement('div'); big.className = 'yearbig';
    let bet = 0;
    const slide = document.createElement('input');
    slide.type = 'range'; slide.min = 0; slide.max = m.max; slide.step = Math.max(1, Math.round(m.max / 50)); slide.value = 0;
    slide.setAttribute('aria-label', 'Your bet');
    const set = (v) => { bet = Math.max(0, Math.min(m.max, Math.round(v))); slide.value = bet; big.textContent = bet.toLocaleString(); };
    set(0);
    slide.addEventListener('input', () => set(+slide.value));
    const row = document.createElement('div'); row.className = 'nudge';
    for (const [label, v] of [['None', 0], ['Half', m.max / 2], ['All in', m.max]]) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'plain'; b.textContent = label; b.title = 'Bet ' + label.toLowerCase();
      b.addEventListener('click', () => set(v));
      row.appendChild(b);
    }
    row.style.gridTemplateColumns = 'repeat(3,1fr)';
    const go = document.createElement('button'); go.type = 'button'; go.className = 'go'; go.textContent = 'Lock in my bet'; go.title = 'Send this bet';
    go.addEventListener('click', () => {
      go.disabled = true; slide.disabled = true; for (const b of row.children) b.disabled = true;
      go.textContent = 'Bet locked: ' + bet.toLocaleString(); buzz();
      send({ type: 't-bet', amount: bet });
    });
    const note = document.createElement('p'); note.textContent = m.max > 0 ? 'You have ' + m.max.toLocaleString() + ' points to bet.' : 'You have no points to bet this time; lock in 0 and answer for fun.';
    wrap.append(big, slide, row, go, note);
    box.appendChild(wrap);
    only('ask');
  }

  // How long "One moment" may stand: the room's 5 minute wait for its screen, and a little. A screen that comes back even
  // later still brings this phone back, since the line stays open.
  const AWAY_MS = 5.5 * 60 * 1000;
  let away = null, onName = false, waitText = 'The game starts soon.';
  // Is this phone's line alive? A line can die with nobody saying so, and the phone then stood there with no word (F37). The
  // screen answers a t-ping, and anything heard is an answer (G.lineWatch). Judged only after one answer has come on this
  // line, so a screen with an older page is never judged, and a screen that went quiet cannot make a phone loop. Not asked
  // while the screen is away, out of view, or after 20 minutes untouched: asking keeps a room from ending by itself.
  const SENSE = { answer: 5000, look: 5000, every: 25000, idle: 20 * 60 * 1000 };
  let bye = false, pongs = false, screenHere = true, askedAt = 0, used = Date.now();
  const watch = G.lineWatch({ ms: SENSE.answer, now: () => Date.now(), later: (f, ms) => setTimeout(f, ms), cancel: (t) => clearTimeout(t),
    state: () => (ws ? ws.readyState : 0), ask: () => { askedAt = Date.now(); send({ type: 't-ping' }); },
    dead: () => { const w = ws; if (!w) return; ws = null; w.onclose = w.onmessage = null; try { w.close(); } catch (e) { /* dead already */ } connect(); } });
  function sense(now) {
    if (!ws || ended || !screenHere || document.hidden) return;
    if (ws.readyState > 1) { watch.check(ws.readyState); return; }
    if (pongs && (now || (Date.now() - askedAt >= SENSE.every && Date.now() - used < SENSE.idle))) watch.check(ws.readyState);
  }
  setInterval(() => sense(false), SENSE.look);
  addEventListener('pointerdown', () => { used = Date.now(); });
  addEventListener('online', () => sense(true));
  addEventListener('pageshow', (e) => { if (e.persisted) sense(true); });
  function onMessage(m) {
    if (m.type === 't-pong') { pongs = true; return; }
    if (m.type === 't-bye') { bye = true; return; }
    if (m.type === 'host-away') screenHere = false; else screenHere = true;
    if (m.type === 't-q') used = Date.now();
    if (m.type !== 'hello' && m.type !== 'host-away') clearTimeout(away);
    if (m.type === 't-bet-ask') { drawBet(m); return; }
    if (m.type === 't-bet-got') return;
    // The screen moved to another room and the group goes with it (Bryan, 29 Nov 2026: "A, build it"; play/src/band.js). A phone
    // that slept through the move hears the room's kind as it comes back.
    if (m.type === 'moved' || m.type === 'hello') {
      const go = window.VoidBand && window.VoidBand.next(m.kind, 'trivia', code);
      if (go) { ended = true; location.replace(go); return; }
      if (m.type === 'hello') { tries = 0; wasIn = true; if (!joinedOnce) { joinedOnce = true; count('join'); } }
      return;
    }
    if (m.type === 't-you') {
      $('me').textContent = m.name;
      if (!pongs) { askedAt = Date.now(); send({ type: 't-ping' }); }
      if (m.named) keepName(String(m.name).slice(0, 16));
      if (m.refused) { keepName(null); $('name-err').textContent = 'That name cannot go on the big screen. Try another, or just play.'; if (!$('wait').hidden) only('name'); return; }
      if (!m.named) {
        const mine = keptName(), first = !asked;
        asked = true;
        if (mine) send({ type: 't-hi', name: mine });   // also when the screen reloaded and no longer knows it
        if (first) { if (mine === null) only('name'); else waitHere(); }
      }
      else if (!$('name').hidden && m.named) only('wait');
      return;
    }
    if (m.type === 't-wait') waitText = m.text;
    if (m.type === 't-wait') { if ($('name').hidden) { $('wait-h').textContent = 'Waiting'; $('wait-p').textContent = m.text; only('wait'); } return; }
    if (m.type === 't-q') { drawQuestion(m); return; }
    if (m.type === 't-got') { $('wait-h').textContent = 'Locked in: ' + (m.year != null ? m.year : LETTERS[m.pick]); return; }
    if (m.type === 't-res' && m.kind === 'year') {
      $('res-num').textContent = 'Question ' + (m.n + 1);
      const h = $('res-h');
      h.className = 'result ' + (m.right ? 'right' : 'wrong');
      h.textContent = m.points === 1000 ? 'Spot on!' : m.right ? 'Closest!' : m.guess == null ? 'No guess' : 'Not this time';
      $('res-p').textContent = 'It was ' + m.year + '.' + (m.guess != null ? ' You said ' + m.guess + '.' : '') + (m.points ? ' +' + m.points.toLocaleString() + ' points' : '');
      $('res-why').hidden = true;
      $('res-total').textContent = m.score.toLocaleString() + ' points, ' + G.ordinal(m.place) + ' of ' + m.of;
      only('res');
      return;
    }
    if (m.type === 't-res') {
      $('res-num').textContent = 'Question ' + (m.n + 1);
      const h = $('res-h');
      h.className = 'result ' + (m.right ? 'right' : 'wrong');
      h.textContent = m.right ? 'Right!' : m.pick === null ? 'No answer' : 'Not this time';
      $('res-p').textContent = m.right ? '+' + m.points.toLocaleString() + ' points' : 'It was ' + answerText(m) + '.' + (m.points < 0 ? ' You lose ' + (-m.points).toLocaleString() + ' points.' : '');
      $('res-why').textContent = m.why || ''; $('res-why').hidden = !m.why; // why it is the answer, from the host
      $('res-total').textContent = m.score.toLocaleString() + ' points, ' + G.ordinal(m.place) + ' of ' + m.of;
      only('res');
      return;
    }
    if (m.type === 't-end') { $('end-p').textContent = m.score.toLocaleString() + ' points. You came ' + G.ordinal(m.place) + ' of ' + m.of + '.'; only('end'); return; }
    // The big screen stepped away (a phone that is the screen switched apps); the room waits for it, and when it is back
    // it sends this phone where the game is (Bryan, 27 Nov 2026: "Yes, fix it").
    if (m.type === 'host-away') {
      if (!$('end').hidden) return;
      onName = onName || !$('name').hidden;
      note('One moment', 'The big screen stepped away. Stay on this page: the game comes back here by itself.', false);
      clearTimeout(away); away = setTimeout(() => note('The big screen did not come back', 'Ask for a new code, or stay here in case it returns.', true), AWAY_MS);
      return;
    }
    if (m.type === 'host-back') { if (onName && !$('note').hidden) only('name'); onName = false; return; }
    if (m.type === 'host-gone') { ended = true; closed(); }
  }

  function closed() { over(); if (bye) note('Good night', 'The big screen ended the group. Scan a new code to play again.', true); else note('The big screen closed', 'Scan the new code on the big screen to play again.', true); }
  // Turned away by the lock: the phone knocks again by itself, so it is in as soon as the screen lets phones in (F39). Only in
  // view, every 8 s, and not for ever.
  const KNOCK = { every: 8000, most: 75 };
  let knock = null, knocks = 0;
  function locked() {
    if (++knocks > KNOCK.most) { note('This game is locked', 'The big screen is not letting new phones in. Scan its code again when it does.', false); return; }
    note('This game is locked', 'The big screen is not letting new phones in right now. Stay here: this phone keeps trying by itself.', false);
    knock = setTimeout(() => { if (document.hidden) knock = 'waits'; else connect(); }, KNOCK.every);
  }
  function connect() {
    if (ended) return;   // over for this phone: nothing opens a line again but the person reloading
    clearTimeout(knock); knock = null;   // a knock that waits for the page to be looked at is answered by this one
    if (!/^[2-9A-Z]{4}$/.test(code)) { note('No room code', 'Scan the code on the big screen, or type it.', true); return; }
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/room/' + code + '/join?t=' + token());
    const line = ws;
    pongs = false; screenHere = true;
    ws.onmessage = (e) => { if (ws !== line) return; watch.heard(); let m; try { m = JSON.parse(e.data); } catch (x) { return; } onMessage(m); };
    ws.onclose = (e) => {
      if (ws !== line) return;
      ws = null; watch.heard(); clearTimeout(away);
      if (ended) return;
      if (SHUT[e.code]) count('error', { q: SHUT[e.code] });
      if (e.code === 4404) { note('No game with that code', 'The code changes each game. Check the big screen.', true); over(); return; }
      if (e.code === 4409) { note('This game is full', 'Up to 200 phones can join one screen.', false); return; }
      if (e.code === 4423) { locked(); return; }
      // The same phone took its seat in another tab. This one stops: two tabs must not trade the seat back and forth.
      if (e.code === 4411) { ended = true; note('You are playing in another tab', 'Go on there, or reload this page to play here.', false); return; }
      if (e.code === 4403) { ended = true; over(); note('The big screen removed this phone', 'Ask whoever runs the screen if that was a mistake.', false); return; }
      if (e.code === 4410 || e.code === 4408) { closed(); return; }
      // A dropped connection (walking out of Wi-Fi range): try again, a little slower each time; the seat is kept a minute.
      note('Reconnecting', 'The connection dropped. Trying again.', false);
      setTimeout(connect, Math.min(8000, 500 * 2 ** tries++));
    };
  }

  $('name-f').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('name-i').value.trim();
    if (!v) return;
    $('name-err').textContent = '';
    send({ type: 't-hi', name: v.slice(0, 16) });
    keepName(v.slice(0, 16));
    waitHere();
  });
  $('skip').addEventListener('click', () => { keepName(''); waitHere(); });

  // Keep the phone's screen on during the game.
  let lock = null;
  async function stayAwake() { try { if (navigator.wakeLock && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } } catch (e) { /* not allowed */ } }
  addEventListener('pointerdown', stayAwake, { once: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) return; stayAwake(); if (knock === 'waits') connect(); else sense(true); });
  connect();
})();
