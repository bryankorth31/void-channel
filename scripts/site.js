// THE SITE: builds the deployable static site into site/ for Cloudflare Pages (or any static host).
//   site/index.html                 the app shell with the browse index inline
//   site/data/shows/<slug>.json     seasons, episodes, cast, crew; fetched when a show opens
//   site/data/pp/<n>.json            people in 256 pieces; a person's page loads one
//   site/data/links.json            which shows connect, for Six Degrees
//   site/show/<slug>/index.html     the same shell with that show's title, poster and description
//                                   in the page head, so a shared link renders a real card
//   site/_redirects                 comments only (Pages rejects an absolute-address rule; www is handled elsewhere, see docs/DEPLOY.md)
//   site/_headers                   caching and the security headers (scripts/lib/siteguards.js has the list)
//   site/_routes.json               which paths run as Pages Functions: everything while the password is on, /api and /q once it is off
//   site/version.txt                commit, time, gate=on|off and the file counts; the doctor reads it from the live site
// The one switch is two plain-text variables on the Pages project, because the build cannot see an encrypted Secret:
// SITE_PASSWORD (or GATE = on) = gate on; GATE = off with no password = open; neither on a Cloudflare build of VOIDtv = refused.
// See docs/DEPLOY.md, "The one switch". The build refuses to ship under 100 shows, a catalog more than 10 percent smaller than the
// last publish, a Live TV schedule that breaks in the next 7 days, 19,500 files (Pages allows 20,000) or a file over 24 MiB.
// Usage: node scripts/site.js [--base https://voidtv.net]
const fs = require('fs');
const readJsonSafe = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; } };
const path = require('path');
const { assemble, page, showFile, indexEntry, SITE_NAME, BRAND } = require('./lib/app');
const guards = require('./lib/siteguards');

const ROOT = path.join(__dirname, '..');
const PROFILE = require('./lib/profile');
const OUT = PROFILE.siteDir;
const args = process.argv.slice(2);
// --open used to narrow the routes by hand while the password variable said something else; the two could disagree and the
// site came up open with no analytics (audit CF-003). It is gone. Passing it is an error so an old build command fails loudly
// (the old site stays up) instead of being ignored.
if (args.includes('--open')) { console.error('--open no longer exists. The SITE_PASSWORD and GATE variables on the Pages project are the only switch: SITE_PASSWORD (or GATE = on) = password on, GATE = off = site open (docs/DEPLOY.md, "The one switch"). Remove --open from the build command.'); process.exit(2); }
const bi = args.indexOf('--base');
const ORIGIN = bi >= 0 ? args[bi + 1].replace(/\/$/, '') : PROFILE.domain;
// "Open" is a positive act: a plain GATE=off. A password saved as an encrypted Secret is invisible to this build, so seeing neither
// variable on a Cloudflare build of VOIDtv is refused (exit 1, the old gated site stays up) instead of being written open.
const GATE = guards.gateDecision(process.env, { cloudflare: process.env.CF_PAGES === '1', profile: PROFILE.name });
if (GATE.error) { console.error(GATE.error); process.exit(1); }
const GATED = GATE.gated;
console.log(GATED
  ? 'GATE: on (SITE_PASSWORD is visible, or GATE=on says the password is a Secret). Every page runs through the password Function.'
  : GATE.mode === 'off'
    ? 'GATE: off (GATE=off was set on purpose). The site will be OPEN: pages are served as plain files and only /api and /q run as Functions.'
    : 'GATE: off (neither SITE_PASSWORD nor GATE is set; this is a local or non-VOIDtv build, written open with no Functions for pages). Do not upload this folder by hand to a project that should have a password.');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'data', 'shows'), { recursive: true });
