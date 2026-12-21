// PLAY, Card games and Trivia Night counts, added up for HQ's PLAY > Use page and the doctor's play light (Bryan, 21 Dec 2026:
// "I need to have better analytics built into the page so I can tell what's not working if things are working", then "Build
// it"). The pages send them through play/src/count.js to functions/api/e.js; scripts/lib/cfa.js reads them back (reports games,
// gamefails, rooms, roomerrors, pageerrors). Pure: rows in, rows out, so it is tested without the network.

const num = (v) => (Number.isFinite(+v) ? +v : 0);

// One row per game: opened, started, picture arrived, failed, minutes played, ended, left; the average wait for the first
// picture; the top reasons it failed. Worst first: a game that failed for everyone who tried comes first, then by the share of
// tries that failed, then by how many tried.
function games(rows, fails) {
  const by = {};
  for (const r of rows || []) {
    const g = String(r.game || '?');
    const o = by[g] || (by[g] = { game: g, open: 0, start: 0, arrived: 0, fail: 0, minute: 0, end: 0, left: 0, waitMs: 0, playedS: 0 });
    const n = num(r.n);
    if (Object.prototype.hasOwnProperty.call(o, r.stage)) o[r.stage] += n;
    if (r.stage === 'arrived') o.waitMs += num(r.dur);
    if (r.stage === 'end' || r.stage === 'left') o.playedS += num(r.dur);
  }
  const why = {};
  for (const f of fails || []) (why[f.game] = why[f.game] || []).push({ why: String(f.why || ''), n: num(f.n) });
  const tried = (o) => Math.max(o.start, o.arrived + o.fail);
  return Object.values(by).map((o) => ({
    ...o,
    tried: tried(o),
    waitS: o.arrived ? Math.round(o.waitMs / o.arrived / 100) / 10 : null,
    failShare: tried(o) ? Math.round((o.fail / tried(o)) * 100) : 0,
    allFailed: o.fail > 0 && o.arrived === 0,
    reasons: (why[o.game] || []).sort((a, b) => b.n - a.n).slice(0, 3),
  })).sort((a, b) => (b.allFailed - a.allFailed) || (b.failShare - a.failShare) || (b.tried - a.tried) || (b.open - a.open) || a.game.localeCompare(b.game));
}

// The game rooms by where they were counted: the card table and hands, Trivia Night's screen and phones, PLAY's phone pads.
const ROOM_NAMES = { cards: 'Card games (table)', hand: 'Card games (phone)', trivia: 'Trivia Night (screen)', phone: 'Trivia Night (phone)', pad: 'PLAY phone pad', join: 'Join page' };
function rooms(rows) {
  const by = {};
  for (const r of rows || []) {
    const k = r.page + ' ' + r.game;
    const o = by[k] || (by[k] = { page: r.page, where: ROOM_NAMES[r.page] || r.page || '?', game: r.game || '', open: 0, join: 0, start: 0, finish: 0, error: 0 });
    if (Object.prototype.hasOwnProperty.call(o, r.stage)) o[r.stage] += num(r.n);
  }
  return Object.values(by).sort((a, b) => (b.error - a.error) || (b.open + b.join + b.start - a.open - a.join - a.start) || a.where.localeCompare(b.where));
}

// The doctor's light: yellow when a game failed for everyone who tried it in the last day. Green otherwise, with the day's tries.
function light(rows) {
  const g = games(rows, []);
  const bad = g.filter((o) => o.allFailed);
  const tried = g.reduce((n, o) => n + o.tried, 0), arrived = g.reduce((n, o) => n + o.arrived, 0);
  if (bad.length) {
    return { level: 'yellow', msg: bad.length + ' game' + (bad.length === 1 ? '' : 's') + ' failed for everyone who tried in the last day: ' + bad.slice(0, 5).map((o) => o.game + ' (' + o.fail + ')').join(', ') + (bad.length > 5 ? ', ...' : ''),
      fix: 'HQ > PLAY > Use shows why each one failed (the sentence the player saw). Fix the game or take it off the shelf.' };
  }
  return { level: 'green', msg: tried ? arrived + ' of ' + tried + ' game starts reached the picture in the last day' : 'no game started in the last day' };
}

module.exports = { games, rooms, light, ROOM_NAMES };
