// The big-screen table page (cards/index.html, cards/src/screen.js): its pure parts, and what the files must keep to.
// Run: node --test cards/test/screen.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const S = require('../src/screen.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', '..', ...p), 'utf8');
const names = [{ name: 'Sam' }, { name: 'Kim' }, { name: 'Lee' }, { name: 'Ana' }];

test('seatSpots: the first seat is at the bottom centre and the rest go clockwise', () => {
  assert.deepEqual(S.seatSpots(1), [{ x: 50, y: 82 }]);
  const four = S.seatSpots(4);
  assert.equal(four.length, 4);
  assert.deepEqual(four[0], { x: 50, y: 82 });
  assert.ok(four[1].x < 50 && Math.abs(four[1].y - 50) < 0.01, 'next is on the left');
  assert.ok(Math.abs(four[2].x - 50) < 0.01 && four[2].y < 50, 'then the top');
  assert.ok(four[3].x > 50, 'then the right');
});

test('seatSpots: for 1 to 16 players no plates overlap and none is in the corner where the small code sits', () => {
  for (let n = 1; n <= 16; n++) {
    const spots = S.seatSpots(n), box = S.plateBox(n);
    assert.equal(spots.length, n);
    spots.forEach((a, i) => {
      assert.ok(a.x - box.w / 2 >= 0 && a.x + box.w / 2 <= 100 && a.y - box.h / 2 >= 0 && a.y + box.h / 2 <= 100, 'n=' + n + ' seat ' + i + ' is on the screen');
      assert.ok(!(a.x + box.w / 2 > 85 && a.y + box.h / 2 > 76), 'n=' + n + ' seat ' + i + ' is in the bottom right corner');
      for (let j = i + 1; j < n; j++) {
        const b = spots[j];
        assert.ok(Math.abs(a.x - b.x) >= box.w || Math.abs(a.y - b.y) >= box.h, 'n=' + n + ' seats ' + i + ' and ' + j + ' overlap');
      }
    });
  }
});

test('turnLine: one, several, everyone, nobody', () => {
  assert.equal(S.turnLine({ n: 4, turn: [1] }, names), 'Kim to play');
  assert.equal(S.turnLine({ n: 4, turn: [0, 2] }, names), 'Sam and Lee to play');
  assert.equal(S.turnLine({ n: 4, turn: [0, 1, 2] }, names), 'Sam, Kim and Lee to play');
  assert.equal(S.turnLine({ n: 4, turn: [0, 1, 2, 3] }, names), 'Everyone to play');
  assert.equal(S.turnLine({ n: 4, turn: [] }, names), '');
  assert.equal(S.turnLine(null, names), '');
  assert.equal(S.turnLine({ n: 2, turn: [1] }, []), 'Player 2 to play');
});

test('winnerLine: one winner, a tie, and no result', () => {
  assert.equal(S.winnerLine({ over: { winners: [2] } }, names), 'Lee wins');
  assert.equal(S.winnerLine({ over: { winners: [0, 3] } }, names), 'Sam and Ana win');
  assert.equal(S.winnerLine({ over: { winners: [] } }, names), '');
  assert.equal(S.winnerLine({ over: null }, names), '');
});

test('trickSeat: counted from whoever led, round the table', () => {
  const v = { n: 4, pub: { led: 2 } };
  assert.deepEqual([0, 1, 2, 3].map((i) => S.trickSeat(v, i)), [2, 3, 0, 1]);
  assert.equal(S.trickSeat({ n: 4, pub: { led: null } }, 0), null);
  assert.equal(S.trickSeat({ n: 4, pub: {} }, 0), null);
});

test('joinHost: the host from the join address, with /join', () => {
  assert.equal(S.joinHost('https://voidtv.net/join?c=ABCD'), 'voidtv.net/join');
  assert.equal(S.joinHost('http://127.0.0.1:8791/join?c=ABCD'), '127.0.0.1:8791/join');
  assert.equal(S.joinHost('not a url'), 'voidtv.net/join');
  assert.equal(S.joinHost(undefined), 'voidtv.net/join');
});

