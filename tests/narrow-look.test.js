// Three old faults in how a page fits (step 3 of the voidverse plan: MAIN-05, MAIN-06, TV-02; Bryan, 30 Nov 2026: "Build A, A, A").
// The pages were measured in a browser when each was built; this holds the rules that cure them. Run: node --test tests/narrow-look.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const APP = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'lib', 'app.js'), 'utf8').replace(/\r\n/g, '\n');
const at = (s) => { const i = APP.indexOf(s); assert.ok(i >= 0, 'app.js still holds: ' + s); return i; };

test('H22: from 601 to 1100 wide the search box has its own whole line and the header may wrap', () => {
  const i = at('@media(min-width:601px) and (max-width:1100px){');
  const line = APP.slice(i, APP.indexOf('\n', i));
  assert.match(line, /header\{flex-wrap:wrap/);
  assert.match(line, /header input\{order:9;flex:1 0 100%;max-width:none\}/);
  assert.ok(i > at('header input{flex:1 1 120px'), 'it comes after the one-line rule, so it wins');
  assert.ok(i > at('.sharebtn+.donate{margin-left:8px}'), 'and after the share rule');
});

test('H23: an open card takes its whole row, the gap fills, and it is brought into view', () => {
  assert.match(APP, /\.grid \.card\.open\{grid-column:1\/-1;display:grid/);
  assert.match(APP, /\.grid:has\(\.card\.open\)\{grid-auto-flow:row dense\}/);
  assert.match(APP, /ctx==='grid'\)\{const d=document\.querySelector\('\.grid \.card\.open'\);if\(d\)d\.scrollIntoView/);
  assert.ok(at('.grid .card.open{grid-column') > at('.card{position:relative'), 'it comes after the card rule, so it wins');
});

test('H24: a guide name takes up to two lines, and two names and the time fit the box at each size', () => {
  const i = at('.gb{padding-top:2px;padding-bottom:2px}');
  const line = APP.slice(i, APP.indexOf('\n', i));
  assert.match(line, /-webkit-line-clamp:2/);
  assert.ok(i > at('.gb b{display:block'), 'it comes after the one-line rule, so it wins');
  const num = (s, re) => +re.exec(s)[1];
  const [normal, wide] = line.split('@media');
  const z = [...APP.match(/const gdSize=.*/)[0].matchAll(/row:(\d+)/g)].map((m) => +m[1]); // widest first
  assert.equal(z.length, 3);
  const need = (s) => 2 * num(s, /\.gb b\{[^}]*line-height:(\d+)px/) + num(s, /\.gb small\{line-height:(\d+)px/);
  const inside = (row) => row - 3 - 4 - 2 - 2 - 2; // the box's place in its row, its border, its padding
  assert.ok(need(wide) <= inside(z[0]), 'wide'); assert.ok(need(normal) <= inside(z[1]), 'a window'); assert.ok(need(normal) <= inside(z[2]), 'a tablet');
});
