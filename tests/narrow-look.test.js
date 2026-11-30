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
