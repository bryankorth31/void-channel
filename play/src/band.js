// VoidTV one band: a group scans once, and its phones go with the screen from room to room. Licence: GPL-2.0-or-later (play/LICENSE).
// Bryan, 29 Nov 2026: "once a group is connected. They need to be able to switch games and stay connected and so on", then
// "One band" and "Yes, build it". Plan: audit/play-mode/PLAN-one-band.md.
//
// The band is the room's code and key, in this tab only (sessionStorage), under the name PLAY has used since 20 Nov 2026, and
// each phone's own seat token ("voidtv-seat", in the phone's tab). The screen's next page opens the room with that code and
// key and its OWN kind; the relay changes the room's kind and tells every phone "moved" (play/rooms/room.js, BAND). A phone
// goes to that kind's page and takes its own seat again. A phone that slept through the move hears the room's kind in the
// "hello" it gets when it joins again, and goes then.
//
// A screen must check the kind of the room it is given: a relay that does not know "moved" gives the room back unchanged.
(function (root) {
  'use strict';
  const KEY = 'voidtv-play-room';
  // The rooms a band may visit, and where a phone plays each from. The relay's list is play/rooms/room.js BAND (a test holds them equal).
  const PAGES = { pad: '/play/pad?r=', trivia: '/trivia/phone?r=', cards: '/cards/hand?r=' };
  const box = () => { try { return root.sessionStorage || sessionStorage; } catch (e) { return null; } };
  const good = (k) => !!k && /^[2-9A-Z]{4}$/.test(k.code || '') && typeof k.key === 'string' && !!k.key;
  function kept() { try { const k = JSON.parse(box().getItem(KEY) || 'null'); return good(k) ? { code: k.code, key: k.key } : null; } catch (e) { return null; } }
  function keep(k) { try { if (good(k)) box().setItem(KEY, JSON.stringify({ code: k.code, key: k.key })); else box().removeItem(KEY); } catch (e) { /* this page only */ } }
  // Where a phone on the page of kind `here` goes when its room is now of kind `kind`; null: it stays.
  function next(kind, here, code) {
    if (kind === here || !Object.prototype.hasOwnProperty.call(PAGES, kind) || !Object.prototype.hasOwnProperty.call(PAGES, here)) return null;
    return /^[2-9A-Z]{4}$/.test(code) ? PAGES[kind] + code : null;
  }
  const api = { KEY, PAGES, kept, keep, next };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VoidBand = api;
})(typeof self !== 'undefined' ? self : this);
