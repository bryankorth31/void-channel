// The VOIDtv page, shared by the local preview (everything inline in one file) and the deployable
// site (an app shell + small data files + real /show/<slug> addresses). assemble() builds the data
// from the catalog; page() renders the HTML shell for either mode.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const PROFILE = require('./profile');
const { rankEpisode } = require('../../player/tools/rank-sources');
// Two helpers the browser code inlines as plain functions, so the page and the tests run the same code:
// the one JSON loader (SP-006) and the pure parts of saving and importing Mine (SP-012).
const { fetchJsonSource: FETCH_JSON_SRC } = require('./app-fetch');
const { meSource: ME_SRC } = require('./app-me');
const { nearSource: NEAR_SRC } = require('./app-near');
const { listSource: LIST_SRC } = require('./app-list');
// Live TV schedule: the builder (Node) and the pure schedule logic the page inlines (see scripts/lib/tvgrid.js).
const TVGRID = require('./tvgrid');
const TVGRID_SRC = TVGRID.source;
// Old-time radio channels on Live TV (PLAN-ia-treatments T5, scripts/lib/radio.js). Loaded when present, so the small copies of the build
// the tests make need not carry radio.js (as with hardexclude.js below): without it a build has no radio and no radio screen.
let RADIO = { readRadio: () => ({ channels: [], shows: [] }), pageSource: '', CSS: '' };
try { RADIO = require('./radio'); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND' || !/radio/.test(e.message)) throw e; }
// The file's exact seconds, for the Live TV schedule only (scripts/lib/tvgrid.js lays each airing out at its real length).
// Not enumerable, so it never reaches the show files the browser loads.
const withSec = (ep, sec) => Object.defineProperty(ep, 'sec', { value: sec || 0 });
// Builds what the browser gets per episode: the best copy (url/item/p/f/m) plus same-episode backups (alt),
// ranked by player/tools/rank-sources.js (lighter clean copies first; wrong-episode "alternates" dropped).
function epOut(e) {
  const r = rankEpisode(e);
  const first = r.find((x) => !x.needs) || r[0];
  const oldRisk = e.file.codecRisk ? e.file.codecRisk.replace(/^(video|audio|container) /, '').replace(/[()]/g, '') : undefined;
  const sec = (first && first.seconds) || e.file.seconds;
  const out = withSec({ n: e.number, name: e.name, state: e.state, url: first ? first.url : e.file.url, min: Math.round(sec / 60), item: first ? first.item : e.file.item,
    r: !first || first.url === e.file.url ? oldRisk : (first.risk || undefined) }, sec);
  if (first) {
    out.p = first.path; out.f = first.format; if (first.mbps) out.m = first.mbps; if (first.needs) out.nd = first.needs;
    const rest = r.filter((x) => x !== first);
    if (rest.length) out.alt = rest.map((x) => ({ i: x.item, p: x.path, f: x.format, m: x.mbps || undefined, n: x.needs || undefined }));
  }
  return out;
}
// Player files are versioned by the deploy so a new player and new data always arrive together.
const PLAYER_V = (process.env.CF_PAGES_COMMIT_SHA || String(Date.now())).slice(0, 9);
// Sentry (errors and playback failures): public browser key, VOIDtv only. Loaded lazily on voidtv.net, no replay, no personal data.
const SENTRY_KEY = PROFILE.name === 'voidtv' ? '0815c01e7f05676328efcf5dba6edc00' : '';
const SENTRY_REL = (process.env.CF_PAGES_COMMIT_SHA || 'local').slice(0, 9);
const SITE_NAME = PROFILE.siteName;
// The name as the copy spells it: always voidtv.net, lowercase (R-008). SITE_NAME is the profile's name (page titles, share cards,
// the web manifest); BRAND is for the sentences, so a later rename is one line here. Header: pink "voidtv", blue ".net".
const BRAND = 'voidtv.net';
const CONTACT = 'preacherb@cashvalues.org'; // privacy, takedown and corrections (the /privacy and /takedown pages)
// The donation addresses. The one setting is DONATE in assets/brand/areas/areas.js (voidverse join J7): every donation link below is
// marked data-void-donate and takes its address from there when the page is drawn. These two are the spare, the same addresses, used
// until that file has loaded and on Kids, which never loads it; tests/areas.test.js fails while they differ from the setting.
const DONATE_URL = 'https://square.link/u/bJl9PGAC';
const DONATE_MONTHLY_URL = 'https://square.link/u/H1GYlvzp'; // voidtv.net's monthly donation (Bryan, 20 Oct); never required, no perks
const CREDIT = `<a href="/about" onclick="go('about');return false">About ${BRAND}</a> · <a href="/privacy" onclick="go('privacy');return false">Privacy</a> · <a href="/takedown" onclick="go('takedown');return false">Takedown and corrections</a> · A project of <a href="https://cashvalues.org" target="_blank" rel="noopener">CASH</a> (cashvalues.org), a 501(c)(3) that works on ways for people to have good things that fit a busy life and a stretched budget. Free to use, no set amount, never required; <a data-void-donate href="${DONATE_URL}" target="_blank" rel="noopener">give back to CASH</a> if the work is worth supporting.<br>Shows stream from the Internet Archive. Artwork and metadata from TMDB; this product uses the TMDB API but is not endorsed or certified by TMDB.`;

function readJson(p, fallback) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return fallback; } }

// ---- data ---------------------------------------------------------------------------------
// TV WORLD. Channels are the networks, rows and collections. Each carries a plan, not a list of episodes: pools of
// shows for each daypart of a 24 hour schedule (scripts/lib/tvgrid.js, design in audit/drafts/tv-grid-design.md). What is
// on, what is next and the guide are pure arithmetic on the viewer's clock, so everyone in a time zone sees the same
// thing at the same moment with no server.
const slugify = (s) => String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// Which shows sit on which channel (the list and the ids are unchanged since the first Live TV). Returns the lists in
// channel order, with the place of each show in the FULL list the page indexes.
// Shelves that are their own channel for shows not in English (B, 25 Oct 2026, "own chan").
const OWN_LANGUAGE_ROWS = new Set(['Anime', 'World TV']);
// How many shows The Void carries: the best-known ones only (channelLists). 150 hold about 7,000 episodes, many weeks of 24 hours.
const VOID_SHOWS = 150;
// Start here (decision H26): the pool the front page's three picks come from. Chosen at build time, because only the build knows
// each show's language and which shows B keeps off Live TV: the PICK_POOL series most people have rated (votes, as byKnown) of
// those held well (6 or more playable episodes and at least half the run), with a wide picture, in English (not the Anime or World
// TV rows either), never Late Night, a TV movie or special, or a show kept off Live TV. Nor a show that has lost an upload
// (lost: the slugs in catalog/dead-files.json): it plays from backups, and a backup can be another copy in another language
// (23 Dec 2026: Gravity Falls' upload went dark and its playable backup is the Turkish dub), so it is no first pick; it stays
// everywhere else, and is a pick again once the nightly retest finds its files back. Slugs, best known first; data/tv.json carries
// them as pk, and the page shows three a day. The nightly link check asks about each pool show's first upload (scripts/linkcheck.js).
const PICK_POOL = 24;
function pickPool(shows, foreign, off, lost) {
  const ok = (s) => !s.radio && !s.slug.startsWith('movie-') && !!s.backdrop && s.eps >= 6 && (!s.total || s.eps >= s.total / 2)
    && s.type !== 'Late Night' && !(s.tags || []).includes('Late Night') && !s.adult && !OWN_LANGUAGE_ROWS.has(s.type)
    && s.type !== 'TV Movies' && s.type !== 'Specials' && !(foreign && foreign.has(s.slug)) && !(off && off.has(s.slug)) && !(lost && lost.has(s.slug));
  return shows.filter(ok).sort((a, b) => (b.votes || 0) - (a.votes || 0) || b.eps - a.eps || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, PICK_POOL).map((s) => s.slug);
}
function channelLists(shows, types, off, foreign, offAll, radio, moments) {
  const isAdultShow = (s) => s.type === 'Late Night' || (s.tags || []).includes('Late Night') || !!s.adult;
  const idx = new Map(shows.map((s, i) => [s.slug, i])); // against the FULL list the page indexes; filtering first put every item after an adult show off by one
  // Old-time radio shows (scripts/lib/radio.js) sit on their own radio channels only, never on a TV channel.
  const radioBySlug = new Map(shows.filter((s) => s.radio).map((s) => [s.slug, s]));
  shows = shows.filter((s) => !s.radio);
  // Shows B keeps off Live TV (catalog/live-tv-off.json) leave the mixed channels (The Void, rows, collections, movies,
  // Late Night) but stay on their own network's channel, so no network channel empties out (B, 20 Oct). They stay on demand.
  const kept = (s) => !(off && off.has(s.slug));
  // A show not in English (foreign: its slug, from the show list's language) also leaves the mixed channels, and stays on its
  // network's channel and the Anime and World TV rows (B, 25 Oct: Die Harald Schmidt Show, all German, was airing on The Void).
  const on = (s) => kept(s) && !(foreign && foreign.has(s.slug));
  // A show marked off everywhere (offAll: B's Go in the show review, 26 Oct) leaves its network's channel too.
  const onNet = (s) => !(offAll && offAll.has(s.slug));
  const adultList = shows.filter((s) => isAdultShow(s) && !s.slug.startsWith('movie-') && on(s));
  shows = shows.filter((s) => !isAdultShow(s)); // every other channel stays clean; Late Night is its own door
  const allSeries = shows.filter((s) => !s.slug.startsWith('movie-'));
  const series = allSeries.filter(on);
  const movies = shows.filter((s) => s.slug.startsWith('movie-') && on(s));
  const lists = [];
  const make = (id, name, kind, list, adult) => {
    const eps = list.reduce((n, s) => n + s.eps, 0);
    if (!list.length || eps < 12) return;
    lists.push({ id, name, kind, list, adult: adult || undefined });
  };
  // A series with fewer than 6 playable episodes (a taste, decision H20) leaves The Void, the row channels and the collections for
  // its own channel, One Night Only, made last of all below; it stays on its network's channel, as a show kept off Live TV does.
  const full = (s) => (s.eps || 0) >= 6;
  // The Void is the channel a new visitor lands on (homeTvStart), so it plays only the best-known shows (Bryan, 23 Dec 2026: "the
  // channel that's playing needs to be only on the most popular of the channels with the most popular content"): the VOID_SHOWS
  // series most people have rated (votes, the same "best known" the home rows lead with, byKnown), of those with 6 or more playable
  // episodes. Every other show still airs on its row, collection and network channels. Measured 23 Dec over 60 days: 533 of 553 new
  // visitors first saw The Void, drawn then from 1,164 shows, and 22 of them stayed 5 minutes (HQ > Analytics > New visitors).
  const known = (a, b) => (b.votes || 0) - (a.votes || 0) || b.eps - a.eps || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  make('void', 'The Void', 'all', series.filter(full).sort(known).slice(0, VOID_SHOWS));
  for (const t of types) make('row-' + slugify(t), t, 'row', (OWN_LANGUAGE_ROWS.has(t) ? allSeries.filter(kept) : series).filter((s) => s.type === t && full(s)));
  const tags = {}; for (const s of series.filter(full)) for (const t of s.tags || []) (tags[t] = tags[t] || []).push(s);
  for (const [t, list] of Object.entries(tags)) make('tag-' + slugify(t), t, 'collection', list);
  const nets = {}; for (const s of allSeries) if (s.network && onNet(s)) (nets[s.network] = nets[s.network] || []).push(s);
  for (const [n, list] of Object.entries(nets).sort((a, b) => b[1].length - a[1].length)) if (list.length >= 2) make('net-' + slugify(n), n, 'network', list);
  if (movies.length) make('movies', 'TV Movies and Specials', 'row', movies);
  if (adultList.length) make('row-late-night', 'Late Night', 'row', adultList, true);
  // The radio channels (PLAN-ia-treatments T5; Bryan, 24 Nov 2026: "Go"), from catalog/radio/channels.json: after every other
  // channel, so no channel's id or place moves.
  for (const c of radio || []) make(c.id, c.name, 'radio', (c.shows || []).map((sl) => radioBySlug.get(sl)).filter(Boolean));
  // A moment's own channel (Bryan, 26 Nov 2026, Christmas: "C, both"): a published moment with a live rule gets channel
  // moment-<id>, last of all so no channel's id or place moves. It picks from the same series and films the mixed channels
  // use (no 18+, none kept off Live TV, none not in English), by the moment's rule (assets/brand/moments/moments.js), and
  // carries its dates (when), so the page leaves it out before its start and after its end.
  for (const m of moments || []) {
    const items = series.concat(movies).map((s) => ({ id: s.slug, title: s.show, year: +s.year || null, genres: (s.genres || []).concat(s.tags || []), people: s.people ? String(s.people).split(', ') : [], s }));
    const n = lists.length;
    make('moment-' + m.id, m.name, 'row', m.pick(m.rule, items).map((x) => x.s));
    if (lists.length > n) lists[n].when = [m.start, m.end];
  }
  // One Night Only (Bryan, 26 Nov 2026: "O3 and all four rows"): the tastes, a different show every half hour. Last of all, so no
  // channel's id or place moves; it joins the lineup with the next week's plan.
  make('one-night', 'One Night Only', 'collection', series.filter((s) => !full(s)));
  return { lists, idx };
}
// The schedule plan (scripts/lib/tvgrid.js): per channel the pools of shows for each daypart, plus one shared library of typical
// minutes and episode runs. This is what data/tv.json carries.
function buildTv(shows, types, foreign, radio, moments) {
  const OFF = readJson(path.join(PROFILE.catalogDir, 'live-tv-off.json'), { shows: {} });
  const offSet = new Set(Object.keys(OFF.shows || {}));
  const offAll = new Set(Object.keys(OFF.shows || {}).filter((k) => OFF.shows[k] && OFF.shows[k].everywhere));
  const { lists, idx } = channelLists(shows, types, offSet, foreign, offAll, radio, moments);
  const lib = TVGRID.buildLib(shows);
  // The filler library for the gaps before each daypart (B, 20 Oct): B's originals (catalog/fillers.json, written by HQ) first,
  // then TV specials of 60 minutes or less. One list; a show that is both counts as an original.
  const ORIG = TVGRID.buildOriginals(shows, readJson(path.join(PROFILE.catalogDir, 'fillers.json'), { originals: {} }));
  const mine = new Set(ORIG.items.map((e) => e[0]));
  const spOff = foreign ? new Set([...offSet, ...foreign]) : offSet; // nor do shows not in English fill the gaps
  const sp = ORIG.items.concat(TVGRID.buildSpecials(shows, lib.infos, spOff).filter((e) => !mine.has(e[0])));
  const used = new Set(sp.map((e) => e[0]));
  const channels = lists.map((L) => {
    const recs = L.list.map((s) => { const i = idx.get(s.slug); used.add(i); return Object.assign({ i, sl: s.slug }, lib.infos[i]); });
    const c = TVGRID.planChannel({ id: L.id, name: L.name, kind: L.kind }, recs, lib.rt);
    if (L.adult) c.adult = true;
    if (L.when) c.when = L.when;
    if (L.kind === 'network') { const spn = sp.filter((e) => e[2] !== 0 && shows[e[0]].network === L.name).map((e) => e[0]); if (spn.length) c.spn = spn; }
    // A radio channel's breaks take no TV specials and no video originals (ns, tvgrid.js pickFill): its own short shows, then the cards.
    if (L.kind === 'radio') c.ns = 1;
    const fo = L.kind === 'radio' ? [] : ORIG.scope(c);
    if (fo.length) c.fo = fo;
    return c;
  });
  // sl: every show the plan uses, by name, so a page whose show list comes from another build still finds the right shows
  // (tvgrid's adopt; B, 21 Oct 2026: a removed show must never break the TV).
  const sl = shows.map((s, i) => (used.has(i) ? s.slug : 0));
  return Object.assign({ v: 2 }, TVGRID.trimLib(lib, used), { sl, sp, channels });
}

// Which TV movies and specials the site shows. A movie ships only when the matcher is sure of it (state LIVE) or when a person
// looked at it and approved it: catalog/overrides.json, key "movie-<tmdbId>", "approved": true (R-007: by hand, no AI).
// A REVIEW movie is the matcher's guess and often another work under the film's title, so it stays hidden until a person says yes.
// A movie with no playable file never ships, approved or not. The hard excludes (C-SPAN, hearings, news; R-005) are the last
// gate and beat an approval. TV show episodes do not use this: a REVIEW episode still ships, unless it is a sequence guess (epNoGuess).
let hardExcludeFn; // loaded on the first movie, so the small copies of the build the tests make (they hold no movies) need not carry hardexclude.js
const movieApproved = (m, OV) => { const o = OV && OV['movie-' + m.tmdbId]; return !!o && o.approved === true; };
function movieShips(m, OV) {
  if (!m || !m.file || !m.file.playable || m.state === 'MISSING') return false;
  hardExcludeFn = hardExcludeFn || require('./hardexclude').hardExclude;
  if (hardExcludeFn({ title: m.file.itemTitle, stem: m.file.stem, item: m.file.item, collection: m.file.collection }, m.title)) return false;
  return m.state === 'LIVE' || movieApproved(m, OV);
}

// THE COLOR CODE (B, 25 Oct 2026: shows, channels and guide blocks color coded, easy to understand). catalog/colors.json names the
// groups and their colors. A show takes its shelf's group; a show on a mixed shelf (British and Beyond, World TV and the like) takes
// the first group in genreOrder whose genres it has; a TV movie or special is movies; anything behind the 18+ door is late; else other.
const COLORS_FALLBACK = { groups: [], genreOrder: [], other: { key: 'other', name: 'Other', color: '#8a8fa3' } };
function colorOf(s, C) {
  if (!s) return C.other.key;
  const late = C.groups.find((g) => g.adult);
  if (late && (s.adult || s.type === 'Late Night' || (s.tags || []).includes('Late Night'))) return late.key;
  const byType = C.groups.find((g) => g.types.includes(s.type));
  if (byType) return byType.key;
  const gs = s.genres || [];
  for (const k of C.genreOrder) { const g = C.groups.find((x) => x.key === k); if (g && g.genres.some((x) => gs.includes(x))) return g.key; }
  return C.other.key;
}

// Sequence guesses (B, 25 Oct 2026: "a wrong episode is worse than a missing one"). scripts/match.js places the Nth unnamed file of a
// disc rip as episode N ("sequence guess: file 3 of 38 in ..."), and most of the ones that can be checked are wrong (79% of those whose
// file name carries its own number disagree). Such an episode does not ship, on show pages or Live TV. When a file that matched by
// title or number waits among its alternates, that file plays instead, as REVIEW (it lost to the guess, so it was never sure).
// A guess B accepted in HQ ("accepted in HQ | sequence guess", conf 1) is no longer a guess and ships. Returns the episode as it ships, or null.
const SEQ_GUESS = /^sequence guess/;
const isGuess = (f) => !!f && SEQ_GUESS.test(f.why || '');
function epNoGuess(e) {
  if (!e || !isGuess(e.file)) return e;
  const alts = (e.alternates || []).filter((a) => a && !isGuess(a));
  const alt = alts.find((a) => a.playable && !a.langRisk);
  return alt ? { ...e, state: 'REVIEW', file: alt, alternates: alts.filter((a) => a !== alt) } : null;
}

function assemble() {
  const LIST = readJson(PROFILE.listFile, { types: [], shows: [] });
  const ART = readJson(path.join(PROFILE.catalogDir, 'art.json'), {});
  const GRAPH = readJson(path.join(PROFILE.catalogDir, 'graph.json'), { people: {}, showLinks: {} });
  const SHOWS_DIR = path.join(PROFILE.catalogDir, 'shows');
  const PEOPLE_DIR = path.join(PROFILE.catalogDir, 'people');
  const BIO_DIR = path.join(PROFILE.catalogDir, 'people-bios');
  const MOV_DIR = path.join(PROFILE.catalogDir, 'movies');
  const TVM = readJson(path.join(PROFILE.catalogDir, 'tvmovies-list.json'), { items: [] });
  const OV = readJson(path.join(PROFILE.catalogDir, 'overrides.json'), {}); // B's edits layer (HQ writes it): hidden shows stay off the site
  const TVM_BY_ID = Object.fromEntries(TVM.items.map((m) => [m.tmdbId, m]));
  const byName = Object.fromEntries(LIST.shows.map((s) => [s.name, s]));

  const shows = (fs.existsSync(SHOWS_DIR) ? fs.readdirSync(SHOWS_DIR) : []).filter((f) => f.endsWith('.json'))
    .map((f) => readJson(path.join(SHOWS_DIR, f), null)).filter((s) => s && s.seasons && !(OV[s.slug] && OV[s.slug].hidden))
    .map((s) => {
      const a = ART[s.slug] || {};
      const entry = byName[s.show] || {};
      const p = readJson(path.join(PEOPLE_DIR, s.slug + '.json'), null);
      return {
        show: s.show, slug: s.slug, type: s.type, network: s.network, year: (s.tvmaze.premiered || a.year || '').slice(0, 4), runtime: s.tvmaze.runtime, tags: entry.tags || [],
        poster: a.poster || null, backdrop: a.backdrop || null, overview: a.overview || '', genres: a.genres || [], rating: a.rating || null, votes: a.votes || 0, total: (s.coverage && s.coverage.total) || 0, runs: a.seasons || 0, country: a.country || null, matchedAt: s.matchedAt, addedAt: s.addedAt,
        seasons: s.seasons.map((se) => ({ season: se.season, episodes: se.episodes.map(epNoGuess).filter((e) => e && e.file && e.file.playable && !e.file.langRisk).map((e) => epOut(e)) })).filter((se) => se.episodes.length),
        vault: s.seasons.flatMap((se) => se.episodes.map(epNoGuess).filter((e) => e && e.file && !e.file.playable && !e.file.langRisk).map((e) => ({ season: se.season, n: e.number, name: e.name, url: e.file.url, min: Math.round(e.file.seconds / 60), risk: (e.file.codecRisk || 'format').replace(/^(video|audio|container) /, '').replace(/[()]/g, '') }))),
        cast: p ? p.cast.slice(0, 14).map((c) => ({ id: c.id, name: c.name, photo: c.photo, as: c.character, eps: c.episodes })) : [],
        crew: p ? p.crew.slice(0, 6).map((c) => ({ id: c.id, name: c.name, photo: c.photo, as: c.jobs.join(', ') })) : [],
        credits: p && p.episodes ? p.episodes : {},
      };
    })
    .filter((s) => s.seasons.length)
    .map((s) => ({ ...s, eps: s.seasons.reduce((n, se) => n + se.episodes.length, 0) }))
    .sort((a, b) => b.eps - a.eps);

  // TV movies and specials: one-episode shows in their own rows; Hallmark and faith studios tag themselves.
  for (const f of (fs.existsSync(MOV_DIR) ? fs.readdirSync(MOV_DIR) : [])) {
    if (!f.endsWith('.json')) continue;
    const m = readJson(path.join(MOV_DIR, f), null);
    if (!movieShips(m, OV)) continue;
    const ref = TVM_BY_ID[m.tmdbId] || {};
    const companies = (ref.companies || []).join(' ');
    const tags = [];
    if (/hallmark/i.test(companies)) tags.push('Family & Hallmark');
    if (/pure ?flix|affirm|kingdom story|crossflix|trinity broadcasting|tbn/i.test(companies)) tags.push('Christian');
    shows.push({
      show: m.title, slug: 'movie-' + m.tmdbId, type: m.kind === 'special' ? 'Specials' : 'TV Movies', network: (ref.companies || [])[0] || (m.kind === 'special' ? 'Special' : 'TV Movie'), tags,
      year: m.year, runtime: m.runtime, poster: m.poster, backdrop: m.backdrop, overview: m.overview, genres: [], rating: m.rating, votes: m.votes || 0, country: null, matchedAt: m.huntedAt,
      seasons: [{ season: 1, episodes: [withSec({ n: 1, name: m.title + (m.year ? ' (' + m.year + ')' : ''), state: m.state, url: m.file.url, min: Math.round(m.file.seconds / 60), item: m.file.item }, m.file.seconds)] }],
      eps: 1, cast: [], crew: [], credits: {}, adult: !!ref.adult,
    });
  }

  // Old-time radio (PLAN-ia-treatments T5; Bryan, 24 Nov 2026: "Go"): the shows of the radio channels that are on, from
  // catalog/radio (written by scripts/radio-import.js). voidtv.net only. They play on Live TV's radio channels and nowhere else.
  const RAD = PROFILE.name === 'voidtv' ? RADIO.readRadio(path.join(PROFILE.catalogDir, 'radio')) : { channels: [], shows: [] };
  for (const s of RAD.shows) shows.push(s);

  // Graph trimmed to the shows that play here.
  const onPage = new Set(shows.map((s) => s.slug));
  const people = {};
  for (const [id, p] of Object.entries(GRAPH.people || {})) {
    const here = Object.fromEntries(Object.entries(p.shows).filter(([sl]) => onPage.has(sl)));
    if (Object.keys(here).length) people[id] = { name: p.name, photo: p.photo, shows: here };
  }
  const links = {};
  for (const [a, l] of Object.entries(GRAPH.showLinks || {})) {
    if (!onPage.has(a)) continue;
    for (const [b, ids] of Object.entries(l)) if (onPage.has(b)) (links[a] = links[a] || {})[b] = ids;
  }
  // Bios ride along only for people who connect shows here (the person pages).
  const bios = {};
  for (const id of Object.keys(people)) { const b = readJson(path.join(BIO_DIR, id + '.json'), null); if (b) bios[id] = b; }
  const types = [...LIST.types, 'TV Movies', 'Specials'];
  // HOME ORDER (B 2026-10-14: "more aligned with the popular and eras we originally spoke of; I don't
  // want game shows and talk variety to show before the absurd or animation or sitcoms"). Rows and
  // collections interleave in one list: the eras and the popular shelves first, documentary and the
  // door-adjacent shelves last. Anything not named here (a new collection) follows, biggest first.
  const HOME_ORDER = [
    ['type', '90s Sitcoms'], ['type', '2000s and Later Sitcoms'], ['type', 'Animated'], ['type', 'Adult Swim'],
    ['tag', 'Awkward & Absurd'], ['type', 'Drama'], ['type', 'Sci-Fi, Fantasy and Horror'], ['type', 'Streaming Era'],
    ['type', 'British and Beyond'], ['type', 'TV Movies'], ['type', 'Sketch and Comedy'], ['type', 'Internet Comedy'],
    ['tag', 'Historical & Period'], ['type', 'MTV'], ['type', 'Anime'], ['tag', 'Black Programming'],
    ['tag', 'Family & Hallmark'], ['tag', 'Christian'], ['type', 'Documentary & Geographic'], ['tag', 'Nature & Science'],
    ['tag', 'History'], ['tag', 'Travel & Adventure'], ['tag', 'History Channel Classic'], ['tag', 'Early Discovery'], ['tag', 'Early TLC'],
    ['type', 'World TV'], ['type', 'Specials'], ['type', 'Reality & Talk'], ['tag', 'Variety & Talk'], ['tag', 'Game Shows'],
    ['type', 'Classic TV'], ['tag', 'Late Night Classics'], ['type', 'Late Night'],
  ];
  // HQ can rewrite the order into catalog/home-order.json; the list above is the fallback.
  const fileOrder = readJson(path.join(PROFILE.catalogDir, 'home-order.json'), null);
  const known = new Set([...types.map((t) => 'type:' + t), ...shows.flatMap((s) => (s.tags || []).map((t) => 'tag:' + t))]);
  const cleanOrder = Array.isArray(fileOrder) ? fileOrder.filter((e) => Array.isArray(e) && (e[0] === 'type' || e[0] === 'tag') && typeof e[1] === 'string' && known.has(e[0] + ':' + e[1])) : [];
  const homeOrder = cleanOrder.length ? cleanOrder : HOME_ORDER;
  // B, 21 Oct 2026: a show or TV movie B marks 18+ in his edits layer (catalog/overrides.json, adult: true; HQ keeps the field) goes
  // behind the door with the Late Night shows: gated On Demand, in the index as adult, off every open channel, never a filler.
  for (const s of shows) if (OV[s.slug] && OV[s.slug].adult) s.adult = true;
  const COLORS = readJson(path.join(PROFILE.catalogDir, 'colors.json'), COLORS_FALLBACK);
  for (const s of shows) s.cg = colorOf(s, COLORS);
  const colors = COLORS.groups.concat([COLORS.other]).map((g) => ({ k: g.key, n: g.name, c: g.color, a: g.adult ? 1 : undefined }));
  // The spots in Live TV's breaks (B, 25 Oct 2026): their words, edited by hand in catalog/spots.json. No file: no spots, the cards as before.
  const SP = readJson(path.join(PROFILE.catalogDir, 'spots.json'), null);
  const spots = SP ? { donate: SP.donate || null, tips: SP.tips || [], know: SP.know || [], trivia: SP.trivia || [] } : null;
  // Live TV, one lineup a week (B, 25 Oct 2026): this week's plan from catalog/tv-lineup.json once stored, next week's from today's
  // catalog until its Monday begins (scripts/lib/tvweek.js). tvLineup carries what the publish writes back and the doctor shows.
  const TW = require('./tvweek');
  const lang = Object.fromEntries(LIST.shows.map((s) => [s.name, s.language]));
  const foreign = new Set(shows.filter((s) => lang[s.show] && lang[s.show] !== 'en').map((s) => s.slug));
  // Moments with a live rule get their own channel (only on voidtv.net; read lazily so a copy of scripts/ without assets/ still loads).
  let momentChans = [];
  if (PROFILE.name === 'voidtv' && fs.existsSync(path.join(__dirname, '..', '..', 'assets', 'brand', 'moments', 'moments.js'))) {
    const MP = require('./moments-pub');
    const ME_ = require(MP.ENGINE);
    momentChans = MP.publicMoments(path.join(PROFILE.catalogDir, 'moments.json'), +process.env.VOID_TV_NOW || Date.now()).moments
      .filter((m) => m.areas && m.areas.live).map((m) => ({ id: m.id, name: m.areas.live.title || m.name, rule: m.areas.live, start: m.start, end: m.end, pick: ME_.pick }));
  }
  const tvLineup = TW.lineup(buildTv(shows, types, foreign, RAD.channels, momentChans),TW.read(path.join(PROFILE.catalogDir, 'tv-lineup.json')), +process.env.VOID_TV_NOW || Date.now()); // VOID_TV_NOW: tests pin the clock
  const tv = tvLineup.tv;
  if (PROFILE.name === 'voidtv') {
    const OFF = readJson(path.join(PROFILE.catalogDir, 'live-tv-off.json'), { shows: {} }), DEAD = readJson(path.join(PROFILE.catalogDir, 'dead-files.json'), {}) || {};
    tv.pk = pickPool(shows, foreign, new Set(Object.keys(OFF.shows || {})), new Set(Object.values(DEAD).map((d) => d && d.slug).filter(Boolean)));
  }
  // Trivia Night (trivia/, plan PLAN-voidtv-trivia; B, 20 Nov 2026: "Yes, a Trivia row"): a home row when the question bank is
  // built, on voidtv.net only (never on the kids site). It carries only the question counts per topic, for the cards.
  const trivia = PROFILE.name === 'voidtv' ? triviaCounts() : null;
  return { shows, people, links, types, bios, channels: tv.channels, tv, tvLineup, homeOrder, colors, spots, trivia };
}

// The trivia bank's counts: { tv: { family, all }, movies: {...}, games: {...} }, or null when there is no bank.
function triviaCounts() {
  const idx = readJson(path.join(__dirname, '..', '..', 'trivia', 'bank', 'index.json'), null);
  if (!idx || !Array.isArray(idx.files) || !idx.files.length) return null;
  const out = {};
  for (const f of idx.files) { const c = out[f.category] || (out[f.category] = { family: 0, all: 0 }); c.family += f.family || 0; c.all += f.count || 0; }
  return out;
}

// The index entry: everything the browse page needs; seasons and cast load per show in split mode.
const indexEntry = (s) => ({ show: s.show, slug: s.slug, type: s.type, radio: s.radio ? 1 : undefined, rc: (s.radio && s.radio.credit) || undefined, people: (s.cast || []).slice(0, 8).map((c) => c.name).join(', ') || undefined, adult: (s.type === 'Late Night' || (s.tags || []).includes('Late Night') || s.adult) ? 1 : undefined, network: s.network, year: s.year, runtime: s.runtime, tags: s.tags, poster: s.poster, backdrop: s.backdrop, overview: s.overview && s.overview.length > 380 ? s.overview.slice(0, 380).replace(/\s+\S*$/, '') + '…' : s.overview, genres: s.genres, rating: s.rating, votes: s.votes || undefined, total: s.total || undefined, runs: s.runs || undefined, matchedAt: s.matchedAt && s.matchedAt.slice(0, 10), added: ((s.addedAt || s.matchedAt) || '').slice(0, 10) || undefined, eps: s.eps, seasonCount: s.seasons.length, cg: s.cg });
const showFile = (s, data) => {
  const links = (data && data.links && data.links[s.slug]) || {};
  const ids = new Set([...s.cast, ...s.crew].map((c) => c.id));
  for (const arr of Object.values(links)) for (const id of arr) ids.add(id);
  const people = {};
  if (data && data.people) for (const id of ids) if (data.people[id]) people[id] = data.people[id];
  return { slug: s.slug, seasons: s.seasons, vault: s.vault && s.vault.length ? s.vault : undefined, cast: s.cast, crew: s.crew, credits: s.credits || {}, links, people };
};

