// The void room round the big screen's table (Bryan, 29 Nov 2026, from pictures: "C, void table"): the pictures Blender made, where they
// lie, who loads them, and what is drawn when they do not load. Run: node --test cards/test/room-art.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8').replace(/\r\n/g, '\n');
const css = read('cards', 'table.css'), bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
const cut = bare.indexOf('@media (orientation:portrait){'), wide = bare.slice(0, cut), tall = bare.slice(cut);
const rule = (text, sel) => { const at = text.split('\n').find((l) => l.trim().startsWith(sel + '{')); return at ? at.slice(at.indexOf('{') + 1, at.lastIndexOf('}')) : ''; };
const pics = [...new Set([...bare.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]).filter((u) => u.startsWith('/cards/art/')))];

// The size a WebP says it has: VP8X and VP8L carry it in their headers, VP8 in its frame's.
function webp(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 12), 'RIFFWEBP', file);
  const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3), see: !!(b[20] & 16), kb: b.length / 1024 };
  if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff, see: false, kb: b.length / 1024 };
  const n = b.readUInt32LE(21);
  return { w: 1 + (n & 0x3fff), h: 1 + ((n >> 14) & 0x3fff), see: !!((n >> 28) & 1), kb: b.length / 1024 };
}

test('the room is three pictures, all there, each the shape of what it lies on, and light enough for a TV', () => {
  assert.equal(pics.length, 3, pics.join(' '));
  const of = (name) => { const u = pics.find((p) => p.startsWith('/cards/art/' + name + '.webp')); assert.ok(u, name + ' is loaded'); assert.match(u, /\?v=\d+$/, name + ' carries a version: a same-name change reaches a browser that has the old one'); return webp(path.join(ROOT, u.slice(1).split('?')[0])); };
  const space = of('void-space'), table = of('void-table'), up = of('void-table-tall');
  assert.ok(Math.abs(table.w / table.h - 100 / 56.25) < 0.002, 'the sideways table is the stage\'s shape');
  assert.ok(Math.abs(up.w / up.h - 64.5 / 103.2) < 0.002, 'the upright table is the upright stage\'s shape');
  assert.ok(table.see && up.see, 'round the table the space shows through');
  assert.ok(table.w >= 1920 && up.w >= 1000 && space.w >= 1920, 'sharp on a TV and a tablet');
  assert.ok(space.kb < 60 && table.kb < 160 && up.kb < 160, 'space ' + Math.round(space.kb) + ', table ' + Math.round(table.kb) + ', upright ' + Math.round(up.kb) + ' KB');
});

test('the pictures\' oval was made from the page\'s own felt: the same width, height and middle, in both shapes', () => {
  const py = read('cards', 'art', 'void.py');
  const num = (body, k) => Number((new RegExp('(?:^|;)' + k + ':([\\d.]+)%').exec(body) || [])[1]);
  const f = rule(wide, '.felt'), g = rule(tall, '.felt');
  assert.deepEqual(['width', 'height', 'top', 'left'].map((k) => num(f, k)), [64, 54, 50, 50]);
  assert.deepEqual(['width', 'height', 'top'].map((k) => num(g, k)), [64, 62, 49]);
  assert.match(py, /W, H = \(6\.45, 10\.32\) if TALL else \(10\.0, 5\.625\)/);
  assert.match(py, /FX, FY, FCY = \(6\.45 \* \.64 \/ 2, 10\.32 \* \.62 \/ 2, 10\.32 \* \.01\) if TALL else \(3\.2, 5\.625 \* \.54 \/ 2, 0\.0\)/);
  assert.equal(3.2, 10 * 0.64 / 2, 'and 3.2 is half of 64% of the stage');
  assert.match(rule(wide, '.stage'), /width:calc\(var\(--u\)\*100\);height:calc\(var\(--u\)\*56\.25\)/);
  assert.match(rule(tall, '.stage'), /width:calc\(var\(--u\)\*64\.5\);height:calc\(var\(--u\)\*103\.2\)/);
});

test('the table\'s picture is laid exactly on the stage while a game is dealt, and is fetched ahead in the lobby', () => {
  const base = rule(wide, 'body.room'), play = rule(wide, 'body.room.playing'), up = rule(tall, 'body.room'), upPlay = rule(tall, 'body.room.playing');
  assert.match(base, /url\(\/cards\/art\/void-table\.webp\?v=\d+\)[^,]*,url\(\/cards\/art\/void-space\.webp\?v=\d+\) center\/cover no-repeat/);
  assert.match(base, /^background:url\([^)]*\) -100px -100px\/1px 1px no-repeat,/, 'in the lobby it is off the screen, one pixel big');
  assert.match(play, /background-position:center,center/); assert.match(play, /background-size:calc\(var\(--u\)\*100\) calc\(var\(--u\)\*56\.25\),cover/);
  assert.match(up, /void-table-tall\.webp/); assert.ok(!/void-table\.webp/.test(up), 'an upright screen does not fetch the sideways one');
  assert.match(upPlay, /background-position:center,center/); assert.match(upPlay, /background-size:calc\(var\(--u\)\*64\.5\) calc\(var\(--u\)\*103\.2\),cover/);
  assert.match(rule(wide, 'body.room .stage'), /background:none/, 'the stage does not paint over it');
  assert.match(rule(wide, 'body.room'), /var\(--bg\)$|var\(--bg\);?/, 'dark under it');
});

test('with no pictures the table is still drawn: its oval is a line of light in the page\'s own styles', () => {
  const f = rule(wide, 'body.room .felt');
  assert.match(f, /background:none/); assert.match(f, /border:0/);
  assert.match(f, /box-shadow:0 0 0 calc\(var\(--u\)\*\.4\) #[0-9a-f]{6}/);
});

test('a phone loads none of it: the room is put on by the table\'s own drawing, after phones only has gone its way', () => {
  const js = read('cards', 'src', 'screen.js');
  const draw = /function render\(\) \{([\s\S]*?)\n  \}/.exec(js)[1];
  const phones = draw.indexOf('if (PHONES) {'), on = draw.indexOf("classList.add('room')"), play = draw.indexOf("classList.toggle('playing'");
  assert.ok(phones >= 0 && on > phones && play > phones, 'after the phones-only return');
  assert.match(draw, /classList\.toggle\('playing', s\.phase !== 'lobby' && !!s\.view\)/);
  assert.equal(js.split("add('room')").length, 2);
  for (const f of ['hand.html', 'hand.css', 'phone.css', 'cards.css', 'index.html', 'src/hand.js', 'src/phone.js']) assert.ok(!/cards\/art/.test(read('cards', ...f.split('/'))), f);
  for (const line of bare.split('\n')) if (line.includes('/cards/art/')) assert.match(line.trim(), /^body\.room\{/, 'only on the room');
});

test('the site carries the pictures and not what made them, and a missing one is a real 404', () => {
  const s = read('scripts', 'site.js');
  assert.match(s, /readdirSync\(path\.join\(K, 'art'\)\)\.filter\(\(x\) => x\.endsWith\('\.webp'\)\)/);
  assert.match(/const FILE_DIRS = (\[[^\]]*\])/.exec(s)[1], /'cards\/art'/);
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'cards', 'art')).sort(), ['finish.py', 'void-space.webp', 'void-table-tall.webp', 'void-table.webp', 'void.py']);
});