const data = assemble();
// Moments (HQ > Moments, catalog/moments.json): the ones on, approved and not over go beside their engine in assets/brand/moments,
// and every page that loads the engine asks for it with this version, so a moment switched in HQ is not held in Cloudflare's cache.
const momentsPub = require('./lib/moments-pub');
const MOMENTS = momentsPub.publicMoments(path.join(PROFILE.catalogDir, 'moments.json'));
const MOMENTS_V = momentsPub.version(MOMENTS);
data.momentsV = MOMENTS_V;   // the voidtv.net pages load the engine with it (scripts/lib/app.js page())
const MIN_SHOWS = PROFILE.name === 'voidtv' ? 100 : 1; // VOIDtv ships thousands; a small profile (public access, a demo) is legitimately tiny
if (data.shows.length < MIN_SHOWS) { console.error('SITE WOULD SHIP WITH ' + data.shows.length + ' SHOWS: the list or the catalog did not load; refusing to build'); process.exit(1); }
// Catalog shrink (audit CF-018). The counts the site last went out with: on this PC catalog/cache/publish-state.json (the numbers publish.js
// refuses a 10 percent drop against); on a Cloudflare Pages build, which has no catalog/cache, the live site's own /version.txt (shows= and
// episodes=). A build more than 10 percent smaller is refused: the old site stays up. SITE_ALLOW_SHRINK=1 lets one build through when the drop is meant.
const EPISODES = data.shows.reduce((n, s) => n + (s.eps || 0), 0);
{ let before = guards.readLastCounts(PROFILE.catalogDir);
  if (!before && process.env.CF_PAGES === '1') before = guards.liveCountsSync(ORIGIN + '/version.txt');
  const v = guards.shrinkVerdict({ shows: data.shows.length, episodes: EPISODES }, before);
  if (v.fell) {
    if (process.env.SITE_ALLOW_SHRINK === '1') console.warn('WARNING: ' + v.parts.join(', ') + ' against ' + before.source + ' (more than 10% down); SITE_ALLOW_SHRINK=1 is set, so the build goes on');
    else { console.error('CATALOG SHRANK: ' + v.parts.join(', ') + ' against ' + before.source + ' (more than 10% down); refusing to build, the old site stays up. If the drop is meant: run node scripts/publish.js --allow-shrink for a publish, and for the Cloudflare build set SITE_ALLOW_SHRINK = 1 as a plain variable for that one deploy, then delete it (docs/DEPLOY.md).'); process.exit(1); }
  } else if (!before) console.warn('NOTE: no earlier published count to compare with (this PC has no catalog/cache/publish-state.json, and the live version.txt has no counts yet); the shrink check is skipped');
  const unreadable = guards.unreadableGrids(path.join(PROFILE.catalogDir, 'shows'));
  if (unreadable.length) console.warn('WARNING: ' + unreadable.length + ' show grid file' + (unreadable.length === 1 ? '' : 's') + ' did not parse and ' + (unreadable.length === 1 ? 'is' : 'are') + ' missing from the site: ' + unreadable.slice(0, 5).join(', ') + (unreadable.length > 5 ? ' and ' + (unreadable.length - 5) + ' more' : '') + '. Re-match them from HQ.'); }

