// The Ad links table on HQ's Analytics page (Bryan, 29 Nov 2026, from a picture: "A, plain table"). Read-only.
// rows(): one line for every voidtv.net/go/<name> address the site knows (GO in scripts/lib/app.js), with where it opens, how many
// ad posts carry it (audit/ads/share, kept on this PC only; null when the folder is not here), how many arrivals were counted and
// the day of the last one. A name that is counted or posted but is no link on the site shows too, and says so. Then the Share button.
// A count is an arrival, not a person, and a link several posts carry cannot say which post it was.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOM = { '/': 'On Demand', '/tv': 'Live TV', '/tv/moment-christmas': 'Christmas channel', '/play/': 'PLAY', '/trivia/': 'Trivia Night', '/cards/': 'Card games', 'https://university.voidtv.net/': 'University' };

const QUERY = (d) => `SELECT blob14 AS x, toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, SUM(_sample_interval) AS n FROM voidtv_events WHERE timestamp > NOW() - INTERVAL '${Math.max(1, Math.min(90, +d || 7))}' DAY AND blob1 = 'act' AND (blob14 LIKE 'go:%' OR blob14 LIKE 'share:%') GROUP BY x, day LIMIT 10000`;

function links(appSource) {
  const m = /^const GO=\{.*\};\r?$/m.exec(appSource);
  if (!m) return {};
  return vm.runInNewContext(m[0] + ';const out={};for(const k of Object.keys(GO))out[k]=typeof GO[k]==="function"?GO[k]():GO[k];out', { Date });
}

function posts(dir) {
  if (!fs.existsSync(dir)) return null;
  const n = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.name === 'post.txt') for (const k of new Set([...fs.readFileSync(f, 'utf8').matchAll(/voidtv\.net\/go\/([a-z-]+)/g)].map((m) => m[1]))) n[k] = (n[k] || 0) + 1;
    }
  };
  walk(dir);
  return n;
}

function rows(counted, go, carried) {
  const by = {}, share = {};
  for (const r of counted) {
    const x = String(r.x || ''), n = +r.n || 0, day = String(r.day || '').slice(0, 10);
    if (x.startsWith('go:')) { const k = x.slice(3), o = by[k] = by[k] || { n: 0, last: '' }; o.n += n; if (day > o.last) o.last = day; }
    else if (x.startsWith('share:')) { const how = x.split(':')[1]; share[how] = (share[how] || 0) + n; }
  }
  const names = [...new Set([...Object.keys(go), ...Object.keys(carried || {}), ...Object.keys(by)])];
  const out = names.map((k) => ({ link: k, opens: Object.prototype.hasOwnProperty.call(go, k) ? ROOM[go[k]] || go[k] : 'not a link on the site', posts: carried ? carried[k] || 0 : null, n: by[k] ? by[k].n : 0, last: by[k] ? by[k].last : '' }));
  out.sort((a, b) => b.n - a.n || (b.posts || 0) - (a.posts || 0) || a.link.localeCompare(b.link));
  return { rows: out, share };
}

module.exports = { QUERY, links, posts, rows };