test('heldTrick: the events of the move that takes a trick give its cards, who led and who won; no other move does', () => {
  const four = ['KD', '9D', '2D', 'AD'];
  const events = [
    { ev: 'move', from: 'hand:3', to: 'trick', n: 1, cards: ['AD'], by: 3 },
    { ev: 'trick', won: 3, led: 0 },
    { ev: 'move', from: 'trick', to: 'won:3', n: 4, cards: four },
  ];
  assert.deepEqual(S.heldTrick(events), { cards: four, led: 0, won: 3 });
  assert.notEqual(S.heldTrick(events).cards, four, 'a copy, not the event\'s own list');
  assert.equal(S.heldTrick(events.slice(0, 1)), null, 'a card played to the trick takes nothing');
  assert.equal(S.heldTrick([events[1]]), null, 'no cards in the events: nothing to hold');
  assert.equal(S.heldTrick([{ ev: 'move', from: 'trick', to: 'won:3', n: 4 }, events[1]]), null, 'a move that does not carry the cards (they were not all face up) holds nothing');
  assert.equal(S.heldTrick([{ ev: 'trick', won: 'x', led: 0 }, events[2]]), null);
  assert.equal(S.heldTrick(undefined), null);
  assert.equal(S.heldTrick([null, 4, 'x']), null);
});

test('trickCards: the trick being played in front of the seats that played it, else the one just taken, else nothing', () => {
  const live = { n: 4, pub: { led: 2 }, zones: { trick: { n: 2, cards: ['QS', '2C'] } } };
  assert.deepEqual(S.trickCards(live, null), [{ card: 'QS', seat: 2 }, { card: '2C', seat: 3 }]);
  const empty = { n: 4, pub: { led: 1 }, zones: { trick: { n: 0, cards: [] } } };
  const held = { cards: ['KD', '9D', '2D', 'AD'], led: 1, won: 0 };
  assert.deepEqual(S.trickCards(empty, held), [{ card: 'KD', seat: 1 }, { card: '9D', seat: 2 }, { card: '2D', seat: 3 }, { card: 'AD', seat: 0 }], 'the taken trick lies in front of the four seats, counted from whoever led it');
  assert.deepEqual(S.trickCards(live, held), [{ card: 'QS', seat: 2 }, { card: '2C', seat: 3 }], 'a card played to the next trick ends the hold');
  assert.deepEqual(S.trickCards(empty, null), []);
  assert.deepEqual(S.trickCards({ n: 4, pub: {}, zones: {} }, held), [{ card: 'KD', seat: 1 }, { card: '9D', seat: 2 }, { card: '2D', seat: 3 }, { card: 'AD', seat: 0 }], 'a game with no trick zone shows only what was held');
  assert.deepEqual(S.trickCards(null, held), []);
  assert.deepEqual(S.trickCards({ n: 4, pub: { led: null }, zones: { trick: { n: 1, cards: ['QS'] } } }, null), [], 'a trick whose leader is not known is not placed');
});

test('cutGroups: a zone cut into its groups by the sizes the game gives', () => {
  const cards = ['5H', '5C', '5D', 'AS', '2S', '3S', '4S'];
  assert.deepEqual(S.cutGroups(cards, [3, 4]), [['5H', '5C', '5D'], ['AS', '2S', '3S', '4S']]);
  assert.deepEqual(S.cutGroups(cards, []), [cards], 'no cuts: the whole zone is one group');
  assert.deepEqual(S.cutGroups(cards, undefined), [cards]);
  assert.deepEqual(S.cutGroups(cards, [3]), [['5H', '5C', '5D'], ['AS', '2S', '3S', '4S']], 'cards past the last cut make one more group');
  assert.deepEqual(S.cutGroups(cards, [3, 9]), [['5H', '5C', '5D'], ['AS', '2S', '3S', '4S']], 'a cut larger than what is left takes what is left');
  assert.deepEqual(S.cutGroups(cards, [0, -1, 2.5, 'x', 3, 4]), [['5H', '5C', '5D'], ['AS', '2S', '3S', '4S']], 'sizes that are not whole numbers above 0 are skipped');
  assert.deepEqual(S.cutGroups([], [3]), []);
  assert.deepEqual(S.cutGroups(null, [3]), []);
  assert.deepEqual(S.cutGroups(['AH', '2H', '3H'], [3, 3, 3]), [['AH', '2H', '3H']], 'cuts past the cards make no empty groups');
});