// Live TV (B, 25 Oct 2026; step 2 of PLAN-voidtv-home-and-spots). The same check as the doctor's tv:schedule light (scripts/lib/tvgrid.js checkTv),
// run on each of the next 7 days, because the lineup rotates weekly. A red day (airings off the 30-minute grid, overlapping or running past their
// time, a show the plan names that the build does not have, or a channel left empty) refuses the build: the old site stays up. Yellow (a channel
// with many holding cards) only warns. SITE_ALLOW_BROKEN_TV=1 lets one build through when the cause is known; delete it after, like SITE_ALLOW_SHRINK.
{ const TVG = require('./lib/tvgrid'), slugs = data.shows.map((s) => s.slug), now = Date.now();
  let red = null, yellow = null;
  for (let d = 0; d < 7 && !red; d++) { const r = TVG.checkTv(data.tv, slugs, now + d * 86400000); if (r.level === 'red') red = { day: d, ...r }; else if (r.level === 'yellow' && !yellow) yellow = r; }
  if (red) {
    const when = red.day ? red.day + ' day' + (red.day === 1 ? '' : 's') + ' from now' : 'today';
    if (process.env.SITE_ALLOW_BROKEN_TV === '1') console.warn('WARNING: LIVE TV SCHEDULE BROKEN ' + when + ': ' + red.detail + '; SITE_ALLOW_BROKEN_TV=1 is set, so the build goes on');
    else { console.error('LIVE TV SCHEDULE BROKEN ' + when + ': ' + red.detail + '; refusing to build, the old site stays up. ' + red.fix + ' If the cause is known and the site must go out anyway, set SITE_ALLOW_BROKEN_TV=1 for one build (on Cloudflare: the plain Text variable SITE_ALLOW_BROKEN_TV = 1 in the Production list, deleted after that deploy).'); process.exit(1); }
  } else console.log('Live TV: the next 7 days check out' + (yellow ? ' (note: ' + yellow.detail + ')' : ''));
}
for (const s of data.shows) fs.writeFileSync(path.join(OUT, 'data', 'shows', s.slug + '.json'), JSON.stringify(showFile(s, data)));
fs.writeFileSync(path.join(OUT, 'data', 'index.js'), 'const SHOWS=' + JSON.stringify(data.shows.map(indexEntry)) + ';');
// People and show links, split for phones (B, 25 Oct 2026): the one graph.json had grown to 21 MB, near Cloudflare's 25 MiB
// cap, and a person's page on a phone fetched all of it. Now data/pp/<id % 256>.json holds the people (about 40 KB each;
// a person's page loads one) and data/links.json holds only which shows connect, for Six Degrees (about 1.4 MB). Who links
// two shows comes from each show's own file, which already carries its links.
{ const PP = 256, shards = Array.from({ length: PP }, () => ({}));
  for (const [id, p] of Object.entries(data.people)) if (/^\d+$/.test(id)) shards[Number(id) % PP][id] = p;
  fs.mkdirSync(path.join(OUT, 'data', 'pp'), { recursive: true });
  shards.forEach((sh, i) => fs.writeFileSync(path.join(OUT, 'data', 'pp', i + '.json'), JSON.stringify(sh)));
  const ls = Object.keys(data.links), li = new Map(ls.map((x, i) => [x, i]));
  fs.writeFileSync(path.join(OUT, 'data', 'links.json'), JSON.stringify({ s: ls, a: ls.map((x) => Object.keys(data.links[x]).map((y) => li.get(y)).filter((n) => n !== undefined)) })); }
const TV_JSON = JSON.stringify(data.tv);
fs.writeFileSync(path.join(OUT, 'data', 'tv.json'), TV_JSON);
console.log(`data/tv.json: ${Buffer.byteLength(TV_JSON).toLocaleString('en-US')} bytes (the old list of every episode on every channel was about 2 MB)`);
fs.mkdirSync(path.join(OUT, 'data', 'people'), { recursive: true });
for (const [id, b] of Object.entries(data.bios || {})) fs.writeFileSync(path.join(OUT, 'data', 'people', id + '.json'), JSON.stringify(b));

const shell = (meta) => page({ data, mode: 'split', routes: 'path', base: '/', meta });
// Refuse to ship a page whose script does not parse (a bad quote once took the whole site down).
{ const html = shell({ url: ORIGIN + '/' }); const js = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>')); try { new Function(js); } catch (e) { console.error('PAGE SCRIPT DOES NOT PARSE: ' + e.message); process.exit(1); }
  // The client code is one function per line, so a // comment placed after code silently eats the rest of
  // that line (it has, twice). Whole-line comments are fine; a trailing one is refused.
  const stripped = (l) => l.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, '');
  const bad = js.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => { const s = stripped(l); return !/^\s*\/\//.test(s) && /[^:]\/\//.test(s); });
  if (bad.length) { console.error('PAGE SCRIPT HAS TRAILING LINE COMMENTS (they swallow code): ' + bad.map(([i, l]) => i + ': ' + l.slice(0, 90)).join(' | ')); process.exit(1); } }