// ---- page --------------------------------------------------------------------------------
const CSS = `
:root{--bg:#07080c;--panel:#0f1118;--panel2:#161926;--line:#1d2130;--fg:#e8e8ee;--dim:#8a8fa3;--acc:#5fd4ff;--gold:#f2a93b;--rev:#f3c969;--brand-pink:#ff4fc8;--brand-blue:#5fe3ff}
@font-face{font-family:'Unbounded';font-style:normal;font-weight:200 900;font-display:swap;src:url(/assets/brand/fonts/unbounded-latin.woff2) format('woff2');unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:'Unbounded';font-style:normal;font-weight:200 900;font-display:swap;src:url(/assets/brand/fonts/unbounded-latin-ext.woff2) format('woff2');unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}
*{box-sizing:border-box}html,body{overflow-x:clip;max-width:100%}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.4 system-ui,Segoe UI,Roboto,sans-serif}
a{color:inherit;text-decoration:none}button,select,input{font:inherit}
header{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:16px;padding:10px 20px;background:rgba(7,8,12,.92);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
header .logo{font-size:22px;font-weight:700;letter-spacing:.04em;cursor:pointer;display:flex;align-items:center;color:inherit;text-decoration:none}header .logo img.mark{width:34px;height:34px;display:block;margin-right:9px;border-radius:50%}header .logo .name{font-size:19px;font-family:Unbounded,system-ui,sans-serif;font-weight:700;letter-spacing:0;white-space:nowrap}header .logo .name .v{color:var(--brand-pink)}header .logo .name .n{color:var(--brand-blue)}
header input{flex:1 1 120px;min-width:0;width:0;max-width:420px;background:var(--panel);border:1px solid var(--line);color:var(--fg);padding:8px 12px;border-radius:8px;outline:none}
header input:focus{border-color:var(--acc)}
header .sharebtn{margin-left:auto;display:inline-flex;align-items:center;gap:5px;color:#5fe3ff;background:transparent;border:1.5px solid #5fe3ff;font:inherit;font-size:14px;font-weight:600;border-radius:999px;padding:7px 14px;white-space:nowrap;cursor:pointer}.sharebtn:hover,.sharebtn:focus-visible{background:rgba(95,227,255,.12);outline:none}.sharebtn+.donate{margin-left:8px}
.donate{margin-left:auto;color:#07080c;background:var(--gold);font-size:14px;font-weight:600;border-radius:999px;padding:8px 16px;white-space:nowrap}header .donate:hover{filter:brightness(1.12)}
.support{display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px;margin:12px 20px 0;padding:12px 16px;border:1px solid var(--line);border-left:4px solid var(--acc);border-radius:10px;background:var(--panel);font-size:14px}
.support b{color:var(--acc)}.support .sp{flex:1;min-width:240px}.support .acts{display:flex;gap:8px;flex-wrap:wrap}.support a.btn{border:1px solid var(--acc);color:var(--acc);font-weight:600}.support a.btn:last-child{background:var(--gold);border-color:var(--gold);color:#07080c}
footer a{color:var(--acc)}
@media(max-width:760px){header .logo .name{font-size:15px}header .mine-link .long{display:none}}
/* Between a phone and a full window the buttons alone fill one line, so the search box takes its own line under them (H22). */
@media(min-width:601px) and (max-width:1100px){header{flex-wrap:wrap;gap:8px}header input{order:9;flex:1 0 100%;max-width:none}header .sharebtn+.donate{margin-left:0}}
@media(min-width:601px) and (max-width:900px){header .donate .long,header .inst .long{display:none}}@media(min-width:601px) and (max-width:820px){header .mine-link .long{display:none}}
@media(max-width:600px){header{gap:10px;column-gap:6px;row-gap:8px;padding:8px 12px;flex-wrap:wrap}header input{order:9;flex:1 0 100%;max-width:none;padding:7px 12px}header .logo{font-size:19px}header .logo img.mark{width:24px;height:24px;margin-right:6px}header .logo .name{font-size:14px}header .donate{padding:7px 11px;font-size:13px}.sharebtn{padding:6px 10px;font-size:13px}header .donate .long{display:none}header .inst{display:none}header .mine-link{padding:6px 8px;font-size:13px}header .mine-link .long{display:none}}
header .mine-link{cursor:pointer;color:var(--fg);font-size:14px;padding:7px 12px;border:1px solid var(--line);border-radius:999px;white-space:nowrap}header .mine-link:hover{border-color:var(--acc);color:var(--acc)}
.btn.on{border-color:var(--acc);color:var(--acc)}.mine{display:contents}.acts.mine-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.acts.mine{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.me{padding:0 20px 20px}.me h1{margin:10px 0 4px;font-size:26px}.me .g{color:var(--dim)}.me>.acts{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0 10px}.me h2 small{color:var(--dim);font-weight:400;font-size:13px;margin-left:8px}
.inep{margin-top:6px}.inep .by{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--dim);margin-bottom:6px}.inep .by span{color:var(--fg);cursor:pointer;border-bottom:1px dotted var(--line)}.inep .by span:hover{color:var(--acc);border-color:var(--acc)}
.deg input{width:100%;max-width:420px;background:var(--panel);border:1px solid var(--line);color:var(--fg);padding:8px 12px;border-radius:8px;outline:none}.deg input:focus{border-color:var(--acc)}.deg .sug{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.deg .g{color:var(--dim);font-size:13px}
.path{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:10px;font-size:14px}.path .s{background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:6px 10px;cursor:pointer}.path .s:hover{border-color:var(--acc)}.path .v{color:var(--acc);font-size:12px;cursor:pointer}.path .v:hover{text-decoration:underline}
.person .more{color:var(--acc);cursor:pointer;font-size:12px;margin-left:8px;font-weight:400}.person .bio{font-size:13px;line-height:1.45;margin-top:6px;color:var(--fg)}
.ppage{padding:0 20px 20px}.ppage .head{display:flex;gap:18px;align-items:flex-start;margin:6px 0 14px}.ppage .head img{width:120px;height:120px;border-radius:50%;object-fit:cover;flex:none}.ppage .head b{font-size:22px;font-family:Unbounded,system-ui,sans-serif;font-weight:700}.ppage .bio{max-width:760px;line-height:1.5;margin-top:8px}.ppage .g{color:var(--dim);font-size:13px}.pcard small.role{display:block;color:var(--acc);font-size:12px;padding:4px 2px 0}
.tv{padding:0 20px 20px}.tv .screen{position:relative;background:#000;border-radius:10px;overflow:hidden}.tv video{width:100%;aspect-ratio:16/9;max-height:70vh;display:block;background:#000}
.tv .on{position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);width:170px;height:54px;background:var(--acc);color:#07080c;border:0;border-radius:999px;font:inherit;font-weight:600;font-size:16px;cursor:pointer}
.osd{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;padding:10px 12px;background:var(--panel);font-size:14px;min-height:44px}.osd b{color:var(--acc)}.osd .g{color:var(--dim)}.osd .acts{margin-left:auto;display:flex;gap:6px}
/* Live TV holding cards (tvCards): the break between shows. Slow fades and slides only, no flashing; sizes follow the player (cqi), with vw for older browsers. */
.tvc{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:5%;overflow:hidden;text-align:center;color:var(--fg);background:radial-gradient(ellipse at 50% 38%,#151b2c 0%,var(--bg) 72%)}.tvc-card{max-width:860px;animation:tvcIn .9s ease-out both}.tvc-line{font-size:clamp(18px,3vw,44px);font-size:clamp(18px,4.6cqi,48px);font-weight:800;line-height:1.15;letter-spacing:-.01em}.tvc-long .tvc-line{font-size:clamp(15px,2vw,30px);font-size:clamp(15px,3cqi,32px);font-weight:700}.tvc-next{margin-top:16px;display:flex;flex-wrap:wrap;justify-content:center;gap:0 .4em;font-size:clamp(14px,1.5vw,22px);font-size:clamp(14px,2.4cqi,24px);color:var(--dim)}.tvc-next b{color:var(--gold)}.tvc-cd{margin-top:6px;font-size:clamp(13px,1.2vw,18px);font-size:clamp(13px,1.8cqi,20px);color:var(--dim)}.tvc-cd b{color:var(--fg);font-variant-numeric:tabular-nums}.tvc-now{margin-top:18px;background:rgba(7,8,12,.6)}.tvc-bar .tvc-card{text-align:left;border-left:6px solid var(--gold);padding-left:24px;animation-name:tvcSlide}.tvc-bar .tvc-next{justify-content:flex-start}.tvc-split{background:linear-gradient(115deg,var(--panel) 0 50%,#101a30 50% 100%)}.tvc-split .tvc-line{color:var(--brand-blue)}.tvc-glow .tvc-line{color:#fff;text-shadow:0 0 22px rgba(255,79,200,.55),0 0 46px rgba(95,227,255,.35);animation:tvcBreathe 6s ease-in-out infinite}@keyframes tvcIn{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}@keyframes tvcSlide{from{opacity:0;transform:translateX(-36px)}to{opacity:1;transform:none}}@keyframes tvcBreathe{0%,100%{opacity:.86}50%{opacity:1}}@media (prefers-reduced-motion:reduce){.tvc-card,.tvc-glow .tvc-line{animation:none}}
.tvc-spot{background:radial-gradient(ellipse at 50% 40%,#1a0f2a 0,#07080c 75%)}
.tvc-spot .tvc-card{animation:tvcIn .9s ease-out both}
.tvc-wm{font-family:Unbounded,system-ui,sans-serif;font-weight:800;font-size:clamp(22px,4cqi,46px);margin-bottom:10px;paint-order:stroke fill;-webkit-text-stroke:.06em #07080c}.tvc-wm .v{color:var(--brand-pink)}.tvc-wm .n{color:var(--brand-blue)}
.tvc-donate .tvc-line{color:#fff}.tvc-credit{margin-top:8px;color:var(--dim);font-size:clamp(13px,1.9cqi,20px)}
.tvc .tvc-give{display:inline-flex;align-items:center;margin-top:16px;font-size:18px;padding:11px 30px;font-weight:700}
.tvc-kick{display:inline-block;margin-bottom:12px;padding:3px 12px;border-radius:999px;background:rgba(95,227,255,.14);color:var(--brand-blue);font-size:clamp(12px,1.8cqi,18px);font-weight:700;letter-spacing:.06em;text-transform:uppercase}
.tvc-fact .tvc-line{font-size:clamp(17px,3.6cqi,38px)}
.tvc-trivia .tvc-line{font-size:clamp(16px,3.2cqi,34px)}.tvc-trivia .tvc-kick{background:rgba(255,79,200,.16);color:var(--brand-pink)}
.tvc-ch{list-style:none;margin:12px auto 0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:8px;max-width:780px;text-align:left}
.tvc-ch li{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);border-radius:10px;padding:7px 12px;font-size:clamp(12px,2.1cqi,22px);font-weight:600;line-height:1.25}
.tvc-ch b{color:var(--brand-blue);margin-right:8px}.tvc-ch li.ok{border-color:#5fd47a;background:rgba(95,212,122,.2)}.tvc-ch li.no{color:var(--dim)}
.tvc-src{margin-top:8px;color:var(--dim);font-size:clamp(11px,1.6cqi,16px)}.tvc-qn{margin:8px 0 4px;color:var(--brand-pink);font-size:clamp(12px,1.9cqi,19px);font-weight:700}
.tvc-vid{width:100%;max-width:none}.tvc-vid video{width:100%;max-height:72%;aspect-ratio:16/9;object-fit:contain;display:block;margin:0 auto;border-radius:8px;background:#000}
.guide{margin-top:12px;border:1px solid var(--line);border-radius:10px;overflow:hidden}.ch{display:grid;grid-template-columns:minmax(150px,1fr) 2fr;gap:10px;padding:9px 12px;border-bottom:1px solid var(--line);cursor:pointer;font-size:14px}.ch:last-child{border-bottom:0}.ch:hover,.ch.on{background:var(--panel2)}.ch.on .cn{color:var(--acc)}.ch small{display:block;color:var(--dim);font-size:11px}
@media(max-width:600px){.ch{grid-template-columns:1fr;gap:2px}.osd .acts{margin-left:0;width:100%}}
.gd{--ppm:5;outline:none}.gd:focus{box-shadow:inset 0 0 0 2px var(--acc)}
.gd-tools{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-bottom:1px solid var(--line);background:var(--panel)}.gd-r{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.gd-tools input{flex:1 1 220px;min-width:0;max-width:360px;background:var(--bg);border:1px solid var(--line);color:var(--fg);padding:8px 12px;border-radius:8px;outline:none}.gd-tools input:focus{border-color:var(--acc)}
.gd-b{background:var(--panel2);border:1px solid var(--line);color:var(--fg);border-radius:999px;padding:6px 12px;font-size:13px;cursor:pointer;white-space:nowrap}.gd-b:hover,.gd-b.sel{border-color:var(--acc);color:var(--acc)}.gd-b.sel{background:#13263a}
.gd-card{padding:12px 14px;border-bottom:1px solid var(--line);background:var(--panel2)}.gd-card[hidden]{display:none}.gc-h{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center}.gc-h b{font-size:17px}.gc-h .gd-b{margin-left:auto}.gc-t{margin-top:4px;color:var(--dim);font-size:14px}.gc-o{margin:8px 0;font-size:14px;line-height:1.45;max-width:760px}.gd-card .acts{display:flex;gap:8px;flex-wrap:wrap}
.gd-scroll{position:relative;overflow:auto;background:var(--bg);color-scheme:dark}
.gd-head{position:sticky;top:0;z-index:4;display:flex;background:var(--panel);border-bottom:1px solid var(--line)}
.gd-corner{position:sticky;left:0;z-index:5;flex:none;width:var(--chw);height:var(--head);padding:6px 10px;background:var(--panel);border-right:1px solid var(--line);box-sizing:border-box;font-size:13px}.gd-corner small{display:block;color:var(--dim);font-size:11px}
.gd-ruler{position:relative;flex:none;height:var(--head)}
.gd-tk{position:absolute;top:0;bottom:0;padding:6px 6px;border-left:1px solid var(--line);color:var(--dim);font-size:12px;white-space:nowrap}.gd-tk.hr{color:var(--fg);font-weight:600}.gd-tk.mid{color:var(--gold);border-left-color:var(--gold)}
.gd-main{display:flex}
.gd-chans{position:sticky;left:0;z-index:3;flex:none;width:var(--chw);background:var(--panel);border-right:1px solid var(--line)}
.gd-cc{position:absolute;left:0;right:0;height:var(--row);padding:7px 10px;border-bottom:1px solid var(--line);box-sizing:border-box;overflow:hidden;cursor:pointer;background:var(--panel)}.gd-cc b{display:block;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.gd-cc small{display:block;color:var(--dim);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.gd-cc:hover{background:var(--panel2)}.gd-cc.cur{background:var(--panel2);box-shadow:inset 4px 0 0 var(--acc)}.gd-cc.cur b{color:var(--acc)}
.gd-rows{position:relative;flex:none;background-image:linear-gradient(90deg,var(--line) 1px,transparent 1px);background-size:calc(var(--ppm) * 30px) 100%}
.gd-row{position:absolute;left:0;right:0;border-bottom:1px solid var(--line)}
.gb{position:absolute;top:3px;bottom:4px;padding:5px 8px;overflow:hidden;background:var(--panel2);border:1px solid #2a3150;border-radius:6px;box-sizing:border-box;cursor:pointer}
.gb{box-shadow:inset 4px 0 0 var(--c,transparent);background:color-mix(in srgb,var(--c,#161926) 14%,var(--panel2))}
/* A block that began left of the view keeps its name in view: --l is the block's own left edge, --sx how far the guide is scrolled, so its text starts beside the channel column, not under it. */
.gb{padding-left:max(8px,calc(var(--sx,0px) - var(--l,0px) + 8px))}
.gb.gdim,.gd-lr.gdim{opacity:.15}
.gd-lr{box-shadow:inset 4px 0 0 var(--c,transparent)}
.cgd{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px;vertical-align:1px;flex:none}
.card .t{box-shadow:inset 0 3px 0 var(--c,transparent)}.gb b{display:block;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.gb small{display:block;color:var(--dim);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.gb:hover{border-color:var(--acc)}.gb.gpast{opacity:.45}.gb.gnow{border-color:var(--acc);background:#13263a}.gb.ghit{border-color:var(--gold);background:#2a2412}.gd:focus .gb.gfoc{outline:3px solid #fff;outline-offset:-3px;z-index:2}
/* A show's name may take two lines in its box, so a half hour holds most names whole (H24). */
.gb{padding-top:2px;padding-bottom:2px}.gb b{white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;font-size:13px;line-height:15px;overflow-wrap:anywhere}.gb small{line-height:13px}@media(min-width:1900px){.gb b{font-size:22px;line-height:25px}.gb small{line-height:18px}}
.gd-now{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:#ff4d4d;z-index:2;pointer-events:none}
.gd-note{margin:0;padding:8px 12px;font-size:12px}.gd-empty{padding:18px;color:var(--dim)}
.gd-lh{display:flex;gap:8px;padding:10px 12px}.gd-lh select{flex:1;min-width:0;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-radius:8px;padding:8px}
.gd-lr{display:grid;grid-template-columns:78px 1fr;gap:8px;padding:10px 12px;border-top:1px solid var(--line);cursor:pointer}.gd-lr .gt{color:var(--dim);font-size:13px}.gd-lr b{display:block}.gd-lr small{color:var(--dim)}.gd-lr.gpast{opacity:.5}.gd-lr.gnow{background:#13263a}.gd-lr.ghit b{color:var(--gold)}
@media(min-width:1900px){.gd-b{font-size:20px;padding:10px 20px}.gd-tools input{font-size:20px;padding:12px 16px}.gb b,.gd-cc b{font-size:22px}.gb small,.gd-cc small{font-size:16px}.gd-tk{font-size:18px}.gd-corner{font-size:18px}.gd-corner small{font-size:14px}.gc-h b{font-size:26px}.gc-t,.gc-o{font-size:18px}.gd-note{font-size:15px}}
.hero-home{position:relative;margin:0 0 6px;height:min(62vh,560px);min-height:380px;overflow:hidden;background:#000}
.hero-home .slides{position:absolute;inset:0;background:#000}.hero-home .s{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;opacity:0;transition:opacity 1.6s ease;transform:scale(1.04)}.hero-home .s.on{opacity:.8;animation:kb 10s linear forwards}@keyframes kb{from{transform:scale(1.04)}to{transform:scale(1.1)}}
.hero-home .shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(7,8,12,.12) 0%,rgba(7,8,12,.22) 45%,rgba(7,8,12,.98) 100%),linear-gradient(90deg,rgba(7,8,12,.55) 0%,rgba(7,8,12,0) 60%)}
.hero-home .copy{position:absolute;left:76px;right:76px;bottom:22px;max-width:760px}
.hero-home .wm{width:min(380px,62vw);display:block;filter:drop-shadow(0 2px 14px rgba(0,0,0,.65))}
.hero-home .tag{margin:10px 0 0;color:var(--fg);font-size:17px;text-shadow:0 1px 8px rgba(0,0,0,.75)}
.hero-home .nowon{margin:10px 0 0;color:var(--dim);font-size:14px;min-height:20px}.hero-home .nowon b{color:var(--fg)}
.live{display:inline-block;background:var(--gold);color:#07080c;font-size:10px;font-weight:700;letter-spacing:.08em;padding:2px 6px;border-radius:4px;margin-right:6px;vertical-align:1px}
.hero-home .acts{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
.hero-home .copy{transition:opacity .35s ease}.hero-home .tag{font-size:13px;color:var(--dim);margin:0 0 8px;text-shadow:none}.hero-home .kicker{display:block;color:var(--gold);font-size:12px;letter-spacing:.12em;text-transform:uppercase;font-weight:600}
.hero-home h1{font-family:Unbounded,system-ui,sans-serif;font-weight:800;font-size:clamp(24px,3.6vw,48px);line-height:1.08;margin:4px 0 10px;text-shadow:0 2px 14px rgba(0,0,0,.75)}.hero-home .ov{max-width:640px;font-size:15px;line-height:1.45;color:var(--fg);text-shadow:0 1px 8px rgba(0,0,0,.85);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;margin:0}.hero-home .meta{color:var(--dim);font-size:13px;margin-top:8px}
.hero-home .harrow{position:absolute;top:50%;margin-top:-22px;width:44px;height:44px;border-radius:50%;border:1px solid rgba(255,255,255,.22);background:rgba(7,8,12,.55);color:#fff;font-size:26px;line-height:1;cursor:pointer;z-index:2}.hero-home .harrow:hover{border-color:var(--acc);color:var(--acc)}.hero-home .harrow.l{left:14px}.hero-home .harrow.r{right:14px}@media(hover:none){.hero-home .harrow{width:38px;height:38px;font-size:22px;opacity:.85}.hero-home .copy{left:16px;right:16px}}
.hero-home .hcount{position:absolute;right:18px;bottom:14px;color:var(--dim);font-size:12px}
.finder{margin:0 20px 6px;padding:4px 14px;border:1px solid var(--line);border-radius:10px;background:var(--panel)}.frow{display:flex;align-items:flex-start;gap:12px;padding:9px 0}.frow+.frow{border-top:1px solid var(--line)}.frow .lbl{flex:none;width:68px;color:var(--dim);font-size:11px;letter-spacing:.1em;text-transform:uppercase;padding-top:7px}.frow .pills{display:flex;flex-wrap:wrap;gap:6px}.frow .chip small{color:var(--dim);margin-left:5px;font-size:11px}.frow .chip:hover{border-color:var(--acc);color:var(--acc)}
@media(max-width:600px){.show{padding:0 12px 24px}.finder{margin:0 12px 6px}.frow{flex-direction:column;gap:6px}.frow .lbl{width:auto;padding-top:0}}
.btn.gold{background:var(--gold);border-color:var(--gold);color:#07080c;font-weight:600}.btn.ghost{background:rgba(7,8,12,.5);backdrop-filter:blur(6px)}
@media(max-width:600px){.hero-home{height:66vh;min-height:420px}.hero-home h1{font-size:26px}.hero-home .ov{-webkit-line-clamp:3;font-size:14px}.hero-home .copy{left:16px;right:16px;bottom:16px}.hero-home .tag{font-size:15px}}
.card{transition:transform .18s ease,outline-color .18s ease}.card:hover{transform:translateY(-3px)}.card:focus-visible{outline-color:var(--acc)}
.card .p.gen{flex-direction:column;gap:6px;background:linear-gradient(160deg,hsl(var(--h) 42% 24%),#0b0d14 72%);color:var(--fg);padding:12px}.card .p.gen b{font-size:44px;line-height:1;font-weight:700;letter-spacing:-.02em;opacity:.95;text-shadow:0 2px 10px rgba(0,0,0,.5)}.card .p.gen span{font-size:12px;line-height:1.25;max-height:3.75em;overflow:hidden}.card .p.gen small{color:var(--dim);font-size:11px}
.support{border:1px solid rgba(242,169,59,.5);border-left:5px solid var(--gold);background:linear-gradient(90deg,rgba(242,169,59,.14),rgba(12,14,20,.75) 55%);font-size:15px;line-height:1.5;color:var(--fg);padding:14px 18px;margin-top:12px;box-shadow:0 0 24px rgba(242,169,59,.12)}.support b{color:var(--gold);font-size:17px}.support .cross{width:46px;height:auto;flex:none;filter:drop-shadow(0 0 8px rgba(242,169,59,.5))}.support .acts .btn{font-size:15px;padding:10px 16px}
.tv video.idle{width:100%;aspect-ratio:16/9;max-height:70vh;object-fit:cover;display:block;background:#000}
.ch.on .cn::before{content:'';display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--gold);margin-right:8px;box-shadow:0 0 8px var(--gold)}
main{position:relative;z-index:1}
html{overscroll-behavior-x:none}body{position:relative}
.finder,.guide,.eps,.xray .person,.support,.me>.acts,.dd .panel{backdrop-filter:blur(2px)}
html.vp-playing .fg{display:none}html.vp-playing .field i{animation-play-state:paused}html.vp-playing header,html.vp-playing .btn.ghost,html.vp-playing .finder,html.vp-playing .guide,html.vp-playing .eps,html.vp-playing .xray .person,html.vp-playing .support,html.vp-playing .me>.acts,html.vp-playing .dd .panel,html.vp-playing #gate,html.vp-playing .tv .swirl::before,html.vp-playing .vp-big{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}
@keyframes grain{0%{transform:translate(0,0)}20%{transform:translate(-4%,-8%)}40%{transform:translate(-12%,4%)}60%{transform:translate(6%,-18%)}80%{transform:translate(-4%,18%)}100%{transform:translate(9%,0)}}
@keyframes spin{to{transform:rotate(360deg)}}
.blip{position:absolute;inset:0;pointer-events:none;z-index:40;background:url(/assets/brand/static.png) repeat;background-size:320px 320px;opacity:.55;mix-blend-mode:screen;animation:blipfade .16s steps(3) forwards}.blip::after{content:'';position:absolute;left:0;right:0;top:38%;height:9%;background:rgba(255,255,255,.22);box-shadow:0 0 30px rgba(95,212,255,.35);animation:band .16s linear forwards}
@keyframes blipfade{to{opacity:0}}@keyframes band{from{transform:translateY(-120%)}to{transform:translateY(380%)}}
.loading{position:relative;min-height:160px;color:var(--dim)}.loading::before{content:'';position:absolute;left:20px;top:0;width:min(420px,80%);height:120px;border-radius:8px;background:url(/assets/brand/static.png) repeat;background-size:320px 320px;opacity:.28;animation:grain .5s steps(5) infinite}.loading span{position:relative;display:block;padding-top:132px}
.card::after{content:'';position:absolute;inset:0;pointer-events:none;opacity:0;background:repeating-linear-gradient(180deg,rgba(255,255,255,0) 0 3px,rgba(95,212,255,.09) 3px 4px);transition:opacity .25s}.card:hover::after{opacity:1}
.hero-home{position:relative}.hero-home .shade::after{content:'';position:absolute;inset:0;background:repeating-linear-gradient(180deg,rgba(0,0,0,0) 0 3px,rgba(0,0,0,.16) 3px 4px);opacity:.5}
@media(prefers-reduced-motion:reduce){.loading::before{animation:none}.blip{display:none}}
:root{--glass:linear-gradient(180deg,#1a242b 0%,#121a1f 100%);--glass-gold:linear-gradient(180deg,#2e2316 0%,#221a11 100%);--edge:rgba(95,212,255,.55);--edge-gold:rgba(242,169,59,.8)}
.btn,.dd>button,.chip,.bar .clear,.sehead select{background:var(--glass);border:1px solid var(--edge);color:var(--fg);box-shadow:inset 0 1px 0 rgba(255,255,255,.04);transition:border-color .15s,box-shadow .15s,background .15s,color .15s,transform .1s}
.btn:hover,.dd>button:hover,.dd.open>button,.chip:hover,.bar .clear:hover{border-color:#7adcf5;color:var(--fg);box-shadow:0 0 12px rgba(95,212,255,.35),0 0 0 1px rgba(95,212,255,.18),inset 0 1px 0 rgba(255,255,255,.05)}
.btn:active{transform:translateY(1px)}.btn.on,.chip.on{background:var(--glass);border-color:#55d4ff;color:#9fe6ff;box-shadow:0 0 14px rgba(95,212,255,.45),inset 0 0 0 1px rgba(95,212,255,.35)}
.btn:disabled,.btn[aria-disabled=true]{border-color:#2a3137;color:var(--dim);box-shadow:none;cursor:default}
.btn:focus-visible,.dd>button:focus-visible,.chip:focus-visible,.harrow:focus-visible,.arrow:focus-visible{outline:2px solid var(--gold);outline-offset:2px}
.btn.gold{background:var(--glass-gold);border-color:var(--edge-gold);color:#ffd27a;font-weight:600;box-shadow:0 0 10px rgba(242,169,59,.25),inset 0 1px 0 rgba(255,255,255,.04)}
.btn.chbtn{background:#ff4fc8;border-color:#ff4fc8;color:#fff;font-weight:900;letter-spacing:.05em;min-height:44px;padding-left:18px;padding-right:18px;box-shadow:0 0 16px rgba(255,79,200,.6)}.btn.chbtn:hover{background:#ff6fd6;border-color:#ff6fd6} /* Live TV channel buttons under the picture: bright brand pink (Bryan, 25 Oct) */
.inst{display:inline-flex;align-items:center;gap:4px;margin-left:8px;padding:8px 14px;border-radius:999px;border:1px solid rgba(95,227,255,.55);background:transparent;color:#5fe3ff;font:inherit;font-size:14px;font-weight:600;cursor:pointer}.inst:hover{background:rgba(95,227,255,.12)}.inst[hidden]{display:none}.instbar{display:flex;align-items:center;gap:8px;margin:8px 12px 0;padding:8px 10px 8px 14px;border-radius:12px;border:1px solid rgba(95,227,255,.45);background:rgba(95,227,255,.08);color:#cfe9f3;font-size:13px}.instbar[hidden]{display:none}.instbar span{flex:1}.instbar b{color:#5fe3ff}.instbar .inst{margin-left:0}.instx{background:none;border:0;color:#8a8fa3;font-size:22px;line-height:1;padding:4px 6px;cursor:pointer}.btn.gold:hover{border-color:#ffc35c;box-shadow:0 0 16px rgba(242,169,59,.5),0 0 0 1px rgba(242,169,59,.25)}
.btn.ghost{background:rgba(7,8,12,.35);border-color:rgba(95,212,255,.45);backdrop-filter:blur(6px)}
.dd.set>button{background:var(--glass-gold);border-color:var(--edge-gold);color:#ffd27a;box-shadow:0 0 10px rgba(242,169,59,.25)}.dd.set>button i{color:#ffd27a}
.arrow,.hero-home .harrow,.card .more,.tv .on{background:var(--glass)!important;border:1px solid var(--edge)!important;color:var(--fg)!important;box-shadow:inset 0 1px 0 rgba(255,255,255,.05)}.arrow:hover,.hero-home .harrow:hover,.card .more:hover,.card.open .more{border-color:#7adcf5!important;color:#9fe6ff!important;box-shadow:0 0 14px rgba(95,212,255,.45)}
.tv .on{background:var(--glass-gold)!important;border-color:var(--edge-gold)!important;color:#ffd27a!important;box-shadow:0 0 18px rgba(242,169,59,.35)}.tv .on:hover{box-shadow:0 0 26px rgba(242,169,59,.6)}
header .donate{background:var(--gold);border:1px solid #ffc35c;color:#07080c;box-shadow:0 0 14px rgba(242,169,59,.45)}header .donate:hover{filter:none;box-shadow:0 0 22px rgba(242,169,59,.7)}
header .mine-link{background:var(--glass);border-color:var(--edge)}header .mine-link:hover{border-color:#7adcf5;box-shadow:0 0 12px rgba(95,212,255,.35)}
header input,.deg input{background:var(--glass);border:1px solid rgba(95,212,255,.35)}header input:focus,.deg input:focus{border-color:#7adcf5;box-shadow:0 0 12px rgba(95,212,255,.3)}
.dd .panel,.person,.detail,.support,.finder{border-color:rgba(95,212,255,.22)}.dd .opt.on{color:#9fe6ff}
.ico{display:inline-block;width:18px;height:18px;vertical-align:-4px;background:currentColor;-webkit-mask:var(--m) center/contain no-repeat;mask:var(--m) center/contain no-repeat;flex:none}.ico.sm{width:14px;height:14px;vertical-align:-2px}.ico.lg{width:24px;height:24px;vertical-align:-6px}
.ico.play{--m:url(/assets/brand/ui/icons/play.png)}.ico.pause{--m:url(/assets/brand/ui/icons/pause.png)}.ico.next{--m:url(/assets/brand/ui/icons/next.png)}.ico.prev{--m:url(/assets/brand/ui/icons/prev.png)}.ico.fullscreen{--m:url(/assets/brand/ui/icons/fullscreen.png)}.ico.search{--m:url(/assets/brand/ui/icons/search.png)}.ico.close{--m:url(/assets/brand/ui/icons/close.png)}.ico.chevron-left{--m:url(/assets/brand/ui/icons/chevron-left.png)}.ico.chevron-right{--m:url(/assets/brand/ui/icons/chevron-right.png)}.ico.chevron-down{--m:url(/assets/brand/ui/icons/chevron-down.png)}.ico.back{--m:url(/assets/brand/ui/icons/back.png)}.ico.heart{--m:url(/assets/brand/ui/icons/heart.png)}.ico.thumbs-up{--m:url(/assets/brand/ui/icons/thumbs-up.png)}.ico.thumbs-down{--m:url(/assets/brand/ui/icons/thumbs-down.png)}.ico.flag{--m:url(/assets/brand/ui/icons/flag.png)}.ico.bookmark{--m:url(/assets/brand/ui/icons/bookmark.png)}.ico.check{--m:url(/assets/brand/ui/icons/check.png)}.ico.plus{--m:url(/assets/brand/ui/icons/plus.png)}.ico.tv{--m:url(/assets/brand/ui/icons/tv.png)}.ico.live{--m:url(/assets/brand/ui/icons/live.png)}.ico.person{--m:url(/assets/brand/ui/icons/person.png)}.ico.people{--m:url(/assets/brand/ui/icons/people.png)}.ico.history{--m:url(/assets/brand/ui/icons/history.png)}.ico.lock{--m:url(/assets/brand/ui/icons/lock.png)}.ico.list{--m:url(/assets/brand/ui/icons/list.png)}.ico.grid{--m:url(/assets/brand/ui/icons/grid.png)}.ico.filter{--m:url(/assets/brand/ui/icons/filter.png)}.ico.sort{--m:url(/assets/brand/ui/icons/sort.png)}.ico.menu{--m:url(/assets/brand/ui/icons/menu.png)}.ico.clapper{--m:url(/assets/brand/ui/icons/clapper.png)}.ico.shuffle{--m:url(/assets/brand/ui/icons/shuffle.png)}.ico.arrow-up{--m:url(/assets/brand/ui/icons/arrow-up.png)}.ico.arrow-down{--m:url(/assets/brand/ui/icons/arrow-down.png)}.ico.history{--m:url(/assets/brand/ui/icons/history.png)}
.btn .ico{margin-right:7px}.btn .ico:last-child{margin-right:0}.dd>button .ico{margin-left:2px;opacity:.8}
.signal{display:inline-block;width:64px;height:64px;background:url(/assets/brand/ui/signal/strip.png) 0 0/auto 100% no-repeat;animation:signal 1.1s steps(9) infinite}@keyframes signal{to{background-position:-576px 0}}
.loading::before{display:none}.loading{display:flex;align-items:center;gap:16px;padding:40px 20px}.loading span{padding:0}
.promo-home{margin:16px 20px 4px;text-align:center}.promo-home .ph,.promo-home video{position:relative;display:block;width:100%;margin:0 auto;padding:0;border:1px solid rgba(255,255,255,.08);border-radius:14px;overflow:hidden;background:#000;cursor:pointer}.promo-home .ph img{width:100%;height:100%;object-fit:cover;display:block}.promo-home .pp{position:absolute;left:50%;top:50%;width:76px;height:76px;margin:-38px 0 0 -38px;border-radius:50%;background:rgba(7,8,12,.6);border:2px solid #fff;display:grid;place-items:center;font-size:28px;color:#fff;box-shadow:0 0 30px rgba(220,32,169,.6)}.promo-home .phmore{display:inline-block;margin-top:8px;color:var(--acc);cursor:pointer;font-size:14px}
.promos .promo{margin:22px 0 30px}.promos .pv{width:100%;margin:8px 0 10px;border-radius:12px;overflow:hidden;background:#000;border:1px solid rgba(255,255,255,.08)}.promos .pv video{width:100%;height:100%;display:block;object-fit:contain;background:#000}
.door{width:72px;height:72px;flex:none;filter:drop-shadow(0 0 10px rgba(95,212,255,.35))}.pagehead{display:flex;align-items:center;gap:16px;padding:14px 20px 4px}.pagehead h1{margin:0;font-size:26px}.pagehead .g{color:var(--dim);font-size:13px}
@media(prefers-reduced-motion:reduce){.signal{animation:none}}
#gate{position:fixed;inset:0;z-index:2000;background:rgba(7,8,12,.82);display:grid;place-items:center;backdrop-filter:blur(8px)}.gatebox{max-width:460px;margin:20px;background:var(--panel);border:1px solid var(--edge-gold);border-radius:16px;padding:26px 28px;text-align:center;box-shadow:0 0 40px rgba(242,169,59,.2)}.gatebox img{width:110px;height:110px}.gatebox b{display:block;font-size:24px;margin-top:8px}.gatebox p{color:var(--dim);font-size:14px;line-height:1.5;margin:10px 0 16px}.gatebox .acts{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
.doorcard{display:flex;align-items:center;gap:18px;margin:22px 20px;padding:16px 20px;border:1px solid var(--line);border-radius:14px;background:var(--panel)}.doorcard img{width:72px;height:72px;flex:none}.doorcard b{font-size:18px}.doorcard p{color:var(--dim);font-size:13px;margin:4px 0 0}.doorcard .btn{margin-left:auto}.leave{color:var(--dim);font-size:13px;margin:10px 20px}.leave span{color:var(--acc);cursor:pointer}
.rowmark{width:28px;height:28px;margin-right:8px;vertical-align:-7px}
.about{padding:0 20px 30px;max-width:820px}.about h2{margin:22px 0 6px;padding:0;font-size:17px}.about p{color:var(--fg);line-height:1.6;font-size:15px;margin:0}.about a,.about .lnk{color:var(--acc);cursor:pointer}.about ul,.about ol{margin:8px 0 0;padding-left:22px;line-height:1.6;font-size:15px}.about li{margin:6px 0}
body[data-era=classic] .vatm-far{filter:sepia(.55) saturate(.55) brightness(.9)}body[data-era=classic] .card .p img,body[data-era=classic] .hero img{filter:sepia(.22) contrast(1.04)}body[data-era=classic] h2,body[data-era=classic] .hero .t b,body[data-era=classic] .bar .count{font-family:Georgia,'Times New Roman',serif}body[data-era=classic] .dd.set>button,body[data-era=classic] .chip.on{border-color:var(--edge-gold);color:#ffd27a}
main{overflow:clip}
.field{position:absolute;inset:0;z-index:-1;pointer-events:none;overflow:hidden}.field i{position:absolute;display:block;will-change:transform}
.field i{animation:kbf var(--kbd,50s) ease-in-out infinite alternate}@keyframes kbf{from{transform:translate3d(0,0,0) scale(1)}to{transform:translate3d(var(--kbx,0),var(--kby,0),0) scale(var(--kbs,1.12))}}
.fv{-webkit-mask:radial-gradient(circle,#000 12%,transparent 56%);mask:radial-gradient(circle,#000 12%,transparent 56%)}.fv::before{content:'';position:absolute;inset:0;background:url(/assets/brand/void-soft.webp) center/contain no-repeat;animation:spin var(--spin,200s) linear infinite var(--dir,normal)}
.fs{border-radius:50%;background-size:cover;background-position:center;-webkit-mask:radial-gradient(ellipse at center,#000 4%,transparent 52%);mask:radial-gradient(ellipse at center,#000 4%,transparent 52%);mix-blend-mode:screen}
.fg{border-radius:50%;mix-blend-mode:screen;filter:blur(60px)}
.fn{border-radius:45%;background-size:cover;background-position:center;-webkit-mask:radial-gradient(ellipse at center,#000 6%,transparent 54%);mask:radial-gradient(ellipse at center,#000 6%,transparent 54%)}
.fb{left:0;right:0;height:220px;opacity:.5;background:repeating-linear-gradient(180deg,rgba(255,255,255,0) 0 3px,rgba(95,212,255,.16) 3px 4px);-webkit-mask:radial-gradient(ellipse at center,#000 10%,transparent 60%);mask:radial-gradient(ellipse at center,#000 10%,transparent 60%)}
@media(prefers-reduced-motion:reduce){.field i,.fv::before{animation:none}}
@media(max-width:700px){.finder,.guide,.eps,.xray .person,.support,.me>.acts,.dd .panel,.btn.ghost{backdrop-filter:none}.fg{filter:none}.field i{animation:none}}
@media(max-width:700px){.blip{display:none}.card .more{width:34px;height:34px;line-height:32px;font-size:15px}h2 .all{padding:8px 0 8px 10px}.track{scroll-snap-type:none;gap:10px}.track .card{flex-basis:138px}}
@media(hover:none){.card:hover{transform:none}.card::after{display:none}}
html{-webkit-tap-highlight-color:transparent}
.track:not(.filled){min-height:300px}.card.endcard .p{flex-direction:column;gap:4px;background:var(--glass);color:var(--acc)}.card.endcard b{font-size:30px}.card.endcard span{font-size:13px;color:var(--fg)}.moreline{text-align:center;padding:12px 20px 28px}
.support{padding:10px 16px;gap:8px 14px;font-size:15px}.support .sp{line-height:1.45}.support .l2{color:var(--fg)}.support .more{display:none;margin-top:8px;color:var(--dim);font-size:14px}.support.open .more{display:block}.support .more a{color:var(--acc);cursor:pointer}.support .acts .btn.sm{font-size:13px;padding:8px 12px}
.support a.btn.donate{background:linear-gradient(90deg,#ffd166,#ff8f2b);border-color:#ffb340;color:#07080c;font-weight:700;font-size:15px;padding:10px 18px;box-shadow:0 0 20px rgba(255,160,50,.45)}.support a.btn.donate:hover{filter:brightness(1.08)}
@media(max-width:600px){.support{margin:10px 12px 0;padding:10px 12px;font-size:14px}.support .cross{display:none}.support .sp{flex:1 1 100%}.support .sp b{display:block;font-size:16px}.support .acts{width:100%}.support a.btn.donate{flex:1;text-align:center}}
.tv img.idle{width:100%;aspect-ratio:16/9;object-fit:cover;display:block}
.tv .swirl{position:relative;width:100%;aspect-ratio:16/9;max-height:70vh;overflow:hidden;background:#0b1208}
.tv .swirl img{position:absolute;left:50%;top:50%;width:120%;aspect-ratio:1/1;transform:translate(-50%,-50%);animation:tvspin 40s linear infinite}
@keyframes tvspin{to{transform:translate(-50%,-50%) rotate(360deg)}}
.tv .swirl .wm{position:absolute;left:50%;top:40%;font-family:Unbounded,system-ui,sans-serif;font-weight:800;font-size:clamp(30px,8vw,96px);letter-spacing:-.01em;white-space:nowrap;paint-order:stroke fill;-webkit-text-stroke:.09em #07080c;transform:translate(-50%,-50%) scale(0);opacity:0;animation:tvgrow 6s cubic-bezier(.2,.9,.25,1.15) infinite}
.tv .swirl .wm .v{color:var(--brand-pink)}.tv .swirl .wm .n{color:var(--brand-blue)}
@keyframes tvgrow{0%{transform:translate(-50%,-50%) scale(0) rotate(-8deg);opacity:0}8%{opacity:1}30%{transform:translate(-50%,-50%) scale(1.25) rotate(0);opacity:1}36%,78%{transform:translate(-50%,-50%) scale(1.12) rotate(0);opacity:1}92%,100%{transform:translate(-50%,-50%) scale(0) rotate(8deg);opacity:0}}
.tv .swirl .on{top:78%}
.tv .swirl::before,.tv .swirl::after{content:'';position:absolute;inset:0;pointer-events:none;z-index:1}.tv .swirl::before{backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);mask-image:radial-gradient(ellipse at center,transparent 38%,#000 82%);-webkit-mask-image:radial-gradient(ellipse at center,transparent 38%,#000 82%)}.tv .swirl::after{background:radial-gradient(ellipse at center,transparent 42%,rgba(0,0,0,.5) 72%,rgba(0,0,0,.9) 100%)}.tv .swirl .wm{z-index:2}.tv .swirl .on{z-index:3}
.tv .swirl.swirl-ov{position:absolute;inset:0;width:auto;aspect-ratio:auto;max-height:none;z-index:4;pointer-events:none;transition:opacity .25s ease}.tv .swirl.swirl-ov.gone{opacity:0}.tv .hv:has(.swirl-ov.intro:not(.gone)) .vpx-status,.vpx:has(.swirl-ov.flash:not(.gone)) .vpx-status{display:none!important}.tv .swirl.swirl-ov.flash:not(.gone){transition:none}.tv .swirl.flash img{animation-duration:6s}
.home-tv{display:block;margin:0 0 6px}.home-tv .tv{padding:0 20px 4px}.home-tv .loading{min-height:200px}
.tv .hv{position:relative}.home-tv .snd{position:absolute;left:14px;top:14px;z-index:6;display:flex;align-items:center;gap:7px;background:var(--gold);color:#07080c;border:0;border-radius:999px;padding:9px 16px;font:inherit;font-weight:700;font-size:15px;cursor:pointer;box-shadow:0 0 18px rgba(242,169,59,.45)}
.home-tv .hl{color:var(--dim);font-size:13px;margin:8px 2px 0}.home-tv .hl a{color:var(--acc);cursor:pointer}
.onnow{display:flex;gap:12px;overflow-x:auto;padding:4px 20px 12px;scrollbar-width:none}
.picks{display:flex;gap:12px;overflow-x:auto;padding:4px 20px 12px;scrollbar-width:none}
.ontile{flex:0 0 210px;background:var(--panel);border:0;border-radius:8px;overflow:hidden;color:var(--fg);text-align:left;padding:0;cursor:pointer;font:inherit;box-shadow:inset 0 -3px 0 var(--c,transparent)}
a.ontile{text-decoration:none}
.ontile img,.ontile .p{width:100%;aspect-ratio:16/9;object-fit:cover;display:block;background:var(--panel2)}.ontile b{display:block;padding:7px 10px 0;font-size:14px}.ontile small{display:block;padding:2px 10px 10px;color:var(--dim);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media(max-width:700px){.home-tv .tv{padding:0 10px 4px}.home-tv .snd{left:50%;top:78%;transform:translate(-50%,-50%);font-size:18px;padding:14px 24px}.onnow{padding:4px 12px 12px}.ontile{flex-basis:170px}.picks{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:4px 12px 12px}.picks .ontile b{font-size:13px;padding:6px 8px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.picks .ontile small{padding:2px 8px 8px}}
/* The first screen on a wide, short window (Bryan, 23 Nov 2026, picked from three pictures: "B, TV beside what's on"; decision H10).
   The TV was sized by the window's width alone, so at his 1278x513 it stood 688 px tall in a 513 px window: the channel buttons were 289 px below the fold and the first
   row 860 px below it. Where the window is at least 1000 px wide and 8:5 or wider, the TV is now sized by the window's HEIGHT (--w is its width; 148 px = the header, the
   channel bar and the gaps), On now is a list on its right (never under 380 px wide), and the channel bar runs under both. .home-top wraps the TV, On now and any moment;
   the TV's own boxes step aside (display:contents) so the picture, the bar and the guide line are placed on .home-top's grid. Anything else in it (a moment's card and row)
   keeps the full width below. Narrower or taller windows, phones among them, are not touched: there .home-top is a plain block. */
@media(min-width:1000px) and (min-aspect-ratio:8/5){
.home-top{--w:min(calc((100vh - 148px) * 16 / 9),calc(100vw - 456px));display:grid;grid-template-columns:var(--w) minmax(0,1fr);grid-template-rows:auto auto auto;grid-template-areas:"tv on" "tv hl" "bar bar";column-gap:16px;padding:10px 20px 0}
.home-top>*{grid-column:1 / -1}.home-top>#htv{grid-area:tv;margin:0}.home-top>#htv.htv-on,.home-top .htv-on .tv,.home-top .htv-on .screen{display:contents}
.home-top .hv,.home-top .screen>.swirl{grid-area:tv;border-radius:10px;overflow:hidden;background:#000}.home-top .screen>.swirl{max-height:none}.home-top .swirl .wm{font-size:calc(var(--w) * .075)}
.home-top .osd{grid-area:bar;margin-top:8px;border-radius:10px;flex-wrap:nowrap}.home-top .osd>b,.home-top .osd .acts{flex:none;white-space:nowrap}.home-top .osd>span:not(.acts){flex:0 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.home-top .osd>span.g{flex-shrink:3}
.home-top .hl{grid-area:hl;height:18px;line-height:18px;margin:8px 0 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.home-top>#onnow{grid-area:on;display:flex;flex-direction:column;min-width:0;height:calc(var(--w) * 9 / 16 - 26px)}.home-top>#onnow h2{margin:0 0 8px}
.home-top .onnow{flex:1 1 auto;min-height:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));grid-auto-rows:min-content;gap:8px;overflow-x:hidden;overflow-y:auto;padding:0 6px 0 0;scrollbar-width:thin}
.home-top .onnow .ontile{display:grid;grid-template-columns:104px minmax(0,1fr);grid-template-rows:1fr 1fr;column-gap:10px;min-width:0}
.home-top .onnow .ontile img,.home-top .onnow .ontile .p{grid-row:1 / 3;width:104px;height:58px;aspect-ratio:auto}
.home-top .onnow .ontile b{align-self:end;padding:0 8px 0 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.home-top .onnow .ontile small{align-self:start;padding:0 8px 0 0}
.home-top .picks{flex:none;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;overflow:visible;padding:0 6px 10px 0}.home-top .picks .ontile img{aspect-ratio:auto;height:clamp(56px,calc(var(--w) * .1),110px)}.home-top .picks .ontile b{font-size:13px;padding:6px 8px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.home-top .picks .ontile small{padding:2px 8px 8px}
}
@media (prefers-reduced-motion:reduce){.tv .swirl img,.tv .swirl .wm{animation:none}.tv .swirl .wm{transform:translate(-50%,-50%) scale(1.12);opacity:1}}
.hist .row{display:flex;gap:10px;align-items:center;padding:7px 0;border-bottom:1px solid var(--line);font-size:14px}.hist .row span{flex:1;cursor:pointer}.hist small{color:var(--dim)}.hist .x{background:none;border:0;color:var(--dim);cursor:pointer;font-size:14px}
.bar{display:flex;flex-wrap:wrap;gap:8px;padding:12px 20px;align-items:center;position:relative;z-index:6}
.dd{position:relative}.dd>button{display:flex;align-items:center;gap:8px;background:var(--panel);border:1px solid var(--line);color:var(--fg);padding:9px 12px 9px 14px;border-radius:999px;font:inherit;font-size:14px;cursor:pointer;white-space:nowrap}.dd>button i{font-style:normal;color:var(--dim);font-size:11px}.dd>button small{color:var(--dim);font-size:12px}.dd>button:hover,.dd.open>button{border-color:var(--acc)}.dd.set>button{border-color:var(--gold);color:var(--gold)}.dd.set>button i{color:var(--gold)}
.dd .panel{position:absolute;top:calc(100% + 6px);left:0;z-index:30;min-width:250px;max-width:min(92vw,360px);max-height:380px;overflow:auto;background:var(--panel2);border:1px solid var(--line);border-radius:12px;padding:6px;box-shadow:0 14px 40px rgba(0,0,0,.55);animation:drop .14s ease-out}.dd .opt{display:flex;justify-content:space-between;align-items:center;gap:14px;padding:8px 10px;border-radius:8px;cursor:pointer;font-size:14px}.dd .opt:hover{background:var(--panel)}.dd .opt.on{color:var(--acc)}.dd .opt.on::after{content:'✓';font-size:12px}.dd .opt small{color:var(--dim);font-size:12px;margin-left:auto}.dd .opt.on small{display:none}
.bar .clear{background:none;border:1px solid var(--line);color:var(--dim);padding:8px 12px;border-radius:999px;font:inherit;font-size:13px;cursor:pointer}.bar .clear:hover{color:var(--fg);border-color:var(--fg)}
@media(max-width:600px){.bar{padding:10px 12px;gap:6px}.dd>button{padding:8px 10px 8px 12px;font-size:13px}.dd .panel{position:fixed;left:12px;right:12px;top:auto;bottom:12px;max-width:none;max-height:60vh}}
.bar select{background:var(--panel);border:1px solid var(--line);color:var(--fg);padding:7px 10px;border-radius:8px}
.bar .count{color:var(--dim);margin-left:auto;font-size:13px}
.chips{display:flex;flex-wrap:wrap;gap:6px;padding:0 20px 8px}.nomatch{padding:2px 20px 0;color:var(--dim);font-size:15px}.nomatch p{margin:0 0 10px}.nomatch b{color:var(--fg)}@media(max-width:600px){.nomatch{padding:2px 12px 0}}
.chip{background:var(--panel2);border:1px solid var(--line);color:var(--fg);padding:4px 10px;border-radius:999px;font-size:13px;cursor:pointer}
.chip.on{border-color:var(--acc);color:var(--acc)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:14px;padding:6px 20px 24px}
.card{position:relative;cursor:pointer;border-radius:8px;overflow:hidden;background:var(--panel);outline:2px solid transparent}
.card:hover,.card:focus{outline-color:var(--acc)}
.card .p{aspect-ratio:2/3;background:var(--panel2);display:flex;align-items:center;justify-content:center;color:var(--dim);font-size:12px;text-align:center;padding:8px}
.card img{width:100%;height:100%;object-fit:cover;display:block}
.card .t{padding:8px 10px 10px}.card b{display:block;font-size:14px;line-height:1.25}.card small{color:var(--dim);display:block;margin-top:3px}
.card .more{position:absolute;top:6px;right:6px;width:26px;height:26px;border-radius:50%;border:1px solid var(--line);background:rgba(7,8,12,.75);color:var(--fg);cursor:pointer;font-size:13px;line-height:24px;text-align:center}
.card .more:hover,.card.open .more{border-color:var(--acc);color:var(--acc)}
h2{margin:18px 20px 8px;font-size:17px;font-family:Unbounded,system-ui,sans-serif;font-weight:500;display:flex;align-items:baseline;gap:10px}h2 small{color:var(--dim);font-weight:400;font-size:13px;font-family:system-ui,Segoe UI,Roboto,sans-serif;letter-spacing:0}h2 .all{margin-left:auto;color:var(--acc);font-size:13px;font-weight:400;cursor:pointer;background:none;border:0;padding:0;font-family:inherit;letter-spacing:inherit;line-height:inherit;text-transform:inherit}@media(max-width:700px){h2 .all{padding:8px 0 8px 10px}}
.rowwrap{position:relative;padding:0 20px}
.track{display:flex;gap:12px;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain;touch-action:pan-x pan-y;padding:4px 2px 10px;scrollbar-width:none}.track::-webkit-scrollbar{display:none}
.track .card{flex:0 0 156px}
.arrow{position:absolute;top:50%;transform:translateY(-60%);width:44px;height:44px;border-radius:50%;border:2px solid var(--acc);background:rgba(7,8,12,.92);color:var(--acc);font-size:30px;line-height:38px;padding:0;cursor:pointer;z-index:2;box-shadow:0 2px 12px rgba(0,0,0,.6)}
.arrow.l{left:-2px}.arrow.r{right:-2px}.arrow:hover{background:var(--acc);color:#07080c}
@media(hover:none){.arrow{display:none}}
.detail{margin:0 20px 16px;background:var(--panel2);border:1px solid var(--line);border-radius:10px;padding:14px 16px;display:grid;grid-template-columns:90px 1fr;gap:14px;animation:drop .18s ease-out}
@keyframes drop{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}
.detail img{width:90px;border-radius:6px;display:block}.detail b{font-size:17px}.detail p{margin:6px 0;font-size:14px;max-width:820px}.detail .g{color:var(--dim);font-size:12px}
.detail .acts{margin-top:10px;display:flex;gap:8px;flex-wrap:wrap}
/* Details opens the card across its whole row; the cards after it fill the places it leaves (H23). */
.grid:has(.card.open){grid-auto-flow:row dense}.grid .card.open{grid-column:1/-1;display:grid;grid-template-columns:150px 1fr;grid-template-rows:auto 1fr;column-gap:16px;scroll-margin:70px 0 10px}.grid .card.open>.p{grid-row:1/3;width:150px}.grid .card.open>.t{grid-column:2;padding-right:50px}.grid .card.open .indetail{grid-column:2;font-size:14px;max-width:70ch}@media(max-width:1100px){.grid .card.open{scroll-margin-top:116px}}@media(max-width:600px){.grid .card.open{grid-template-columns:104px 1fr;grid-template-rows:auto auto;column-gap:12px;scroll-margin-top:150px}.grid .card.open>.p{width:104px;grid-row:1}.grid .card.open .indetail{grid-column:1/-1}}
.grid .card.open .indetail{display:block}.indetail{display:none;padding:0 10px 10px;font-size:13px;color:var(--fg)}.indetail p{margin:4px 0}
.genres{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;padding:0 20px 24px}
.genres button{background:var(--panel);border:1px solid var(--line);color:var(--fg);padding:16px 10px;border-radius:10px;cursor:pointer}
.genres button:hover{border-color:var(--acc)}.genres small{display:block;color:var(--dim);margin-top:3px}
.show{padding:0 20px 24px}
/* button.back, not .back: the arrow inside it is <i class="ico back">, and a plain .back rule (later than .ico, same weight) took away the colour the arrow's mask paints with, so only the word showed (Bryan, 23 Nov 2026: "fix the back arrow"). */
button.back{background:none;border:0;color:var(--acc);cursor:pointer;padding:12px 0}
.hero{position:relative;border-radius:10px;overflow:hidden;background:var(--panel);min-height:160px}
.hero img{width:100%;max-height:300px;object-fit:cover;display:block;opacity:.5}
.hero .t{position:absolute;left:20px;bottom:16px;right:20px}.hero .t b{font-family:Unbounded,system-ui,sans-serif;font-weight:800;font-size:24px;line-height:1.1;display:block}.hero .t p{margin:6px 0 0;max-width:760px;font-size:14px}.hero .g{color:var(--dim);font-size:12px;margin-top:4px}
.player{display:grid;grid-template-columns:1fr 340px;grid-template-rows:auto 1fr;gap:16px;margin-top:14px}.player>*{min-width:0}video{max-width:100%}.player>.vcol{grid-column:1;grid-row:1}.player>.eps{grid-column:2;grid-row:1/3}.player>.inep{grid-column:1;grid-row:2;margin-top:0}
video:fullscreen,video:-webkit-full-screen{width:100%;height:100%;max-height:none;aspect-ratio:auto;object-fit:contain;border-radius:0;background:#000}
.now{flex-wrap:wrap}@media(hover:none){.hint{display:none}}
video{width:100%;max-height:70vh;background:#000;border-radius:8px;outline:none}
.now{display:flex;justify-content:space-between;align-items:center;margin:10px 0 0;gap:10px}.now b{font-size:17px}
.now .wf{flex:1 0 100%;display:flex;flex-wrap:wrap;align-items:center;gap:2px 14px;font-size:13px;color:var(--dim)}.now .wfhint{flex:1 0 100%;margin:0 0 2px}
.now .wfchip{display:inline-block;margin-left:4px;padding:0 5px;border:1px solid var(--rev);border-radius:4px;color:var(--rev);font-size:11px;line-height:1.6;vertical-align:1px;cursor:pointer;white-space:nowrap}.now .wfchip:hover,.now .wfchip:focus-visible{background:rgba(243,201,105,.14);outline:none}.now .wfchip:focus-visible{box-shadow:0 0 0 2px var(--acc)}
.now .wfbox{display:inline-flex;align-items:center;gap:8px;min-height:32px;color:var(--fg);cursor:pointer}.now .wfbox input{width:18px;height:18px;margin:0;accent-color:var(--acc);cursor:pointer}.now .wfthanks{color:var(--acc)}
@media(hover:none){.now .wfbox{min-height:44px}.now .wfchip{padding:2px 7px;font-size:12px}}
.btn{background:var(--panel);border:1px solid var(--line);color:var(--fg);padding:8px 14px;border-radius:8px;cursor:pointer;white-space:nowrap}
.eps{max-height:76vh;overflow:auto;background:var(--panel);border-radius:8px;padding:6px}
.eps h3{margin:10px 8px 4px;color:var(--dim);font-weight:600;letter-spacing:.06em;font-size:11px}
.sehead{display:flex;align-items:center;gap:10px;padding:4px 4px 8px}.sehead select{flex:1;background:var(--panel2);border:1px solid var(--line);color:var(--fg);padding:9px 12px;border-radius:8px;font:inherit;font-weight:600}.sehead small{color:var(--dim);white-space:nowrap}
.ep{display:flex;gap:8px;align-items:center;padding:7px 8px;border-radius:6px;cursor:pointer;font-size:14px}.ep:hover,.ep.on{background:var(--panel2)}
.vp{position:relative;background:#000;border-radius:8px;overflow:hidden;outline:none;max-height:70vh;aspect-ratio:16/9;display:flex;align-items:center;justify-content:center}.vp video{width:100%;height:100%;max-height:70vh;border-radius:0;display:block;background:#000;object-fit:contain}
.vp:fullscreen{max-height:none;aspect-ratio:auto;border-radius:0;width:100vw;height:100vh}.vp:fullscreen video{max-height:none;height:100%}
.vp-ui{position:absolute;left:0;right:0;bottom:0;padding:26px 12px 8px;background:linear-gradient(180deg,rgba(0,0,0,0),rgba(0,0,0,.8));opacity:0;transition:opacity .2s;pointer-events:none}.vp.show .vp-ui,.vp.paused .vp-ui{opacity:1;pointer-events:auto}
.vp-row{display:flex;align-items:center;gap:2px;color:#fff;flex-wrap:nowrap}.vp-row button{background:none;border:0;color:#fff;font:inherit;font-size:13px;font-weight:600;padding:8px 9px;border-radius:8px;cursor:pointer;display:inline-flex;align-items:center;gap:3px;min-width:38px;justify-content:center;white-space:nowrap}.vp-row button:hover,.vp-row button:focus-visible{background:rgba(255,255,255,.14);outline:none}.vp-row button.on{color:var(--acc)}.vp-dlink{color:#fff;text-decoration:none;font-size:13px;font-weight:600;padding:8px 9px;border-radius:8px;display:inline-flex;align-items:center;gap:3px;white-space:nowrap}.vp-dlink:hover{background:rgba(255,255,255,.14)}.vp-row button.has{text-decoration:underline}.vp-time{font-size:13px;font-variant-numeric:tabular-nums;margin:0 8px;color:#ddd;white-space:nowrap}.vp-sp{flex:1}.vp-vol{width:84px;margin:0 6px 0 0;accent-color:var(--acc);cursor:pointer;height:18px}@media(max-width:600px){.vp-vol{display:none}}
.vp-seek{position:relative;height:18px;display:flex;align-items:center;margin-bottom:2px}.vp-seek::before{content:'';position:absolute;left:0;right:0;height:4px;background:rgba(255,255,255,.25);border-radius:2px}.vp-seek input{position:absolute;left:0;right:0;width:100%;margin:0;height:18px;opacity:0;cursor:pointer}.vp-seek .vp-buf,.vp-seek .vp-played{position:absolute;left:0;height:4px;border-radius:2px;pointer-events:none}.vp-buf{background:rgba(255,255,255,.35);width:0}.vp-played{background:var(--acc);width:0;box-shadow:0 0 8px rgba(95,212,255,.6)}
.vp-center{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}.vp-big{pointer-events:auto;width:72px;height:72px;border-radius:50%;border:0;background:rgba(7,8,12,.6);color:#fff;cursor:pointer;display:none;align-items:center;justify-content:center;backdrop-filter:blur(4px)}.vp.paused .vp-big{display:flex}.vp-big .ico{width:30px;height:30px;margin-left:4px}.vp.wait::after{content:'';position:absolute;top:50%;left:50%;width:44px;height:44px;margin:-22px;border-radius:50%;border:3px solid rgba(255,255,255,.25);border-top-color:var(--acc);animation:vpspin .9s linear infinite}@keyframes vpspin{to{transform:rotate(360deg)}}
.vp-msg,.vp-next{position:absolute;display:none;background:rgba(7,8,12,.92);border:1px solid var(--line);border-radius:10px;padding:14px 16px;color:var(--fg);font-size:14px;z-index:2}.vp-msg{left:50%;top:50%;transform:translate(-50%,-50%);max-width:min(440px,90%)}.vp-next{right:14px;bottom:62px;max-width:300px}.vp-msg.on,.vp-next.on{display:block}.vp-msg .row,.vp-next .row{margin:10px 0 0;gap:8px}.vp-msg p{margin:6px 0 0}
.vp video::cue{background:rgba(0,0,0,.65);color:#fff;font-size:1.05em;line-height:1.3}
@media(hover:none){.vp-row button{padding:10px 7px;min-height:40px}.vp-seek,.vp-seek input{height:34px}.chip{padding:7px 12px}}@media(max-width:600px){.vp-time{font-size:12px;margin:0 4px}.vp-row button{min-width:32px;padding:8px 5px;font-size:12px}.vp-row [data-a=pip],.vp-dlink{display:none}.vp-row [data-a=next]{font-size:0;gap:0;min-width:30px}.vp-row [data-a=next] .ico{width:16px;height:16px}.vp-row [data-a=back],.vp-row [data-a=fwd]{display:none}}.vp-flash{position:absolute;top:50%;transform:translateY(-50%);padding:10px 14px;border-radius:999px;background:rgba(7,8,12,.7);color:#fff;font-weight:600;pointer-events:none;animation:vpflash .7s ease-out forwards}.vp-flash.l{left:12%}.vp-flash.r{right:12%}@keyframes vpflash{from{opacity:1}to{opacity:0}}
@media(max-width:700px){.track .card{flex:0 0 138px}.card .more{width:34px;height:34px;line-height:32px;font-size:15px}.track{gap:10px}}@media(hover:none){header input,.deg input,.sehead select{font-size:16px}}
.ep.off{opacity:.62;text-decoration:none;color:inherit}.ep.off:hover{opacity:.9;background:var(--panel2)}.ep .rv.dl{color:var(--dim);border-color:var(--line)}.vaultnote{padding:8px;font-size:13px;color:var(--dim)}.vaultnote span{display:block;margin:4px 0}.vaultnote a{color:var(--acc)}
.ep .n{color:var(--dim);width:34px;flex:none}.ep .m{color:var(--dim);margin-left:auto;flex:none}.ep .rv{color:var(--rev);font-size:11px;border:1px solid var(--rev);border-radius:4px;padding:0 4px}
.hint{color:var(--dim);font-size:13px;margin-top:12px}
.xray h3,.inep h3{margin:22px 0 8px;font-size:15px;letter-spacing:.04em;color:var(--dim);font-weight:600}
.faces{display:flex;gap:10px;overflow-x:auto;padding:4px 2px 10px;scrollbar-width:thin}
.face{flex:0 0 96px;cursor:pointer;text-align:center;border-radius:8px;padding:6px 4px;outline:2px solid transparent}.face:hover,.face.on{background:var(--panel);outline-color:var(--acc)}
.face img,.face .ph{width:72px;height:72px;border-radius:50%;object-fit:cover;background:var(--panel2);display:block;margin:0 auto 6px}
.face b{display:block;font-size:12px;line-height:1.2}.face small{display:block;color:var(--dim);font-size:11px;line-height:1.2;margin-top:2px;max-height:2.4em;overflow:hidden}
.person{background:var(--panel2);border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:4px 0 10px;display:grid;grid-template-columns:72px 1fr;gap:14px;animation:drop .18s ease-out}
.person img{width:72px;height:72px;border-radius:50%;object-fit:cover}.person b{font-size:16px}.person .g{color:var(--dim);font-size:12px;margin-top:2px}
.person .links{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.plink{display:flex;gap:8px;align-items:center;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:6px 10px 6px 6px;cursor:pointer;font-size:13px}.plink:hover{border-color:var(--acc)}
.plink img{width:28px;height:42px;object-fit:cover;border-radius:4px}.plink small{display:block;color:var(--dim);font-size:11px}
.conn{display:flex;gap:10px;overflow-x:auto;padding:4px 2px 10px;scrollbar-width:thin}
.conn .card{flex:0 0 140px}.conn .card .via{display:block;color:var(--acc);font-size:11px;margin-top:3px;line-height:1.2}
.loading{padding:40px 20px;color:var(--dim)}
footer{position:relative;z-index:1;color:var(--fg);font-size:13px;padding:20px;border-top:1px solid var(--line);margin-top:20px}
.enjoy{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:60;width:min(360px,calc(100vw - 32px));background:var(--panel,#11131a);border:1px solid var(--line);border-radius:14px;padding:14px 40px 14px 16px;box-shadow:0 10px 40px rgba(0,0,0,.5);display:flex;flex-wrap:wrap;gap:10px;align-items:center;transition:opacity .5s}.enjoy.out{opacity:0}.enjoy b{flex:1 1 auto}.enjoy p{margin:0;font-size:13px;line-height:1.45;color:var(--dim,#aab)}.enjoy-x{position:absolute;top:6px;right:8px;background:none;border:0;color:var(--dim,#aab);font-size:20px;cursor:pointer;padding:2px 6px}
@media(max-width:860px){.player{grid-template-columns:1fr;grid-template-rows:none}.player>.vcol,.player>.eps,.player>.inep{grid-column:auto;grid-row:auto}.player>.inep{order:3;margin-top:4px}.eps{max-height:48vh}.hero .t b{font-size:19px}}
.mcard{display:flex;align-items:center;gap:18px;margin:16px 20px 4px;padding:16px 20px;border:1px solid var(--gold);border-radius:14px;background:radial-gradient(120% 140% at 90% 0%,rgba(220,32,169,.2),transparent 60%),radial-gradient(90% 120% at 0% 100%,rgba(242,169,59,.14),transparent 60%),rgba(11,12,18,.86)}.mcard .mk{display:block;color:var(--gold);font-size:12px;letter-spacing:.12em;text-transform:uppercase;font-weight:600}.mcard b{display:block;font-family:Unbounded,system-ui,sans-serif;font-weight:700;font-size:clamp(18px,2.4vw,26px);line-height:1.15;margin:4px 0 6px}.mcard small{color:var(--dim);font-size:13px}.mcard .btn{margin-left:auto;white-space:nowrap}.mcard .mch:empty{display:none}.mcard .mch:not(:empty){margin-left:auto}.mcard .mch .btn,.mcard .mch:not(:empty)+.btn{margin-left:0}.mabout{margin:-4px 20px 8px;color:var(--dim);font-size:13px;max-width:760px}
@media(max-width:600px){.mcard{flex-direction:column;align-items:flex-start;margin:12px 10px 4px;padding:14px 16px}.mcard .btn,.mcard .mch:not(:empty){margin-left:0}.mabout{margin:-4px 12px 8px}}
`;