test('seatNote and seatSide: the game line for a seat and the side it plays for', () => {
  const v = { pub: { notes: ['Bid 3, took 2', '', 'Nil, took 0'], teams: [0, 1, 0, 1] } };
  assert.equal(S.seatNote(v, 0), 'Bid 3, took 2');
  assert.equal(S.seatNote(v, 1), '');
  assert.equal(S.seatNote(v, 7), '');
  assert.equal(S.seatNote({ pub: {} }, 0), '');
  assert.equal(S.seatNote({ pub: { notes: [4] } }, 0), '', 'only words');
  assert.equal(S.hasNotes(v), true);
  assert.equal(S.hasNotes({ pub: {} }), false);
  assert.deepEqual([0, 1, 2, 3].map((i) => S.seatSide(v, i)), [0, 1, 0, 1]);
  assert.equal(S.seatSide({ pub: {} }, 0), null);
  assert.equal(S.seatSide({ pub: { teams: ['a'] } }, 0), null);
});

test('centreItems: the pack, then sets and runs, then the pile or the card on offer, then the waste', () => {
  // Rummy: the pack, the melds in groups, the top of the pile.
  const rummy = { zones: { draw: { n: 20 }, discard: { n: 2, top: '9C' }, melds: { n: 7, cards: ['5H', '5C', '5D', 'AS', '2S', '3S', '4S'] }, 'hand:0': { n: 7 } }, pub: { cuts: { melds: [3, 4] } } };
  assert.deepEqual(S.centreItems(rummy), [
    { kind: 'pack', n: 20 },
    { kind: 'groups', id: 'melds', groups: [['5H', '5C', '5D'], ['AS', '2S', '3S', '4S']] },
    { kind: 'pile', card: '9C' }]);
  // No sets yet, and an empty pack: only the pile.
  assert.deepEqual(S.centreItems({ zones: { draw: { n: 0 }, discard: { n: 1, top: '9C' }, melds: { n: 0, cards: [] } }, pub: { cuts: { melds: [] } } }), [{ kind: 'pile', card: '9C' }]);
  // Conquian: the pack, the card on offer drawn where the pile's top card goes, the waste with its top card.
  const conquian = { zones: { draw: { n: 17 }, offer: { n: 1, cards: ['7H'] }, waste: { n: 3, top: 'KC' }, 'laid:0': { n: 3, cards: ['AH', '2H', '3H'] } }, pub: { cuts: { 'laid:0': [3], 'laid:1': [] } } };
  assert.deepEqual(S.centreItems(conquian), [{ kind: 'pack', n: 17 }, { kind: 'offer', card: '7H' }, { kind: 'waste', top: 'KC', n: 3 }],
    'a player\'s laid cards (a zone with a colon) are not in the middle');
  assert.deepEqual(S.centreItems({ zones: { draw: { n: 17 }, offer: { n: 0, cards: [] }, waste: { n: 0 } }, pub: { cuts: {} } }), [{ kind: 'pack', n: 17 }, { kind: 'offer', card: null }], 'nothing on offer is an empty place, an empty waste is not drawn');
  // A game with neither (Crazy Eights, Spades): as before.
  assert.deepEqual(S.centreItems({ zones: { draw: { n: 30 }, discard: { n: 4, top: 'QD' } }, pub: {} }), [{ kind: 'pack', n: 30 }, { kind: 'pile', card: 'QD' }]);
  assert.deepEqual(S.centreItems({ zones: { draw: { n: 0 }, trick: { n: 2, cards: ['QS', '2C'] } }, pub: {} }), []);
  assert.deepEqual(S.centreItems(null), []);
});

