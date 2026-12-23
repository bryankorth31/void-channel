// HQ > Analytics > New visitors (scripts/lib/newvisitors.js; Bryan, 23 Dec 2026).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const NV = require('../scripts/lib/newvisitors');

const R = (sid, day, type, n = 1) => ({ sid, day: day + ' 00:00:00', type, n });

test('a new visitor is counted in the week and month of their first day, with what they did that day', () => {
  const rows = [
    R('a', '2026-12-08', 'view'), R('a', '2026-12-08', 'tvplay'), R('a', '2026-12-08', 'play'), R('a', '2026-12-08', 'tick', 6), R('a', '2026-12-10', 'view'),
    R('b', '2026-12-09', 'view'), R('b', '2026-12-09', 'tvplay'), R('b', '2026-12-09', 'tick', 2),
    R('c', '2026-12-15', 'view'), R('c', '2026-12-16', 'play'),
  ];
  const s = NV.summary(rows, '2026-10-01');
  assert.deepEqual(s.all, { fresh: 3, chose: 1, stayed: 1, back: 2, choseBack: 1, otherBack: 1, others: 2 });
  assert.deepEqual(s.weeks.map((w) => [w.week, w.fresh]), [['2026-12-14', 1], ['2026-12-07', 2]], 'newest week first, by the Monday');
  const c = NV.people(rows).find((p) => p.first === '2026-12-15');
  assert.equal(c.chose, false, 'a show chosen on a later day is not a first-day choice');
  assert.equal(c.back, true);
});

test('the same id in two months is two visitors, and a month that began before the window is left out', () => {
  const rows = [R('a', '2026-11-30', 'view'), R('a', '2026-12-01', 'view'), R('z', '2026-09-28', 'view'), R('anon', '2026-12-02', 'view')];
  const s = NV.summary(rows, '2026-09-25');
  assert.deepEqual(s.months.map((m) => [m.month, m.fresh, m.back]), [['2026-12', 1, 0], ['2026-11', 1, 0]]);
});

test('each guess is shown beside what happened since its change reached viewers', () => {
  const rows = [R('a', '2026-12-20', 'tick', 5), R('b', '2026-12-28', 'tick', 5), R('c', '2026-12-29', 'view')];
  const list = NV.people(rows);
  const [g] = require('../scripts/lib/newvisitors').summary(rows, '2026-10-01').guesses.filter((x) => x.from === '2026-12-28');
  assert.equal(g.since, 2);
  assert.equal(g.got, 1);
  assert.ok(list.length === 3);
  for (const x of NV.GUESSES) for (const k of ['from', 'change', 'measure', 'was', 'guess']) assert.ok(x[k], k);
});

test('Mondays are found in UTC', () => {
  assert.equal(NV.mondayOf('2026-12-28'), '2026-12-28');
  assert.equal(NV.mondayOf('2026-12-27'), '2026-12-21');
  assert.equal(NV.mondayOf('2027-01-01'), '2026-12-28');
});

test('HQ has the New visitors tab, its route and its report', () => {
  const hq = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'hq', 'index.html'), 'utf8');
  assert.match(hq, /\['analytics','Analytics'\],\['newvisit','New visitors'\]/);
  assert.match(hq, /newvisit:newVisitors/);
  assert.match(hq, /async function newVisitors\(m\)/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'hq.js'), 'utf8'), /p === '\/api\/newvisitors'/);
  assert.ok(require('../scripts/lib/cfa').REPORTS.firstvisits(90).includes("blob1 IN ('view', 'play', 'tvplay', 'tick')"));
});
