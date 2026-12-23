// HQ > Analytics > New visitors (Bryan, 23 Dec 2026: "These look like they would be useful to try", on making the first visit
// better). For the people who came for the first time: did they choose a show themselves, did they watch 5 minutes, did they come
// back another day. Read from the cfa.js report firstvisits (visit id, day, event type, count). Pure: no network, no clock.
//
// A visitor is one browser's visit id, which changes every month (scripts/lib/app.js SID). So "new" means first seen in that month,
// and "came back" means on another day of the same month: a visitor first seen near a month's end has fewer days to come back.
// A month that began before the report's window is left out, because its first days are missing and old visitors would look new.
//
// Each change made for new visitors writes its guess here before it goes live (LOOPS: the guess said before the act, the result
// shown beside it after). The page shows each guess beside the weeks measured since the change reached viewers.
const GUESSES = [
  { from: '2026-12-28', change: 'The Void, the channel new visitors land on, plays only the 150 best-known shows',
    measure: 'stayed', was: 'in December before it, 20 of 210 new visitors (about 10 in 100) watched 5 minutes or more on their first day', guess: 'about 20 in 100' },
  { from: '2026-12-24', change: 'Start here: three shows most people know beside the live picture, one tap starts episode 1 (decision H26)',
    measure: 'chose', was: 'in December before it, 39 of 210 new visitors (about 19 in 100) chose a show on their first day', guess: 'about 25 in 100' },
];

const WATCH = new Set(['play', 'tvplay', 'tick']);
const dayOf = (v) => String(v).slice(0, 10);
// The Monday (UTC) of the week a day falls in.
function mondayOf(day) {
  const d = new Date(day + 'T00:00:00Z'), back = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - back * 86400000).toISOString().slice(0, 10);
}

// rows: [{ sid, day, type, n }]. windowStart: the first day the report covers (YYYY-MM-DD).
function people(rows, windowStart) {
  const P = new Map();
  for (const r of rows || []) {
    if (!r || !r.sid || r.sid === 'anon') continue;
    const day = dayOf(r.day), month = day.slice(0, 7);
    if (windowStart && month + '-01' < windowStart) continue;
    const k = month + '|' + r.sid;
    let p = P.get(k);
    if (!p) P.set(k, (p = { month, days: new Map() }));
    const d = p.days.get(day) || {};
    d[r.type] = (d[r.type] || 0) + (+r.n || 0);
    p.days.set(day, d);
  }
  const out = [];
  for (const p of P.values()) {
    const days = [...p.days.keys()].sort(), first = p.days.get(days[0]);
    out.push({
      month: p.month, first: days[0], week: mondayOf(days[0]),
      watched: Object.keys(first).some((t) => WATCH.has(t) && first[t] > 0),
      chose: (first.play || 0) > 0,
      stayed: (first.tick || 0) >= 5,
      back: days.length >= 2,
    });
  }
  return out;
}

function tally(list) {
  const n = (f) => list.filter(f).length;
  return {
    fresh: list.length, chose: n((p) => p.chose), stayed: n((p) => p.stayed), back: n((p) => p.back),
    choseBack: n((p) => p.chose && p.back), otherBack: n((p) => !p.chose && p.back), others: n((p) => !p.chose),
  };
}

function group(list, key) {
  const g = new Map();
  for (const p of list) { const k = p[key]; if (!g.has(k)) g.set(k, []); g.get(k).push(p); }
  return [...g.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([k, ps]) => Object.assign({ [key]: k }, tally(ps)));
}

// Each guess beside what happened: the weeks that began on or after the change reached viewers, added up.
function guesses(list, all) {
  return (all || GUESSES).map((g) => {
    const after = list.filter((p) => p.first >= g.from), t = tally(after);
    return Object.assign({}, g, { since: t.fresh, got: t.fresh ? t[g.measure] : 0 });
  });
}

function summary(rows, windowStart) {
  const list = people(rows, windowStart);
  return { weeks: group(list, 'week'), months: group(list, 'month'), guesses: guesses(list), all: tally(list) };
}

module.exports = { summary, people, tally, mondayOf, GUESSES };