test('laidGroups: a player\'s laid cards as groups, cut by the game, or one group when it gives no cuts', () => {
  const v = { zones: { 'laid:0': { n: 7, cards: ['5H', '5C', '5D', 'AS', '2S', '3S', '4S'] }, 'laid:1': { n: 0, cards: [] } }, pub: { cuts: { 'laid:0': [3, 4] } } };
  assert.deepEqual(S.laidGroups(v, 0), [['5H', '5C', '5D'], ['AS', '2S', '3S', '4S']]);
  assert.deepEqual(S.laidGroups(v, 1), []);
  assert.deepEqual(S.laidGroups(v, 2), []);
  const books = { zones: { 'laid:1': { n: 8, cards: ['2H', '2S', '2C', '2D', '3H', '3S', '3C', '3D'] } }, pub: {} };
  assert.equal(S.laidGroups(books, 1).length, 1, 'with no cuts (Go Fish books) the laid cards are one row, as before');
});

test('laidAnchor: groups start at the plate\'s inner edge, never under the plate, and stay clear of the small code', () => {
  for (let n = 2; n <= 8; n++) {
    const box = S.plateBox(n);
    for (const spot of S.seatSpots(n)) {
      const at = S.laidAnchor(spot);
      assert.ok(at.max > 0 && at.edge >= 0);
      const left = at.side === 'left' ? at.edge : 100 - at.edge - at.max, right = left + at.max;
      assert.ok(at.side === 'left' ? left >= spot.x + box.w / 2 : right <= spot.x - box.w / 2, 'n=' + n + ' groups beside the plate, not under it');
      assert.ok(left >= 0 && right <= 100, 'n=' + n + ' on the screen');
      assert.ok(!(right > 89.5 && spot.y + 5 > 76), 'n=' + n + ' clear of the small code in the bottom right');
    }
  }
  assert.equal(S.laidAnchor({ x: 50, y: 82 }).side, 'left', 'a seat in the middle column sends its groups to the right of the plate (anchored on the left edge)');
  assert.equal(S.laidAnchor({ x: 89, y: 50 }).side, 'right');
});