// Browser code. MODE 'embed': all data inline. MODE 'split': index inline, shows + graph fetched from BASE.
// ROUTES 'hash' (#slug) or 'path' (/show/slug, needs a host that serves index.html for unknown paths).
const JS = `
const BY_SLUG=Object.fromEntries(SHOWS.map(s=>[s.slug,s]));
const state={q:'',type:'',genre:'',network:'',decade:'',tag:'',moment:'',row:'',sort:'eps',show:null,se:0,e:0,open:null,openCtx:null,person:null,view:'',personId:null,chan:'void',tvOn:false,menu:null};
const $=(id)=>document.getElementById(id);
const esc=(s)=>String(s==null?'':s).replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const decade=(y)=>y?Math.floor(+y/10)*10+'s':'';
// MINE: list, likes, history and reports live in one blob (voidtv:me) so a later sync code can move it whole.
// A save writes what this tab CHANGED onto what is stored right now (see scripts/lib/app-me.js), so a tab that only
// plays a video cannot erase a like or a list entry saved in another tab. Nothing identifies a tab: ME_WROTE (memory only,
// gone with the page, never stored or exported) holds the time of the history record this tab last wrote for each show.
const ME_KEY='voidtv:me';
let ME_BASE=null,ME_RAW=null;
${ME_SRC}
const ME_WROTE={};
const ME=(()=>{let raw=null,m=null;try{raw=localStorage.getItem(ME_KEY);m=JSON.parse(raw||'null')}catch(_){}ME_RAW=raw;m=meClean(m);ME_BASE=meCopy(m);
 // The old-key sweep moves the per-show records of before 13 Oct (voidtv:<slug> holding {se,e}) into voidtv:me and removes
 // only those. It used to remove every other voidtv: key too, so the last channel (voidtv:chan) was wiped at every load and
 // the home page always opened on The Void (Bryan, 23 Nov 2026: "fix the ... channel memory"). Any key that is not an old
 // record now stays.
 try{const keys=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k.startsWith('voidtv:')&&!['voidtv:me','voidtv:sid','voidtv:vol','voidtv:chan','voidtv:enjoy'].includes(k))keys.push(k)}for(const k of keys){const sl=k.slice(7);try{const r=JSON.parse(localStorage.getItem(k)||'null');if(r&&typeof r==='object'&&r.se!=null){if(!m.history[sl])m.history[sl]={se:r.se,e:r.e,at:0,pos:0};localStorage.removeItem(k)}}catch(e){}}}catch(_){}
 return m})();
function mePlaying(slug,se,e){const c=VP&&VP._cur;return !!(c&&c.slug===slug&&c.se===se&&c.e===e&&VP.v&&!VP.v.paused)}
function meSync(){let raw=null;try{raw=localStorage.getItem(ME_KEY)}catch(_){return false}
 const ops=meDiff(ME_BASE,ME);if(!ops.length&&raw===ME_RAW)return false;
 let st=null;try{st=JSON.parse(raw||'null')}catch(_){}
 const merged=meApply(meClean(st),ops,{wrote:ME_WROTE,now:Date.now(),playing:mePlaying});let out=raw;
 if(ops.length||(raw!=null&&st===null)){try{out=JSON.stringify(merged);localStorage.setItem(ME_KEY,out)}catch(_){return false}}
 const changed=meDiff(ME,merged).length>0;for(const k of Object.keys(ME))delete ME[k];Object.assign(ME,merged);ME_BASE=meCopy(merged);ME_RAW=out;return changed}
function saveMe(){meSync()}
function meChanged(){if(state.view==='me')render();else if(state.show)document.querySelectorAll('.mine[data-slug="'+state.show.slug+'"]').forEach(e=>{e.innerHTML=acts(state.show)})}
window.addEventListener('storage',(ev)=>{if(ev.key&&ev.key!==ME_KEY)return;if(meSync())meChanged()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&meSync())meChanged()});
meSync();
const hidden=(s)=>ME.likes[s.slug]===-1;
const isAdult=(s)=>!!(s&&(s.adult||s.type==='Late Night'||(s.tags||[]).includes('Late Night')));
const gated=(s)=>isAdult(s)&&!ME.adult;
/* What is in the news (moments: assets/brand/moments/moments.js, kept in HQ > Moments; Bryan, 22 Nov 2026, layout B: "gold card + row").
   Under Live TV, which stays first: a gold card with the moment's ad line, then its row; the card's button opens the moment's own list
   (?moment=<id>). A moment's shows rule picks from the series and its movies rule from the films, never the 18+ shelf or a show the
   viewer turned down. Nothing shows until HQ switches a moment on and it is in its dates. */
let MOMENTS=null;
function momentParts(){const ok=SHOWS.filter(s=>!gated(s)&&!hidden(s)).filter(s=>!s.radio).map(s=>({id:s.slug,title:s.show,year:+s.year||null,genres:(s.genres||[]).concat(s.tags||[]),people:s.people?String(s.people).split(', '):[],system:s.type,s}));return [{area:'shows',items:ok.filter(x=>x.id.indexOf('movie-')!==0)},{area:'movies',items:ok.filter(x=>x.id.indexOf('movie-')===0)}]}
function momentRows(o){return MOMENTS&&window.VoidMoments&&VoidMoments.rowsMany?VoidMoments.rowsMany(MOMENTS,momentParts(),o):[]}
function momentName(id){const m=(MOMENTS||[]).find(x=>x.id===id);if(!m)return '';const a=m.areas||{};return (a.shows&&a.shows.title)||(a.movies&&a.movies.title)||m.name||''}
function momentKind(list){const n=list.length,f=list.filter(s=>s.slug.indexOf('movie-')===0).length;return f===n?(n===1?'film':'films'):f?'shows and films':(n===1?'show':'shows')}
function momentChan(id){const c=TV&&TV.find(x=>x.id==='moment-'+id);return c?'<button type="button" class="btn gold" data-c="'+esc(c.id)+'" onclick="tune(this.dataset.c)">Watch the '+esc(c.name)+' channel</button>':''}
function momentChans(){document.querySelectorAll('.mch').forEach(e=>{if(!e.innerHTML)e.innerHTML=momentChan(e.dataset.m)})}
function momentHome(){let h='';for(const r of momentRows()){const list=r.items.map(x=>x.s),n=list.length;
 if(r.ad)h+='<section class="mcard"><div class="mtxt"><span class="mk">In the news</span><b>'+esc(r.ad.line)+'</b><small>'+n+' '+momentKind(list)+', free, no account</small></div><span class="mch" data-m="'+esc(r.id)+'">'+momentChan(r.id)+'</span><button type="button" class="btn gold" data-m="'+esc(r.id)+'" onclick="momentOpen(this.dataset.m)">'+esc(r.ad.go||'See them all')+'</button></section>';
 h+=shelf(r.title,list,'moment-'+r.id,n).replace('</h2>','<button type="button" class="all" data-m="'+esc(r.id)+'" onclick="momentOpen(this.dataset.m)">See all ›</button></h2>'+(r.about?'<p class="mabout">'+esc(r.about)+'</p>':''))}
 return h}
function momentOpen(id){Object.assign(state,{type:'',tag:'',genre:'',network:'',decade:'',q:'',moment:id,menu:null});const q=$('q');if(q)q.value='';listSync();render();window.scrollTo(0,0)}
const MOMENT_ROOMS={play:['PLAY','/play/'],trivia:['Trivia','/trivia/']};
function momentElse(id){if(!MOMENTS)return '';const m=MOMENTS.find(x=>x.id===id),on=m&&window.VoidMoments&&VoidMoments.active?VoidMoments.active([m]).length>0:false;if(!on)return '<div class="nomatch"><p>This one is over. Press Clear to go back.</p></div>';const k=Object.keys(m.areas||{}).find(a=>MOMENT_ROOMS[a]);if(!k)return '<div class="nomatch"><p>Nothing to show for this one here yet. Press Clear to go back.</p></div>';const room=MOMENT_ROOMS[k],go=m.ad&&m.ad.area===k&&m.ad.go?m.ad.go:'Go to '+room[0];return '<div class="nomatch mroom"><p>This one is on <b>'+room[0]+'</b>.</p><a class="btn gold" href="'+room[1]+'">'+esc(go)+'</a></div>'}
function momentList(){const r=momentRows({only:state.moment,max:1})[0];return r?r.items.map(x=>x.s):[]}
if(window.VoidMoments&&VoidMoments.ready)VoidMoments.ready.then(ms=>{MOMENTS=ms;if(ms.length&&!state.show&&!state.view)render()});
function adultGate(then){const then0=then;then=()=>{then0()};const old=$('gate');if(old)old.remove();const g=document.createElement('div');g.id='gate';g.innerHTML='<div class="gatebox"><img src="'+BASE+'assets/brand/ui/doors/latenight.png" alt=""><b>Late Night</b><p>The after-dark shelf: HBO and Showtime documentary series, Cinemax, the Playboy years. Adults only. By entering you confirm you are 18 or older.</p><div class="acts"><button class="btn gold" id="gate-yes">I am 18 or older, enter</button><button class="btn ghost" id="gate-no">Not now</button></div></div>';document.body.appendChild(g);
 $('gate-yes').onclick=()=>{ME.adult=Date.now();saveMe();g.remove();then&&then()};$('gate-no').onclick=()=>{if(!$('main').firstChild||(state.show&&gated(state.show))){state.show=null;go('',true)}g.remove();if(state.show&&gated(state.show))go('')};g.onclick=(e)=>{if(e.target===g)$('gate-no').click()}}
function leaveAdult(){ME.adult=0;saveMe();state.type=state.type==='Late Night'?'':state.type;go('')}
const VIS=()=>SHOWS.filter(s=>!s.radio&&!hidden(s)&&!gated(s));
const histShows=()=>Object.entries(ME.history).sort((a,b)=>(b[1].at||0)-(a[1].at||0)).map(([sl])=>BY_SLUG[sl]).filter(s=>s&&!gated(s));
const listShows=()=>Object.entries(ME.list).sort((a,b)=>b[1]-a[1]).map(([sl])=>BY_SLUG[sl]).filter(s=>s&&!gated(s));
const likedShows=()=>Object.keys(ME.likes).filter(k=>ME.likes[k]===1).map(k=>BY_SLUG[k]).filter(s=>s&&!gated(s));
function afterMe(slug){if(state.show){document.querySelectorAll('.mine[data-slug="'+slug+'"]').forEach(e=>{e.innerHTML=acts(BY_SLUG[slug])})}else render()}
if('${SENTRY_KEY}'){const h=location.hostname;if(h==='voidtv.net'||h.endsWith('.voidtv.net')){window.sentryOnLoad=function(){Sentry.init({environment:'production',release:'voidtv@${SENTRY_REL}',sendDefaultPii:false,normalizeDepth:6,maxValueLength:8000,ignoreErrors:['ResizeObserver loop','Non-Error promise rejection','The play() request was interrupted','NotAllowedError','AbortError'],denyUrls:['chrome-extension://','moz-extension://','safari-extension://','safari-web-extension://']})};const sc=document.createElement('script');sc.src='https://js.sentry-cdn.com/${SENTRY_KEY}.min.js';sc.crossOrigin='anonymous';document.head.appendChild(sc)}}
const SID=(()=>{try{const k='voidtv:sid',m=new Date().toISOString().slice(0,7);let v=JSON.parse(localStorage.getItem(k)||'null');if(!v||v.m!==m){v={m,id:Math.random().toString(36).slice(2,10)+Math.random().toString(36).slice(2,10)};localStorage.setItem(k,JSON.stringify(v))}return v.id}catch(e){return 'anon'}})();
const EV=[];let evT=null;
function dropX(v){try{const q=v.getVideoPlaybackQuality&&v.getVideoPlaybackQuality();if(q&&q.totalVideoFrames>0)return 'drop:'+Math.round(q.droppedVideoFrames*1000/q.totalVideoFrames)/10}catch(e){}return ''}function sentryNote(t,d){try{const S=window.Sentry;if(!S||!S.captureMessage)return;if(t==='warm'){if(S.forceLoad&&!sentryNote.w){sentryNote.w=1;S.forceLoad()}return}if(t==='error'&&String(d.x||'').indexOf('show-load:')===0){if(d.cause==='gate'){if(S.addBreadcrumb)S.addBreadcrumb({category:'voidtv.show-load',message:[d.slug,d.x].filter(Boolean).join(' ')});return}S.captureMessage('Show did not load: '+(d.slug||'?'),{level:'warning',tags:{show:d.slug||'',page:document.body.dataset.view||'',load_error:d.cause||'',status:String(d.x).split(':')[2]||''},extra:{x:d.x},fingerprint:['show-load',d.cause||'']});return}const tags={show:d.slug||'',episode:d.ep||'',page:document.body.dataset.view||''};if(t==='error'){const why={0:'playback',1:'aborted',2:'network',3:'decode',4:'format not supported',9:'no sound'}[d.n]||('code '+d.n);tags.media_error=why;tags.cause=d.cause||'';tags.reason=d.reason||'';S.captureMessage('Playback failed ('+why+'): '+(d.slug||'?'),{level:'warning',tags:tags,extra:{file:d.x||'',reason:d.reason||''},fingerprint:['playback',why,d.slug||'']})}else if(t==='report'){if(d.diag){tags.report='failure';tags.cause=d.cause||'';S.captureMessage('Viewer report: '+(d.slug||'?'),{level:'info',tags:tags,extra:Object.assign({file:d.x||''},d.diag),fingerprint:['report-failure',d.cause||'',d.slug||'',d.ep||'']})}else S.captureMessage('Viewer report: '+(d.slug||'?'),{level:'info',tags:tags,extra:{file:d.x||''},fingerprint:['report',d.slug||'',d.ep||'']})}else if(S.addBreadcrumb)S.addBreadcrumb({category:'voidtv.'+t,message:[d.slug,d.ep,d.x].filter(Boolean).join(' ')})}catch(e){}}
// Don't count this device (Bryan, 25 Oct): open the site once with ?nocount=1 on each of your own devices; ?nocount=0 undoes it.
const NOCOUNT=(()=>{try{const u=new URLSearchParams(location.search);if(u.has('nocount'))MEM.set('voidtv:nocount',u.get('nocount')==='0'?'0':'1');return MEM.get('voidtv:nocount')==='1'}catch(x){return false}})();
function track(t,d){sentryNote(t,d||{});if(typeof NOCOUNT!=='undefined'&&NOCOUNT)return;const e=Object.assign({t,sid:SID,page:document.body.dataset.view||''},d||{});delete e.diag;delete e.cause;delete e.reason;if(document.referrer&&!EV.refd){EV.refd=1;try{const h=new URL(document.referrer).host;if(h&&h!==location.host)e.ref=h}catch(x){}}EV.push(e);if(EV.length>=20)flushEv();else if(!evT)evT=setTimeout(flushEv,15000)}
function flushEv(){clearTimeout(evT);evT=null;if(!EV.length)return;const body=JSON.stringify(EV.splice(0,25)),url=BASE+'api/e';let ok=false;try{ok=navigator.sendBeacon&&navigator.sendBeacon(url,new Blob([body],{type:'text/plain'}))}catch(e){}if(!ok)fetch(url,{method:'POST',body,keepalive:true}).catch(()=>{})}
document.addEventListener('visibilitychange',()=>{if(document.hidden)flushEv()});window.addEventListener('pagehide',flushEv);
function like(slug,v){ME.likes[slug]=ME.likes[slug]===v?0:v;saveMe();afterMe(slug);track('act',{slug,x:ME.likes[slug]>0?'like':ME.likes[slug]<0?'hide':'unlike'})}
function listToggle(slug){if(ME.list[slug])delete ME.list[slug];else ME.list[slug]=Date.now();saveMe();afterMe(slug);track('act',{slug,x:ME.list[slug]?'list':'unlist'})}
function acts(s){const l=ME.likes[s.slug]||0;return '<button class="btn'+(ME.list[s.slug]?' on':'')+'" onclick="event.stopPropagation();listToggle(\\''+s.slug+'\\')">'+(ME.list[s.slug]?'<i class="ico check"></i>In My List':'<i class="ico plus"></i>My List')+'</button><button class="btn'+(l===1?' on':'')+'" title="Like" onclick="event.stopPropagation();like(\\''+s.slug+'\\',1)"><i class="ico thumbs-up"></i>'+(l===1?'Liked':'Like')+'</button><button class="btn'+(l===-1?' on':'')+'" title="Not for me: hides it from the rows (search still finds it)" onclick="event.stopPropagation();like(\\''+s.slug+'\\',-1)"><i class="ico thumbs-down"></i>'+(l===-1?'Hidden':'Not for me')+'</button>'}
const repKey=(s,se,ep)=>s.slug+'/'+se.season+'/'+ep.n;
function repBtn(s,se,ep){const on=!!ME.reports[repKey(s,se,ep)];return '<button class="btn'+(on?' on':'')+'" id="rep" title="Tell the builder this file is the wrong episode or will not play" onclick="report()"><i class="ico flag"></i>'+(on?'Reported':'Wrong file?')+'</button>'}
function shareMoment(){const s=state.show,se=s.seasons[state.se],ep=se.episodes[state.e];const t=VP?Math.floor(VP.currentTime):0;const u=location.origin+urlFor(s.slug)+'?s='+se.season+'&e='+ep.n+(t>5?'&t='+t:'');const done=()=>{const b=$('share');if(b){b.innerHTML='<i class="ico check"></i>Link copied';setTimeout(()=>{if($('share'))$('share').innerHTML='<i class="ico arrow-up"></i>Share this moment'},2200)}};if(navigator.clipboard)navigator.clipboard.writeText(u).then(done,()=>prompt('Copy this link',u));else prompt('Copy this link',u)}
function report(){const s=state.show,se=s.seasons[state.se],ep=se.episodes[state.e],k=repKey(s,se,ep);if(ME.reports[k])delete ME.reports[k];else{ME.reports[k]={show:s.show,season:se.season,ep:ep.n,name:ep.name,item:ep.item,url:ep.url,at:Date.now()};track('report',{slug:s.slug,ep:se.season+'x'+ep.n,x:(ep.item||'')+' '+(ep.url||'').slice(-90)})}saveMe();const b=$('rep');if(b)b.outerHTML=repBtn(s,se,ep)}
// TV movies the builder could not confirm (state REVIEW, slug movie-<tmdb id>): a plain label on the now-playing row and one box to
// say it is not the right film. Ticking sends ONE report (q 'wrongfilm', x = Archive item, a space, file name) and is remembered per
// film in ME.wf (the saved blob, so every storage call is already guarded); a second tick sends nothing. It never hides a film
// and never touches playback. Series episodes and LIVE movies get none of this.
const WF_NOTE='We matched this film by its name on the Internet Archive and could not confirm it is the right one.';
function wfInfo(s,ep){const m=s&&ep&&ep.state==='REVIEW'?/^movie-([0-9]{1,9})$/.exec(s.slug||''):null;if(!m)return null;
 const it=String(ep.item||'').slice(0,199);let f=String(ep.url||'').split(/[?#]/)[0].split('/').pop()||'';try{f=decodeURIComponent(f)}catch(e){}
 return {id:m[1],x:it+' '+f.slice(0,199-it.length)}}
function wfMap(){return ME.wf&&typeof ME.wf==='object'&&!Array.isArray(ME.wf)?ME.wf:{}}
function wfDone(id){return meHas(wfMap(),id)}
function wfChip(){return ' <span class="rv wfchip" role="button" tabindex="0" aria-expanded="false" aria-controls="wf-hint" title="'+WF_NOTE+'" onclick="wfHint(this)" onkeydown="wfKey(event,this)">Unconfirmed match</span>'}
function wfRow(s,ep){const w=wfInfo(s,ep);if(!w)return '';const on=wfDone(w.id);
 return '<div class="wf"><p class="wfhint" id="wf-hint" hidden>'+WF_NOTE+'</p><label class="wfbox"><input type="checkbox" id="wf-box"'+(on?' checked':'')+' onchange="wrongFilm(this)"> Not the right film</label><span class="wfthanks" id="wf-thanks" role="status">'+(on?'Thanks, we will check it.':'')+'</span></div>'}
function wfHint(b){const h=$('wf-hint');if(!h)return;h.hidden=!h.hidden;b.setAttribute('aria-expanded',h.hidden?'false':'true')}
function wfKey(e,b){if(e.key==='Enter'||e.key===' '){e.preventDefault();wfHint(b)}}
function wrongFilm(el){const s=state.show,se=s&&s.seasons&&s.seasons[state.se],ep=se&&se.episodes[state.e],w=wfInfo(s,ep);if(!w)return;
 el.checked=true;try{meSync()}catch(e){}
 if(!wfDone(w.id)){ME.wf=Object.assign({},wfMap(),{[w.id]:Date.now()});try{saveMe()}catch(e){}track('report',{slug:s.slug,ep:se.season+'x'+ep.n,q:'wrongfilm',x:w.x})}
 const t=$('wf-thanks');if(t)t.textContent='Thanks, we will check it.'}
function exportMe(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(ME,null,1)],{type:'application/json'}));a.download='voidtv-mine.json';a.click()}
// An import is merged, never laid over: per entry the newest time wins, every entry is checked (numbers where numbers
// belong), and a reported file's key (show/season/episode, with slashes) has its own pattern. See meImportMerge.
function importMe(f){if(!f)return;f.text().then(t=>{if(t.length>2e6)throw 0;meImportMerge(ME,JSON.parse(t))}).then(()=>{saveMe();render()},()=>alert('That file is not a ${BRAND} export.'))}
function clearMe(){ME.list={};ME.likes={};ME.history={};ME.reports={};saveMe();render()}
function mePage(){const cont=histShows(),mine=listShows(),liked=likedShows(),hid=Object.keys(ME.likes).filter(k=>ME.likes[k]===-1).map(k=>BY_SLUG[k]).filter(Boolean),reps=Object.entries(ME.reports).sort((a,b)=>b[1].at-a[1].at);
 let h='<div class="me"><button class="back" onclick="go(\\'\\')"><i class="ico back"></i> Browse</button><div class="pagehead" style="padding-left:0"><img class="door" src="'+BASE+'assets/brand/ui/doors/mine.png" alt=""><div><h1>Mine</h1></div></div><p class="g">Your list, likes and watch history live in this browser only for now. Export to move them to another device; a sync code is coming.</p><div class="acts"><button class="btn" onclick="exportMe()">Export</button><label class="btn">Import<input type="file" accept="application/json,.json" style="display:none" onchange="importMe(this.files[0])"></label><button class="btn" onclick="if(confirm(\\'Clear your list, likes and history on this device?\\'))clearMe()">Clear</button></div>';
 if(cont.length)h+=shelf('Continue watching',cont,'continue');
 if(mine.length)h+=shelf('My List',mine,'list');
 if(liked.length)h+=shelf('Liked',liked,'liked');
 if(hid.length)h+='<h2>Not for me<small>'+hid.length+' hidden from the rows</small></h2><div class="chips">'+hid.map(s=>'<span class="chip" title="Show it again" onclick="like(\\''+s.slug+'\\',-1)">'+esc(s.show)+' ✕</span>').join('')+'</div>';
 if(cont.length)h+='<h2>History</h2><div class="hist">'+cont.slice(0,100).map(s=>{const r=ME.history[s.slug];return '<div class="row"><span onclick="go(\\''+s.slug+'\\')">'+esc(s.show)+'</span><small>'+(r.at?new Date(r.at).toLocaleDateString():'')+'</small><button class="x" title="Forget" onclick="delete ME.history[\\''+s.slug+'\\'];saveMe();render()">✕</button></div>'}).join('')+'</div>';
 if(reps.length)h+='<h2>Reported files<small>'+reps.length+'</small></h2><div class="hist">'+reps.map(([k,r])=>'<div class="row"><span>'+esc(r.show)+' S'+r.season+'E'+r.ep+' · '+esc(r.name)+'</span><small>'+esc(r.item||'')+'</small><button class="x" title="Forget" onclick="delete ME.reports[\\''+k+'\\'];saveMe();render()">✕</button></div>').join('')+'</div>';
 if(!cont.length&&!mine.length&&!liked.length)h+='<p class="g">Nothing here yet. Play something, or add shows to My List from the ▾ on any card.</p>';
 killPlayer();$('main').innerHTML=h+'</div>'}
function counts(key){const m={};for(const s of SHOWS){const v=(key==='genres'||key==='tags')?(s[key]||[]):[s[key]];for(const x of v)if(x)m[x]=(m[x]||0)+1}return Object.entries(m).sort((a,b)=>b[1]-a[1])}
// The site's search: a show is found by its name, genre, network, tags or people. The phone remote's search asks the same (remote/src/voidtv.js).
// Both sides are folded first (Bryan, 23 Dec 2026: "make search forgive spelling and apostrophes"): lower case, accents, apostrophes,
// dots and dashes dropped, & read as and, so "thats so raven" finds That's So Raven, "mr bean" Mr. Bean and "pokemon" Pokémon.
// Each show's folded fields are kept on it after the first search. A slip of a letter is caught after this by nearTitles (noMatch).
const qFold=(t)=>String(t||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase().replace(/['\\u2019]/g,'').replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').trim();
const qHit=(s,q)=>{const f=qFold(q);if(!f)return false;const x=s._qf||(s._qf=[s.show,(s.genres||[]).join(' '),s.network,(s.tags||[]).join(' '),s.people].map(qFold));return x.some(v=>v.includes(f))};
// Game names go to PLAY (Bryan, 23 Dec 2026): when a search finds no show, the games whose title holds the words (or is a slip away)
// are offered, each opening PLAY's own search for it, so PLAY decides what plays. voidtv.net only: PLAY is not on Kids or the others.
const SYS={nes:'NES',snes:'Super NES',genesis:'Genesis',sms:'Master System',gg:'Game Gear',a2600:'Atari 2600',a7800:'Atari 7800',arcade:'Arcade',dos:'DOS',gb:'Game Boy',gbc:'Game Boy Color',gba:'Game Boy Advance',n64:'N64',psx:'PlayStation',pce:'TurboGrafx-16',c64:'Commodore 64'};
let GAMES=null;
function gamesSlot(q){if(!REMOTE_ON||qFold(q).length<3)return '';setTimeout(()=>gameHits(q),0);return '<div id="gamehits"></div>'}
async function gameHits(q){const el=$('gamehits');if(!el)return;try{if(!GAMES)GAMES=fetch(BASE+'data/games.json').then(r=>r.ok?r.json():[]).catch(()=>[]);const list=await GAMES;if($('gamehits')!==el||state.q.trim()!==q.trim())return;const f=qFold(q);let hits=list.filter(g=>qFold(g[0]).includes(f));if(!hits.length)hits=nearTitles(q,list.map(g=>g[0]),4).map(i=>list[i]);hits=hits.slice(0,4);if(!hits.length)return;el.innerHTML='<div class="nomatch"><p>Looking for a game? These are in PLAY:</p><p>'+hits.map(g=>'<a class="btn" href="'+BASE+'play/?q='+encodeURIComponent(g[0])+'">'+esc(g[0])+(g[1]?' <small>'+esc(SYS[g[1]]||g[1].toUpperCase())+'</small>':'')+'</a>').join(' ')+'</p></div>'}catch(e){}}
function filtered(){const q=state.q.trim().toLowerCase();let r=(state.moment?momentList():SHOWS).filter(s=>!gated(s)&&!s.radio&&(!state.type||s.type===state.type)&&(!state.genre||s.genres.includes(state.genre))&&(!state.network||s.network===state.network)&&(!state.decade||decade(s.year)===state.decade)&&(!state.tag||(s.tags||[]).includes(state.tag))&&(!state.row||inRow(s,state.row))&&(!q||qHit(s,q)));
 if(state.moment&&state.sort==='eps')return r;if(state.row&&state.sort==='eps')return r.sort(byKnown);const by={eps:(a,b)=>b.eps-a.eps,rating:(a,b)=>(b.rating||0)-(a.rating||0)||b.eps-a.eps,year:(a,b)=>(+b.year||0)-(+a.year||0),old:(a,b)=>(+a.year||9999)-(+b.year||9999),az:(a,b)=>a.show.localeCompare(b.show),added:(a,b)=>(b.added||'').localeCompare(a.added||'')};return r.sort(by[state.sort]||by.eps)}
function sel(key,label,opts){return '<select onchange="state.'+key+'=this.value;render()"><option value="">'+label+'</option>'+opts.map(([v,n])=>'<option value="'+esc(v)+'"'+(state[key]===v?' selected':'')+'>'+esc(v)+(n?' ('+n+')':'')+'</option>').join('')+'</select>'}
function meta(s){return [s.network,s.year,s.genres.join(' · '),s.rating?'★ '+s.rating:'',s.eps+' episode'+(s.eps===1?'':'s'),s.runtime?s.runtime+' min':''].filter(Boolean).join('  ·  ')}
function hue(str){let h=0;for(const c of String(str))h=(h*31+c.charCodeAt(0))%360;return h}
function genPoster(s){const words=s.show.replace(/^(the|a|an) /i,'').split(/\\s+/);const ini=words.slice(0,2).map(w=>w[0]||'').join('').toUpperCase();return '<div class="p gen" style="--h:'+hue(s.network||s.show)+'"><b>'+esc(ini)+'</b><span>'+esc(s.show)+'</span><small>'+esc([s.network,s.year].filter(Boolean).join(' · '))+'</small></div>'}
function card(s,ctx){const total=s.eps;const open=state.open===s.slug;return '<div class="card'+(open?' open':'')+'" style="--c:'+cgc(s)+'" data-slug="'+s.slug+'" tabindex="0" onclick="go(\\''+s.slug+'\\')" onkeydown="if(event.key===\\'Enter\\')go(\\''+s.slug+'\\')">'
 +'<button class="more" title="Details" onclick="event.stopPropagation();toggle(\\''+s.slug+'\\',\\''+ctx+'\\')">'+(open?'<i class="ico arrow-up sm"></i>':'<i class="ico chevron-down sm"></i>')+'</button>'
 +(s.poster?'<div class="p"><img loading="lazy" src="'+s.poster+'" alt=""></div>':genPoster(s))+'<div class="t"><b>'+esc(s.show)+'</b><small>'+esc(s.network||'')+(s.year?' · '+s.year:'')+' · '+total+'&nbsp;ep'+(total===1?'':'s')+(s.rating?' · ★&nbsp;'+s.rating:'')+'</small></div>'
 +(ctx==='grid'?'<div class="indetail"><p>'+esc(s.overview||'No description yet.')+'</p><p class="g">'+esc(meta(s))+'</p></div>':'')+'</div>'}
function detail(s){return '<div class="detail">'+(s.poster?'<img src="'+s.poster+'" alt="">':'<div></div>')+'<div><b>'+esc(s.show)+'</b><p>'+esc(s.overview||'No description yet.')+'</p><div class="g">'+esc(meta(s))+'</div><div class="acts"><button class="btn" onclick="go(\\''+s.slug+'\\')"><i class="ico play"></i>Play</button><button class="btn" onclick="state.open=null;render()"><i class="ico close sm"></i>Close</button><span class="mine" data-slug="'+s.slug+'">'+acts(s)+'</span></div></div></div>'}
function toggle(slug,ctx){state.open=state.open===slug?null:slug;state.openCtx=ctx;render();if(state.open&&ctx!=='grid'){const d=document.querySelector('.detail');if(d)d.scrollIntoView({block:'nearest',behavior:'smooth'})}if(state.open&&ctx==='grid'){const d=document.querySelector('.grid .card.open');if(d)d.scrollIntoView({block:'nearest'})}}
function shelf(title,list,key,total){const id='t-'+key.replace(/[^a-z0-9]+/gi,'-').toLowerCase();const openHere=state.open&&state.openCtx===key&&list.some(s=>s.slug===state.open);TRACKS[key]=list;const full=FILLED.has(key)||list.length<=8;
 return '<h2>'+(key==='type:Classic TV'?'<img class="rowmark" src="'+BASE+'assets/brand/ui/doors/classic.png" alt="">':key==='type:Late Night'?'<img class="rowmark" src="'+BASE+'assets/brand/ui/doors/latenight.png" alt="">':'')+esc(title)+'<small>'+(total||list.length)+' shows</small>'+(key.startsWith('type:')||key.startsWith('tag:')||rowName(key)?'<button type="button" class="all" onclick="seeAll(\\''+esc(key)+'\\')">See all ›</button>':'')+'</h2>'
 +'<div class="rowwrap"><button class="arrow l" title="Scroll left" aria-label="Scroll left" onclick="slide(\\''+id+'\\',-1)"><i class="ico chevron-left"></i></button><div class="track'+(full?' filled':'')+'" id="'+id+'" data-key="'+esc(key)+'">'+(full?cards(list,key):'')+'</div><button class="arrow r" title="Scroll right" aria-label="Scroll right" onclick="slide(\\''+id+'\\',1)"><i class="ico chevron-right"></i></button></div>'
 +(openHere?detail(list.find(s=>s.slug===state.open)):'')}
// Trivia Night's row (B, 20 Nov 2026: "Yes, a Trivia row"): one card per deck, drawn like a show card with no poster; each opens
// /trivia/ with that deck picked. Only when the site carries a question bank (TRIVIA holds its counts per topic).
// The After dark deck (questions on every rated show) sits behind the same 18+ door as the Late Night shelf (voidverse function test F1;
// Bryan, 24 Nov 2026: "Yes, add the door"): with the door shut its card opens the door first and goes on only after "I am 18 or older".
function triviaDoor(a){if(ME.adult)return true;adultGate(()=>{location.href=a.href});return false}
function triviaRow(){const n=(cats,band)=>cats.reduce((s,c)=>s+((TRIVIA[c]||{})[band]||0),0);
 const decks=[['Family trivia','TV shows, TV movies and old games, for everyone','crowd=family',n(['tv','movies','games'],'family')],['TV shows','Who played it, first aired, networks, episode names','crowd=family&topics=tv',n(['tv'],'family')],['Old games','Who made it and what year it came out','crowd=family&topics=games',n(['games'],'family')],['After dark','Every rated show, for grown-up nights','crowd=after-dark',n(['tv','movies','games'],'all'),1],['Out loud','No phones: the room shouts, you show the answer','mode=loud',n(['tv','movies','games'],'family')]].filter(d=>d[3]>0);
 if(!decks.length)return '';
 return '<h2>Trivia Night<small>a big screen and phones as buzzers, free</small></h2><div class="rowwrap"><div class="track filled trivia-row">'+decks.map(([t,sub,q,c,door])=>'<a class="card" href="'+BASE+'trivia/?'+q+'"'+(door?' onclick="return triviaDoor(this)"':'')+' title="Start '+esc(t)+' on this screen"><div class="p gen" style="--h:'+hue(t)+'"><b>?</b><span>'+esc(t)+'</span><small>'+c.toLocaleString()+' questions</small></div><div class="t"><b>'+esc(t)+'</b><small>'+esc(sub)+'</small></div></a>').join('')+'</div></div>'}
const TRACKS={},FILLED=new Set(),SHELF_CAP=36;
function cards(list,key){const cap=key.indexOf(':')>0?SHELF_CAP:list.length;let h=list.slice(0,cap).map(s=>card(s,key)).join('');if(list.length>cap)h+='<div class="card endcard" role="button" tabindex="0" onclick="seeAll(\\''+esc(key)+'\\')" onkeydown="if(event.key===\\'Enter\\')seeAll(\\''+esc(key)+'\\')"><div class="p"><b>+'+(list.length-cap)+'</b><span>See all '+list.length+'</span></div></div>';return h}
function seeAll(key){const i=key.indexOf(':');const k=key.slice(0,i),v=key.slice(i+1);if(k==='type')state.type=v;else if(k==='tag')state.tag=v;else if(rowName(key))state.row=key;else return;listSync();render();window.scrollTo(0,0)}
function fillTrack(t){const key=t.dataset.key,list=TRACKS[key];if(!list)return;t.innerHTML=cards(list,key);t.classList.add('filled');FILLED.add(key)}
const trackIO=window.IntersectionObserver?new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){trackIO.unobserve(e.target);fillTrack(e.target)}},{rootMargin:'600px 0px'}):null;
function fillNear(){const vh=innerHeight;document.querySelectorAll('.track:not(.filled)').forEach(t=>{const r=t.getBoundingClientRect();if(r.top<vh+600&&r.bottom>-600)fillTrack(t)})}
function watchTracks(){document.querySelectorAll('.track:not(.filled)').forEach(t=>trackIO?trackIO.observe(t):fillTrack(t));fillNear()}
window.addEventListener('scroll',()=>{if(state.fillT)return;state.fillT=setTimeout(()=>{state.fillT=null;fillNear()},120)},{passive:true});
function slide(id,dir){const t=$(id);if(!t)return;const step=168;t.scrollBy({left:dir*Math.max(step,Math.floor((t.clientWidth-120)/step)*step),behavior:'smooth'})}
// Re-rendering replaces the whole page, so remember where each shelf was scrolled and put it back (no animation).
function blip(host){const h=host||$('main');if(!h||matchMedia('(prefers-reduced-motion: reduce)').matches)return;const b=document.createElement('div');b.className='blip';h.appendChild(b);setTimeout(()=>b.remove(),200)}
function keepTracks(fn){const pos={};document.querySelectorAll('.track').forEach(t=>{pos[t.id]=t.scrollLeft});const y=window.scrollY;fn();document.querySelectorAll('.track').forEach(t=>{if(pos[t.id]){t.style.scrollBehavior='auto';t.scrollLeft=pos[t.id];t.style.scrollBehavior=''}});window.scrollTo(0,y)}
/* A list has its own address (audit of 20 Nov 2026, A4): the filters and the search ride in the query string, so Back stays on the site and a list can be bookmarked or shared. listSync writes the address after a change; fromAddress reads it at the start and on Back or Forward. */
${LIST_SRC}
function listUrl(){return (ROUTES==='path'?'/':location.pathname)+listQuery(state)+(ROUTES==='path'?'':'#')}
function listTitle(){const n=(state.moment&&momentName(state.moment))||(state.row&&rowName(state.row))||state.type||state.tag||state.genre||state.network||state.decade||(state.q.trim()?'Search':'');return (n?n+' · ':'')+SITE}
function listSync(replace){if(state.show||state.view)return;if(listQuery(state)!==location.search)history[replace?'replaceState':'pushState'](null,'',listUrl());document.title=listTitle()}
function listFromUrl(){const f=listRead(location.search,SORTS.map(x=>x[0]));if(f.type==='Late Night'&&!ME.adult)f.type='';if(!listQuery(f))f.sort=state.sort;Object.assign(state,f);const q=$('q');if(q&&q.value.trim()!==state.q)q.value=state.q}
function fromAddress(){const s=slugFromUrl();if(!s)listFromUrl();go(s,true)}
function typed(){if(state.show||state.view){go('');return}listSync(/[?&]q=/.test(location.search));render()}
/* A search or filter that finds nothing says so, and a search offers the titles one typing slip away (audit of 20 Nov 2026, A10). The 18+ shows stay out while the door is closed. */
${NEAR_SRC}
function noMatch(){if(state.moment)return momentElse(state.moment);const q=state.q.trim(),filt=[state.type,state.tag,state.genre,state.network,state.decade].filter(Boolean);if(!q)return '<div class="nomatch"><p>No shows fit '+(filt.length>1?'these filters together':'this filter')+'. Press Clear to start over.</p></div>';const pool=SHOWS.filter(s=>!gated(s)).filter(s=>!s.radio),near=nearTitles(q,pool.map(s=>s.show),6).map(i=>pool[i]);return '<div class="nomatch"><p>Nothing matches <b>“'+esc(q)+'”</b>'+(filt.length?' in '+esc(filt.join(', ')):'')+'. '+(near.length?'Closest titles:':'Check the spelling, or press Clear and browse.')+'</p></div>'+(near.length?'<div class="grid">'+near.map(s=>card(s,'grid')).join('')+'</div>':'')+gamesSlot(q)}
// The ripple (Bryan, 26 Nov 2026: "i dont want the static stalesness ... a ripple that acts upon things to gently change whats seen",
// "go pls" for daily and gentle). The kind rows on the home page (sitcoms, animation, the tags) are no longer in the very same order
// every day. The first three cards of a row stay: the best known lead, always. Each card after them drifts up to five places
// forward or back, and one show from deep in the row (past the twelfth card) gets the fifth place as the day's guest, so a show
// that was out of sight gets a turn. It moves by the day, not by the reload: the same day draws the same wall, so a show seen at
// noon is where it was in the evening. Which shows are in a row, and the order of the rows, are untouched (H4). Continue watching,
// My List, Recently added and Top rated are not rippled: their order is their meaning.
// Who leads a home row (Bryan, 26 Nov 2026: "Yes, build it"): the shows most people have rated (TMDB's vote count, kept in the
// catalog as votes), the nearest thing we have to "best known", then the ones with the most episodes. Before, a row was led by
// episode count alone, so Horrid Henry (250 episodes) stood ahead of The Simpsons. A show with no count sorts as it did.
// A show with only a few episodes (fewer than 6) never leads a row of fuller shows, however many people rated it (Bryan, 26 Nov
// 2026: "dont want shows with 1 ep in the first rows"); a row of single films or specials sorts among its own.
// A taste (Bryan, 26 Nov 2026: "if we cant fill those shows that have very low numbers they need to be used in a different way",
// then "O3 and all four rows"): a series with fewer than 6 playable episodes. It leaves the main rows for its own row, Just a taste,
// and the Live TV channel One Night Only; it still opens from search. Rows of single pieces (TV movies, specials) are left as they are.
const ONE_PIECE=new Set(['TV Movies','Specials']);
function taste(s){return (s.eps||0)<6}
// Four rows of shows we hold well (6 or more episodes here and at least half the run), each a different way to say people value it;
// the numbers were tried twice on the real catalog (audit/voidverse/owner-shots/row-leads/HITS-AND-ONE-OFFS.md).
function heldWell(s){return s.eps>=6&&(!s.total||s.eps>=s.total/2)}
const HELD_ROWS=[
 ['Cult favourites','cult',(s)=>heldWell(s)&&s.eps>=10&&(s.rating||0)>=7.8&&(s.votes||0)>=200&&(s.votes||0)<=3000&&+s.year&&+s.year<=2012],
 ['Original hits','originals',(s)=>heldWell(s)&&+s.year&&+s.year<2000&&(s.votes||0)>=100],
 ['Surprise hits','surprise',(s)=>heldWell(s)&&s.runs&&s.runs<=2&&(s.rating||0)>=7.5&&(s.votes||0)>=300],
 ['Whole runs','whole',(s)=>s.eps>=6&&s.total&&s.eps>=s.total&&(s.votes||0)>=30]];
// The rows with a rule of their own. One test says what is in a row, for the home page's row, for its heading and for its See all
// (?row=cult), so the three can never disagree. The home page draws the first 40; the heading counts the whole row (Bryan, 28 Nov
// 2026, in the Voidverse plan chat, on why five rows all said "40 shows": "Yes, send it").
const OWN_ROWS=HELD_ROWS.concat([['Just a taste','taste',taste]]);
function rowName(key){const r=OWN_ROWS.find(x=>x[1]===key);return r?r[0]:''}
function inRow(s,key){const r=OWN_ROWS.find(x=>x[1]===key);return !!(r&&s.poster&&!s.slug.startsWith('movie-')&&!ONE_PIECE.has(s.type)&&r[2](s))}
function rowShows(key){return VIS().filter(s=>inRow(s,key)).sort(byKnown)}
function byKnown(a,b){const FEW=6;return ((b.eps>=FEW)-(a.eps>=FEW))||(b.votes||0)-(a.votes||0)||b.eps-a.eps}
function ripHash(s){let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return h>>>0}
function rippleDay(){const d=new Date();return d.getFullYear()*372+d.getMonth()*31+d.getDate()}
function ripple(list,key,day){const KEEP=3,DRIFT=5,DEEP=12;if(list.length<=KEEP+DRIFT)return list;if(day==null)day=rippleDay();const rest=list.slice(KEEP).map((s,i)=>({s,i,v:i+ripHash(day+'|'+key+'|'+s.slug)%(2*DRIFT+1)-DRIFT}));rest.sort((a,b)=>a.v-b.v||a.i-b.i);const out=list.slice(0,KEEP).concat(rest.map(x=>x.s));if(list.length>DEEP+1){const deep=list.slice(DEEP),full=deep.filter(s=>!(s.eps<6)),pool=full.length?full:deep;const guest=pool[ripHash(day+'|guest|'+key)%pool.length];out.splice(out.indexOf(guest),1);out.splice(KEEP+1,0,guest)}return out}
function browse(){let list=filtered();if(!state.q)list=list.filter(s=>!hidden(s));const any=state.type||state.genre||state.network||state.decade||state.tag||state.q||state.moment||state.row;
 const bar=filterBar(list);
 let h='';
 if(any){
  if(state.q&&state.q.length>=3&&state.q!==state.lastQ){clearTimeout(state.qT);const q=state.q,n=list.length;state.qT=setTimeout(()=>{state.lastQ=q;track('search',{q,n})},1200)}
  h=bar+'<div class="chips">'+[['moment',state.moment&&momentName(state.moment)],['row',rowName(state.row)||state.row],['type',state.type],['tag',state.tag],['genre',state.genre],['network',state.network],['decade',state.decade]].filter(x=>x[1]).map(([k,v])=>'<span class="chip on" onclick="pick(\\''+k+'\\',\\'\\')">'+esc(v)+' ✕</span>').join('')+(state.q?'<span class="chip on" onclick="pick(\\'q\\',\\'\\')">“'+esc(state.q)+'” ✕</span>':'')+'</div>';
  const sig=[state.moment,state.row,state.type,state.tag,state.genre,state.network,state.decade,state.q,state.sort].join('|');if(sig!==state.gridSig){state.gridSig=sig;state.gridN=0}const N=state.gridN||60;
  h+=!list.length?noMatch():'<div class="grid">'+list.slice(0,N).map(s=>card(s,'grid')).join('')+'</div>'+(list.length>N?'<p class="moreline"><button class="btn" onclick="state.gridN='+(N+60)+';render()">Show '+Math.min(60,list.length-N)+' more of '+list.length+'</button></p>':'');
 } else {
  // 1. Live TV first (B, 25 Oct 2026: the home page opens on a channel already playing, nothing in the way; the wall of 158 featured shows is gone)
  // .home-top holds them so a wide, short window can put On now beside the TV (decision H10); it is a plain block everywhere else
  h+='<div class="home-top">';
  h+='<section class="home-tv" id="htv"></section><div id="onnow">'+onNowHtml()+'</div>'+momentHome();
  h+='</div>';
  // Play together (decision H9) right after, so a moment that is on keeps its place under Live TV (B, 22 Nov 2026, layout B)
  h+=togetherHome();
  // 2. yours
  const cont=histShows().slice(0,30);if(cont.length)h+=shelf('Continue watching',cont,'continue');
  const mine=listShows();if(mine.length)h+=shelf('My List',mine,'list');
  // 3. the first rows: well-known kinds, right under the TV; the rest of the rows follow further down
  const done=new Set();const put=(kind,name)=>{const key=kind+':'+name;if(done.has(key))return;done.add(key);const rows=list.filter(s=>kind==='tag'?(s.tags||[]).includes(name):s.type===name);const art=rows.filter(s=>s.poster&&(ONE_PIECE.has(name)||!taste(s))).sort(byKnown);if(art.length)h+=shelf(name,ripple(art,key),key,rows.length)};
  for(const t of ['90s Sitcoms','Animated','Adult Swim','Documentary & Geographic'])put('type',t);
  // 3b. shows we hold well that people value, in place of the known names we only have a taste of (decision H20)
  for(const [title,key] of HELD_ROWS){const l=rowShows(key);if(l.length>=6)h+=shelf(title,ripple(l.slice(0,40),key),key,l.length)}
  // 4. the donation box, below the first rows
  h+='<div class="support'+(state.supportOpen?' open':'')+'"><img class="cross" src="'+BASE+'assets/brand/cash-cross.png" alt=""><div class="sp"><b>${BRAND} is free and stays free.</b> <span class="l2">Donations fund the real-world work of CASH.</span><div class="more">The shows belong to the Internet Archive; what we add is a better way to find and watch them. That is CASH\\'s work: finding ways for people to have good things that fit a busy life and a budget stretched to the max. No set amount, never required. If that is work worth supporting, give back and be part of it. <a onclick="go(\\'cash\\')">Our work in the community →</a> · <a href="https://cashvalues.org" target="_blank" rel="noopener">cashvalues.org ↗</a></div></div><span class="acts"><a class="btn donate" data-void-donate href="'+DONATE+'" target="_blank" rel="noopener">♥ Donate to CASH</a><a class="btn" data-void-donate="monthly" href="'+DONATE_MONTHLY+'" target="_blank" rel="noopener">↻ Give monthly</a><button class="btn ghost sm" onclick="state.supportOpen=!state.supportOpen;render()">'+(state.supportOpen?'Less':'More')+'</button></span></div>';
  // 4b. Trivia Night, right under the donation box
  if(TRIVIA)h+=triviaRow();
  h+='<div id="promohome"></div>';
  // 5. genres and filters
  h+='<h2>Find something<small>pick a genre, a network, a row or a collection</small></h2>'+bar;
  // 6. the rows, in all their splendor
  const recent=VIS().filter(s=>s.poster).sort((a,b)=>(b.added||'').localeCompare(a.added||'')).slice(0,30);
  h+=shelf('Recently added',recent,'recent');
  // 6b. one small card for another voidtv.net area (PLAY, Trivia, University...), the next one on each visit (assets/brand/areas/areas.js)
  h+='<div class="va-slot" data-void-areas-ad></div>';
  const top=VIS().filter(s=>s.rating&&s.poster).sort((a,b)=>b.rating-a.rating||b.eps-a.eps).slice(0,30);
  h+=shelf('Top rated',top,'top');
  // 6a. Just a taste: one or two episodes of shows people know, out of the main rows, best known first (decision H20)
  {const l=rowShows('taste');if(l.length)h+=shelf('Just a taste',l.slice(0,40),'taste',l.length)}
  for(const [kind,name] of HOME_ORDER)put(kind,name);
  for(const [tag] of counts('tags'))put('tag',tag);
  for(const t of TYPES)put('type',t);
  if(!ME.adult&&SHOWS.some(isAdult))h+='<section class="doorcard"><img src="'+BASE+'assets/brand/ui/doors/latenight.png" alt=""><div><b>Late Night</b><p>The after-dark shelf. Adults only, behind its own door.</p></div><button class="btn gold" onclick="adultGate(()=>seeAll(\\'type:Late Night\\'))">Enter 18+</button></section>';
  else if(ME.adult)h+='<p class="leave">Late Night is open on this browser. <span onclick="leaveAdult()">Close the door</span></p>';
 }
 const oldTv=!any?document.querySelector('.home-tv.htv-on'):null;if(!oldTv)killPlayer();$('main').innerHTML=h;if(!any){const nt=$('htv');if(oldTv&&nt)nt.replaceWith(oldTv);else{HTV.introDone=false;homeTvStart()}}}
const SKIP_GENRES=new Set(['Kids','TV Movie','News']);
// A row with a rule of its own (Cult favourites and the rest, H20) opens best known first, so its first choice says so and not
// "Most episodes" (Bryan, 29 Nov 2026: "fix the sort label too").
function sortName(v,n){return v==='eps'&&rowName(state.row)&&!state.moment?'Best known first':n}
const SORTS=[['eps','Most episodes'],['rating','Top rated'],['year','Newest'],['old','Oldest'],['added','Recently added'],['az','A to Z']];
function menuToggle(k,ev){if(ev)ev.stopPropagation();state.menu=state.menu===k?null:k;render()}
function pick(k,v,ev){if(ev)ev.stopPropagation();state[k]=v;state.menu=null;if(k==='q'&&$('q'))$('q').value=v;listSync(k==='sort');render();if(k!=='sort')window.scrollTo(0,0)}
document.addEventListener('click',()=>{if(state.menu){state.menu=null;render()}});
function dd(key,label,opts,current,isSort){const open=state.menu===key;const cur=opts.find(o=>o[0]===current);
 return '<div class="dd'+(open?' open':'')+(current&&!isSort?' set':'')+'"><button type="button" onclick="menuToggle(\\''+key+'\\',event)">'+(isSort?'<small>Sort</small> ':'')+esc(cur?(cur[2]||cur[0]):label)+'<i class="ico chevron-down sm"></i></button>'
 +(open?'<div class="panel" onclick="event.stopPropagation()">'+(!isSort?'<div class="opt'+(current?'':' on')+'" onclick="pick(\\''+key+'\\',\\'\\',event)">'+esc(label)+'</div>':'')+opts.map(([v,n,txt])=>'<div class="opt'+(current===v?' on':'')+'" onclick="pick(\\''+key+'\\',\\''+esc(v)+'\\',event)"><span>'+esc(txt||v)+'</span>'+(n!=null?'<small>'+n+'</small>':'')+'</div>').join('')+'</div>':'')+'</div>'}
function filterBar(list){const series=SHOWS.filter(t=>!t.radio&&!t.slug.startsWith('movie-')&&!hidden(t)&&!gated(t));const pop=VIS();const tally=(key,src)=>{const m={};for(const t of src){const v=key==='genres'||key==='tags'?(t[key]||[]):[t[key]];for(const x of v)if(x)m[x]=(m[x]||0)+1}return Object.entries(m).sort((a,b)=>b[1]-a[1])};
 const rows=TYPES.map(t=>[t,SHOWS.filter(s=>s.type===t&&!hidden(s)&&!gated(s)).length]).filter(x=>x[1]);
 const genres=tally('genres',pop).filter(([g])=>!SKIP_GENRES.has(g));
 const nets=tally('network',pop).filter(([,c])=>c>=2).slice(0,40);
 const decs=[['1950s'],['1960s'],['1970s'],['1980s'],['1990s'],['2000s'],['2010s'],['2020s']].map(([d])=>[d,series.filter(t=>decade(t.year)===d).length]).filter(x=>x[1]);
 const any=state.type||state.genre||state.network||state.decade||state.tag||state.q;
 return '<div class="bar">'+dd('type','All rows',rows,state.type)+dd('tag','All collections',tally('tags',pop),state.tag)+dd('genre','All genres',genres,state.genre)+dd('network','All networks',nets,state.network)+dd('decade','All decades',decs,state.decade)+dd('sort','Sort',SORTS.map(([v,n])=>[v,null,sortName(v,n)]),state.sort,true)
 +(any?'<button type="button" class="clear" onclick="goHome()"><i class="ico close sm"></i>Clear</button>':'')+'<span class="count">'+list.length+' shows · '+list.reduce((n,s)=>n+s.eps,0)+' episodes</span></div>'}
function finder(){const series=VIS().filter(t=>!t.slug.startsWith('movie-'));const tally=(key)=>{const m={};for(const t of series){const v=key==='genres'?(t.genres||[]):[t[key]];for(const x of v)if(x)m[x]=(m[x]||0)+1}return Object.entries(m).sort((a,b)=>b[1]-a[1])};
 const pills=(key,list)=>'<span class="pills">'+list.map(([v,c])=>'<span class="chip'+(state[key]===v?' on':'')+'" onclick="state.'+key+'=\\''+esc(v)+'\\';render();window.scrollTo(0,0)">'+esc(v)+(c?'<small>'+c+'</small>':'')+'</span>').join('')+'</span>';
 const genres=tally('genres').filter(([g])=>!SKIP_GENRES.has(g)).slice(0,14);const nets=tally('network').filter(([,c])=>c>=4).slice(0,16);const decs=[['1950s'],['1960s'],['1970s'],['1980s'],['1990s'],['2000s'],['2010s'],['2020s']].map(([d])=>[d,series.filter(t=>decade(t.year)===d).length]).filter(x=>x[1]);
 return '<div class="finder"><div class="frow"><span class="lbl">Genre</span>'+pills('genre',genres)+'</div><div class="frow"><span class="lbl">Network</span>'+pills('network',nets)+'</div><div class="frow"><span class="lbl">Decade</span>'+pills('decade',decs)+'</div></div>'}
async function watch(slug){await go(slug);const s=state.show;if(s&&s.slug===slug&&s.seasons){const r=resume(s);play(r.se,r.e)}}
let VP=null,TVCUR=null;
// Bumping the load token first makes a load() that is still waiting for the Archive lookup give up when it wakes, so a viewer
// who presses Play and leaves the page cannot leave a detached video that starts by itself (destroy() alone does not stop it).
function killPlayer(){if(VP){const p=VP;VP=null;p._token=(p._token||0)+1;try{p.destroy()}catch(e){}}}
function filesFor(ep){const out=[];const add=(item,p,url,f,m,nd)=>{if(!url&&item&&p)url='https://archive.org/download/'+item+'/'+p;if(!url)return;if(!item||!p){const t=url.split('/download/')[1]||'';const k=t.indexOf('/');if(k>0){item=item||t.slice(0,k);p=p||t.slice(k+1)}}out.push({url:url,item:item,path:p,format:f||'',mbps:m||null,needs:nd||(url.toLowerCase().endsWith('.mkv')?'mkv':'')})};add(ep.item,ep.p,ep.url,ep.f,ep.m,ep.nd);(ep.alt||[]).forEach(a=>add(a.i,a.p,'',a.f,a.m,a.n));return out}
function vpEvent(e,p){const c=(e.type==='summary'&&e.ctx)||(p&&p._ctx)||{};const base={slug:c.slug,ep:c.ep};if(e.type==='started'){sentryNote('warm',{});vpMetric('started',e,base)}if(e.type==='stall'||e.type==='freeze'||e.type==='drift'||e.type==='action'||e.type==='switch'||e.type==='recovered'||e.type==='silent'||e.type==='silent-final')track('act',Object.assign({x:'pq:'+e.type+(e.step?':'+e.step:'')+(e.kind?':'+e.kind:'')+(e.to?'>'+e.to:'')},base,e.type==='stall'?{pos:Math.round((e.ahead||0)*10)/10}:null));if(e.type==='load'&&p)p._pqn=null;const pq=e.type==='avlag'?{n:Math.round(Math.abs(e.gap||0)*1000)}:e.type==='hitch'?{n:Math.round(e.ms||0)}:e.type==='lowfps'?{n:Math.round((e.presentedFps||0)*10),pos:Math.round((e.sourceFps||0)*10)}:e.type==='decodelag'?{n:Math.round((e.droppedShare||0)*1000),pos:Math.round((e.decodedFps||0)*10),dur:Math.round((e.sourceFps||0)*10)}:e.type==='user-avsync'?{pos:Math.round(e.position||0),n:Math.round((e.sourceFps||0)*10),dur:Math.round((e.presentedFps||0)*10)}:null;if(pq){const k=p?(p._pqn||(p._pqn={})):{};k[e.type]=(k[e.type]||0)+1;if(k[e.type]<=(e.type==='avlag'||e.type==='hitch'?5:e.type==='user-avsync'?3:2))track('act',Object.assign({x:'pq:'+e.type},base,pq))}if(e.type==='user-avsync'&&p){try{const S=window.Sentry;if(S&&S.captureMessage&&(p._avs=(p._avs||0)+1)<=3)S.captureMessage('Viewer saw sound out of sync: '+(c.slug||'?'),{level:'info',tags:{show:c.slug||'',episode:c.ep||'',server:e.server||'',source:e.source||'',file_fps_estimate:String(e.sourceFps==null?'':e.sourceFps)},extra:Object.assign({stamp:e},vpExtra(p.diagnostics())),fingerprint:['avsync',c.slug||'']})}catch(x){}}if(e.type==='lookup-failed')track('act',Object.assign({x:'pq:lookup-failed'},base));if(e.type==='failed')track('error',Object.assign({x:c.item||'',n:e.cause==='network'?2:e.cause==='format'?(e.code===3?3:4):(e.code||0),cause:e.cause||'',reason:e.reason||''},base));if(e.type==='recovered'&&p&&!p._tq)p._tq=setTimeout(()=>vpTrouble(p,'during'),30000);if(e.type==='summary'){vpTrouble(p,'end',c);vpMetric('summary',e,base)}}
function vpMetric(k,e,base){try{if(k==='started'){track('act',Object.assign({x:'pq:started',n:Math.round(e.ms)||0},base));return}const m=e.summary||{};if(m.startupMs==null&&!(m.watchMs>0))return;const f=e.frames||{};const o={x:'pq:summary',pos:Math.round((m.rebufferRatio||0)*1000),dur:Math.round(m.watchMs||0)};if(f.total>0)o.n=Math.round((f.dropped||0)*1000/f.total);track('act',Object.assign(o,base));flushEv()}catch(x){}}
function vpExtra(d){return{timeline:d.decisions,recent:(d.events||[]).slice(-25),summary:d.summary,failure:d.failure,env:d.env,source:d.source,size:d.size,frames:d.frames,pageDrawing:d.pageDrawing,time:d.time,ahead:d.ahead,readyState:d.readyState,networkState:d.networkState,error:d.error,ua:d.ua}}
function vpTrouble(p,why,ctx){try{if(!p||!window.Sentry||!Sentry.captureMessage)return;const d=p.diagnostics(),m=d.summary||{};if(!(m.freezes||m.drifts||m.switches||m.actions||m.stalls>2||m.avlags||m.hitches>2||m.lowfps||m.decodelags))return;p._sent=(p._sent||0)+1;if(p._sent>2)return;const c=ctx||p._ctx||{};Sentry.captureMessage('Playback trouble: '+(c.slug||'?'),{level:'warning',tags:{show:c.slug||'',episode:c.ep||'',when:why,freezes:String(m.freezes),drifts:String(m.drifts),stalls:String(m.stalls),avlags:String(m.avlags||0),hitches:String(m.hitches||0),lowfps:String(m.lowfps||0),decodelag:String(m.decodelags||0),file_fps_estimate:String(m.sourceFps==null?'':m.sourceFps),fixes:String(m.actions),worked:String(m.recovered),switches:String(m.switches),server:d.source?d.source.url.split('/')[2]:''},extra:vpExtra(d),fingerprint:['trouble',c.slug||'']})}catch(x){}}
function vpReport(d,p,kind){try{if(!p)return;if(kind==='avsync'){const a=d&&d.avsync;if(!a||p._repAv===String(a.at))return;p._repAv=String(a.at);vpEvent(Object.assign({},a,{type:'user-avsync'}),p);return}const f=(d&&d.failure)||{},key=String(f.at||0);if(p._rep===key)return;p._rep=key;const c=p._ctx||{};track('report',{slug:c.slug,ep:c.ep,x:'fail:'+(f.cause||'?')+':'+(f.reason||'?')+' '+(c.item||''),cause:f.cause||'',diag:vpExtra(d||{})})}catch(x){}}
// INSTALL (Bryan, 25 Oct 2026): browsers that offer installing a site get an Install button in the header; iPhone and iPad Safari, which
// have no install prompt, get one line on adding voidtv.net to the home screen. The tiny service worker (sw.js, no caching) makes the offer possible.
let INST=null;const instIOS=()=>/iphone|ipad|ipod/i.test(navigator.userAgent)&&!navigator.standalone;const instDone=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
function instShow(){const ok=!instDone()&&!!(INST||instIOS());const b=document.getElementById('inst'),bar=document.getElementById('instbar');let x=false;try{x=MEM.get('voidtv:install-x')==='1'}catch(_){}if(b)b.hidden=!ok;if(bar)bar.hidden=!ok||x||innerWidth>600}
function instClose(){try{MEM.set('voidtv:install-x','1')}catch(_){}const bar=document.getElementById('instbar');if(bar)bar.hidden=true}
addEventListener('beforeinstallprompt',(e)=>{e.preventDefault();INST=e;instShow()});addEventListener('appinstalled',()=>{INST=null;instShow()});setTimeout(instShow,0);
async function installApp(){if(INST){INST.prompt();try{await INST.userChoice}catch(_){}INST=null;instShow();return}if(instIOS())alert('To add voidtv.net to your home screen: tap the Share button, then Add to Home Screen.')}
if('serviceWorker' in navigator&&location.protocol==='https:')addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>{})});
try{if(REMOTE_ON&&sessionStorage.getItem('voidtv-remote-room'))addEventListener('load',()=>remoteOpen(true));if(REMOTE_ON&&sessionStorage.getItem('voidtv-party'))addEventListener('load',()=>partyOpen(true))}catch(_){}
function mkPlayer(host,o){if(!window.VoidPlayer){host.innerHTML='<div class="loading">The player did not load. Refresh the page.</div>';return null}return VoidPlayer.create(host,Object.assign({globalKeys:true,storageKey:'voidtv',onEvent:vpEvent,syncButton:!!state.dbg},o||{}))}
function nextEp(){const s=state.show;if(!s||!s.seasons||!s.seasons[state.se])return null;const se=s.seasons[state.se];if(state.e+1<se.episodes.length)return se.episodes[state.e+1];return s.seasons[state.se+1]?s.seasons[state.se+1].episodes[0]:null}
function prevEp(){const s=state.show;if(!s||!s.seasons)return;if(state.e>0)play(state.se,state.e-1);else if(state.se>0)play(state.se-1,s.seasons[state.se-1].episodes.length-1)}
function mountShow(s,se,ep,autoplay){const host=$('vph');if(!host)return null;
 VP=mkPlayer(host,{onNext:()=>{if(nextEp())next()},onPrev:()=>prevEp(),onReport:vpReport,onEnded:async(p)=>{const nx=nextEp(),cur=p._cur;if(nx&&await p.upNext(nx.name,10)&&VP===p&&p._cur===cur)next()}});
 if(!VP)return null;
 VP._slug=s.slug;bindEpisodeEvents(VP);
 const at=startAtFor(s,ep);
 if(autoplay)loadEp(VP,s,se,ep,{at});else idleEp(VP,s,se,ep,at);
 return VP.v}
// One player per visit to a show (SP-020; DESIGN.md step 2 of the contract: create once, load() per episode). Next, previous
// and a click in the episode list swap the episode inside the player that is already there (swapEpisode), so the player
// element stays in the page and a viewer in fullscreen stays in fullscreen. Only a different show, or another page,
// builds a new player. p._cur names the episode that is loaded right now; every listener reads it when the event
// happens, so play, tick, end and the resume position never name the wrong episode.
// Opening a show page does not touch the Archive (SP-026): the player waits, with the show's picture as its poster,
// until the viewer presses play (or picks an episode, or presses Play on a card). Only then does it look up servers and start.
function startAtFor(s,ep){if(state.seekTo){const t=state.seekTo;state.seekTo=0;return t}const hr=ME.history[s.slug];return hr&&hr.se===state.se&&hr.e===state.e&&hr.pos>20&&(!ep.min||hr.pos<ep.min*60-30)?hr.pos:0}
function loadEp(p,s,se,ep,o){const epk=se.season+'x'+ep.n,v=p.v;
 if(p.ep&&p._cur&&!v.ended){try{if(typeof p._emitSummary==='function')p._emitSummary();else p._emit({type:'summary',summary:p.core.summary(),at:performance.now()})}catch(x){}}
 const up=p.ui&&p.ui.card&&!p.ui.card.hidden&&p.ui.card.classList.contains('upnext')?p.ui.card.querySelector('[data-c=stop]'):null;if(up)up.click();
 clearTimeout(p._tq);p._tq=0;p._sent=0;
 p._cur={slug:s.slug,se:state.se,e:state.e,epk,file:(ep.item||'')+' '+(ep.url||'').slice(-90)};
 p._ctx={slug:s.slug,ep:epk,item:ep.item||''};p._lastSave=Date.now();
 delete v.dataset.tr;delete v.dataset.lt;
 v.addEventListener('loadeddata',()=>v.removeAttribute('poster'),{once:true});
 const n=p._loadN=(p._loadN||0)+1;p.play=function(){};
 const r=Promise.resolve(p.load({id:s.slug+'/'+epk,title:'S'+String(se.season).padStart(2,'0')+'E'+String(ep.n).padStart(2,'0')+' · '+ep.name,show:s.show,files:filesFor(ep),artwork:s.poster||''},{startAt:o.at||0,autoplay:true}));radioScreen(p,s,ep);
 const done=()=>{if(p._loadN===n&&Object.prototype.hasOwnProperty.call(p,'play'))delete p.play};r.then(done,(e)=>{done();throw e});
 if(o.feel&&typeof p._status==='function')p._status('Starting…',8000);
 return r}
function idleEp(p,s,se,ep,at){try{p.v.poster=s.backdrop||s.poster||''}catch(e){}
 p._ctx={slug:s.slug,ep:se.season+'x'+ep.n,item:ep.item||''};
 p.play=function(){loadEp(p,s,se,ep,{at,feel:true})}}
// "Enjoying voidtv.net?" (B, 18 Nov 2026: "just are you enjoying" the site; one button, no "Not really": "if you're not enjoying it you're not on the site").
// Asked after someone watched a while (10 minutes this visit, a paused show after that, or an episode played to its end), at most once a
// month per device, and it fades if ignored. The footer link opens it any time. A tap sends one anonymous act event (x enjoy, the show
// just watched); HQ > Analytics counts them. Never during playback, never on another profile (Kids has its own rules).
let ENJOY_W=0;
function enjoyDue(){try{return Date.now()-(+localStorage.getItem('voidtv:enjoy')||0)>30*864e5}catch(e){return false}}
function enjoyMark(){try{localStorage.setItem('voidtv:enjoy',String(Date.now()))}catch(e){}}
function enjoyAsk(slug,ended){if(!ENJOY_ON||(!ended&&ENJOY_W<10)||!enjoyDue()||document.getElementById('enjoy'))return;enjoyMark();enjoyCard(slug,true)}
function enjoyCard(slug,fade){if(!ENJOY_ON)return;const old=document.getElementById('enjoy');if(old)old.remove();const d=document.createElement('div');d.id='enjoy';d.className='enjoy';d.setAttribute('role','dialog');d.setAttribute('aria-label','Enjoying voidtv.net?');
 const x=document.createElement('button');x.className='enjoy-x';x.setAttribute('aria-label','Close');x.textContent='×';x.onclick=()=>d.remove();
 const q=document.createElement('b');q.textContent='Enjoying voidtv.net?';const y=document.createElement('button');y.className='btn gold';y.textContent='Yes, I am';
 y.onclick=()=>{clearTimeout(d._t);enjoyMark();track('act',{slug:slug||'',x:'enjoy'});flushEv();d.innerHTML='';d.appendChild(x);const t=document.createElement('b');t.textContent='Thanks, that means a lot.';const l=document.createElement('p');l.textContent='If you found this service helpful, please think of donating to keep it running and to make more services like this possible. Every donation goes to CASH (cashvalues.org) and feeds its mission in the real world.';const a=document.createElement('a');a.className='btn donate';a.href=DONATE;a.target='_blank';a.rel='noopener';a.textContent='♥ Donate to CASH';d.appendChild(t);d.appendChild(l);d.appendChild(a)};
 d.appendChild(x);d.appendChild(q);d.appendChild(y);document.body.appendChild(d);if(fade)d._t=setTimeout(()=>{d.classList.add('out');setTimeout(()=>d.remove(),600)},25000)}
function bindEpisodeEvents(p){const v=p.v;
 v.addEventListener('play',()=>{const c=p._cur;if(!c||v.dataset.tr)return;v.dataset.tr=1;v.dataset.lt=Date.now();track('play',{slug:c.slug,ep:c.epk,x:c.file})});
 v.addEventListener('timeupdate',()=>{const c=p._cur,now=Date.now();if(c&&v.dataset.tr&&now-(+v.dataset.lt||0)>=60000){v.dataset.lt=now;ENJOY_W++;track('tick',{slug:c.slug,ep:c.epk,pos:v.currentTime,dur:v.duration||0,x:dropX(v)})}});
 v.addEventListener('pause',()=>{const c=p._cur;if(c&&!v.ended)enjoyAsk(c.slug,false)});
 v.addEventListener('ended',()=>{const c=p._cur;if(c){track('end',{slug:c.slug,ep:c.epk,pos:v.currentTime,dur:v.duration||0});enjoyAsk(c.slug,true)}});
 v.addEventListener('play',()=>{const c=p._cur;if(!c||!state.show||state.show.slug!==c.slug||state.se!==c.se||state.e!==c.e)return;const r=ME.history[c.slug];if(!r||r.se!==c.se||r.e!==c.e)remember()});
 v.addEventListener('timeupdate',()=>{const c=p._cur;if(!c)return;const t=Date.now();if(t-(p._lastSave||0)>5000){p._lastSave=t;const r=ME.history[c.slug];if(r&&r.se===c.se&&r.e===c.e&&v.readyState>=2){r.pos=Math.floor(v.currentTime);r.at=t;saveMe()}}})}
function canReuse(s){const h=$('vph');return !!(VP&&VP._slug===s.slug&&h&&VP.root&&vpIn(h)&&document.querySelector('.show .player .vcol'))}
function swapEpisode(s,se,ep){const sh=document.querySelector('.show'),hero=sh.querySelector('.hero');if(hero)hero.remove();
 const had=document.activeElement&&document.activeElement.closest&&document.activeElement.closest('.now');
 const now=sh.querySelector('.now');if(now)now.outerHTML=nowRow(se,ep,s);
 const row=sh.querySelector('.mine-row');if(row)row.outerHTML=mineRow(s,se,ep);
 const old=sh.querySelector('.inep'),x=epXray(s,se,ep);
 if(old){if(x)old.outerHTML=x;else old.remove()}else if(x){const eps=sh.querySelector('.eps');if(eps)eps.insertAdjacentHTML('beforebegin',x)}
 const el=sh.querySelector('.eps');
 if(el){const top=el.scrollTop;el.outerHTML=epsMarkup(s);const n=sh.querySelector('.eps');if(n){n.scrollTop=top;const on=n.querySelector('.ep.on');if(on){const a=on.getBoundingClientRect(),b=n.getBoundingClientRect();if(a.top<b.top||a.bottom>b.bottom)n.scrollTop+=(a.top-b.top)-(b.height-a.height)/2}}}
 if(had){const b=sh.querySelector('.now button');if(b)b.focus({preventScroll:true})}
 loadEp(VP,s,se,ep,{at:startAtFor(s,ep)})}
function epsMarkup(s){const si=state.seView==null?state.se:Math.min(state.seView,s.seasons.length-1);const x=s.seasons[si];
 let h='<div class="eps"><div class="sehead"><select onchange="state.seView=+this.value;epsRefresh()">'+s.seasons.map((z,i)=>'<option value="'+i+'"'+(i===si?' selected':'')+'>Season '+z.season+' · '+z.episodes.length+' episode'+(z.episodes.length===1?'':'s')+((s.vault||[]).filter(v=>v.season===z.season).length?' · '+(s.vault||[]).filter(v=>v.season===z.season).length+' download only':'')+'</option>').join('')+'</select><small>'+s.seasons.length+' season'+(s.seasons.length===1?'':'s')+'</small></div>'
 +epRows(s,x,si)+'</div>';return h}
function epsRefresh(){const s=state.show;const el=document.querySelector('.eps');if(!s||!s.seasons||!el)return;el.outerHTML=epsMarkup(s)}
function epRows(s,x,si){const have=new Set(x.episodes.map(y=>y.n));const vault=(s.vault||[]).filter(v=>v.season===x.season&&!have.has(v.n));
 const rows=[...x.episodes.map((y,ei)=>({n:y.n,h:'<div class="ep '+(si===state.se&&ei===state.e?'on':'')+'" onclick="play('+si+','+ei+')"><span class="n">E'+y.n+'</span><span>'+esc(y.name)+'</span>'+(y.state==='REVIEW'?'<span class="rv">review</span>':'')+(y.r?'<span class="rv dl" title="May not play in every browser">'+esc(y.r)+'</span>':'')+'<span class="m">'+y.min+'m</span></div>'})),
  ...vault.map(v=>({n:v.n,h:'<a class="ep off" href="'+esc(v.url)+'" target="_blank" rel="noopener" title="This copy is '+esc(v.risk)+', which browsers cannot play yet. Download it and open it in VLC."><span class="n">E'+v.n+'</span><span>'+esc(v.name)+'</span><span class="rv dl">download only · '+esc(v.risk)+'</span><span class="m">'+v.min+'m</span></a>'}))].sort((a,b)=>a.n-b.n);
 const other=(s.vault||[]).filter(v=>!s.seasons.some(z=>z.season===v.season));const bySe={};for(const v of other)(bySe[v.season]=bySe[v.season]||[]).push(v);
 const extra=Object.keys(bySe).length?'<div class="vaultnote">'+Object.entries(bySe).map(([se,list])=>'<span>Season '+se+': '+list.length+' episode'+(list.length===1?'':'s')+' on the Archive, download only · <a href="https://archive.org/details/'+esc(list[0].url.split('/download/')[1].split('/')[0])+'" target="_blank" rel="noopener">open the upload ↗</a></span>').join('')+'</div>':'';
 return rows.map(r=>r.h).join('')+extra}
function showView(autoplay){const s=state.show;if(!s.seasons){killPlayer();$('main').innerHTML=(state.loadErr&&state.loadErr.slug===s.slug)?loadFailCard(state.loadErr):'<div class="loading"><span class="signal"></span><span>Searching the Void for '+esc(s.show)+'…</span></div>';return}if(!s.seasons[state.se]){state.se=0;state.e=0}if(!s.seasons[state.se].episodes[state.e])state.e=0;const se=s.seasons[state.se];const ep=se.episodes[state.e];
 if(autoplay&&canReuse(s)){swapEpisode(s,se,ep);return}
 let h='<div class="show"><button class="back" onclick="go(\\'\\')">← Browse</button>';
 if(!autoplay)h+='<div class="hero">'+(s.backdrop?'<img src="'+s.backdrop+'" alt="">':'')+'<div class="t"><b>'+esc(s.show)+'</b>'+(s.overview?'<p>'+esc(s.overview.slice(0,260))+(s.overview.length>260?'…':'')+'</p>':'')+'<div class="g">'+[s.network,s.year,s.genres.join(' · '),s.rating?'★ '+s.rating:'',s.eps+' episodes'].filter(Boolean).join('  ·  ')+'</div></div></div>';
 h+='<div class="player"><div class="vcol"><div class="vpx-host" id="vph"></div>'+nowRow(se,ep,s)+'<p class="hint">Space / K play-pause · ← → 10s · J / L −10 / +30s · N next · F fullscreen · C captions. "review" = the builder is not sure this file is this episode.</p>'+mineRow(s,se,ep)+'</div>'+epXray(s,se,ep);
 h+=epsMarkup(s)+'</div>';
 h+=xray(s)+'</div>';
 killPlayer();$('main').innerHTML=h;mountShow(s,se,ep,autoplay)}
function nowRow(se,ep,s){return '<div class="now"><div><b>S'+String(se.season).padStart(2,'0')+'E'+String(ep.n).padStart(2,'0')+'</b> · '+esc(ep.name)+(ep.state==='REVIEW'?(wfInfo(s,ep)?wfChip():' <span class="rv">review</span>'):'')+'</div><button class="btn" onclick="next()">Next episode <i class="ico next"></i></button>'+wfRow(s,ep)+'</div>'}
function mineRow(s,se,ep){return '<div class="acts mine-row"><span class="mine" data-slug="'+s.slug+'">'+acts(s)+'</span>'+repBtn(s,se,ep)+'<button class="btn" id="share" title="Copy a link to this episode at the current time" onclick="shareMoment()"><i class="ico arrow-up"></i>Share this moment</button><a class="btn" href="'+ep.url+'" target="_blank" rel="noopener" download title="The original file from the Archive, for VLC, a USB stick or a flight" data-t="act" data-x="download" onclick="track(this.dataset.t,{slug:state.show.slug,x:this.dataset.x})"><i class="ico arrow-down sm"></i>Download</a></div>'}
function face(p){const open=state.person===p.id;return '<div class="face'+(open?' on':'')+'" onclick="person('+p.id+')">'+(p.photo?'<img loading="lazy" src="'+p.photo+'" alt="">':'<div class="ph"></div>')+'<b>'+esc(p.name)+'</b><small>'+esc(p.as||'')+'</small></div>'}
function findPerson(s,id){const pool=[...(s.cast||[]),...(s.crew||[])];for(const c of Object.values(s.credits||{}))pool.push(...c.d,...c.w,...c.g);return pool.find(x=>x.id===id)||{name:'',photo:null}}
function bioFor(id){if(BIO[id]!==undefined)return BIO[id];BIO[id]=null;fetch(BASE+'data/people/'+id+'.json').then(r=>r.ok?r.json():null).then(b=>{BIO[id]=b||false;const el=document.querySelector('.person');if(el&&state.show&&state.person===id)el.outerHTML=personPanel(id,findPerson(state.show,id));if(state.view==='person'&&state.personId===id)render()}).catch(()=>{BIO[id]=false;const el=document.querySelector('.person');if(el&&state.show&&state.person===id)el.outerHTML=personPanel(id,findPerson(state.show,id));if(state.view==='person'&&state.personId===id)render()});return null}
function epXray(s,se,ep){const c=(s.credits||{})[se.season+'x'+ep.n];if(!c)return '';const chips=(arr)=>arr.map(p=>'<span onclick="person('+p.id+')">'+esc(p.name)+'</span>').join(', ');
 return '<div class="inep"><h3>IN THIS EPISODE</h3>'+((c.d.length||c.w.length)?'<div class="by">'+(c.d.length?'<div>Directed by '+chips(c.d)+'</div>':'')+(c.w.length?'<div>Written by '+chips(c.w)+'</div>':'')+'</div>':'')+(c.g.length?'<div class="faces">'+c.g.map(p=>face({id:p.id,name:p.name,photo:p.photo,as:p.as?'as '+p.as:'Guest'})).join('')+'</div>':'')+'</div>'}
function degSuggest(q){const el=$('degs');if(!el)return;q=q.trim().toLowerCase();if(q.length<2){el.innerHTML='';return}const m=SHOWS.filter(t=>!t.radio&&t.slug!==state.show.slug&&t.show.toLowerCase().includes(q)).slice(0,8);el.innerHTML=m.map(t=>'<span class="chip" onclick="degPath(\\''+t.slug+'\\')">'+esc(t.show)+'</span>').join('')||'<span class="g">No show by that name here.</span>'}
async function degPath(target){let adj;if(!GRAPH_LOADED){const out=$('degp');if(out)out.innerHTML='<div class="path"><span class="signal" style="width:28px;height:28px"></span> Loading the connections…</div>';const d=await ensureDeg();if(!d){if(out)out.innerHTML='';return}adj=(sl)=>{const i=d.ix.get(sl);return i===undefined?[]:d.a[i].map((j)=>d.s[j])}}else adj=(sl)=>Object.keys(LINKS[sl]||{});const from=state.show.slug;const prev={};prev[from]=null;const q=[from];let found=from===target;while(q.length&&!found){const a=q.shift();for(const b of adj(a)){if(prev[b]!==undefined)continue;prev[b]=a;if(b===target){found=true;break}q.push(b)}}
 const out=$('degp');if($('degs'))$('degs').innerHTML='';if($('degq'))$('degq').value='';if(!found){out.innerHTML='<div class="path">No path to '+esc(BY_SLUG[target].show)+' through the people here (yet).</div>';return}
 const chain=[];for(let c=target;c;c=prev[c])chain.unshift(c);if(!GRAPH_LOADED)await Promise.all(chain.map((sl)=>BY_SLUG[sl]?ensure(BY_SLUG[sl]).catch(()=>null):null));const via={};chain.forEach((sl,i)=>{if(i){const a=chain[i-1];via[sl]=(((LINKS[a]||{})[sl])||((LINKS[sl]||{})[a])||[])[0]}});let h='<div class="path">';chain.forEach((sl,i)=>{if(i){const id=via[sl];const p=PEOPLE[id];h+='<span class="v" onclick="person('+id+')">→ '+esc(p?p.name:'?')+' →</span>'}h+='<span class="s" onclick="go(\\''+sl+'\\')">'+esc(BY_SLUG[sl].show)+'</span>'});h+='</div><div class="g" style="color:var(--dim);font-size:12px;margin-top:4px">'+(chain.length-1)+' hop'+(chain.length===2?'':'s')+' · every show on the path plays here</div>';out.innerHTML=h}
// LIVE TV. What is on comes from the schedule in scripts/lib/tvgrid.js; the text below IS that file, so the page, the guide and the tests run the same code: dayparts, strips, airings with real start and end times on the viewer's own clock.
${RADIO.pageSource}
const TVG=${TVGRID_SRC};
// Is the player on that part of the page? Popped out (player/src/popout.js) it still counts where its place is kept, so Live TV
// goes on in the pop-out window from one programme to the next instead of building a new player on the page. A function
// declaration, so the show page's canReuse (above) can call it too.
function vpIn(h){return !!(VP&&h&&(VP.isIn?VP.isIn(h):h.contains(VP.root)))}
let TV_TOKEN=0;
// episodes that failed in the last hour, per channel: the airing gives its place to another episode of the same show, and a dead episode cannot loop (Bryan, 20 Oct 2026)
const TV_DEAD={};const tvKey=(c,a)=>c.id+':'+a.s+':'+a.se+'x'+a.n;const tvDead=(c,a)=>TV_DEAD[tvKey(c,a)]>Date.now()-36e5;
// The plan is laid onto this page's own show list by name (TVG.adopt), so a show removed since either file was built drops out instead of breaking the TV (B, 21 Oct 2026).
function tvDial(){const L=TVG.lineupAt(TVLIB,Date.now());if(TVDIAL===L.length)return false;TVDIAL=L.length;const d=new Date(),day=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');TV=L.filter(c=>!c.when||(c.when[0]<=day&&day<=c.when[1]));return true}
let PICKS=[];let TVDIAL=-1;async function ensureTV(){if(TV&&TVLIB){tvDial();return TV}const j=typeof TVJ!=='undefined'?TVJ:await (await fetch(BASE+'data/tv.json')).json();PICKS=j.pk||[];const A=TVG.adopt(j,SHOWS.map(s=>s.slug));TVLIB=A;TVDIAL=-1;tvDial();return TV}
const chanNow=(c,at)=>TVG.chanNow(c,TVLIB,at);
const mmss=(sec)=>{sec=Math.max(0,Math.round(sec));const h=Math.floor(sec/3600),m=Math.floor(sec%3600/60);return h?h+'h '+String(m).padStart(2,'0')+'m':m+' min'};
const kindName={all:'every show',row:'row',collection:'collection',network:'network'};
const code=(a)=>'S'+String(a.se).padStart(2,'0')+'E'+String(a.n).padStart(2,'0');
const clock=(ms)=>new Date(ms).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
// Change channel on the player that is already on the page: same player, same video, same fullscreen, no render(). The page
// pieces tvPage draws around it (guide, title, the bar under the video) are updated in place; what plays and when is tvPlay's, as always.
// False when there is no player on the Live TV page to switch (not turned on yet, other page): tune then falls back to render().
function tuneHere(id){const host=$('vph'),g=document.querySelector('.guide'),home=viewNow()==='home';if(!tvLive()||!TV||!VP||!host||(!home&&!g)||!vpIn(host))return false;
 const chans=TV.filter(c=>!c.adult||ME.adult),cur=chans.find(c=>c.id===id);if(!cur)return false;const now=chanNow(cur);if(!now)return false;const s=SHOWS[now.a.s];
 if(!home){gdTune(cur.id);document.title=cur.name+' · '+SITE}osd(cur,now.a,s,null);tvSwirlFlash();if(VP.flashChannel)VP.flashChannel(cur.name);tvPlay(cur);return true}
function tune(id){if(window.PartyGuest&&PartyGuest.holds(id))return;track('tune',{slug:id});state.chan=id;state.tvOn=true;keepChan(id);const home=viewNow()==='home';if(!home)history.replaceState(null,'',urlFor('tv/'+id));if(!tuneHere(id)){if(home){HTV.forced=true;homeTvStart()}else render()}window.scrollTo(0,0)}
// Flipping channels lands on a picture (B, 26 Oct 2026: four channels in a row waiting on cards is not good to flip through): CH and swipe
// skip a channel that is on its holding cards right now; a short filler or special playing in a break counts as a picture. With every
// channel on cards, it moves one. Picking a channel directly (the guide, On now) still shows it as it is.
function surf(dir){if(!TV)return;const list=TV.filter(c=>!c.adult||ME.adult);if(!list.length)return;const i=list.findIndex(c=>c.id===state.chan),n=list.length,now=Date.now();
 let pick=list[(i+dir+n)%n];for(let s=1;s<n;s++){const c=list[(i+dir*s+n*s)%n];const x=tvAt(c,now);if(!x||x.k!=='card'){pick=c;break}}tune(pick.id)}
function osd(c,a,s,ep){const el=document.querySelector('.osd');if(!el||!s)return;const left=(a.en-Date.now())/1000,nx=TVG.nextAiring(c,TVLIB,a),ns=nx&&SHOWS[nx.s];
 el.innerHTML='<b>'+esc(c.name)+'</b><span>'+esc(s.show)+' · '+code(a)+(ep?' · '+esc(ep.name):'')+'</span><span class="g">'+(left>0?mmss(left)+' left · ':'')+'next: '+(nx?clock(nx.st)+' '+esc(ns?ns.show:''):'')+'</span><span class="acts"><button class="btn chbtn" onclick="surf(-1)" aria-label="Previous channel"><i class="ico chevron-left"></i>CH</button><button class="btn chbtn" onclick="surf(1)" aria-label="Next channel">CH<i class="ico chevron-right"></i></button><button class="btn" onclick="go(\\''+s.slug+'\\')">Open show</button>'+(REMOTE_ON?'<button class="btn" onclick="remoteOpen()" title="Use your phone as the remote">Phone remote</button><button class="btn" onclick="partyOpen()" title="Watch Live TV together from different homes and time zones">Watch party</button>':'')+'</span>'}
// THE PHONE REMOTE (B, 20 Nov 2026: "a channel switcher, save to phone, info on the phone about the show"): its code loads only
// when someone presses Phone remote (remote/README.md). A room this tab held before a reload is taken back on load.
/* Scripts loaded only when needed (the remote, the break trivia), in order, each once. */
const JS_P={};
function jsLoad(list){const key='L:'+list.join(' ');if(!JS_P[key])JS_P[key]=list.reduce((p,f)=>p.then(()=>JS_P['F:'+f]||(JS_P['F:'+f]=new Promise((ok,no)=>{const sc=document.createElement('script');sc.src=BASE+f+'?v='+REMOTE_V;sc.onload=ok;sc.onerror=()=>{delete JS_P['F:'+f];no(new Error(f))};document.head.appendChild(sc)}))),Promise.resolve()).catch((e)=>{delete JS_P[key];throw e});return JS_P[key]}
function remoteLoad(){return jsLoad(['play/src/qr.js','remote/src/remote.js','remote/src/screen.js','remote/src/voidtv.js','remote/src/party.js'])}
/* THE WATCH PARTY (B, 20 Nov 2026: "the party that initiated gets their live tv to be the dominant and then when the others go they are on that one"): start one here, or join another TV's and follow it (remote/src/party.js). */
function partyOpen(resume){if(!REMOTE_ON)return;if(!resume)track('act',{slug:state.chan||'',x:'party-open'});remoteLoad().then(()=>{if(!window.PartyGuest)return;if(resume)PartyGuest.rejoin(window.SiteRemote);else PartyGuest.chooser(window.SiteRemote)}).catch(()=>{})}
function remoteOpen(resume){if(!REMOTE_ON)return;if(!resume)track('act',{slug:state.chan||'',x:'remote-open'});remoteLoad().then(()=>window.RemoteScreen&&RemoteScreen.start(window.SiteRemote,!!resume)).catch(()=>{})}
// FULL HOLD (B, 21 Oct 2026): Live TV never starts anything before its time. What plays at an instant comes from the schedule alone
// (tvAt), so a viewer who tunes in, comes back from a stall or changes channel lands where everyone else is: the airing's episode, then
// the break after it (TVG.breakOf: B's originals, the channel's own short episodes, specials), then the chained cards up to the next
// block. A file that ends early, fails or will not load is marked done (TV_DONE) and the next thing in line plays; a dead or missing
// episode first gives its place to another episode of the same show (tvSwap), so a channel never goes dark for a whole episode.
const TV_DONE={};const tvDoneKey=(c,a,u)=>c.id+':'+a.st+':'+u;
function tvMark(c,a,u){if(Object.keys(TV_DONE).length>400)for(const k in TV_DONE)delete TV_DONE[k];TV_DONE[tvDoneKey(c,a,u)]=1}
function tvAt(c,t){const n=chanNow(c,t);if(!n)return null;const a=n.a,end=a.st+a.du*6e4;
 if(t<end&&!TV_DONE[tvDoneKey(c,a,'ep')])return{k:'ep',a,off:(t-a.st)/1000};
 const br=TVG.breakOf(c,TVLIB,a);
 if(br)for(let u=0;u<br.fill.length;u++){const it=br.fill[u];if(t>=it.en||TV_DONE[tvDoneKey(c,a,u)])continue;if(t<it.st)return{k:'card',a,until:it.st};return{k:'item',a,it,u,off:(t-it.st)/1000}}
 return{k:'card',a,until:a.en}}
// OLD-TIME RADIO (PLAN-ia-treatments T5; look B, Bryan 23 Nov 2026: "B, old radio"): while a radio show plays, the old radio over the
// picture with the show, the episode, its air date, the channel and what is next (scripts/lib/radio.js); anything else takes it away.
function radioScreen(p,s,ep,c,a){const R=typeof VoidRadio!=='undefined'?VoidRadio:null,root=p&&p.root;if(!R||!root)return;if(!s||!s.radio){R.off(root);return}let next='',at='';if(c&&a&&TVLIB){const nx=TVG.nextAiring(c,TVLIB,a),ns=nx&&SHOWS[nx.s];if(ns){next=ns.show;at=clock(nx.st)}}
 R.screen(root,{show:s.show,ep:ep&&ep.name,aired:ep&&ep.ad,channel:c?c.name:'',next,at,credit:s.rc||''})}
// Another episode of the same show for an airing whose own episode is dead or missing: one long enough to be playing at off and short
// enough to end inside the airing, that has not failed in the last hour. Null when the show has none.
function tvSwap(c,a,s,off){const lim=(a.en-a.st)/6e4;for(const se of s.seasons||[])for(const e of se.episodes)if(!(se.season===a.se&&e.n===a.n)&&e.min&&e.min*60>off+60&&e.min<=lim&&!tvDead(c,{s:a.s,se:se.season,n:e.n}))return{se:se.season,ep:e};return null}
function tvMk(host){return homeMute(mkPlayer(host,{volumeKeys:false,onNext:()=>tvNext(),onPrev:()=>surf(-1),channelButtons:{onNext:()=>surf(1),onPrev:()=>surf(-1)},onEnded:()=>{const T0=TVCUR;if(!T0||!T0.x||T0.x.k==='card')return;tvMark(T0.c,T0.a,T0.x.k==='ep'?'ep':T0.x.u);tvPlay(T0.c,true)},onEvent:(e,p)=>{vpEvent(e,p);if(e.type==='started')state.tvFails=0;if(e.type==='failed')tvFailed(p)}}))}
// A file that fails: remembered for an hour, and after 1.5 s the channel plays whatever the clock says now (the same show's other
// episode, the break, the cards). Never stops: the cards keep the channel alive while nothing will play.
function tvFailed(p){const T0=TVCUR;if(!T0||!T0.cur)return;state.tvFails=(state.tvFails||0)+1;TV_DEAD[tvKey(T0.c,T0.cur)]=Date.now();if(T0.x.k!=='ep')tvMark(T0.c,T0.a,T0.x.u);
 if(state.tvFails>6){state.tvFails=0;const o=document.querySelector('.osd');if(o)o.insertAdjacentHTML('beforeend','<p class="dim">Signal trouble on this channel. It keeps trying; another channel may come in sooner.</p>')}
 const tk=TV_TOKEN;setTimeout(()=>{if(VP!==p||TVCUR!==T0||tk!==TV_TOKEN)return;tvPlay(T0.c,false)},1500)}
// Plays channel c at the clock. fromEnd: called because the last file ended, so an episode the clock is less than 3 minutes into starts
// from its beginning (a viewer a little behind misses nothing; never ahead).
// A run of cards never ends in the past: if the schedule ever has a hole (an airing that is over and nothing after it), the cards hold a
// minute and ask again, instead of calling tvPlay from inside their own tick until the page runs out of stack (audit 21 Oct 2026, H1).
async function tvPlay(c,fromEnd,tries){const host=$('vph');if(!host)return;const token=++TV_TOKEN;tries=tries||0;
 const x=tvAt(c,Date.now());if(!x)return;if(x.k==='card'&&x.until<=Date.now())x.until=Date.now()+6e4;
 if(x.k==='card'||tries>24){tvCards(c,x.k==='card'?x:{k:'card',a:x.a,until:Math.min(x.a.en,Date.now()+6e4)},token);return}
 tvCardsOff();
 const a=x.a,u=x.k==='ep'?'ep':x.u,piece=x.k==='ep'?a:x.it,s=SHOWS[piece.s];
 const skip=()=>{tvMark(c,a,u);if(token===TV_TOKEN&&tvLive())tvPlay(c,fromEnd,tries+1)};
 if(!s)return skip();
 try{await ensure(s)}catch(e){if(token===TV_TOKEN)skip();return}
 if(token!==TV_TOKEN||!tvLive())return;
 let off=x.off;if(x.k==='ep'&&fromEnd&&off<180)off=0;
 let se=(s.seasons||[]).find(z=>z.season===piece.se),ep=se&&se.episodes.find(z=>z.n===piece.n);
 if(x.k==='ep'&&(!ep||tvDead(c,a))){const w=tvSwap(c,a,s,off);se=w&&s.seasons.find(z=>z.season===w.se);ep=w&&w.ep}
 if(!ep||(ep.min&&off>=ep.min*60-20))return skip();
 osd(c,a,SHOWS[a.s],x.k==='ep'?ep:null);track('tvplay',{slug:c.id,x:s.slug+' '+se.season+'x'+ep.n});TVCUR={c,a,x,cur:{s:piece.s,se:se.season,n:ep.n}};
 if(!VP||!vpIn(host))VP=tvMk(host);if(!VP)return;
 VP._ctx={slug:s.slug,ep:se.season+'x'+ep.n,item:ep.item||''};VP.load({id:c.id+'/'+s.slug+'/'+se.season+'x'+ep.n,title:s.show+' · '+ep.name,show:c.name,files:filesFor(ep),artwork:s.poster||''},{startAt:off>5?off:0,autoplay:!!state.tvOn});radioScreen(VP,s,ep,c,a)}
// THE HOLDING CARDS (B, 21 Oct 2026: "short motion graphics that say things like go grab a snack, <show> will be on next, many more like
// this so as not to be repetitive", chained and stretched to fit). Live HTML over the picture, never a video file. The card on screen is
// a function of the clock, so everyone on a channel sees the same card at the same moment; each card holds TVC_MS, the next one never
// repeats the line or the look (the line steps by 7 through 36, the look by 1 through 4), and the last one before the show stretches to
// fit. Every card names the next show and its time with a countdown. Slow fades and slides only: no flashing.
const TVC_MS=9000,TVC_LOOKS=['slate','bar','split','glow'];
const TVC_LINES=["Go grab a snack. {show} is on next.","Stretch your legs. {show} starts at {time}.","Refill that drink. {show} is coming up.","Perfect time for a bathroom break.",
 "Don't touch that dial. {show} is next.","Popcorn check. {show} is on at {time}.","Get comfy. {show} starts soon.","Coming up at {time}: {show}.",
 "Stay tuned. {show} is right around the corner.","Grab a blanket. {show} is on its way.","Quick break. {show} is next on {channel}.","Check on the pets. We'll wait.",
 "Text the group chat: {show} is on next.","Hydrate. {show} starts at {time}.","Put the kettle on. {show} is next.","Find the remote. It's in the couch. {show} at {time}.",
 "You're watching {channel}. {show} is up next.","Same channel, same moment for everyone. Next: {show}.","No pause button on live TV. {show} at {time}.","A little intermission. {show} follows.",
 "Lights down. {show} starts at {time}.","Plenty of time for a sandwich.","Back in a moment with {show}.","Still here? Good. {show} is coming up.",
 "Feet up. {show} is on at {time}.","We'll keep your seat warm.","Fresh snacks for a fresh episode: {show}.","Stick around. {show} is next on {channel}.",
 "This is the Void. {show} is on next.","Take five. {show} starts at {time}.","Coming right up: {show}.","Grab the good chair before someone else does.",
 "Free to watch, no account, no ads sold. {show} is next.","Tell a friend what's on: {show} at {time}.","Snack run? You've got time.","Pull up a chair. {show} starts at {time}."];
const tvHash=(s)=>{let h=7;for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0;return h};
const tvLeft=(sec)=>{sec=Math.max(0,Math.ceil(sec));return Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0')};
// THE SPOTS (B, 25 Oct 2026; step 4 of PLAN-voidtv-home-and-spots; the words are in catalog/spots.json). Inside a break the cards are counted
// from the start of the stretch: cards 2 and 3 are the donation spot (only in the channel's first break of each clock hour), card 5 a
// trivia, tip or good-to-know spot, cards 8 to 11 a video spot once promos are live (HQ > Promos, Go live), and every third other card a
// fact about the show coming up, from the catalog. Never on kids channels or kids mornings, never two spots in a row, and everyone on a
// channel sees the same spot at the same moment, because the clock decides.
const TVS_FIRST={},TVS_SEEN={};
const tvKids=(c,a)=>!!(c&&(c.kc||(a&&a.k==='m'&&c.km)));
function tvStretchStart(c,a,until){const br=TVG.breakOf(c,TVLIB,a);const s0=br?(br.fill.length?br.fill[br.fill.length-1].en:br.at):until;return Math.min(s0,until)}
function tvFirstOfHour(c,s0){const key=c.id+':'+s0;if(key in TVS_FIRST)return TVS_FIRST[key];const h=new Date(s0);h.setMinutes(0,0,0);const h0=+h;let first=true;
 for(const x of TVG.airingsBetween(c,TVLIB,h0,s0)){if(x.en>s0)continue;const s=tvStretchStart(c,x,x.en);if(s>=h0&&s<s0&&x.en-s>=TVC_MS){first=false;break}}return TVS_FIRST[key]=first}
function tvFact(ns,seed){if(!ns)return '';const y=ns.year,net=ns.network,ppl=String(ns.people||'').split(', ').filter(Boolean),movie=String(ns.slug||'').startsWith('movie-');const out=[];
 if(y)out.push(ns.show+(movie?' is a TV movie from ':' first aired in ')+y+(net&&!movie?' on '+net:'')+'.');
 if(!movie&&ns.seasonCount&&ns.eps)out.push(ns.show+': '+ns.seasonCount+' season'+(ns.seasonCount===1?'':'s')+' and '+ns.eps+' episodes here, all free.');
 if(ppl.length>=2)out.push(ns.show+' stars '+ppl[0]+' and '+ppl[1]+'.');return out.length?out[seed%out.length]:''}
// The spot a card shows, if any (d is the card tvCard made; seed and ns are its own).
function tvSpot(c,a,until,t,d,seed,ns){const S=typeof SPOTS!=='undefined'?SPOTS:null;if(!S)return d;
 const s0=tvStretchStart(c,a,until),K0=Math.max(0,Math.floor((until-s0)/TVC_MS)),i=K0-d.k,kids=tvKids(c,a);
 if(!kids&&S.donate&&K0>=3&&(i===1||i===2)&&tvFirstOfHour(c,s0)){d.spot={kind:'donate',id:'d'+s0};return d}
 /* Trivia (B, 20 Nov 2026: "Trivia in breaks"): three cards ask one question about the show that just played, the fourth gives the answer and its source; phones in the room answer it (remote/). The same question for everyone on the channel. It takes cards 5 to 8, or 13 to 16 when a video spot holds 8 to 11, so it never sits next to another spot. With none for that show, card 5 stays a fact spot. */
 if(!kids){const T=K0>=12&&typeof promoBreakSpot==='function'&&promoBreakSpot(seed,4*TVC_MS/1000)?12:4;if(K0>=T+4&&i<T)tvQuiz(c,a);
  if(K0>=T+4&&i>=T&&i<=T+3){const z=tvQuiz(c,a);if(z){d.spot={kind:'trivia',id:(i<T+3?'tq':'ta')+s0,n:z.n,q:z.q,show:z.show,phase:i<T+3?'q':'a',endsAt:until-(K0-T-2)*TVC_MS,msTotal:3*TVC_MS};return d}}}
 if(!kids&&i===4&&K0>=6){const pool=[].concat((S.trivia||[]).map(x=>['Did you know?',x]),(S.tips||[]).map(x=>['Tip',x]),(S.know||[]).map(x=>['Good to know',x]));
  if(pool.length){const p=pool[(seed+Math.floor(s0/36e5))%pool.length];d.spot={kind:'fact',id:'f'+s0,kick:p[0],text:p[1]};return d}}
 // A video spot starts at card 8 and holds as many cards as the promo runs (to card 11 at most, 36 s; audit P3A-03).
 if(!kids&&K0>=12&&i>=7&&i<=10){const v=typeof promoBreakSpot==='function'?promoBreakSpot(seed,4*TVC_MS/1000):null;if(v&&i<7+Math.ceil(v.dur*1000/TVC_MS)){d.spot={kind:'video',id:'v'+s0,src:v.src,poster:v.poster,off:Math.max(0,(t-(until-(K0-6)*TVC_MS))/1000)};return d}}
 if(i>2&&i%3===2){const f=tvFact(ns,seed+i);if(f)d.line=f}
 return d}
function tvCardHtml(d){const nx='<div class="tvc-next"><span>Up next</span><b>'+esc(d.show)+'</b>'+(d.at?'<span>at '+esc(d.at)+'</span>':'')+'</div><div class="tvc-cd">starts in <b class="tvc-left">'+tvLeft(d.left)+'</b></div>',sp=d.spot;
 if(!sp)return '<div class="tvc-card"><div class="tvc-line">'+esc(d.line)+'</div>'+nx+'<button type="button" class="btn tvc-now" onclick="tvNow()">Watch it now</button></div>';
 if(sp.kind==='donate'){const D=SPOTS.donate;return '<div class="tvc-card"><div class="tvc-wm"><span class="v">void</span><span class="n">tv.net</span></div><div class="tvc-line">'+esc(D.line)+'</div><div class="tvc-credit">'+esc(D.credit||'')+'</div><a class="btn gold tvc-give" data-void-donate href="'+DONATE+'" target="_blank" rel="noopener" onclick="track(\\'act\\',{slug:state.chan,x:\\'spot-donate-tap\\'})">'+esc(D.button||'Donate')+'</a>'+nx+'</div>'}
 if(sp.kind==='fact')return '<div class="tvc-card"><div class="tvc-kick">'+esc(sp.kick)+'</div><div class="tvc-line">'+esc(sp.text)+'</div>'+nx+'</div>';
 if(sp.kind==='trivia'){const q=sp.q,ans=sp.phase==='a',src=ans&&q.source&&q.source.site?'<div class="tvc-src">Source: '+esc(q.source.site)+(q.source.fact?'. '+esc(q.source.fact):'')+'</div>':'';
  return '<div class="tvc-card"><div class="tvc-kick">'+(ans?'The answer':'Trivia: '+esc(sp.show))+'</div><div class="tvc-line">'+esc(q.q)+'</div><ol class="tvc-ch">'+q.choices.map((x,j)=>'<li'+(ans?(j===q.answer?' class="ok"':' class="no"'):'')+'><b>'+'ABCD'[j]+'</b>'+esc(x)+'</li>').join('')+'</ol>'+src+'<div class="tvc-qn">'+tvQuizNote(sp)+'</div>'+nx+'</div>'}
 return '<div class="tvc-card tvc-vid"><video muted playsinline autoplay preload="auto" src="'+esc(sp.src)+'"'+(sp.poster?' poster="'+esc(sp.poster)+'"':'')+' onloadedmetadata="this.currentTime=Math.min('+sp.off.toFixed(1)+',Math.max(0,this.duration-0.5))"></video>'+nx+'</div>'}
/* The question for a break: asked once per channel and airing (trivia/src/live.js, loaded the first time it is needed), never on kids channels (tvSpot checks). Null until it arrives, and when that show has none. */
const TVQ={};
function tvQuiz(c,a){if(!TRIVIA)return null;const key=c.id+'|'+a.st;if(key in TVQ)return TVQ[key];const s=SHOWS[a.s];TVQ[key]=null;if(!s)return null;
 if(Object.keys(TVQ).length>200)for(const k in TVQ)if(k!==key)delete TVQ[k];
 jsLoad(['trivia/src/game.js','trivia/src/live.js']).then(()=>TriviaLive.liveQuestion({slug:s.slug,season:a.se,number:a.n,seed:key},BASE+'trivia/bank/')).then(q=>{if(q&&q.choices&&q.choices.length>=2)TVQ[key]={n:TriviaLive.hash(key)%1e9,q,show:s.show}}).catch(()=>{});return null}
function tvQuizNote(sp){const R=window.PartyGuest&&PartyGuest.on?PartyGuest:window.RemoteScreen,k=R&&R.quizCount?R.quizCount({n:sp.n,answer:sp.q.answer}):null;
 if(sp.phase==='a'){const sc=R&&R.scores&&window.VoidRemote?VoidRemote.scoreLine(R.scores()):'';return (k&&k.answered?k.right+' of '+k.phones+' phone'+(k.phones===1?'':'s')+' got it':'')+(sc&&(R===window.PartyGuest||R.party)?'<br><small>'+esc(sc)+'</small>':'')}
 return 'Answer in <b class="tvc-qleft">'+tvLeft((sp.endsAt-Date.now())/1000)+'</b>'+(k?' · '+k.answered+' of '+k.phones+' phone'+(k.phones===1?'':'s')+' answered':REMOTE_ON?' · play along: Phone remote, under the picture':'')}
function tvSpotShown(c,sp){if(TVS_SEEN[sp.id+c.id])return;TVS_SEEN[sp.id+c.id]=1;track('act',{slug:c.id,x:'spot-'+sp.kind})}
// The card on channel c at instant t, in a run of cards that ends at until: k counts the cards left to the end (0 is the last one).
function tvCard(c,a,until,t){const nx=TVG.nextAiring(c,TVLIB,a),ns=nx&&SHOWS[nx.s],k=Math.max(0,Math.floor((until-t)/TVC_MS)),seed=tvHash(c.id+':'+until);
 const show=ns?ns.show:'the next show',at=nx?clock(nx.st):'';
 const line=TVC_LINES[(seed+k*7)%TVC_LINES.length].split('{show}').join(show).split('{time}').join(at||'soon').split('{channel}').join(c.name);
 return tvSpot(c,a,until,t,{k,line,look:TVC_LOOKS[(seed+k)%TVC_LOOKS.length],show,at,left:nx?Math.max(0,(nx.st-t)/1000):0},seed,ns)}
let TVC_TIMER=0,TVC_NOW=null;
function tvCardsOff(){if(TVC_TIMER){clearInterval(TVC_TIMER);TVC_TIMER=0}TVC_NOW=null;const el=(VP&&VP.root&&VP.root.querySelector&&VP.root.querySelector('.tvc'))||document.querySelector('.tvc');if(el&&el.remove)el.remove()}
function tvCards(c,x,token){const host=$('vph');if(!host)return;tvCardsOff();TVCUR={c,a:x.a,x};
 if(!VP||!vpIn(host))VP=tvMk(host);if(!VP)return;if(VP.idle)VP.idle();radioScreen(VP,null);osd(c,x.a,SHOWS[x.a.s],null);
 let el=null,shown=-1;
 const tick=()=>{if(token!==TV_TOKEN||!tvLive()){if(token===TV_TOKEN)tvCardsOff();else clearInterval(iv);return}
  const t=Date.now();if(t>=x.until){tvCardsOff();tvPlay(c,true);return}
  const d=tvCard(c,x.a,x.until,t);TVC_NOW=d;
  if(!el&&VP.root&&VP.root.querySelector&&document.createElement){el=document.createElement('div');el.setAttribute('role','status');VP.root.insertBefore(el,VP.root.querySelector('.vpx-chname')||VP.root.querySelector('.vpx-card'))}
  if(!el)return;
  const key=d.spot?d.spot.id:'k'+d.k;if(key!==shown){shown=key;el.className='tvc '+(d.spot?'tvc-spot tvc-'+d.spot.kind:'tvc-'+d.look+(d.line.length>90?' tvc-long':''));el.innerHTML=tvCardHtml(d);if(d.spot)tvSpotShown(c,d.spot)}
  else{const l=el.querySelector('.tvc-left');if(l)l.textContent=tvLeft(d.left);const qn=d.spot&&d.spot.kind==='trivia'&&el.querySelector('.tvc-qn');if(qn){const h=tvQuizNote(d.spot);if(qn.innerHTML!==h)qn.innerHTML=h}}};
 const iv=setInterval(tick,250);TVC_TIMER=iv;tick()}
// Next during a break (B, 21 Oct 2026): the coming show plays now, On Demand, in the normal show player; Live TV's schedule is the same
// for everyone else. Outside a break Next is the next channel, as before.
function tvNext(){const x=TVCUR&&TVCUR.x;if(x&&x.k!=='ep')tvNow();else surf(1)}
async function tvNow(){const T0=TVCUR;if(!T0)return;const nx=TVG.nextAiring(T0.c,TVLIB,T0.a),s=nx&&SHOWS[nx.s];if(!s)return;track('ondemand',{slug:s.slug});tvCardsOff();
 let si=-1,ei=-1;try{await ensure(s);si=(s.seasons||[]).findIndex(z=>z.season===nx.se);ei=si<0?-1:s.seasons[si].episodes.findIndex(z=>z.n===nx.n)}catch(e){}
 await go(s.slug);if(ei>=0&&state.show&&state.show.slug===s.slug)play(si,ei)}
// THE GUIDE: a TV guide grid for the whole schedule. Channels down the left, time across the top, one block per airing as wide as it is long, a line for the clock, a week of time, filters, a card for each block. Everything comes from the same TVG calls as playback (chanNow, airingsBetween), so the guide and what plays cannot disagree. Only the rows and the stretch of time in view are in the page. Under 700 px it is one channel at a time as a list.
const GD={f:{kind:'all',q:'',now:false},cur:null,s:null,list:[],t0:0,t1:0,fo:null,card:null,mode:'grid',ci:0,day:0,win:null,z:null,timer:0,low:null,raf:0};
const GD_KINDS=[['all','All'],['row','Rows and genres'],['collection','Collections'],['network','Networks'],['movies','Movies']];
// The color code (B, 25 Oct 2026; CG from catalog/colors.json): each show's kind as a color on guide blocks, channels and cards; a channel takes
// the kind most of its shows are; the legend over the guide shows only one kind at a time (tap it again for all).
const CGM={};for(const g of CG)CGM[g.k]=g;
const cgc=(s)=>(CGM[s&&s.cg]||CGM.other||{c:'#8a8fa3'}).c;
function chanCg(c){if(c._cg)return c._cg;const n={};for(const k in c.p||{})for(const i of c.p[k]){const s=SHOWS[i];if(s&&s.cg)n[s.cg]=(n[s.cg]||0)+1}let best='other',m=0;for(const k in n)if(n[k]>m){m=n[k];best=k}return c._cg=best}
function gdLegendHtml(){return CG.filter(g=>!g.a||ME.adult).map(g=>'<button class="gd-b'+(GD.f.cg===g.k?' sel':'')+'" data-g="'+g.k+'" aria-pressed="'+(GD.f.cg===g.k)+'" onclick="gdCg(this.dataset.g)"><i class="cgd" style="background:'+g.c+'"></i>'+esc(g.n)+'</button>').join('')}
function gdCg(k){GD.f.cg=GD.f.cg===k?null:k;gdBuild(false)}
const gdDim=(s)=>!!GD.f.cg&&!!s&&s.cg!==GD.f.cg;
const gdSize=()=>innerWidth>=1900?{ch:240,row:84,head:64,ppm:7}:innerWidth>=1100?{ch:176,row:60,head:48,ppm:5}:{ch:136,row:56,head:44,ppm:4};
const gdName=(i)=>{if(!GD.low)GD.low=SHOWS.map(s=>String(s.show).toLowerCase());return GD.low[i]||''};
const gdDay=(ms)=>new Date(ms).toLocaleDateString([],{weekday:'short',month:'short',day:'numeric'});
const gdWt=(S,z)=>Math.max(200,(S.clientWidth||900)-z.ch);
function gdChans(){return TVG.filterChannels(TV,GD.f,{adult:!!ME.adult,count:SHOWS.length,name:gdName,lib:TVLIB,at:Date.now()})}
function gdKindsHtml(){return GD_KINDS.map(k=>'<button class="gd-b'+(GD.f.kind===k[0]?' sel':'')+'" data-k="'+k[0]+'" onclick="gdKind(this.dataset.k)">'+k[1]+'</button>').join('')}
function gdJumpsHtml(){const now=Date.now();let h='<button class="gd-b" onclick="gdJumpTo(0)">Now</button><button class="gd-b" onclick="gdJumpTo(1)">Tonight 8 pm</button><button class="gd-b" onclick="gdJumpTo(2)">Tomorrow</button>';for(let d=0;d<8;d++)h+='<button class="gd-b day'+(GD.mode==='list'&&GD.day===d?' sel':'')+'" data-d="'+d+'" onclick="gdJumpTo(10+(+this.dataset.d))">'+(d===0?'Today':esc(gdDay(TVG.localAt(now,d,1200))))+'</button>';return h}
function gdTools(){return '<div class="gd-tools"><div class="gd-r" id="gdKinds">'+gdKindsHtml()+'</div><div class="gd-r gd-lg" id="gdLegend" role="group" aria-label="Kinds of show: tap one to show only that kind">'+gdLegendHtml()+'</div><div class="gd-r"><input id="gdQ" type="search" placeholder="Find a channel or a show" aria-label="Find a channel or a show" value="'+esc(GD.f.q)+'" oninput="gdQuery(this.value)"><button class="gd-b'+(GD.f.now?' sel':'')+'" id="gdNow" onclick="gdOnNow()">On now</button></div><div class="gd-r" id="gdJumps">'+gdJumpsHtml()+'</div></div>'}
function gdShell(cur){GD.cur=cur.id;return '<div class="gd" id="gd" tabindex="0" role="application" aria-label="TV guide. Arrow keys move, Enter opens a show, Escape closes it." onkeydown="gdKey(event)">'+gdTools()+'<div class="gd-card" id="gdCard" hidden></div><div id="gdBody"></div><p class="gd-note g">Times are your local time. What is in a block is what plays on that channel at that time.</p></div>'}
function gdInit(id){GD.s=null;GD.low=null;GD.cur=id;const now=Date.now();GD.t0=TVG.localAt(now,0,0);GD.t1=TVG.localAt(now,8,0);GD.card=null;gdBuild(true);if(GD.timer)clearInterval(GD.timer);GD.timer=setInterval(gdTick,30000)}
function gdBuild(first){const body=$('gdBody');if(!body)return;GD.z=gdSize();GD.mode=innerWidth<700?'list':'grid';GD.list=gdChans();const L=GD.list,z=GD.z,now=Date.now();let ci=L.findIndex(c=>c.id===GD.cur);if(ci<0)ci=Math.min(GD.ci||0,Math.max(0,L.length-1));GD.ci=ci;GD.fo=L.length?{ci,t:Math.max(GD.t0,Math.min(GD.t1-1,now))}:null;
 const kx=GD.s&&!first?GD.s.scrollLeft:null,ky=GD.s&&!first?GD.s.scrollTop:null;GD.s=null;GD.win=null;
 const jk=$('gdKinds');if(jk)jk.innerHTML=gdKindsHtml();const jl=$('gdLegend');if(jl)jl.innerHTML=gdLegendHtml();const jj=$('gdJumps');if(jj)jj.innerHTML=gdJumpsHtml();const nb=$('gdNow');if(nb)nb.className='gd-b'+(GD.f.now?' sel':'');
 if(!L.length){body.innerHTML='<p class="gd-empty">No channel matches that. Clear the filters to see them all.</p>';return}
 if(GD.mode==='list'){body.innerHTML=gdListHtml();return}
 const W=Math.round(TVG.xOf(GD.t1,GD.t0,z.ppm)),H=L.length*z.row;
 body.innerHTML='<div class="gd-scroll" id="gdS" onscroll="gdScroll()" style="--chw:'+z.ch+'px;--row:'+z.row+'px;--head:'+z.head+'px;--ppm:'+z.ppm+';max-height:'+(z.head+z.row*8)+'px"><div class="gd-head" style="width:'+(z.ch+W)+'px"><div class="gd-corner" id="gdCorner"></div><div class="gd-ruler" id="gdRuler" style="width:'+W+'px"></div></div><div class="gd-main" style="width:'+(z.ch+W)+'px;height:'+H+'px"><div class="gd-chans" id="gdChans" style="height:'+H+'px"></div><div class="gd-rows" id="gdRows" onclick="gdClick(event)" style="width:'+W+'px;height:'+H+'px"></div></div></div>';
 const S=GD.s=$('gdS');if(S){S.scrollLeft=kx!=null?kx:Math.max(0,TVG.xOf(now,GD.t0,z.ppm)-gdWt(S,z)*0.15);S.scrollTop=ky!=null?ky:Math.max(0,(ci-1)*z.row)}
 gdDraw()}
function gdChanCell(c,i,now){const n=TVG.chanNow(c,TVLIB,now),s=n&&SHOWS[n.a.s];return '<div class="gd-cc'+(c.id===GD.cur?' cur':'')+'" style="top:'+(i*GD.z.row)+'px" data-c="'+i+'" onclick="gdWatchRow(this)"><b><i class="cgd" style="background:'+(CGM[chanCg(c)]||CGM.other||{}).c+'"></i>'+esc(c.name)+'</b><small>'+esc(s?s.show:'')+'</small></div>'}
// One box per block: a show's episodes packed into one half hour of TVG's 30-minute grid share it, from g0 to g1.
const gdG=(a)=>[a.g0!=null?a.g0:a.st,a.g1!=null?a.g1:a.en];
const gdEps=(c,a)=>{const g=gdG(a),n=TVG.airingsBetween(c,TVLIB,g[0],g[1]).length;return code(a)+(n>1?' · '+n+' episodes':'')};
function gdBlocks(c,ci,tA,tB,now){const z=GD.z,fo=GD.fo;let h='',drawn=-1;for(const a of TVG.airingsBetween(c,TVLIB,tA,tB)){const s=SHOWS[a.s],g=gdG(a);if(!s||g[0]===drawn)continue;drawn=g[0];const b=TVG.blockBox(a,GD.t0,z.ppm),on=g[0]<=now&&now<g[1],foc=fo&&fo.ci===ci&&fo.t>=g[0]&&fo.t<g[1];h+='<div class="gb'+(g[1]<=now?' gpast':'')+(on?' gnow':'')+(TVG.blockHit(a,GD.f.q,gdName)?' ghit':'')+(foc?' gfoc':'')+(gdDim(s)?' gdim':'')+'" style="left:'+b.left+'px;width:'+b.width+'px;--c:'+cgc(s)+';--l:'+b.left+'px" data-c="'+ci+'" data-t="'+g[0]+'" title="'+esc(s.show+' · '+gdEps(c,a)+' · '+clock(g[0])+' to '+clock(g[1]))+'"><b>'+esc(s.show)+'</b><small>'+code(a)+' · '+clock(g[0])+'</small></div>'}return h}
function gdTicks(tA,tB){const z=GD.z;return TVG.halfHours(tA,tB).map(k=>{const lab=k.mid?'<b>'+esc(gdDay(k.t))+'</b>':k.m===0?new Date(k.t).toLocaleTimeString([],{hour:'numeric'}):':30';return '<div class="gd-tk'+(k.mid?' mid':k.m===0?' hr':'')+'" style="left:'+Math.round(TVG.xOf(k.t,GD.t0,z.ppm))+'px">'+lab+'</div>'}).join('')}
function gdDraw(){const S=GD.s;if(!S||GD.mode!=='grid')return;const z=GD.z,L=GD.list,now=Date.now(),Wt=gdWt(S,z),x0=S.scrollLeft,y0=S.scrollTop;S.style.setProperty('--sx',x0+'px');
 const tA=Math.max(GD.t0,TVG.tOf(x0-Wt,GD.t0,z.ppm)),tB=Math.min(GD.t1,TVG.tOf(x0+2*Wt,GD.t0,z.ppm)),r=TVG.rowSpan(y0,Math.max(z.row*2,(S.clientHeight||500)-z.head),z.row,L.length,3);
 GD.win={x0,y0,r0:r[0],r1:r[1],tA,tB};let cc='',rr='';
 for(let i=r[0];i<r[1];i++){cc+=gdChanCell(L[i],i,now);rr+='<div class="gd-row" style="top:'+(i*z.row)+'px;height:'+z.row+'px">'+gdBlocks(L[i],i,tA,tB,now)+'</div>'}
 $('gdChans').innerHTML=cc;$('gdRows').innerHTML=rr+(now>=GD.t0&&now<GD.t1?'<div class="gd-now" style="left:'+Math.round(TVG.xOf(now,GD.t0,z.ppm))+'px"></div>':'');$('gdRuler').innerHTML=gdTicks(tA,tB);
 const cn=$('gdCorner');if(cn)cn.innerHTML='<b>'+esc(gdDay(TVG.tOf(x0,GD.t0,z.ppm)))+'</b><small>'+L.length+' channel'+(L.length===1?'':'s')+'</small>'}
function gdScrollNow(){const S=GD.s,w=GD.win,z=GD.z;if(!S||!w)return;S.style.setProperty('--sx',S.scrollLeft+'px');if(Math.abs(S.scrollLeft-w.x0)>gdWt(S,z)*0.6||Math.abs(S.scrollTop-w.y0)>z.row*2)gdDraw()}
function gdScroll(){if(GD.raf)return;GD.raf=requestAnimationFrame(()=>{GD.raf=0;gdScrollNow()})}
function gdScrollTo(t){const S=GD.s,z=GD.z;if(!S)return;S.scrollLeft=Math.max(0,TVG.xOf(t,GD.t0,z.ppm)-gdWt(S,z)*0.15);if(GD.fo)GD.fo.t=Math.max(GD.t0,Math.min(GD.t1-1,t));gdDraw()}
function gdJumpTo(n){const now=Date.now();let t;if(n===0)t=now;else if(n===1)t=TVG.localAt(now,now>TVG.localAt(now,0,1380)?1:0,1200);else if(n===2)t=TVG.localAt(now,1,480);else t=TVG.localAt(now,n-10,1200);
 if(GD.mode==='list'){GD.day=n>=10?n-10:n===2?1:n===1&&now>TVG.localAt(now,0,1380)?1:0;gdBuild(false);return}
 gdScrollTo(t)}
function gdReveal(){const S=GD.s,fo=GD.fo,z=GD.z;if(!S||!fo)return;const a=TVG.airingAt(GD.list[fo.ci],TVLIB,fo.t),b=TVG.blockBox(a,GD.t0,z.ppm),Wt=gdWt(S,z),Ht=Math.max(z.row,(S.clientHeight||500)-z.head);
 if(b.left<S.scrollLeft)S.scrollLeft=Math.max(0,b.left-12);else if(b.left+b.width>S.scrollLeft+Wt)S.scrollLeft=Math.min(b.left,b.left+b.width-Wt+12);
 const top=fo.ci*z.row;if(top<S.scrollTop)S.scrollTop=top;else if(top+z.row>S.scrollTop+Ht)S.scrollTop=top+z.row-Ht}
function gdKey(e){if(e.ctrlKey||e.metaKey||e.altKey)return;if(e.target&&e.target.matches&&e.target.matches('input,select,textarea,button'))return;const k=e.key;
 if(k==='Escape'){if(GD.card){e.preventDefault();e.stopPropagation();gdClose()}return}
 if(GD.mode!=='grid'||!GD.fo)return;
 if(k==='Enter'){e.preventDefault();const a=TVG.airingAt(GD.list[GD.fo.ci],TVLIB,GD.fo.t);gdOpen(GD.fo.ci,a.st);return}
 if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','PageUp','PageDown','Home'].indexOf(k)<0)return;
 e.preventDefault();e.stopPropagation();GD.fo=TVG.focusMove(GD.fo,k,GD.list,TVLIB,GD.t0,GD.t1-1,Date.now());gdReveal();gdDraw()}
function gdClick(e){const b=e.target&&e.target.closest&&e.target.closest('.gb');if(b)gdOpen(+b.dataset.c,+b.dataset.t)}
function gdWatchRow(el){const c=GD.list[+el.dataset.c];if(c)tune(c.id)}
function gdOpen(ci,st){const c=GD.list[ci],el=$('gdCard');if(!c||!el)return;let a=TVG.airingAt(c,TVLIB,st);if(a&&a.g0!=null&&a.g0!==a.st)a=TVG.airingAt(c,TVLIB,a.g0);const s=a&&SHOWS[a.s];if(!s)return;const g=gdG(a);GD.fo={ci,t:a.st};GD.card={ci,st:a.st};const now=Date.now(),on=g[0]<=now&&now<g[1];
 el.hidden=false;el.innerHTML='<div class="gc-h"><b>'+esc(s.show)+'</b><span class="g">'+esc(c.name)+' · '+esc(TVG.DPNAME[a.k]||'')+'</span><button class="gd-b" onclick="gdClose()">Close</button></div><div class="gc-t">'+gdEps(c,a)+'<span id="gcEp"></span> · '+esc(gdDay(g[0]))+', '+clock(g[0])+' to '+clock(g[1])+' · '+Math.round((g[1]-g[0])/60000)+' min'+(on?' · <span class="live">ON NOW</span>':'')+'</div>'+(s.overview?'<p class="gc-o">'+esc(s.overview)+'</p>':'')+'<div class="acts">'+(on?'<button class="btn gold" data-id="'+esc(c.id)+'" onclick="gdWatch(this.dataset.id)">Watch</button>':'')+'<button class="btn" data-slug="'+esc(s.slug)+'" onclick="go(this.dataset.slug)">Open show</button></div>';
 ensure(s).then(()=>{if(!GD.card||GD.card.ci!==ci||GD.card.st!==a.st)return;const se=(s.seasons||[]).find(x=>x.season===a.se),ep=se&&se.episodes.find(x=>x.n===a.n),sp=$('gcEp');if(sp&&ep)sp.textContent=' · '+ep.name}).catch(()=>{});gdDraw()}
function gdClose(){GD.card=null;const el=$('gdCard');if(el){el.hidden=true;el.innerHTML=''}const g=$('gd');if(g&&g.focus)g.focus();gdDraw()}
function gdWatch(id){GD.card=null;const el=$('gdCard');if(el){el.hidden=true;el.innerHTML=''}tune(id)}
function gdKind(k){GD.f.kind=k;gdBuild(false)}
function gdQuery(v){GD.f.q=v;gdBuild(false)}
function gdOnNow(){GD.f.now=!GD.f.now;gdBuild(false);if(GD.f.now)gdJumpTo(0)}
function gdListHtml(){const L=GD.list,now=Date.now();GD.ci=Math.max(0,Math.min(GD.ci,L.length-1));const c=L[GD.ci],d0=GD.day===0?now:TVG.localAt(now,GD.day,0);
 let h='<div class="gd-lh"><select aria-label="Channel" onchange="gdPick(+this.value)">'+L.map((x,i)=>'<option value="'+i+'"'+(i===GD.ci?' selected':'')+'>'+esc(x.name)+'</option>').join('')+'</select><button class="btn" onclick="gdWatchList()">Watch</button></div><div class="gd-ll">';
 let drawn=-1;for(const a of TVG.airingsBetween(c,TVLIB,d0,TVG.localAt(now,GD.day+1,0))){const s=SHOWS[a.s],g=gdG(a);if(!s||g[0]===drawn)continue;drawn=g[0];const on=g[0]<=now&&now<g[1];h+='<div class="gd-lr'+(g[1]<=now?' gpast':'')+(on?' gnow':'')+(TVG.blockHit(a,GD.f.q,gdName)?' ghit':'')+(gdDim(s)?' gdim':'')+'" style="--c:'+cgc(s)+'" data-c="'+GD.ci+'" data-t="'+g[0]+'" onclick="gdOpen(+this.dataset.c,+this.dataset.t)"><span class="gt">'+clock(g[0])+'</span><span><b>'+esc(s.show)+'</b><small>'+gdEps(c,a)+' · '+Math.round((g[1]-g[0])/60000)+' min'+(on?' · on now':'')+'</small></span></div>'}
 return h+'</div>'}
function gdPick(i){GD.ci=i;GD.card=null;const el=$('gdCard');if(el){el.hidden=true;el.innerHTML=''}const b=$('gdBody');if(b)b.innerHTML=gdListHtml()}
function gdWatchList(){const c=GD.list[GD.ci];if(c)tune(c.id)}
function gdTune(id){GD.cur=id;const i=GD.list.findIndex(c=>c.id===id);if(i<0)return;GD.ci=i;if(GD.mode==='list'){const b=$('gdBody');if(b)b.innerHTML=gdListHtml();return}GD.fo={ci:i,t:Date.now()};const S=GD.s,z=GD.z;if(S){const top=i*z.row,Ht=Math.max(z.row,(S.clientHeight||500)-z.head);if(top<S.scrollTop||top+z.row>S.scrollTop+Ht)S.scrollTop=Math.max(0,top-z.row)}gdDraw()}
function gdTick(){if(!$('gdBody')||state.view!=='tv'){clearInterval(GD.timer);GD.timer=0;return}if(tvDial()){gdBuild(false);return}if(GD.mode==='grid')gdDraw();else if(!GD.card)gdBuild(false)}
// LIVE TV ON THE HOME PAGE (B, 25 Oct 2026: the home page opens on a channel already playing). The same player and schedule as /tv,
// started muted (browsers allow sound only after a tap) on the channel this browser watched last, else The Void; never an 18+ channel.
// Data saver or reduced motion shows the still swirl and Turn on instead. browse() keeps the section across redraws (it swaps it back).
const HTV={forced:false};
const viewNow=()=>(document.body&&document.body.dataset&&document.body.dataset.view)||(state.view==='tv'?'tv':'');const tvLive=()=>{const v=viewNow();return v==='tv'||v==='home'};
const lastChan=()=>{try{return localStorage.getItem('voidtv:chan')||''}catch(_){return ''}};
const keepChan=(id)=>{try{localStorage.setItem('voidtv:chan',id)}catch(_){}};
const swirlHtml=(on)=>'<div class="swirl"><img src="'+BASE+'assets/brand/screen/swirl-gy'+(innerWidth>700?'':'-m')+'.webp" alt="" aria-hidden="true"><div class="wm" aria-hidden="true"><span class="v">void</span><span class="n">tv.net</span></div><button class="on" onclick="'+on+'"><i class="ico play"></i>Turn on</button></div>';
// The swirl as an overlay (B, 25 Oct 2026: where did the swirl screen go?): the home player and /tv open on it while the
// channel loads, and every channel change shows it under the channel's name until the new picture plays (one element per player, reused, so the picture is ready). Reduced motion: neither.
const swirlSrc=()=>BASE+'assets/brand/screen/swirl-gy'+(innerWidth>700?'':'-m')+'.webp';
const introHtml=()=>'<div class="swirl swirl-ov intro" aria-hidden="true"><img src="'+swirlSrc()+'" alt=""><div class="wm"><span class="v">void</span><span class="n">tv.net</span></div></div>';
// The swirl covers loading only (B, 26 Oct 2026: it was to be used during loads, not as additional time): it goes the moment the new
// picture plays (a different file from src0, when one was playing before) or a break card shows; a stall still clears it after max ms.
// It ends the moment frames really move (the video's playing event, or its position advancing; not just a seek to the schedule's point)
// and tells the player so, which drops its searching-signal arcs at once (B, 26 Oct 2026: one tuning moment, not two). Its 15 s limit is the player's own slow-start point (core START_MS), where the player takes over.
function swirlUntilReady(ov,src0,max,done){if(!ov)return;const t0=Date.now();clearInterval(ov._w);ov._lt=null;ov._src=undefined;let v=null,played=false;
 const onPlay=()=>{played=true;check()};
 const end=()=>{clearInterval(ov._w);if(v){v.removeEventListener('playing',onPlay);v.removeEventListener('timeupdate',check)}ov.classList.add('gone');if(done)setTimeout(done,300)};
 const hook=()=>{if(!v&&VP&&VP.v&&VP.v.addEventListener){v=VP.v;v.addEventListener('playing',onPlay);v.addEventListener('timeupdate',check)}};
 function check(){hook();if(ov._src!==(v&&v.currentSrc)){ov._src=v&&v.currentSrc;ov._lt=null}
  if(v&&!played&&!v.paused&&!v.seeking&&v.readyState>=3&&ov._lt!=null&&v.currentTime>ov._lt&&(!src0||v.currentSrc!==src0))played=true;if(v)ov._lt=v.currentTime;
  const ready=played&&!!v&&!v.paused&&(!src0||v.currentSrc!==src0);if(ready&&VP&&VP.root){VP._started=true;VP.root.classList.remove('vpx-wait')}if(ready||(VP&&VP.root&&VP.root.querySelector&&VP.root.querySelector('.tvc'))||document.querySelector('.tvc')||Date.now()-t0>max||!document.body.contains(ov))end()}
 hook();ov._w=setInterval(check,100)}
function introOut(box){const ov=box&&box.querySelector('.swirl-ov.intro');if(ov)swirlUntilReady(ov,'',15000,()=>ov.remove())}
const stillWanted=()=>typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
function tvSwirlFlash(){const root=VP&&VP.root;if(stillWanted()||!root||typeof root.insertBefore!=='function'||typeof document.createElement!=='function')return;let el=root.querySelector('.swirl-ov.flash');
 if(!el){el=document.createElement('div');el.className='swirl swirl-ov flash gone';el.setAttribute('aria-hidden','true');el.innerHTML='<img src="'+swirlSrc()+'" alt="">';root.insertBefore(el,root.querySelector('.vpx-chname'))}
 el.classList.remove('gone');swirlUntilReady(el,VP.v&&VP.v.currentSrc||'',15000)}
// Play together (B, 23 Nov 2026, picked C from pictures: "C, Play together row"; decision H9): under On now, the rooms where the TV is the table and the phones are in your hands, in On now's own tiles. voidtv.net itself only (the phone remote's rule), never Kids or an embed.
function togetherHome(){if(!REMOTE_ON)return '';const t=(href,img,name,line,c)=>'<a class="ontile" href="'+BASE+href+'" style="--c:'+c+'"><img loading="lazy" src="'+BASE+img+'" alt=""><b>'+name+'</b><small>'+line+'</small></a>';return '<div id="together"><h2>Play together<small>the TV is the table, the phones are in your hands</small></h2><div class="onnow">'+t('cards/','assets/brand/bg/cardtable-m.webp',esc(ROOMS.cards),'Spades, Hearts, Rummy and more','#4ade80')+t('trivia/','assets/brand/bg/trivianight-m.webp',esc(ROOMS.trivia),'Questions on the TV, answers on phones','#ffd23f')+t('play/','assets/brand/bg/voidarcade-wall-m.webp',esc(ROOMS.play),'Old games, your phone is the controller','#ff4fc8')+'</div></div>'}
function onNowHtml(){if(!TV)return '';const now=Date.now();const tiles=TV.filter(c=>!c.adult).slice(0,40).map(c=>{const n=chanNow(c,now),s=n&&SHOWS[n.a.s];if(!s)return '';const art=s.backdrop||s.poster;return '<button class="ontile" onclick="tune(\\''+c.id+'\\')" style="--c:'+(CGM[chanCg(c)]||CGM.other||{}).c+'">'+(s.radio&&typeof VoidRadio!=='undefined'?VoidRadio.tile(s.show):art?'<img loading="lazy" src="'+esc(art)+'" alt="">':'<span class="p"></span>')+'<b>'+esc(c.name)+'</b><small>'+esc(s.show)+'</small></button>'}).join('');return picksHtml(now)+(tiles?'<h2>On now<small>tap a channel to watch it</small></h2><div class="onnow">'+tiles+'</div>':'')}
// Start here (Bryan, 23 Dec 2026, from three pictures: "B, beside it"; decision H26): three shows most people know, next to the
// live picture: at the top of On now's column where On now stands beside the TV (H10), under the picture everywhere else. One tap
// starts the show from its first episode (watch). The build chooses the pool (pickPool: the 24 best-known English series held well,
// data/tv.json pk); here the shows this page still shows are kept, the show on the playing channel is left out, and the three of the
// day turn each day, so a visitor who comes back sees others. voidtv.net only. Watched in HQ > Analytics > New visitors.
function picksHtml(now){if(!REMOTE_ON||!TV||!PICKS.length)return '';const c=TV.find(x=>x.id===lastChan())||TV.find(x=>x.id==='void'),n=c&&chanNow(c,now),air=n&&SHOWS[n.a.s];
 const by=new Map(VIS().map(s=>[s.slug,s]));const top=PICKS.map(sl=>by.get(sl)).filter(s=>s&&s!==air&&!isAdult(s));if(top.length<3)return '';
 const at=(rippleDay()%Math.floor(top.length/3))*3;
 return '<h2>Start here<small>shows most people know, from episode 1</small></h2><div class="picks">'+top.slice(at,at+3).map(s=>'<button class="ontile" onclick="pickShow(\\''+s.slug+'\\')" title="Start '+esc(s.show)+' from episode 1" style="--c:'+cgc(s)+'"><img src="'+esc(s.backdrop)+'" alt=""><b>'+esc(s.show)+'</b><small>'+s.eps+' episodes'+((s.genres||[])[0]?' · '+esc(s.genres[0]):'')+'</small></button>').join('')+'</div>'}
function pickShow(slug){track('act',{slug,x:'home-pick'});watch(slug)}
async function homeTvStart(){const el=$('htv');if(!el)return;
 if(!TV){el.innerHTML='<div class="loading"><span class="signal"></span><span>Searching the Void for a signal…</span></div>';try{await ensureTV()}catch(_){el.innerHTML='';return}}
 if(viewNow()!=='home'||$('htv')!==el)return;
 const chans=TV.filter(c=>!c.adult);const cur=chans.find(c=>c.id===lastChan())||chans.find(c=>c.id==='void')||chans[0];if(!cur){el.innerHTML='';return}
 state.chan=cur.id;const on=$('onnow');if(on&&!on.innerHTML)on.innerHTML=onNowHtml();momentChans();
 const still=!HTV.forced&&((navigator.connection&&navigator.connection.saveData)||matchMedia('(prefers-reduced-motion: reduce)').matches);
 killPlayer();el.className='home-tv htv-on';
 el.innerHTML='<div class="tv"><div class="screen">'+(still?swirlHtml('HTV.forced=true;homeTvStart()'):'<div class="hv"><div class="vpx-host" id="vph"></div>'+(HTV.introDone||stillWanted()?'':introHtml())+(HTV.forced?'':'<button class="snd" onclick="homeSound()">Tap for sound</button>')+'</div>')+'<div class="osd"></div></div><p class="hl">Live TV, the same for everyone, always on. <a onclick="go(\\'tv\\')">Full guide</a></p></div>';
 swipeSurf(el.querySelector('.screen'));if(el.querySelector('.swirl-ov.intro')){HTV.introDone=true;introOut(el)}const now=chanNow(cur);if(now)osd(cur,now.a,SHOWS[now.a.s],null);
 if(!still){state.tvOn=true;track('act',{slug:cur.id,x:HTV.forced?'home-tv-on':'home-tv'});tvPlay(cur)}}
// The home player starts muted; the first tap on Tap for sound (or the player's own volume) turns the sound on and the button goes.
function homeMute(p){if(!p||!p.v||viewNow()!=='home'||HTV.forced)return p;p.v.muted=true;if(p.v.addEventListener)p.v.addEventListener('volumechange',()=>{if(!p.v.muted){HTV.forced=true;const b=document.querySelector('.home-tv .snd');if(b)b.remove()}});return p}
function homeSound(){HTV.forced=true;if(VP&&VP.v){VP.v.muted=false;if(!VP.v.volume)VP.v.volume=.6;const r=VP.v.play&&VP.v.play();if(r&&r.catch)r.catch(()=>{})}const b=document.querySelector('.home-tv .snd');if(b)b.remove();track('act',{slug:state.chan,x:'home-sound'})}
// A sideways swipe on the picture changes channel (phones); a short tap still reaches the player.
function swipeSurf(el){if(!el||el._sw)return;el._sw=1;let x0=0,y0=0,t0=0;el.addEventListener('touchstart',(e)=>{const t=e.changedTouches[0];x0=t.clientX;y0=t.clientY;t0=Date.now()},{passive:true});
 el.addEventListener('touchend',(e)=>{const t=e.changedTouches[0],dx=t.clientX-x0,dy=t.clientY-y0;if(Date.now()-t0<700&&Math.abs(dx)>60&&Math.abs(dx)>2*Math.abs(dy))surf(dx<0?1:-1)},{passive:true})}
async function tvPage(){const main=$('main');if(!TV){killPlayer();main.innerHTML='<div class="loading"><span class="signal"></span><span>Searching the Void for a signal…</span></div>';try{await ensureTV()}catch(_){killPlayer();main.innerHTML='<div class="loading">The channels did not load.</div>';return}if(state.view!=='tv')return}
 const chans=TV.filter(c=>!c.adult||ME.adult);const cur=chans.find(c=>c.id===state.chan)||chans[0];if(!cur){killPlayer();main.innerHTML='<div class="loading">No channels are on the air right now.</div>';return}state.chan=cur.id;const now=chanNow(cur);const s=SHOWS[now.a.s];
 let h='<div class="tv"><button class="back" onclick="go(\\'\\')"><i class="ico back"></i> Browse</button><div class="pagehead" style="padding-left:0"><img class="door" src="'+BASE+'assets/brand/ui/doors/live.png" alt=""><div><h1>Live TV</h1><div class="g">'+chans.length+' channels, always on, the same for everyone</div></div></div><div class="screen">'+(state.tvOn?'<div class="hv"><div class="vpx-host" id="vph"></div>'+(stillWanted()?'':introHtml())+'</div>':swirlHtml('state.tvOn=true;render()'))+'<div class="osd"></div></div>';
 h+='<p class="hint">Always on, same for everyone: the clock decides what is playing. ↑ ↓ to surf. G jumps to the guide: arrows move, Enter opens a show. Nothing here is recorded in Mine unless you open the show.</p>';
 h+='<div class="guide">'+gdShell(cur)+'</div></div>';
 killPlayer();main.innerHTML=h;introOut(main);swipeSurf(document.querySelector('.tv .screen'));keepChan(cur.id);gdInit(cur.id);document.title=cur.name+' · '+SITE;osd(cur,now.a,s,null);if(state.tvOn)tvPlay(cur)}
function cashPage(){killPlayer();$('main').innerHTML='<div class="about"><button class="back" onclick="go(\\'\\')"><i class="ico back"></i> Browse</button>'
 +'<div class="pagehead" style="padding-left:0"><img class="door" src="'+BASE+'assets/brand/cash-cross.png" alt="" style="object-fit:contain;padding:10px"><div><h1>CASH</h1><div class="g">the Church of American Strength &amp; Hope · a 501(c)(3)</div></div></div>'
 +'<h2>What CASH does</h2><p>CASH works on ways for people to have good things that fit a busy life and a budget stretched to the max. Some of that work is in person, in the community. Some of it is projects like this one: ${BRAND} is free, stays free, carries no ads and asks for no account, and it exists because the work of building it was worth doing.</p>'
 +'<h2>What a donation does</h2><p>Donations are not a price for the videos; the shows belong to the Internet Archive and play from there. Donations pay for CASH\\'s real-world work: events people can come to, help that reaches people where they are, and more projects built the way this one was. No set amount, never required. If the work is worth something to you, giving back makes you part of it.</p>'
 +'<div class="acts" style="margin:14px 0 20px"><a class="btn gold" data-void-donate href="'+DONATE+'" target="_blank" rel="noopener">♥ Donate to CASH</a><a class="btn" data-void-donate="monthly" href="'+DONATE_MONTHLY+'" target="_blank" rel="noopener">↻ Give monthly</a><a class="btn" href="https://cashvalues.org" target="_blank" rel="noopener">cashvalues.org ↗</a><button class="btn" onclick="go(\\'about\\')">About ${BRAND}</button></div>'
 +'<h2>Where to find CASH</h2><p><a href="https://cashvalues.org" target="_blank" rel="noopener">cashvalues.org</a> has the programs, the events and the people. Questions, ideas or a hand to lend: reach out there.</p></div>'}
let PROMOS=null,PROMOS_P=null;const SHAPE_NAME={wide:'16:9',square:'1:1',feed:'4:5',tall:'9:16'};
function promosLoad(){if(!PROMOS_P)PROMOS_P=fetch(BASE+'assets/brand/promos/promos.json',{cache:'no-cache'}).then(r=>r.ok?r.json():null).catch(()=>null).then(j=>{PROMOS=j&&j.items?j:{items:{},slots:{}};return PROMOS});return PROMOS_P}
function promoUrl(f){return BASE+'assets/brand/promos/'+encodeURIComponent(f)}
function promoPick(it,want){const sh=(it&&it.shapes)||{};if(want&&sh[want])return Object.assign({k:want},sh[want]);const order=innerHeight>innerWidth*1.1?['feed','tall','square','wide']:['wide','square','feed','tall'];for(const k of order)if(sh[k])return Object.assign({k},sh[k]);return null}
// A video spot for Live TV's breaks (step 4): one of the promos live on the /promos page, in the wide shape; none until promos go live.
// Only one whose wide copy has a known length of at most max seconds (audit P3A-03).
function promoBreakSpot(seed,max){const P=typeof PROMOS!=='undefined'&&PROMOS;const fits=b=>{const x=P.items[b]&&promoPick(P.items[b],'wide');return !!(x&&x.src&&x.dur>0&&x.dur<=max)};
 const ids=P&&P.slots&&Array.isArray(P.slots.promos)?P.slots.promos.filter(fits):[];if(!ids.length)return null;
 const id=ids[seed%ids.length],x=promoPick(P.items[id],'wide');return {id,src:promoUrl(x.src),poster:x.poster?promoUrl(x.poster):'',dur:x.dur}}
function promoBox(x,vh){return 'aspect-ratio:'+x.w+'/'+x.h+';max-width:min(100%,calc('+vh+'vh * '+x.w+' / '+x.h+'))'}
function promoFill(){if(!$('promohome'))return;promosLoad().then(P=>{const el=$('promohome');const b=P.slots&&P.slots.home,it=b&&P.items[b],x=promoPick(it);if(!el)return;if(!x){el.innerHTML='';return}el.innerHTML='<section class="promo-home"><button class="ph" style="'+promoBox(x,60)+'" onclick="promoPlay(this)" data-src="'+esc(promoUrl(x.src))+'" aria-label="Play: '+esc(it.title||'voidtv.net')+'"><img src="'+esc(promoUrl(x.poster))+'" alt="" loading="lazy"><span class="pp"><i class="ico play"></i></span></button><a class="phmore" onclick="go(\\'promos\\')">More to watch and share →</a></section>'})}
function promoPlay(b){const v=document.createElement('video');v.src=b.dataset.src;v.controls=true;v.autoplay=true;v.playsInline=true;v.setAttribute('playsinline','');v.setAttribute('style',b.getAttribute('style'));b.replaceWith(v);v.play().catch(()=>{})}
function promoCard(b,it,want){const x=promoPick(it,want);if(!x)return '';const n=SHAPE_NAME[x.k]||x.k;return '<div class="promo" id="pc-'+esc(b)+'"><h2>'+esc(it.title||b)+'</h2><div class="pv" style="'+promoBox(x,72)+'"><video controls playsinline preload="none" poster="'+esc(promoUrl(x.poster))+'" src="'+esc(promoUrl(x.src))+'"></video></div><div class="acts">'+Object.keys(it.shapes).map(s=>'<button class="btn'+(s===x.k?' on':' ghost')+' sm" onclick="promoShape(\\''+esc(b)+'\\',\\''+s+'\\')">'+(SHAPE_NAME[s]||s)+'</button>').join('')+'<a class="btn gold" href="'+esc(promoUrl(x.src))+'" download="voidtv.net-'+esc(b)+'-'+n.replace(':','x')+'.mp4">Download '+n+' · '+(x.bytes/1048576).toFixed(1)+' MB</a></div></div>'}
function promoShape(b,k){const el=document.getElementById('pc-'+b);if(el&&PROMOS&&PROMOS.items[b])el.outerHTML=promoCard(b,PROMOS.items[b],k)}
function promosPage(){killPlayer();$('main').innerHTML='<div class="about promos"><button class="back" onclick="go(\\'\\')"><i class="ico back"></i> Browse</button><div class="pagehead" style="padding-left:0"><img class="door" src="'+BASE+'assets/brand/icon-192.png?v=2" alt=""><div><h1>Promos</h1><div class="g">watch them, download them, post them anywhere</div></div></div><div id="promolist"><p class="g">Loading…</p></div></div>';promosLoad().then(P=>{const el=$('promolist');if(!el)return;const list=((P.slots&&P.slots.promos)||[]).filter(b=>P.items[b]);el.innerHTML=list.length?'<p>Free to share: post them, send them, play them before movie night. Each one comes in the shapes shown under it.</p>'+list.map(b=>promoCard(b,P.items[b])).join(''):'<p>No promos yet.</p>'})}
function aboutPage(){killPlayer();$('main').innerHTML='<div class="about"><button class="back" onclick="go(\\'\\')"><i class="ico back"></i> Browse</button>'
 +'<div class="pagehead" style="padding-left:0"><img class="door" src="'+BASE+'assets/brand/icon-192.png?v=2" alt=""><div><h1>About ${BRAND}</h1><div class="g">${PROFILE.tagline}</div></div></div>'
 +'<h2>What this is</h2><p>${BRAND} is a better way to find and watch the television that already lives on the <a href="https://archive.org" target="_blank" rel="noopener">Internet Archive</a>: shows from 1990 to now, the classics behind their own door, TV movies and specials, every episode in order, every one of them playable, with the people and connections that tie them together. We host nothing. Every video plays from archive.org; what we add is the catalog, the order, the player and the care.</p>'
 +'<h2>Who makes it</h2><p>${BRAND} is a project of <a href="https://cashvalues.org" target="_blank" rel="noopener">CASH, the Church of American Strength &amp; Hope</a>, a 501(c)(3). CASH works on ways for people to have good things that fit a busy life and a budget stretched to the max. ${BRAND} is free and stays free: no paywall, no ads, no accounts required. If the work is worth something to you, <a data-void-donate href="'+DONATE+'" target="_blank" rel="noopener">give back and be part of it</a>. No set amount, never required.</p>'
 +'<h2>Spread the word</h2><p>Short promos to watch, download and post anywhere: <span class="lnk" onclick="go(\\'promos\\')">voidtv.net/promos</span>.</p>'
 +'<h2>Rights</h2><p>The files belong to the Internet Archive and its uploaders. If you hold rights to something listed here, the Archive has a <a href="https://archive.org/about/terms.php" target="_blank" rel="noopener">takedown process</a> for the files themselves; tell us too, through <a href="https://cashvalues.org" target="_blank" rel="noopener">cashvalues.org</a>, and we will pull the listing. <span class="lnk" onclick="go(\\'takedown\\')">Takedown and corrections →</span></p>'
 +'<h2>Credits</h2><p>Show and person data and artwork from <a href="https://www.themoviedb.org" target="_blank" rel="noopener">TMDB</a> and <a href="https://www.tvmaze.com" target="_blank" rel="noopener">TVmaze</a>. This product uses the TMDB API but is not endorsed or certified by TMDB.</p>'
 +'<h2>Yours stays yours</h2><p>Your list, likes and watch history live in your browser (see <span class="lnk" onclick="go(\\'me\\')">Mine</span>); nothing of that leaves it. The site does record anonymous usage (which pages and episodes are opened, how far they play, what is searched, the device type and a rough location from Cloudflare) so we can see what works and what fails; no names, no accounts, no ads, no selling. Late Night sits behind an 18+ door you open yourself. <span class="lnk" onclick="go(\\'privacy\\')">Privacy →</span></p></div>';document.title='About · '+SITE}
// The two public notices, /privacy and /takedown: plain text in the About layout. The words are the approved draft (audit launch item 7);
// the one address is CONTACT and the one outside link is the Internet Archive's Terms of Use (route 1 on /takedown). No placeholder is left.
function textPage(h1,body){killPlayer();$('main').innerHTML='<div class="about"><button class="back" onclick="go(\\'\\')"><i class="ico back"></i> Browse</button><div class="pagehead" style="padding-left:0"><img class="door" src="'+BASE+'assets/brand/icon-192.png?v=2" alt=""><div><h1>'+h1+'</h1></div></div>'+body+'</div>'}
function privacyPage(){textPage('About ${BRAND} and your privacy',
 '<h2>What ${BRAND} is</h2><p>${BRAND} is a viewer for video that other people have uploaded to the Internet Archive (archive.org). We host no video. Every episode you watch streams from the Archive\\'s own servers, under the Archive\\'s own terms. ${BRAND} adds a guide: show pages, episode lists, search, and rows to browse. It is a project of CASH, a 501(c)(3) nonprofit, with no ads, no accounts and no fees.</p>'
 +'<h2>What we collect</h2><p>Very little, and nothing that names you.</p><ul>'
 +'<li>No account, no sign-up, no email.</li>'
 +'<li>No cookies. ${BRAND} sets none.</li>'
 +'<li>Anonymous usage counts: when a page is opened, when a show is played and for how long, when a search is made (with the search words, up to 80 characters), and when playback has trouble. Each count carries a random session id that lives only in your browser and changes every month, plus your country, region, city, time zone and the data center that answered you, as reported by our hosting provider. It also carries your browser, operating system and device type, and the name of the site you came from, if any. Our own usage counts store no IP address. Nothing is sold or shared.</li>'
 +'<li>Your Mine page (list, likes, watch history) is kept in your own browser, and we do not receive it as a list. We do count the actions, as anonymous usage counts like the rest: when you like or hide a show, add it to your list or play an episode. A file you report with "Wrong file?" is sent to us, with the show and episode. Ticking "Not the right film" on a movie likewise sends us the movie and its file.</li>'
 +'<li>When you join a game on your phone, your browser keeps a random seat number so you can come back to your place. It goes only to that game\\'s room. The tab\\'s copy goes when you close the tab. Trivia Night also keeps one on the phone for up to four hours of use, and deletes it when the game ends or, if that was missed, the next time you join a different Trivia game on that phone.</li>'
 +'<li>Errors and playback trouble are reported to an error service (Sentry) with the show, the episode and what the player measured, so we can fix stalls. Those reports carry no name and no account. The Sentry script (js.sentry-cdn.com) loads on every page view, so your browser contacts Sentry whenever you open the site.</li>'
 +'<li>Posters and photos load from The Movie Database (TMDB), so your browser contacts their servers for images.</li></ul>'
 +'<h2>What we do not do</h2><p>No advertising, no tracking across sites, no selling of data, no profiles.</p>'
 +'<h2>Children</h2><p>${BRAND} carries programming for grown-ups, including late-night comedy and adult animation. Children have their own site, ${BRAND} kids, at kids.voidtv.net, with its own rules.</p>'
 +'<h2>Contact</h2><p><a href="mailto:${CONTACT}">${CONTACT}</a></p>');document.title='Privacy · '+SITE}
function takedownPage(){textPage('Takedown and corrections',
 '<h2>Where the video comes from</h2><p>Every file playable on ${BRAND} is hosted by the Internet Archive and was uploaded there by an Archive user. ${BRAND} does not store, copy or re-host any of it.</p>'
 +'<h2>If you hold rights to something you see here</h2><p>Two routes, and you may use both:</p><ol>'
 +'<li><b>The Internet Archive.</b> The Archive handles removal of the files it hosts. Their process is in <a href="https://archive.org/about/terms.php" target="_blank" rel="noopener">the Internet Archive\\'s Terms of Use, which include its copyright policy and how to request removal</a>. When a file is removed there, it stops playing on ${BRAND}; our link check tests a sample of files each night and retires the ones that no longer play, as it finds them.</li>'
 +'<li><b>${BRAND}.</b> Write to <a href="mailto:${CONTACT}">${CONTACT}</a> with the show and episode (the address bar of the page is enough). We remove the listing from ${BRAND} within two business days whether or not the Archive has acted, and we tell you when it is done.</li></ol>'
 +'<h2>Wrong file, wrong show, wrong episode</h2><p>Every episode page has a "Wrong file?" button. Press it and the file is flagged and queued for a person to look at, and the report shows on your Mine page. You can also write to <a href="mailto:${CONTACT}">${CONTACT}</a>.</p>'
 +'<h2>Who we are</h2><p>${BRAND} is a project of CASH, a 501(c)(3) nonprofit.</p>');document.title='Takedown and corrections · '+SITE}
function personPage(){const id=state.personId;const g=PEOPLE[id];const b=bioFor(id);const from=state.personFrom&&BY_SLUG[state.personFrom];const fp=from?findPerson(from,id):{name:'',photo:null};const name=(b&&b.name)||(g&&g.name)||fp.name||'…';const photo=(b&&b.photo)||(g&&g.photo)||fp.photo;const shows=g?Object.entries(g.shows).map(([sl,role])=>[BY_SLUG[sl],role]).filter(x=>x[0]&&!gated(x[0])):[];if(!shows.length&&from)shows.push([from,fp.as||'Credited']);
 const facts=b?[b.dept,b.born?'born '+b.born+(b.died?', died '+b.died:''):'',b.place].filter(Boolean).join(' · '):'';
 let h='<div class="ppage"><button class="back" onclick="history.length>1?history.back():go(\\'\\')"><i class="ico back"></i> Back</button><div class="head">'+(photo?'<img src="'+photo+'" alt="">':'')+'<div><b>'+esc(name)+'</b><div class="g">'+esc(facts)+(shows.length?(facts?' · ':'')+shows.length+' show'+(shows.length===1?'':'s')+' on ${BRAND}':'')+'</div>'+(b&&b.bio?'<div class="bio">'+esc(b.bio)+'</div>':(b===null?'<div class="g">Loading…</div>':''))+'</div></div>';
 if(shows.length)h+='<h2>On ${BRAND}</h2><div class="grid">'+shows.map(([t,role])=>'<div class="pcard">'+card(t,'grid')+'<small class="role">'+esc(role)+'</small></div>').join('')+'</div>';
 else if(GRAPH_LOADED||PP_DONE[ppOf(id)])h+='<p class="g">Only one show here so far; open it from the X-Ray panel.</p>';
 killPlayer();$('main').innerHTML=h+'</div>';document.title=name+' · '+SITE}
function personPanel(id,fallback){const g=PEOPLE[id];const b=bioFor(id);const name=(b&&b.name)||(g?g.name:fallback.name),photo=(g&&g.photo)||fallback.photo||(b&&b.photo);const others=g?Object.entries(g.shows).filter(([sl])=>sl!==state.show.slug&&BY_SLUG[sl]&&!gated(BY_SLUG[sl])):[];
 const facts=b?[b.dept,b.born?(b.died?b.born.slice(0,4)+' to '+b.died.slice(0,4):'born '+b.born.slice(0,4)):'',b.place].filter(Boolean).join(' · '):'';
 return '<div class="person">'+(photo?'<img src="'+photo+'" alt="">':'<div></div>')+'<div><b>'+esc(name)+'</b><span class="more" onclick="state.personFrom=state.show.slug;go(\\'person/'+id+'\\')">Open page <i class="ico chevron-right sm"></i></span><div class="g">'+(facts?esc(facts)+' · ':'')+(others.length?'Also on ${BRAND} in '+others.length+' other show'+(others.length===1?'':'s'):'No other ${BRAND} shows yet')+'</div>'+(b&&b.bio?'<div class="bio">'+esc(b.bio.length>320?b.bio.slice(0,320).replace(/\\s+\\S*$/,'')+'…':b.bio)+'</div>':'')
 +(others.length?'<div class="links">'+others.map(([sl,role])=>{const t=BY_SLUG[sl];return '<div class="plink" onclick="go(\\''+sl+'\\')">'+(t.poster?'<img src="'+t.poster+'" alt="">':'')+'<span>'+esc(t.show)+'<small>'+esc(role)+'</small></span></div>'}).join('')+'</div>':'')+'</div></div>'}
function xray(s){const links=LINKS[s.slug]||{};const conn=Object.entries(links).map(([sl,ids])=>({t:BY_SLUG[sl],via:ids.map(i=>PEOPLE[i]&&PEOPLE[i].name).filter(Boolean)})).filter(c=>c.t&&!gated(c.t)).sort((a,b)=>b.via.length-a.via.length).slice(0,24);
 const cast=s.cast||[],crew=s.crew||[];if(!cast.length&&!crew.length&&!conn.length&&state.person==null)return '';
 let h='<div class="xray">';
 if(cast.length){h+='<h3>CAST</h3><div class="faces">'+cast.map(face).join('')+'</div>';}
 if(crew.length){h+='<h3>MADE BY</h3><div class="faces">'+crew.map(face).join('')+'</div>';}
 if(state.person!=null){h+=personPanel(state.person,findPerson(s,state.person));}
 if(conn.length){h+='<h3>CONNECTED SHOWS <small style="color:var(--dim);font-weight:400">· through the people above</small></h3><div class="conn">'+conn.map(c=>'<div class="card" onclick="go(\\''+c.t.slug+'\\')">'+(c.t.poster?'<div class="p"><img loading="lazy" src="'+c.t.poster+'" alt=""></div>':genPoster(c.t))+'<div class="t"><b>'+esc(c.t.show)+'</b><span class="via">via '+esc(c.via.slice(0,2).join(', '))+(c.via.length>2?' +'+(c.via.length-2):'')+'</span></div></div>').join('')+'</div>';}
 if(Object.keys(LINKS).length)h+='<h3>SIX DEGREES</h3><div class="deg"><input id="degq" placeholder="Connect '+esc(s.show).replace(/"/g,'')+' to… (type a show)" oninput="degSuggest(this.value)" autocomplete="off"><div class="sug" id="degs"></div><div id="degp"></div></div>';
 return h+'</div>'}
function person(id){state.person=state.person===id?null:id;const xr=document.querySelector('.xray');if(xr)xr.outerHTML=xray(state.show);else showView(false);const el=document.querySelector('.person');if(el)el.scrollIntoView({block:'nearest',behavior:'smooth'})}
function urlFor(slug){if(slug==='about')return ROUTES==='path'?'/about':'#about';if(slug==='promos')return ROUTES==='path'?'/promos':'#promos';if(slug==='cash')return ROUTES==='path'?'/cash':'#cash';if(slug==='privacy')return ROUTES==='path'?'/privacy':'#privacy';if(slug==='takedown')return ROUTES==='path'?'/takedown':'#takedown';if(slug==='tv'||(slug&&slug.startsWith('tv/')))return ROUTES==='path'?'/'+slug:'#'+slug;if(slug&&slug.startsWith('person/'))return ROUTES==='path'?'/'+slug:'#'+slug;if(slug==='me')return ROUTES==='path'?'/me':'#me';return ROUTES==='path'?(slug?'/show/'+slug:'/'):(slug?'#'+slug:'#')}
function safeDecode(x){try{return decodeURIComponent(x)}catch(_){return x}}
// A link for every ad (Bryan, 26 Nov 2026: "S1 and L"): voidtv.net/go/<name> opens the room the ad promised, and the arrival is
// counted once under the link's name ("go:play"), with the same monthly random number every visit has, nothing more. The ads
// chat's list is in audit/ads/SITE-LINKS.md. Each ad also has a link of its own, named as the ad is (Bryan, 26 Nov 2026: "give each ad
// its own go link"), so a count says which ad brought people, not only which room. The Christmas channel joins Live TV on Monday 30 Nov; before then its link opens Live TV.
const GO={christmas:'/','christmas-tv':()=>Date.now()<new Date(2026,10,30,6).getTime()?'/tv':'/tv/moment-christmas',play:'/play/',trivia:'/trivia/',cards:'/cards/',tv:'/tv',shows:'/',learn:'https://university.voidtv.net/','xmas-voidtv':'/','opt-retro':'/','opt-free':'/','xmas-channel':()=>Date.now()<new Date(2026,10,30,6).getTime()?'/tv':'/tv/moment-christmas','opt-world':'/tv','xmas-play':'/play/','opt-retro-play':'/play/','xmas-trivia':'/trivia/','xmas-cards':'/cards/','opt-hand':'/cards/','opt-world-cards':'/cards/'};
function goLink(){const m=location.pathname.match(/^\\/go\\/([a-z-]+)\\/?$/);if(!m||!Object.prototype.hasOwnProperty.call(GO,m[1]))return null;let to=GO[m[1]];if(typeof to==='function')to=to();track('act',{x:'go:'+m[1]});flushEv();if(/^https?:/.test(to)||['/play/','/trivia/','/cards/'].includes(to)){location.replace(to);return ''}history.replaceState(null,'',to);return slugFromUrl()}
function shareRoom(){const b=$('sharebtn'),at=location.pathname.slice(0,60);const show=(t)=>{if(!b)return;b.innerHTML='<i class="ico check sm"></i> '+t;setTimeout(()=>{if($('sharebtn'))$('sharebtn').innerHTML='<i class="ico arrow-up sm"></i> Share'},2200)};const p=window.VoidAreas&&VoidAreas.share?VoidAreas.share():(navigator.clipboard?navigator.clipboard.writeText(location.href).then(()=>'copied'):Promise.resolve('closed'));p.then((how)=>{track('act',{x:'share:'+how+':'+at});if(how==='copied')show('Link copied')}).catch(()=>{})}
function slugFromUrl(){if(ROUTES==='path'){if(location.pathname.startsWith('/go/')){const g=goLink();if(g!==null)return g}if(location.pathname==='/me'||location.pathname==='/me/')return 'me';if(location.pathname==='/about'||location.pathname==='/about/')return 'about';if(location.pathname==='/promos'||location.pathname==='/promos/')return 'promos';if(location.pathname==='/cash'||location.pathname==='/cash/')return 'cash';if(location.pathname==='/privacy'||location.pathname==='/privacy/')return 'privacy';if(location.pathname==='/takedown'||location.pathname==='/takedown/')return 'takedown';const pm=location.pathname.match(/^\\/person\\/(\\d+)/);if(pm)return 'person/'+pm[1];const tm=location.pathname.match(/^\\/tv(?:\\/([^/]+))?\\/?$/);if(tm)return tm[1]?'tv/'+tm[1]:'tv';const m=location.pathname.match(/^\\/show\\/([^/]+)/);if(m)return safeDecode(m[1]);${PROFILE.name === 'kids' ? '' : "if(location.pathname!==BASE&&location.pathname!==BASE+'index.html')return '/notfound';"}}return location.hash.length>1?location.hash.slice(1):''}
const PP=256,PP_P={},PP_DONE={};const ppOf=(id)=>((+id)%PP+PP)%PP;async function ensurePerson(id){if(GRAPH_LOADED)return;const k=ppOf(id);if(!PP_P[k])PP_P[k]=(async()=>{try{const r=await fetch(BASE+'data/pp/'+k+'.json');if(!r.ok)throw 0;Object.assign(PEOPLE,await r.json());PP_DONE[k]=true}catch(_){PP_P[k]=null}})();await PP_P[k]}let DEG=null,DEG_P=null;async function ensureDeg(){if(DEG)return DEG;if(!DEG_P)DEG_P=(async()=>{try{const r=await fetch(BASE+'data/links.json');if(!r.ok)throw 0;const d=await r.json();d.ix=new Map(d.s.map((x,i)=>[x,i]));DEG=d}catch(_){DEG_P=null}})();await DEG_P;return DEG}
function adoptVault(d){if(!d.vault||!d.vault.length)return;const can=document.createElement('video').canPlayType('video/x-matroska; codecs="avc1.640028, mp4a.40.2"');if(!can)return;for(const v of d.vault){let se=d.seasons.find(z=>z.season===v.season);if(!se){se={season:v.season,episodes:[]};d.seasons.push(se);d.seasons.sort((a,b)=>a.season-b.season)}if(se.episodes.some(e=>e.n===v.n))continue;se.episodes.push({n:v.n,name:v.name,state:'REVIEW',url:v.url,min:v.min,item:'',r:v.risk,tryc:1});se.episodes.sort((a,b)=>a.n-b.n)}d.vault=[]}
${FETCH_JSON_SRC}
// A show's data. The host answers a file it does not have with the home page and status 200, and the password gate
// answers everything with its own page once the cookie runs out, so fetchJson checks what came back (SP-006, SP-043).
// A reply with no seasons, or a season with no episodes, would break the show page, so that counts as a failed load.
async function ensure(s){if(s.seasons)return s;const d=await fetchJson(BASE+'data/shows/'+s.slug+'.json',{check:(x)=>!!x&&typeof x==='object'&&Array.isArray(x.seasons)&&x.seasons.length>0&&x.seasons.every(z=>!!z&&Array.isArray(z.episodes)&&z.episodes.length>0)});adoptVault(d);if(d.people)for(const [id,p] of Object.entries(d.people))if(!PEOPLE[id])PEOPLE[id]=p;if(d.links&&!LINKS[s.slug])LINKS[s.slug]=d.links;delete d.people;delete d.links;Object.assign(s,d);return s}
// A show that did not load gets a plain card instead of the loading card for good. kind 'html' with gate set means the
// password cookie ran out: only a reload (which shows the password page again) helps. showView draws this from state.loadErr.
function loadFailCard(e){const bar='<div class="acts" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">';
 if(e.kind==='html'&&e.gate)return '<div class="loading" role="alert"><div><p><b style="color:var(--fg)">Your session ended.</b> Reload the page.</p>'+bar+'<button class="btn gold" onclick="location.reload()">Reload</button></div></div></div>';
 return '<div class="loading" role="alert"><div><p><b style="color:var(--fg)">This show did not load.</b></p><p class="g">'+(e.kind==='network'?'Check your connection, then try again.':'What came back was not the show. Trying again usually fixes it.')+'</p>'+bar+'<button class="btn gold" onclick="retryShow()">Try again</button><button class="btn" onclick="go(\\'\\')">Back to browse</button></div></div></div>'}
// An address this site does not know (a mistyped or long-gone page): it says so and offers every room. The words and the rooms
// come from the menu file (assets/brand/areas/areas.js fills data-void-notfound); the plain line inside shows only if that file
// did not load. The address stays as it was typed, and search engines are asked not to list it.
function notFoundPage(){killPlayer();$('main').innerHTML='<div data-void-notfound><div class="about"><h1>That page is not here.</h1><p><a class="btn" href="'+BASE+'">Back to browse</a></p></div></div>'}
function noIndex(on){let m=document.querySelector('meta[name="robots"][data-nf]');if(on&&!m){m=document.createElement('meta');m.name='robots';m.content='noindex';m.setAttribute('data-nf','1');document.head.appendChild(m)}else if(!on&&m)m.remove()}
function retryShow(){const s=state.show;if(s)go(s.slug,true)}
// An address for a show this site does not list (a removed show, a stale link, a mangled address): the home page and one line.
function missingShow(slug){state.show=null;state.view='';state.seView=null;history.replaceState(null,'',urlFor(''));document.title=SITE;render();window.scrollTo(0,0);const m=$('main');if(m)m.insertAdjacentHTML('afterbegin','<p class="g" role="status" style="margin:0;padding:16px 20px 0">That show is not here any more.</p>');track('act',{x:'show-missing:'+String(slug).slice(0,60)})}
function goHome(){for(const k of ['moment','row','type','tag','genre','network','decade','q'])state[k]='';const q=$('q');if(q)q.value='';go('')}
async function go(slug,replace){state.person=null;state.open=null;state.menu=null;const qs0=new URLSearchParams(location.search);if(qs0.has('dbg'))state.dbg=true;noIndex(slug==='/notfound');if(slug==='/notfound'){state.show=null;state.view='notfound';document.title='Not found · '+SITE;render();window.scrollTo(0,0);return}if(slug==='about'){state.show=null;state.view='about';history[replace?'replaceState':'pushState'](null,'',urlFor('about'));document.title='About · '+SITE;render();window.scrollTo(0,0);return}if(slug==='promos'){state.show=null;state.view='promos';history[replace?'replaceState':'pushState'](null,'',urlFor('promos'));document.title='Promos · '+SITE;render();window.scrollTo(0,0);return}if(slug==='cash'){state.show=null;state.view='cash';history[replace?'replaceState':'pushState'](null,'',urlFor('cash'));document.title='CASH · '+SITE;render();window.scrollTo(0,0);return}if(slug==='privacy'){state.show=null;state.view='privacy';history[replace?'replaceState':'pushState'](null,'',urlFor('privacy'));document.title='Privacy · '+SITE;render();window.scrollTo(0,0);return}if(slug==='takedown'){state.show=null;state.view='takedown';history[replace?'replaceState':'pushState'](null,'',urlFor('takedown'));document.title='Takedown and corrections · '+SITE;render();window.scrollTo(0,0);return}if(slug==='tv'||(slug&&slug.startsWith('tv/'))){state.show=null;state.view='tv';if(slug.length>3)state.chan=safeDecode(slug.slice(3));history[replace?'replaceState':'pushState'](null,'',urlFor(slug));render();window.scrollTo(0,0);return}if(slug&&slug.startsWith('person/')){state.show=null;state.view='person';state.personId=+slug.slice(7);history[replace?'replaceState':'pushState'](null,'',urlFor(slug));render();window.scrollTo(0,0);if(!GRAPH_LOADED){await ensurePerson(state.personId);render()}return}if(slug==='me'&&!BY_SLUG.me){state.show=null;state.view='me';history[replace?'replaceState':'pushState'](null,'',urlFor('me'));document.title='Mine · '+SITE;render();window.scrollTo(0,0);return}state.view='';if(!slug){state.show=null;history[replace?'replaceState':'pushState'](null,'',listUrl());document.title=listTitle();render();if(!replace){window.scrollTo(0,0);blip()}return}const s=Object.prototype.hasOwnProperty.call(BY_SLUG,slug)?BY_SLUG[slug]:null;if(!s){missingShow(slug);return}if(gated(s)){adultGate(()=>go(slug,replace));return}state.show=s;state.seView=null;state.loadErr=null;if(s.seasons){const r0=resume(s);state.se=r0.se;state.e=r0.e}else{state.se=0;state.e=0}history[replace?'replaceState':'pushState'](null,'',urlFor(slug));document.title=s.show+' · '+SITE;render();window.scrollTo(0,0);try{await ensure(s)}catch(err){if(state.show===s){state.loadErr={slug:s.slug,kind:(err&&err.kind)||'network',gate:!!(err&&err.gate)};track('error',{slug:s.slug,x:'show-load:'+state.loadErr.kind+(err&&err.status?':'+err.status:''),cause:state.loadErr.gate?'gate':state.loadErr.kind});render()}return}if(state.show!==s)return;const r=resume(s);state.se=r.se;state.e=r.e;const qs=qs0;if(qs.get('s')&&qs.get('e')){const si=s.seasons.findIndex(x=>x.season===+qs.get('s'));const ei=si>=0?s.seasons[si].episodes.findIndex(x=>x.n===+qs.get('e')):-1;if(si>=0&&ei>=0){state.se=si;state.e=ei;state.seekTo=+qs.get('t')||0}history.replaceState(null,'',urlFor(slug))}state.seView=null;render();if(!replace)blip()}
function play(se,e){state.se=se;state.e=e;state.seView=se;remember();showView(true)}
function next(){const s=state.show;if(!s||!s.seasons||!s.seasons[state.se])return;if(state.e+1<s.seasons[state.se].episodes.length)play(state.se,state.e+1);else if(state.se+1<s.seasons.length)play(state.se+1,0)}
function remember(){const s=state.show;const r=ME.history[s.slug];ME.history[s.slug]={se:state.se,e:state.e,at:Date.now(),pos:(r&&r.se===state.se&&r.e===state.e)?(r.pos||0):0};saveMe()}
function resume(s){meSync();const r=ME.history[s.slug];if(r&&s.seasons[r.se]&&s.seasons[r.se].episodes[r.e])return r;return{se:0,e:0}}
function bgReel(view){const v=document.querySelector('.bgvid');if(!v)return;const want=false;if(want){if(!v.getAttribute('src')){v.src=BASE+'assets/brand/video/reel.mp4';v.load()}v.classList.add('on');v.play().catch(()=>{})}else{v.classList.remove('on');if(!v.paused)v.pause()}}
// The background is the one every Void area shares (assets/brand/atmos/atmos.js). Each view opens on its own picture, and the void
// shows on the home page only, as before.
function atmosView(){const A=window.VoidAtmos;if(!A)return;const v=document.body.dataset.view;A.set({start:({home:0,grid:1,show:2,person:2,tv:0,me:2})[v]||0,void:v==='home'})}
function render(){const any=state.type||state.genre||state.network||state.decade||state.tag||state.q||state.moment||state.row;document.body.dataset.view=state.show?'show':state.view==='me'?'me':state.view==='person'?'person':state.view==='tv'?'tv':any?'grid':'home';bgReel(document.body.dataset.view);document.body.dataset.era=(state.show?state.show.type:state.type)==='Classic TV'?'classic':'';if(state.show)showView(false);else if(state.view==='me')keepTracks(mePage);else if(state.view==='person')keepTracks(personPage);else if(state.view==='tv')tvPage();else if(state.view==='about')keepTracks(aboutPage);else if(state.view==='cash')keepTracks(cashPage);else if(state.view==='privacy')keepTracks(privacyPage);else if(state.view==='takedown')keepTracks(takedownPage);else if(state.view==='promos')keepTracks(promosPage);else if(state.view==='notfound')keepTracks(notFoundPage);else keepTracks(browse);watchTracks();promoFill();atmosView();const rk=location.pathname+'|'+document.body.dataset.view;if(rk!==state.lastRk){state.lastRk=rk;track('view',{slug:state.show?state.show.slug:(state.view==='person'?'p'+state.personId:''),x:state.type||state.tag||''})}}
document.addEventListener('keydown',(k)=>{if(k.ctrlKey||k.metaKey||k.altKey)return;if(k.target.matches&&k.target.matches('input:not([type=range]),select,textarea,[contenteditable]'))return;if(k.key==='/'){k.preventDefault();$('q').focus();return}if(state.view==='tv'&&(k.key==='g'||k.key==='G')&&$('gd')){k.preventDefault();$('gd').focus();$('gd').scrollIntoView({block:'center'});return}if(state.view==='tv'&&(k.key==='ArrowUp'||k.key==='ArrowDown')){if(k.target.closest&&k.target.closest('.gd'))return;k.preventDefault();surf(k.key==='ArrowUp'?-1:1);return}if(k.key==='Escape'&&state.show&&!document.fullscreenElement&&!document.querySelector('.vpx-fill'))go('')});
addEventListener('resize',()=>{if(state.view==='tv'&&$('gdBody')&&(innerWidth<700?'list':'grid')!==GD.mode)gdBuild(false)});
window.addEventListener('popstate',fromAddress);
// Parallax depth: the far image drifts slowest and grows, the void turns and sinks, the dust nearest; content rides on top at full speed.
fromAddress();
`;

