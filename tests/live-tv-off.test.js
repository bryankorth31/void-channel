// Shows kept off Live TV (catalog/live-tv-off.json): they leave the mixed channels but stay on their own network.
// Run: node --test tests/live-tv-off.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { channelLists } = require('../scripts/lib/app');

const show = (slug, over) => Object.assign({ slug, show: slug, type: 'Comedy', network: 'Net A', tags: ['Sketch'], eps: 20 }, over);
const SHOWS = [
  show('keep-1'), show('keep-2'), show('off-1'), show('off-2', { network: 'Net B' }), show('off-3', { network: 'Net B' }),
  show('late-off', { type: 'Late Night' }), show('late-on', { type: 'Late Night' }), show('movie-off', { network: '' }), show('movie-on', { network: '' }),
];
const OFF = new Set(['off-1', 'off-2', 'off-3', 'late-off', 'movie-off']);
const byId = (r) => Object.fromEntries(r.lists.map((L) => [L.id, L.list.map((s) => s.slug)]));

test('a show kept off Live TV leaves The Void, the rows, the collections, movies and Late Night', () => {
  const ch = byId(channelLists(SHOWS, ['Comedy'], OFF));
  for (const id of ['void', 'row-comedy', 'tag-sketch']) for (const s of OFF) assert.ok(!ch[id].includes(s), s + ' is not on ' + id);
  assert.deepEqual(ch['movies'], ['movie-on']);
  assert.deepEqual(ch['row-late-night'], ['late-on']);
});

test('it stays on its own network, so a network made only of such shows keeps its channel', () => {
  const ch = byId(channelLists(SHOWS, ['Comedy'], OFF));
  assert.deepEqual(ch['net-net-a'], ['keep-1', 'keep-2', 'off-1']);
  assert.deepEqual(ch['net-net-b'], ['off-2', 'off-3']);
});

test('the places the page indexes do not move when shows are kept off', () => {
  const a = channelLists(SHOWS, ['Comedy'], OFF).idx, b = channelLists(SHOWS, ['Comedy'], new Set()).idx;
  assert.deepEqual([...a], [...b]);
});

test('a show marked off everywhere (B\'s Go in the show review) leaves its network channel too; the others stay', () => {
  const ch = byId(channelLists(SHOWS, ['Comedy'], OFF, null, new Set(['off-1'])));
  assert.deepEqual(ch['net-net-a'], ['keep-1', 'keep-2']);
  assert.deepEqual(ch['net-net-b'], ['off-2', 'off-3']);
  for (const id of ['void', 'row-comedy', 'tag-sketch']) assert.ok(!ch[id].includes('off-1'));
  // A network left with one show has no channel (the review names such channels before anything is published).
  assert.ok(!byId(channelLists(SHOWS, ['Comedy'], OFF, null, new Set(['off-2'])))['net-net-b']);
});

// Bryan, 23 Dec 2026: the channel a new visitor lands on plays "only ... the most popular content".
test('L21: The Void carries only the 150 best-known shows (most votes), and every other show keeps its row and network', () => {
  const many = Array.from({ length: 160 }, (_, i) => show('s-' + String(i).padStart(3, '0'), { votes: i * 10 }));
  many.push(show('thin-famous', { votes: 99999, eps: 3 }), show('no-votes', { network: 'Net Z' }), show('no-votes-2', { network: 'Net Z' }));
  const ch = byId(channelLists(many, ['Comedy']));
  assert.equal(ch['void'].length, 150);
  assert.ok(ch['void'].includes('s-159') && ch['void'].includes('s-010') && !ch['void'].includes('s-009'), 'the most rated 150, the least rated out');
  assert.ok(!ch['void'].includes('thin-famous'), 'a taste never airs on The Void, however well known');
  assert.ok(!ch['void'].includes('no-votes'));
  assert.ok(ch['row-comedy'].includes('s-000') && ch['row-comedy'].includes('no-votes'), 'the row channel keeps every full show');
  assert.deepEqual(ch['net-net-z'], ['no-votes', 'no-votes-2']);
});

test('with no list, every channel is as before', () => {
  assert.deepEqual(byId(channelLists(SHOWS, ['Comedy'])), byId(channelLists(SHOWS, ['Comedy'], new Set())));
});