fs.writeFileSync(path.join(OUT, 'index.html'), shell({ url: ORIGIN + '/' }));
for (const s of data.shows) {
  const dir = path.join(OUT, 'show', s.slug);
  fs.mkdirSync(dir, { recursive: true });
  const bits = [s.network, s.year, `${s.eps} episode${s.eps === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
  fs.writeFileSync(path.join(dir, 'index.html'), shell({
    title: s.show, image: s.backdrop || s.poster || undefined, url: `${ORIGIN}/show/${s.slug}`,
    description: (s.overview ? s.overview.slice(0, 180).replace(/\s+\S*$/, '') + (s.overview.length > 180 ? '…' : '') + ' ' : '') + bits + ` · ${SITE_NAME}`,
  }));
}
// No rules on purpose. Pages rejects a rule whose source is an absolute address ("Only relative URLs are allowed"), so the old
// www line never worked (audit F-004, CF-025); www is redirected by functions/_middleware.js while the password is on and by a
// Cloudflare Redirect Rule on the zone afterwards (docs/DEPLOY.md, opening day). Pages serves index.html for unknown pages on its
// own (no 404.html at the top; the file folders get their own, below), and a /show/* 200 rule would shadow the prerendered /show/<slug>/index.html pages that carry the share-card meta.
fs.writeFileSync(path.join(OUT, '_redirects'), '# No rules on purpose: see scripts/site.js and docs/DEPLOY.md (www is redirected by the middleware and by a Cloudflare rule).\n');
// Pages Functions live beside the output: the password gate (functions/_middleware.js) only runs
// when the SITE_PASSWORD variable is set on the Pages project.
const fnSrc = path.join(ROOT, 'functions');
if (fs.existsSync(fnSrc)) fs.cpSync(fnSrc, path.join(OUT, 'functions'), { recursive: true });
const brandSrc = path.join(ROOT, 'assets', 'brand');
// The VOID player (player/): one script bundle and one stylesheet, cached with the rest of /assets.
{ const P = path.join(ROOT, 'player', 'src'); const dst = path.join(OUT, 'assets', 'player'); fs.mkdirSync(dst, { recursive: true });
  fs.writeFileSync(path.join(dst, 'voidplayer.js'), ['core.js', 'icons.js', 'popout.js', 'player.js'].map((f) => fs.readFileSync(path.join(P, f), 'utf8')).join('\n;\n'));
  fs.copyFileSync(path.join(P, 'player.css'), path.join(dst, 'player.css'));
  fs.copyFileSync(path.join(P, 'popout.js'), path.join(dst, 'popout.js')); } // the pop-out alone, for PLAY's pages
// PLAY (play/, plan T19): the shelf and the game player at /play/. Only what a visitor's browser loads is copied: the two pages,
// their styles and scripts, the game cards, the shelf list and the engines we built; the build tools, tests and core sources stay
// in the repo (play/core/README.md says where to get each engine's exact source). No game file is copied: games come from the
// Internet Archive when someone presses Play.
{ const P = path.join(ROOT, 'play'); const dst = path.join(OUT, 'play');
  if (fs.existsSync(P)) {
    fs.mkdirSync(dst, { recursive: true });
    // manifest.webmanifest is PLAY's own install file: the shelf and the game page both name it, and without it the address
    // answered with the home page, so PLAY could not install under its own name (voidverse join J12, 25 Nov 2026).
    for (const f of ['index.html', 'game.html', 'play.css', 'shelf.css', 'pad.html', 'join.html', 'manifest.webmanifest']) fs.copyFileSync(path.join(P, f), path.join(dst, f));
    // A shared game link shows PLAY's own share card (voidverse join J6; Bryan, 25 Nov 2026: "A, neon sign"). The tags live in
    // play/index.html and reach the game page here, never in play/game.html itself: the Kids build makes its game page from
    // that file, and Kids takes no share card. og:url stays off the game page, so a shared game link keeps its own address.
    { const tags = (fs.readFileSync(path.join(P, 'index.html'), 'utf8').match(/<meta (?:property="og:|name="twitter:)[^>]*>/g) || []).filter((t) => !t.includes('og:url'));
      const g = path.join(dst, 'game.html'); fs.writeFileSync(g, fs.readFileSync(g, 'utf8').replace('<link rel="icon" href="/favicon.ico">', tags.join('') + '\n<link rel="icon" href="/favicon.ico">')); }
    // Where each controller's parts sit (play/layouts.json, set by Bryan in play/tools/layout.html; the pads read it).
    if (fs.existsSync(path.join(P, 'layouts.json'))) fs.copyFileSync(path.join(P, 'layouts.json'), path.join(dst, 'layouts.json'));
    // The join page also answers at /join, the short address people type from the big screen (phone controllers, Trivia Nights).
    fs.copyFileSync(path.join(P, 'join.html'), path.join(OUT, 'join.html'));
    // "Our player's source" names the exact commit this build came from (the GPL source offer points at what is served).
    { let sha = process.env.CF_PAGES_COMMIT_SHA || ''; if (!sha) { try { sha = require('child_process').execSync('git rev-parse HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (e) { sha = ''; } }
      if (/^[0-9a-f]{40}$/.test(sha)) { const g = path.join(dst, 'game.html'); fs.writeFileSync(g, fs.readFileSync(g, 'utf8').replace('/void-channel/tree/master/play', '/void-channel/tree/' + sha + '/play')); }
      // Every page's own style and scripts carry this build's commit, so a push reaches a browser at once instead of after
      // its 4-hour cache (an iPhone kept the old play.css and still zoomed on a double tap; Joust's old script, 20 Nov 2026).
      // The game page also names the build, so the game's worker loads its own scripts the same way (src/runner.js).
      if (/^[0-9a-f]{40}$/.test(sha)) {
        const v = sha.slice(0, 12);
        for (const f of ['index.html', 'game.html', 'pad.html', 'join.html']) {
          const p = path.join(dst, f);
          let h = fs.readFileSync(p, 'utf8').replace(/(src="(?:src|\/remote\/src)\/[a-z0-9-]+\.js)"/g, '$1?v=' + v + '"').replace(/(href="(?:play|shelf)\.css)"/g, '$1?v=' + v + '"');
          if (f === 'game.html') h = h.replace('<head>', '<head>\n<meta name="play-build" content="' + v + '">');
          fs.writeFileSync(p, h);
        }
      } }
    // The area list's version, from the list itself (scripts/lib/areas-v.js), so a changed list is not held in Cloudflare's cache.
    { const p = path.join(dst, 'index.html'); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('src="/assets/brand/areas/areas.js"', 'src="/assets/brand/areas/areas.js?v=' + require('./lib/areas-v')() + '"')
      .replace('src="/assets/brand/atmos/atmos.js"', 'src="/assets/brand/atmos/atmos.js?v=' + require('./lib/areas-v')('atmos/atmos.js') + '"')); }   // and the shared background's, the same way
    { const p = path.join(dst, 'index.html'); fs.writeFileSync(p, momentsPub.stamp(fs.readFileSync(p, 'utf8'), MOMENTS_V)); }   // and the moments engine's, from the engine and the moments together (scripts/lib/moments-pub.js)
    fs.copyFileSync(path.join(P, 'LICENSE'), path.join(dst, 'LICENSE.txt'));
    for (const d of ['src', 'cards', 'engine', 'cheats', 'library', 'skin'].filter((x) => fs.existsSync(path.join(P, x)))) fs.cpSync(path.join(P, d), path.join(dst, d), { recursive: true });
    fs.mkdirSync(path.join(dst, 'shelf'), { recursive: true });
    for (const f of ['index.json', 'status.json']) fs.copyFileSync(path.join(P, 'shelf', f), path.join(dst, 'shelf', f));
    // The TV search's game names (Bryan, 23 Dec 2026: "send game names to PLAY"): each game's title and machine, without the games
    // the shelf's check found gone. The TV page fetches it only when a search finds no show (scripts/lib/app.js gameHits).
    { const sh = JSON.parse(fs.readFileSync(path.join(P, 'shelf', 'index.json'), 'utf8')), st = JSON.parse(fs.readFileSync(path.join(P, 'shelf', 'status.json'), 'utf8')).games || {};
      const seen = new Set(), out = [];
      for (const g of sh.games || []) { if (!g || !g.title || (st[g.id] && st[g.id].gone)) continue; const k = g.title + '|' + (g.system || ''); if (!seen.has(k)) { seen.add(k); out.push([g.title, g.system || '']); } }
      fs.writeFileSync(path.join(OUT, 'data', 'games.json'), JSON.stringify(out)); }
  } }
// The phone remote (remote/, B, 20 Nov 2026: "a channel switcher, save to phone, info on the phone about the show"): the phone's page
// at /remote/ and the scripts the big screen loads when someone presses Phone remote. The relay and the QR maker are PLAY's.
{ const M = path.join(ROOT, 'remote'), dst = path.join(OUT, 'remote');
  if (PROFILE.name === 'voidtv' && fs.existsSync(path.join(M, 'index.html'))) {
    fs.mkdirSync(path.join(dst, 'src'), { recursive: true });
    for (const f of fs.readdirSync(path.join(M, 'src')).filter((x) => x.endsWith('.js'))) fs.copyFileSync(path.join(M, 'src', f), path.join(dst, 'src', f));
    // The phone page's scripts carry this build's stamp (the big screen's use the page's own), so a push reaches a phone at once.
    const v = (process.env.CF_PAGES_COMMIT_SHA || String(Date.now())).slice(0, 9);
    fs.writeFileSync(path.join(dst, 'index.html'), fs.readFileSync(path.join(M, 'index.html'), 'utf8').replace(/(src="\/remote\/src\/[a-z0-9-]+\.js)"/g, '$1?v=' + v + '"'));
  } }
// Trivia Night (trivia/, B, 20 Nov 2026: "Yes, a Trivia row"): the host screen at /trivia/, the phone page at /trivia/phone, their
// style and scripts, and the question bank (its files are written by scripts/trivia/bank.js). voidtv.net only, and only when the
// bank is built. The QR maker and the room relay are PLAY's (/play/src/qr.js, /api/room/*); no media is copied.
{ const T = path.join(ROOT, 'trivia'), dst = path.join(OUT, 'trivia');
  if (PROFILE.name === 'voidtv' && fs.existsSync(path.join(T, 'bank', 'index.json'))) {
    fs.mkdirSync(dst, { recursive: true });
    for (const f of ['index.html', 'phone.html', 'trivia.css']) fs.copyFileSync(path.join(T, f), path.join(dst, f));
    for (const d of ['src', 'bank']) fs.cpSync(path.join(T, d), path.join(dst, d), { recursive: true });
    // Questions timed to the scene playing (the clip chat's scripts/trivia/timed.js writes trivia/timed/), for Live TV's strip;
    // only when that folder exists.
    if (fs.existsSync(path.join(T, 'timed'))) fs.cpSync(path.join(T, 'timed'), path.join(dst, 'timed'), { recursive: true });
    // The build's commit on every stylesheet and script the two pages load, so a push reaches a returning browser at once
    // instead of after its 4-hour cache (audit A34; the same stamp PLAY uses).
    let sha = process.env.CF_PAGES_COMMIT_SHA || '';
    if (!sha) { try { sha = require('child_process').execSync('git rev-parse HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (e) { sha = ''; } }
    if (/^[0-9a-f]{40}$/.test(sha)) {
      const { stampTrivia } = require('./trivia/stamp');
      for (const f of ['index.html', 'phone.html']) fs.writeFileSync(path.join(dst, f), stampTrivia(fs.readFileSync(path.join(dst, f), 'utf8'), sha.slice(0, 12)));
    }
  } }
// Card games (cards/, B, 22 Nov 2026: "card and party games that ppl can 'play' using their phones"; put live on his "please
// deploy", 23 Nov 2026): the big screen's table at /cards/, the phone's hand at /cards/hand, their styles, the card system's
// scripts and the games' rule files. voidtv.net only. The relay, the QR maker and the name filter are PLAY's and Trivia's
// (/api/room/*, /play/src/qr.js, /trivia/src/words.js); the tests, the local server and the notes stay in the repo.
{ const K = path.join(ROOT, 'cards'), dst = path.join(OUT, 'cards');
  if (PROFILE.name === 'voidtv' && fs.existsSync(path.join(K, 'index.html'))) {
    for (const d of ['src', 'games']) {
      fs.mkdirSync(path.join(dst, d), { recursive: true });
      for (const f of fs.readdirSync(path.join(K, d)).filter((x) => x.endsWith('.js'))) fs.copyFileSync(path.join(K, d, f), path.join(dst, d, f));
    }
    for (const f of fs.readdirSync(K).filter((x) => x.endsWith('.css'))) fs.copyFileSync(path.join(K, f), path.join(dst, f));
    // The room round the table (cards/art; Bryan, 29 Nov 2026: "C, void table"): its pictures, not the Blender file that made them.
    fs.mkdirSync(path.join(dst, 'art'), { recursive: true });
    for (const f of fs.readdirSync(path.join(K, 'art')).filter((x) => x.endsWith('.webp'))) fs.copyFileSync(path.join(K, 'art', f), path.join(dst, 'art', f));
    // The build's commit on every stylesheet and script the two pages load from /cards/, so a push reaches a returning browser
    // at once instead of after its 4-hour cache (the same stamp PLAY and Trivia use).
    let sha = process.env.CF_PAGES_COMMIT_SHA || '';
    if (!sha) { try { sha = require('child_process').execSync('git rev-parse HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (e) { sha = ''; } }
    const v = /^[0-9a-f]{40}$/.test(sha) ? sha.slice(0, 12) : '';
    for (const f of ['index.html', 'hand.html']) {
      const h = fs.readFileSync(path.join(K, f), 'utf8');
      // and the area list's own version (scripts/lib/areas-v.js), as PLAY and Trivia carry it, so the menu is never a day old.
      fs.writeFileSync(path.join(dst, f), (v ? h.replace(/((?:src|href)="\/cards\/[a-z0-9/-]+\.(?:js|css))"/g, '$1?v=' + v + '"') : h)
        .replace('src="/assets/brand/areas/areas.js"', 'src="/assets/brand/areas/areas.js?v=' + require('./lib/areas-v')() + '"'));
    }
  } }
if (fs.existsSync(brandSrc)) fs.cpSync(brandSrc, path.join(OUT, 'assets', 'brand'), { recursive: true, filter: (p) => { const parts = path.relative(brandSrc, p).split(path.sep); return !parts.includes('src') && !parts.includes('sheets'); } }); // the 2K originals and design sheets stay out of the site
// Browsers, search engines and feed readers ask for /favicon.ico on their own; without the file they got the home page.
if (fs.existsSync(path.join(OUT, 'assets', 'brand', 'moments'))) fs.writeFileSync(path.join(OUT, 'assets', 'brand', 'moments', 'moments.json'), JSON.stringify(MOMENTS));
if (fs.existsSync(path.join(brandSrc, 'favicon.ico'))) fs.copyFileSync(path.join(brandSrc, 'favicon.ico'), path.join(OUT, 'favicon.ico'));
// A missing file answers a real 404, not the home page. With no 404.html at the top, Pages answers an unknown path with index.html
// and 200 OK, which the home page needs (it routes /me, /about, /tv/..., /show/... itself). But for a file that answer is poison:
// /assets/* keeps a 200 for a day, so two trivia pictures asked for minutes before the build that added them went live got the
// home page, and the edge kept serving it after the pictures existed (20 Nov 2026). Before that fallback Pages looks for the nearest
// 404.html up the folder tree, and every 404 it sends carries Cache-Control: no-store whatever _headers says (Cloudflare's Pages file
// server, as wrangler ships it). So each folder that holds only files gets a small 404.html of its own. No page lives in these
// folders; tests/site-build.test.js walks the built site the way Pages does to keep it so.
const FILE_DIRS = ['assets', 'data', 'play/src', 'play/engine', 'play/cards', 'play/library', 'play/cheats', 'play/skin', 'play/shelf', 'remote/src', 'trivia/src', 'trivia/bank', 'trivia/timed', 'cards/src', 'cards/games', 'cards/art'];
const NOT_FOUND_PAGE = '<!doctype html><meta charset="utf-8"><title>Not found</title><p>Not found.</p>\n';
for (const d of FILE_DIRS) if (fs.existsSync(path.join(OUT, d))) fs.writeFileSync(path.join(OUT, d, '404.html'), NOT_FOUND_PAGE);
// Caching plus the security headers for static files (the same set functions/_middleware.js puts on every Function answer).
fs.writeFileSync(path.join(OUT, '_headers'), guards.headersFile());
// The smallest service worker that lets browsers offer Install app (Bryan, 25 Oct 2026). It caches nothing: pages and data always come
// from the network, and a page load with no connection gets a one-line offline page instead of the browser's error.
fs.writeFileSync(path.join(OUT, 'sw.js'), "self.addEventListener('install',()=>self.skipWaiting());\nself.addEventListener('activate',(e)=>e.waitUntil(self.clients.claim()));\nself.addEventListener('fetch',(e)=>{if(e.request.mode!=='navigate')return;e.respondWith(fetch(e.request).catch(()=>new Response('<!doctype html><meta name=viewport content=\"width=device-width\"><body style=\"background:#07080c;color:#eee;font-family:sans-serif;padding:24px\"><h1>voidtv.net</h1><p>You are offline. Connect and reload.</p>',{headers:{'content-type':'text/html; charset=utf-8'}})))});\n");
fs.writeFileSync(path.join(OUT, 'robots.txt'), 'User-agent: *\nAllow: /\nDisallow: /data/\n');
// Which paths run through Pages Functions, chosen by the same switch as the gate itself. Gate on: everything but the brand assets.
// Gate off: only the analytics intake and the QR redirects, so pages and data files are plain static files and do not use the
// Functions allowance (audit CF-002, CF-003, SP-016). The middleware passes everything when SITE_PASSWORD is not set at runtime.
fs.writeFileSync(path.join(OUT, '_routes.json'), JSON.stringify(guards.routesFor(GATED)));
// QR and short codes: /q/<code> reads this map at the edge
{ const qr = readJsonSafe(path.join(PROFILE.catalogDir, 'qr.json')); const pub = {}; for (const [k, v] of Object.entries(qr || {})) if (!k.startsWith('_') && v && v.url) pub[k] = { url: v.url, label: v.label || '' }; fs.writeFileSync(path.join(OUT, 'qr.json'), JSON.stringify(pub)); }
// Web app manifest: phones and TVs can add voidtv.net to the home screen and open it full-screen.
fs.writeFileSync(path.join(OUT, 'manifest.webmanifest'), JSON.stringify({ name: BRAND, short_name: BRAND, description: 'TV shows from the Internet Archive, 1990 to now. Before AI slop, there was human creativity.', start_url: '/', display: 'standalone', background_color: '#07080c', theme_color: '#07080c', icons: [{ src: '/assets/brand/icon-192.png?v=2', sizes: '192x192', type: 'image/png' }, { src: '/assets/brand/icon-512.png?v=2', sizes: '512x512', type: 'image/png', purpose: 'any' }, { src: '/assets/brand/icon-512-maskable.png?v=2', sizes: '512x512', type: 'image/png', purpose: 'maskable' }] }));

// Count what is about to be deployed (audit F-005, CF-008): Pages refuses a deploy over 20,000 files or a file over 25 MiB, and the
// old site simply stays up, so the limit is met only when someone needs a deploy. Warn early, refuse before it comes to that, and
// delete the output on a refusal so there is nothing half-built that could be deployed by hand. version.txt is written last and
// counts itself. This counts every file in the output, including the copied Function files and _headers, _redirects and
// _routes.json, so it reads a few more than the "Uploading" figure in the Pages build log. That errs on the safe side.
const size = (p) => fs.statSync(p).size;
let total = 0, fileCount = 0, largest = 0, largestFile = '';
const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else { const n = size(p); total += n; fileCount++; if (n > largest) { largest = n; largestFile = path.relative(OUT, p).split(path.sep).join('/'); } } } };
walk(OUT);
fileCount++; // version.txt
{ const r = guards.checkOutput({ files: fileCount, largest, largestFile });
  if (r.level === 'refuse') { fs.rmSync(OUT, { recursive: true, force: true }); console.error('SITE TOO BIG FOR PAGES: ' + r.why.join('; ') + '. The output was removed so nothing half-built is left to deploy; the old site stays up. Reduce what the site writes (audit F-005).'); process.exit(1); }
  if (r.level === 'warn') console.warn('WARNING: ' + r.why.join('; ') + '. Pages refuses a deploy over 20,000 files; plan the data split (audit F-005).'); }
// Which commit this build came from, and what the build decided. The doctor reads version.txt from the live site: gate=on|off must match
// what the site really does, the counts say how close the limits are, and the commit is compared with origin/master.
{ let sha = process.env.CF_PAGES_COMMIT_SHA || ''; if (!sha) { try { sha = require('child_process').execSync('git rev-parse HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (e) { sha = 'unknown'; } }
  fs.writeFileSync(path.join(OUT, 'version.txt'), guards.versionText({ sha, at: new Date().toISOString(), gate: GATED, files: fileCount, largest, largestFile, shows: data.shows.length, episodes: EPISODES })); }
console.log(`${data.channels.length} channels, ${Object.keys(data.bios || {}).length} person pages, ${data.shows.length} shows -> site/ (index ${(size(path.join(OUT, 'index.html')) / 1e6).toFixed(2)} MB, ${data.shows.length} show pages, ${fileCount} files, largest ${(largest / 1e6).toFixed(1)} MB, total ${(total / 1e6).toFixed(1)} MB, gate ${GATED ? 'on' : 'off'})`);