test('index.html loads the scripts in the order the page needs', () => {
  const html = read('cards', 'index.html');
  const all = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
  // The site's areas menu loads last, deferred (src/phone.js puts its button in the phone page's header).
  assert.equal(all[all.length - 1], '/assets/brand/areas/areas.js');
  assert.match(html, /<script src="\/assets\/brand\/areas\/areas\.js" defer data-here="cards"><\/script>/);
  // The visit counter first (play/src/count.js, Bryan, 21 Dec 2026), so a script error further down is counted too.
  assert.equal(all[0], '/play/src/count.js');
  const src = all.slice(1, -1);
  // The engine first, then every game there is a rule file for (a new game is one more line), then the rules card, the
  // practice hand, the motion, the phone page and the page's own script.
  const games = require('fs').readdirSync(require('path').join(__dirname, '..', 'games')).filter((f) => f.endsWith('.js')).map((f) => '/cards/games/' + f);
  assert.deepEqual(src.slice(0, 7), ['/play/src/qr.js', '/trivia/src/words.js', '/play/src/band.js', '/cards/src/cards.js', '/cards/src/table.js', '/cards/src/dealer.js', '/cards/src/face.js']);
  assert.deepEqual(src.slice(7, -5).slice().sort(), games.slice().sort(), 'every game in cards/games is loaded by the table page, and nothing else');
  assert.deepEqual(src.slice(-5), ['/cards/src/rules.js', '/cards/src/practice.js', '/cards/src/motion.js', '/cards/src/phone.js', '/cards/src/screen.js']);
  const css = [...html.matchAll(/<link[^>]*\shref="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(css, ['/cards/cards.css', '/cards/table.css', '/cards/phone.css']);
  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
});

test('screen.js asks the dealer for relay, pick, start, stop and snapshot only', () => {
  const js = read('cards', 'src', 'screen.js');
  const used = new Set([...js.matchAll(/\bdealer\.(\w+)/g)].map((m) => m[1]));
  assert.ok(used.size > 0);
  for (const u of used) assert.ok(['relay', 'pick', 'start', 'stop', 'snapshot'].includes(u), 'the page uses dealer.' + u);
  for (const u of ['relay', 'pick', 'start', 'stop', 'snapshot']) assert.ok(used.has(u), 'the page should use dealer.' + u);
  assert.ok(!/innerHTML\s*=/.test(js.replace(/box\.innerHTML = root\.PlayQR\.svg\(room\.join, 8\);/, '')), 'innerHTML only for the QR code');
});

test('the donation words appear once, in screen.js, and the link goes where the site keeps it', () => {
  const js = read('cards', 'src', 'screen.js'), html = read('cards', 'index.html');
  const words = 'If you found this service helpful, please think of donating to keep it running and to make more services like this possible. Every donation goes to CASH (cashvalues.org) and feeds its mission in the real world.';
  const count = (text) => text.split(words).length - 1;
  assert.equal(count(js) + count(html), 1);
  const mine = js.match(/^\s*const DONATE_URL = '([^']+)'/m), site = read('scripts', 'lib', 'app.js').match(/^const DONATE_URL = '([^']+)'/m);
  assert.ok(mine && site);
  assert.equal(mine[1], site[1]);
  assert.equal(S.DONATE_URL, site[1]);
});

test('no dash characters in the page files', () => {
  for (const f of [['cards', 'index.html'], ['cards', 'src', 'screen.js'], ['cards', 'src', 'motion.js'], ['cards', 'src', 'rules.js'], ['cards', 'src', 'practice.js'], ['cards', 'table.css'], ['cards', 'hand.html'], ['cards', 'hand.css']]) assert.ok(!new RegExp('[' + String.fromCharCode(8211, 8212) + ']').test(read(...f)), f.join('/'));
});

test('laidScale: a few groups keep the usual size; a table full of pairs or books gets smaller cards, never taller than 14 units', () => {
  const g = (k, n) => Array.from({ length: n }, () => Array(k).fill('x'));
  assert.equal(S.laidScale(g(3, 2), 31), 0.7, 'two sets of three: the usual size');
  assert.equal(S.laidScale([], 31), 0.7);
  const tall = (groups, max, sc) => { const room = max / sc; let rows = 1, x = 0; for (const grp of groups) { const w = 5.7 + (grp.length - 1) * 2.3; if (x && x + 2 + w > room) { rows++; x = w; } else x += (x ? 2 : 0) + w; } return (rows * 8.8 - 1.1) * sc; };
  for (const [k, n] of [[2, 13], [2, 26], [4, 7], [4, 13], [3, 6]]) for (const max of [22, 31]) {
    const sc = S.laidScale(g(k, n), max);
    assert.ok(sc <= 0.7 && sc >= 0.3, k + 'x' + n);
    if (sc > 0.3) assert.ok(tall(g(k, n), max, sc) <= 14, k + ' cards a group, ' + n + ' groups, in ' + max + ': ' + sc);
  }
  assert.ok(S.laidScale(g(2, 13), 31) < 0.7, 'thirteen pairs come down a size');
  assert.ok(S.laidScale(g(4, 13), 31) <= S.laidScale(g(2, 13), 31), 'books of four need at least as much room as pairs');
});

test('hand.html loads the card blocks, the rules card and every game before the phone page script', () => {
  const html = read('cards', 'hand.html');
  const all = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(all[0], '/play/src/count.js', 'the visit counter first');
  const src = all.slice(1);
  const games = require('fs').readdirSync(require('path').join(__dirname, '..', 'games')).filter((f) => f.endsWith('.js')).map((f) => '/cards/games/' + f);
  assert.deepEqual(src.slice(0, 4), ['/play/src/band.js', '/cards/src/cards.js', '/cards/src/face.js', '/cards/src/rules.js']);
  assert.deepEqual(src.slice(4, -2).slice().sort(), games.slice().sort(), 'every game in cards/games is loaded by the phone page too, for its rules card and tips');
  // The table page's script, for its pure part only (the Table button of a phones-only table draws with it), then the phone's own.
  assert.deepEqual(src.slice(-2), ['/cards/src/screen.js', '/cards/src/hand.js']);
  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
});

// The voidverse audit's sweep of Card games (23 Nov 2026), fixed on Bryan's "Yes, fix them".
test('the table page is titled with the brand\'s full name, voidtv.net (decision B1)', () => {
  assert.match(read('cards', 'index.html'), /<title>Card games on voidtv\.net<\/title>/);
});

test('the game arrows have a name and a hover tip, and so do Deal and Practice hand', () => {
  const js = read('cards', 'src', 'screen.js');
  assert.match(js, /button\('‹', \(\) => pickBy\(-1\), 'arrow', 'Previous game'\)/);
  assert.match(js, /button\('›', \(\) => pickBy\(1\), 'arrow', 'Next game'\)/);
  assert.ok(js.includes("b.title = tip; if (!/\\w/.test(text)) b.setAttribute('aria-label', tip);"), 'a symbol button is named by its tip');
  assert.match(js, /button\('Deal', deal, 'big-button', '[^']+'\)/);
  assert.match(js, /button\('Practice hand', practiceDeal, 'big-button quiet', '[^']+'\)/);
});

test('the table opens its room at once and asks whether rooms are set up only when the room did not open (no 404 on every open)', () => {
  const js = read('cards', 'src', 'screen.js');
  const tail = js.slice(js.lastIndexOf('render();\n  document.body.focus();'));
  assert.match(tail, /openRoom\(\);/);
  assert.ok(!/fetch\(/.test(tail), 'nothing is fetched before the room is opened');
  // Since 28 Nov 2026 the line is tableLine's, which says 'never' only of a room that did not open (cards/test/line.test.js).
  const never = /if \(now === 'never'\) \{([\s\S]*?)\n {8}\}/.exec(js);
  assert.ok(never, 'the question has its own block');
  assert.match(never[1], /fetch\('\/api\/room\/2222'/);
  assert.match(never[1], /r\.status === 503 \? NOT_SET_UP : CLOSED/);
  assert.equal(js.split('/api/room/2222').length, 2, 'and it is asked nowhere else');
});

test('the phone\'s wordmark: "voidtv" pink and ".net" blue, the site header\'s colours (decision B2)', () => {
  const css = read('cards', 'hand.css'), base = read('cards', 'cards.css'), html = read('cards', 'hand.html');
  // The wordmark is also the way back to voidtv.net (24 Nov 2026), so its two spans sit inside the link.
  assert.match(html, /<div class="mark"><a class="home"[^>]*><span class="v">voidtv<\/span><span class="n">\.net<\/span><\/a>/);
  assert.match(css, /\.mark \.v\{color:var\(--pink\)\}/);
  assert.match(base, /--pink:#ff4fc8/, 'the site\'s brand pink');
  assert.match(css, /\.mark \.n\{color:#5fe3ff\}/, 'the site\'s brand blue');
});

// The table on an upright screen (Bryan, 29 Nov 2026, from pictures: "B, stand it up"). Everything is measured in the stage's own units
// (--u), as table.css draws it: a plate is 11 wide and up to 9 tall (7 when the table is crowded), the small code sits bottom right.
const tallBox = (spot, w, h) => { const x = spot.x * S.TALL.w / 100, y = spot.y * S.TALL.h / 100; return { l: x - w / 2, r: x + w / 2, t: y - h / 2, b: y + h / 2 }; };
const apart = (a, b) => a.r <= b.l + 1e-6 || b.r <= a.l + 1e-6 || a.b <= b.t + 1e-6 || b.b <= a.t + 1e-6;
const CODE = () => ({ l: S.TALL.w * 0.988 - 8.4, r: S.TALL.w, t: S.TALL.h * 0.98 - 11.2, b: S.TALL.h });

test('upright: the first seat is at the bottom centre, the rest go clockwise, evenly round the edge', () => {
  assert.deepEqual(S.seatSpots(1, true), [{ x: 50, y: 84 }]);
  const four = S.seatSpots(4, true);
  assert.ok(four[1].x < 20 && four[1].y > 40 && four[1].y < 58, 'next is on the left: ' + JSON.stringify(four[1]));
  assert.ok(Math.abs(four[2].x - 50) < 0.6 && four[2].y < 20, 'then the top');
  assert.ok(four[3].x > 80, 'then the right');
  for (let n = 3; n <= 16; n++) {
    const p = S.seatSpots(n, true).map((s) => ({ x: s.x * S.TALL.w / 100, y: s.y * S.TALL.h / 100 }));
    const d = p.map((a, i) => Math.hypot(a.x - p[(i + 1) % n].x, a.y - p[(i + 1) % n].y));
    assert.ok(Math.max(...d) / Math.min(...d) < 1.28, 'n=' + n + ' evenly spread: ' + d.map((x) => x.toFixed(1)).join(' '));
  }
});

test('upright: for 1 to 16 players every plate is on the screen, none overlap, none is under the words at the top and bottom or the small code', () => {
  for (let n = 1; n <= 16; n++) {
    const boxes = S.seatSpots(n, true).map((s) => tallBox(s, 11, n > 8 ? 7 : 9));
    boxes.forEach((a, i) => {
      assert.ok(a.l >= 0 && a.r <= S.TALL.w, 'n=' + n + ' seat ' + i + ' is on the screen');
      assert.ok(a.t >= S.TALL.h * 0.012 + 2 * 3.2 * 1.15, 'n=' + n + ' seat ' + i + ' is under the turn line, even when it takes two lines');
      assert.ok(a.b <= S.TALL.h * 0.92, 'n=' + n + ' seat ' + i + ' is above the line at the bottom');
      assert.ok(apart(a, CODE()), 'n=' + n + ' seat ' + i + ' is clear of the small code');
      boxes.slice(i + 1).forEach((b, j) => assert.ok(apart(a, b), 'n=' + n + ' seats ' + i + ' and ' + (i + 1 + j) + ' overlap'));
    });
  }
});

test('upright: cards laid beside a plate are on the screen, clear of every plate, the pack, the small code and each other, for 2 to 6 players', () => {
  const books = (k, n) => Array.from({ length: n }, () => Array.from({ length: k }, () => 'AS'));
  for (let n = 2; n <= 6; n++) {
    const spots = S.seatSpots(n, true), plates = spots.map((s) => tallBox(s, 11, 9)), laid = spots.map((s) => {
      const at = S.laidAnchor(s, true), w = at.units, left = at.side === 'left' ? at.edge * S.TALL.w / 100 : S.TALL.w - at.edge * S.TALL.w / 100 - w, y = s.y * S.TALL.h / 100;
      assert.ok(Math.abs(at.units - at.max * S.TALL.w / 100) < 0.02, 'the width in units is the width in percent');
      for (const g of [books(3, 2), books(4, 7), books(2, 13), books(4, 13)]) assert.ok(S.laidScale(g, at.units) >= 0.3);
      return { l: left, r: left + w, t: y - 7, b: y + 7 };
    });
    const pack = { l: S.TALL.w / 2 - 3.25, r: S.TALL.w / 2 + 3.25, t: S.TALL.h / 2 - 5.6, b: S.TALL.h / 2 + 5.6 };
    laid.forEach((a, i) => {
      assert.ok(a.l >= 0 && a.r <= S.TALL.w, 'n=' + n + ' seat ' + i + ' on the screen');
      assert.ok(apart(a, CODE()), 'n=' + n + ' seat ' + i + ' clear of the small code');
      assert.ok(apart(a, pack), 'n=' + n + ' seat ' + i + ' clear of the pack');
      assert.ok(a.b <= S.TALL.h * 0.92 && a.t >= S.TALL.h * 0.05, 'n=' + n + ' seat ' + i + ' between the lines of words');
      plates.forEach((p, j) => assert.ok(apart(a, p), 'n=' + n + ': the cards of seat ' + i + ' lie on plate ' + j));
      laid.slice(i + 1).forEach((b, j) => assert.ok(apart(a, b), 'n=' + n + ': the cards of seats ' + i + ' and ' + (i + 1 + j) + ' meet'));
    });
  }
});

test('a sideways screen is placed exactly as before', () => {
  for (let n = 1; n <= 16; n++) assert.deepEqual(S.seatSpots(n), S.seatSpots(n, false));
  assert.deepEqual(S.seatSpots(2), [{ x: 50, y: 82 }, { x: 50, y: 18 }]);
  assert.deepEqual(S.seatSpots(4), [{ x: 50, y: 82 }, { x: 11, y: 50 }, { x: 50, y: 18 }, { x: 89, y: 50 }]);
  for (const s of S.seatSpots(6)) assert.deepEqual([S.laidAnchor(s).side, S.laidAnchor(s).edge, S.laidAnchor(s).max], [S.laidAnchor(s, false).side, S.laidAnchor(s, false).edge, S.laidAnchor(s, false).max]);
  assert.equal(S.laidAnchor({ x: 50, y: 82 }).units, 31); assert.equal(S.laidAnchor({ x: 89, y: 50 }).units, 22);
});

test('the styles: the upright table is only for upright screens, its stage has the measures the seats are placed by, and the donation line is never under 13 px', () => {
  const css = read('cards', 'table.css'), js = read('cards', 'src', 'screen.js');
  const up = /@media \(orientation:portrait\)\{([\s\S]*?)\n\}/.exec(css);
  assert.ok(up, 'one block for upright screens');
  assert.match(up[1], new RegExp('\\.stage\\{width:calc\\(var\\(--u\\)\\*' + S.TALL.w + '\\);height:calc\\(var\\(--u\\)\\*' + S.TALL.h + '\\)\\}'));
  const [, vw, vh] = /--u:min\(([\d.]+)vw,([\d.]+)vh\)/.exec(up[1]).map(Number);
  assert.ok(vw * S.TALL.w <= 100 && vw * S.TALL.w > 98, 'the stage is as wide as the screen'); assert.ok(vh * S.TALL.h <= 100 && vh * S.TALL.h > 98, 'and never taller');
  assert.match(css, /\.donate\{[^}]*font-size:max\(13px,calc\(var\(--u\)\*1\.2\)\)/);
  assert.match(css.slice(0, up.index), /body\{--u:min\(1vw,1\.7778vh\)/, 'a sideways screen keeps its unit');
  assert.match(js, /matchMedia\('\(orientation: portrait\)'\)/);
  // The table asks once whether the screen is upright, and places the seats, the laid cards and their size by that answer.
  for (const line of ['tall = upright(), spots = seatSpots(n, tall)', 'const at = laidAnchor(spot, tall)', 'laidScale(groups, at.units)']) assert.ok(js.includes(line), line);
  assert.match(js, /if \(!PHONES\) render\(\)/, 'turning the screen draws the table again; the host\'s start page, where a name may be half typed, is left alone');
});