function page({ data, mode = 'embed', routes = 'hash', base = '/', meta = {} }) {
  const { shows, people, links, types, bios = {}, tv = { channels: [], rt: [], lib: [] }, homeOrder = [], colors = [], spots = null, trivia = null } = data;
  // The other rooms' names, from the one list of rooms (assets/brand/areas/areas.js, read by scripts/lib/areas-v.js): voidverse join J3,
  // one name per room (Bryan, 24 Nov 2026: "B, PLAY"). The header button and the Play together tiles use these, never a word of their own.
  // Read here, where the page is drawn, and not when this file loads: the catalog publish loads this file from a copy without areas-v.js.
  const ROOM_NAMES = require('./areas-v').names();
  const roomHtml = (id) => String(ROOM_NAMES[id] || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // Split mode keeps the browse index in one shared, cacheable file (data/index.js) so the hundreds
  // of per-show share pages stay tiny; embed mode inlines everything for the single-file preview.
  const inline = mode === 'embed'
    ? `const CG=${JSON.stringify(colors)};const SPOTS=${JSON.stringify(spots)};const SHOWS=${JSON.stringify(shows)};const PEOPLE=${JSON.stringify(people)};const LINKS=${JSON.stringify(links)};const BIO=${JSON.stringify(bios)};let TV=null;let TVLIB=null;const TVJ=${JSON.stringify(tv)};let GRAPH_LOADED=true;`
    : `const CG=${JSON.stringify(colors)};const SPOTS=${JSON.stringify(spots)};const PEOPLE={};const LINKS={};const BIO={};let TV=null;let TVLIB=null;let GRAPH_LOADED=false;`;
  // Every voidtv.net area: the hamburger drawer and the small card (assets/brand/areas/areas.js; Bryan, 20 Nov 2026, M1 + A1).
  // Never on kids: its other-area links sit behind the grown-up check. A sister site loads voidtv.net's copy, so the list is in one place.
  const areasScript = PROFILE.name === 'kids' || mode === 'embed' ? '' : `<script src="${PROFILE.name === 'voidtv' ? base : 'https://voidtv.net/'}assets/brand/areas/areas.js?v=${require('./areas-v')()}" defer></script>`;
  // The background every Void area shares (assets/brand/atmos/atmos.js; Bryan, 22 Nov 2026: "i want the bg sittuation to be fixed on all
  // pages"). It comes before the page's own script, so the first view can ask for its picture. Never on kids: that page is plain paper on
  // purpose until Bryan says otherwise. A sister site loads voidtv.net's copy, as it does the menu, so a fix reaches every site at once.
  const atmosScript = PROFILE.name === 'kids' || mode === 'embed' ? '' : `<script src="${PROFILE.name === 'voidtv' ? base : 'https://voidtv.net/'}assets/brand/atmos/atmos.js?v=${require('./areas-v')('atmos/atmos.js')}"></script>`;
  // The one memory block (assets/brand/memory/memory.js, voidverse plan M1): what the page keeps in the browser under a new name goes
  // through it, so the old name is carried over. It comes before the page's own script. voidtv.net's own page only, for now.
  const memoryScript = PROFILE.name === 'voidtv' && mode !== 'embed' ? `<script src="${base}assets/brand/memory/memory.js?v=${require('./areas-v')('memory/memory.js')}"></script>` : '';
  // Moments in the news (assets/brand/moments/moments.js), with the version the site build makes from the engine and the list together.
  const momentsScript = PROFILE.name === 'voidtv' && mode !== 'embed' && data.momentsV ? `<script src="${base}assets/brand/moments/moments.js?v=${data.momentsV}"></script>` : '';
  const indexScript = memoryScript + momentsScript + areasScript + `<script src="${base}assets/player/voidplayer.js?v=${PLAYER_V}"></script>` + (mode === 'embed' ? '' : `<script src="${base}data/index.js"></script>`);
  const hx = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const title = hx(meta.title ? `${meta.title} · ${SITE_NAME}` : SITE_NAME);
  const desc = meta.description || 'TV shows from 1990 to now, and the classics behind one door: every episode in order, every one of them plays. From the Internet Archive.';
  const ogImg = meta.image || (meta.url ? new URL(meta.url).origin + '/assets/brand/og.jpg' : '');
  const og = [
    ['og:type', 'video.other'], ['og:site_name', SITE_NAME], ['og:title', meta.title || SITE_NAME], ['og:description', desc],
    ...(ogImg ? [['og:image', ogImg]] : []), ...(meta.url ? [['og:url', meta.url]] : []), ['twitter:card', ogImg ? 'summary_large_image' : 'summary'],
  ].map(([k, v]) => `<meta property="${k}" content="${hx(v)}">`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<link rel="preconnect" href="https://image.tmdb.org"><link rel="preconnect" href="https://archive.org"><link rel="stylesheet" href="${base}assets/player/player.css?v=${PLAYER_V}"><link rel="dns-prefetch" href="https://archive.org">
<link rel="icon" href="${base}assets/brand/favicon.png?v=2"><link rel="apple-touch-icon" href="${base}assets/brand/apple-touch-icon.png?v=2"><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#07080c">
<meta name="description" content="${desc.replace(/"/g, '&quot;')}">
${og}
<style>${CSS}${RADIO.CSS}</style></head><body>
<header>${PROFILE.name === 'kids' ? '' : '<span data-void-areas-menu></span>'}<a class="logo" href="${base}" aria-label="${BRAND} home" onclick="if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button)return true;goHome();return false"><img class="mark" src="${base}assets/brand/icon-192.png?v=2" alt="" onerror="this.remove()"><span class="name"><span class="v">voidtv</span><span class="n">.net</span></span></a><input id="q" placeholder="Search shows…" oninput="state.q=this.value;typed()"><a class="mine-link" onclick="go('tv')" title="Live channels, always on"><i class="ico tv"></i><span class="long"> TV</span></a><a class="mine-link" onclick="go('me')" title="My List, likes and watch history"><i class="ico bookmark"></i><span class="long"> Mine</span></a><a class="mine-link" href="${base}play/" title="Old games from the Internet Archive, free to play"><i class="ico play"></i> ${roomHtml('play')}</a>${PROFILE.name === 'kids' ? '' : '<button type="button" class="sharebtn" id="sharebtn" onclick="shareRoom()" title="Share this page"><i class="ico arrow-up sm"></i> Share</button>'}<a class="donate" data-void-donate href="${DONATE_URL}" target="_blank" rel="noopener" title="Donate to CASH (cashvalues.org)"><i class="ico heart sm"></i> Donate<span class="long"> to CASH</span></a><button class="inst" id="inst" hidden onclick="installApp()" title="Install voidtv.net as an app"><i class="ico arrow-down sm"></i><span class="long"> Install</span></button></header><div class="instbar" id="instbar" hidden><span><b>Get voidtv.net on your phone.</b> Free, no account.</span><button class="inst" onclick="installApp()"><i class="ico arrow-down sm"></i> Install</button><button class="instx" onclick="instClose()" aria-label="Close">×</button></div>
<main id="main"></main>${atmosScript}
<footer>${PROFILE.name === 'voidtv' ? '<a href="#" class="enjoy-link" onclick="enjoyCard(\'\',false);return false">Enjoying it? Tap here</a> · ' : ''}${CREDIT}${PROFILE.name === 'kids' ? '' : '<div data-void-closing></div>'}</footer>
${indexScript}
<script>
const SITE=${JSON.stringify(SITE_NAME)};const MEM=window.VoidMemory||{get:(k)=>{try{return localStorage.getItem(k)}catch(_){return null}},set:(k,v)=>{try{localStorage.setItem(k,v)}catch(_){}}};const ENJOY_ON=${PROFILE.name === 'voidtv'};const DONATE=${JSON.stringify(DONATE_URL)};const DONATE_MONTHLY=${JSON.stringify(DONATE_MONTHLY_URL)};const MODE=${JSON.stringify(mode)};const REMOTE_ON=${PROFILE.name === 'voidtv' && mode !== 'embed'};const REMOTE_V=${JSON.stringify(PLAYER_V)};const ROUTES=${JSON.stringify(routes)};const BASE=${JSON.stringify(base)};const ROOMS=${JSON.stringify({ play: ROOM_NAMES.play, trivia: ROOM_NAMES.trivia, cards: ROOM_NAMES.cards }).replace(/</g, '\\u003c')};
const TYPES=${JSON.stringify(types)};
const HOME_ORDER=${JSON.stringify(homeOrder)};
const TRIVIA=${JSON.stringify(trivia)};
${inline}
${JS}
</script></body></html>`;
}

module.exports = { assemble, page, indexEntry, showFile, channelLists, pickPool, SITE_NAME, BRAND, movieShips, movieApproved, epNoGuess, colorOf };
