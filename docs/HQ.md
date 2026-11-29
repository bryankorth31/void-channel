# HQ: the admin, and analytics

B, 2026-10-14: "a complete HQ admin built that I can operate this now without LM assistance for many
of the things. Also analytics fully done so I can learn and see who is watching."

## Two decisions

**HQ runs on B's PC**, not on the web. `node scripts/hq.js` opens http://localhost:8780. The builder
(hunts, matcher, art, people, publish) already lives on this PC and the catalog is files in this repo,
so the admin is the natural front for them: no hosting, no login, no secrets on the site. Publishing
from HQ is the same `publish.js` commit-and-push the scheduler runs. A hosted, read-only slice (or a
phone remote) can come later if B wants to act from outside the house.

**Analytics are first-party and anonymous.** The site posts small events to a Pages Function
(`/api/e`), which stamps them with what Cloudflare already knows about the request (country, region,
city, device, browser) and writes them to a Workers Analytics Engine dataset. No cookies for tracking,
no names, no IPs stored; an anonymous session id lives in the visitor's own browser and rotates
monthly, so uniques and sessions can be counted without identifying anyone. HQ reads the dataset
through Cloudflare's SQL API with a token kept in `backend/.env`. "Who is watching" therefore means:
where they are, on what device, when, what they open, what they play and for how long, what they
search, what fails. Cloudflare's own Web Analytics (free, one toggle) can sit alongside for a second
opinion on raw traffic.

## The desktop app

B (2026-10-14): "build the HQ as an actual app." `hq-app/` is an Electron shell: it starts
`scripts/hq.js` inside its own process and shows it in a window titled VOIDtv HQ, with a tray icon
(Open HQ, Open in browser, Open player lab, Start with Windows, Quit). Closing the window hides it to the tray; jobs it
started keep running even after Quit. It remembers where the repo is (app config), so a `git pull`
updates HQ without reinstalling.

- **The player lab is built in** (B, 19 Oct 2026; app 1.1.0). The **Player lab** button in the HQ header, or the tray's
  **Open player lab**, opens `player/lab/` in its own window. HQ serves the `player/` folder on `127.0.0.1:8792`, the
  same address `player\LAB.cmd` uses, from the moment it starts, so the lab address also works in Edge without LAB.cmd.
  If LAB.cmd's server already holds the port, HQ uses it; if LAB.cmd is closed later, HQ takes the port over the next
  time the lab is opened from HQ (until then the Edge address is dead). The button and the tray item bring an open lab
  window forward at once and never reload a live page, so a running soak is safe; only a lab page that failed to load
  is loaded again. The lab window is set
  not to slow its timers and drawing when it sits behind other windows (Electron's backgroundThrottling off). That is a
  setting, not yet a measurement: before trusting a long soak, cover the lab window for 5 to 10 minutes and check that
  the Live panel keeps counting frames and never says hidden. It is Chromium, not Edge: a drift that shows in Edge and
  not here points at Edge's own power features. The server answers only this PC's own names (127.0.0.1, localhost),
  reads only inside `player/` and never lists folders. Code: `hq-app/lab.js`; tests: `tests/hq-lab.test.js`. Each side
  page of the lab ("All card states", "hops and causes") starts with **Back to the lab**, since the lab window has no
  menu and no Back button (20 Nov 2026; the same test file holds it).
- The header button needs the 1.1.0 app or LAB.cmd: with only `node scripts/hq.js` or `HQ.cmd` running, nothing serves
  8792, so start `player\LAB.cmd` first.
- The app's icon is the site's own artwork (`assets/brand`, crops of Bryan's 19 Oct favicon sheet), made by
  `audit/drafts/favicon/hq_icons_site.py`: `hq-app/build/icon.ico` holds the site's favicon frames at 16, 32 and 48 px
  (the glowing "vt" TV, the same as the browser tab), 24 px from the 48, and the glowing "voidtv" TV from
  `icon-512.png` at 64, 128 and 256 px; `icon.png` is that TV at 512 px. The windows and the tray use the .ico on
  Windows. If Windows still shows the old icon after installing, restart Explorer (its icon cache).
- Installed at `%LOCALAPPDATA%\Programs\VOIDtv HQ\VOIDtv HQ.exe`; Start Menu entry "VOIDtv HQ".
- Installer: `hq-app/dist/VOIDtv HQ Setup 1.2.1.exe` (not in git). Rebuild with
  `cd hq-app && npm install && npm run dist`. Quit HQ from the tray before installing over it.
- Only one copy runs at a time; launching it again just brings the window forward.
- The plain `node scripts/hq.js` and `HQ.cmd` still work and serve the same page.

## HQ v1, in build order

1. **Overview**: catalog counts (shows live / review / missing, episodes, per row and collection),
   builder status (which jobs are running, from `catalog/cache/*.lock`), last publish and nightly
   results, log tails.
2. **Shows**: searchable table (row, collection, state, coverage); a show page with the season-by-
   episode grid (LIVE / REVIEW / MISSING), each episode's file and alternates with a preview player,
   and the actions B does today by asking: accept a REVIEW file (-> LIVE), reject a file (excluded,
   matcher re-picks), add an alias, exclude an Archive item, set the TVmaze / TMDB id or the search
   name, hide the show, re-hunt or re-match this show now. All of it writes `catalog/overrides.json`
   (B's edits layer; the builder reads it, never writes it).
3. **Jobs**: start and stop hunts (balanced, by row, by collection, one show), the TV-movie hunt, art,
   people, matcher, scout, network sweep; live log; the two scheduled tasks' last runs.
4. **Publish**: one button = `publish.js`. Since 20 Nov 2026 a press is answered in words: a message stays on screen until
   you press Dismiss and says how the run ended (pushed, nothing new, held, refused or failed) and what to press next. The
   line beside the buttons says what waits on this PC at any time: unpublished files, commits waiting, and "Publish is
   holding" (amber) while commits from other work wait; "could not read git" (red) when the check itself fails; "the last
   Publish was refused" or "failed" (red) after such a run, the scheduler's included. Hover the line for the whole story.
   The words are made in `scripts/lib/publishline.js` (`GET /api/git`); tests: `tests/publish-line.test.js` and the
   publish tests in `tests/hq.test.js`. By hand, no HQ: the last dated line of `catalog/cache/publish.log` says the same,
   and `git log --oneline origin/master..master` lists what waits.
5. **Reports**: "Wrong file?" reports now arrive as analytics events, so they queue here with the
   show, episode and file; resolve by rejecting the file or dismissing.
6. **Add shows**: a form (name, row, network, collections) with TMDB / TVmaze lookup, and a paste box
   for a list; writes `scripts/show-list.json`.
7. **Rows and collections**: home order (drag), rename, the hunt priority (`--first`).
8. **Analytics**: visitors and sessions by day; countries, regions and cities; devices and browsers;
   top shows and episodes by plays and by hours watched; completion; Live TV tunes by channel;
   searches (with no-result searches surfaced as hunt leads); errors and unplayable files; referrers;
   date range; CSV export.

## Hidden: what the site keeps off, sorted by hand

B, 25 Oct 2026: "I'd like the ability to in the future sort these and assign these episodes names. I want all of the hidden things able
to be worked." The **Hidden** tab lists the two kinds of things voidtv.net keeps off the site (a wrong episode is worse than a missing one):

- **Guessed episodes**: files the matcher placed by position, the Nth file of a disc rip taken as episode N (`epNoGuess` in
  `scripts/lib/app.js` hides them). One row per show, most guesses first; opening one shows only its guesses, with the preview player.
  Per file: **Place** on the right season and episode, **Accept** where it is, **Reject**, or **Name** (the episode name the site shows).
  Each choice re-matches that show, as every decision on a show page does.
- **Unsure TV movies**: REVIEW films (`movieShips` hides them). **Approve**, **Un-approve**, **Not this film**; no re-match.

What each button writes in `catalog/overrides.json` (the file key is `<Archive item>|<file name>` as the grid prints them):

| Button | Entry | Read by |
|---|---|---|
| Place | `"<slug>": { "placeFiles": { "<item>\|<name>": "2x5" } }` | scripts/match.js: the file takes that episode, LIVE, ahead of any other file; a slot not on the guide places nothing |
| Name | `"<slug>": { "fileTitles": { "<item>\|<name>": "The Title" } }` | scripts/match.js: the episode playing that file shows the name; the guide's name stays as `guideName` |
| Accept / Reject | `acceptFiles` / `rejectFiles` (as on the show page) | scripts/match.js |
| Approve / Un-approve | `"movie-<id>": { "approved": true }` / entry removed | movieShips in scripts/lib/app.js |
| Not this film | `"movie-<id>": { "rejected": true }` | HQ only (the movie was hidden already); it leaves the to-do list |

The lists come from `scripts/lib/hidden.js` (`GET /api/hidden/episodes`, `GET /api/hidden/movies`); the two keyed lists are written with
`POST /api/override/<slug>` and `{ "map": { "placeFiles": { "<key>": "2x5" } } }` (null removes an entry; a placement must be season x
episode, a title one line). The runbook rows `episodes:guess-hidden` and `movies:review-hidden` give the same steps by hand.
Tests: `node --test tests/hidden-work.test.js`.

### Playing with no guide (the second Hidden tab)

B, 29 Nov 2026: "All 446, still playing", "B, tick off". Shows whose episode list was made from the files, because no guide was found or the
one found was set aside. They **play on the site**; this list is for looking through them, best known first. Nothing is re-matched.

| Button | Written in `catalog/overrides.json` under the show's slug | What happens |
|---|---|---|
| Looks right | `"listChecked": "right"` | it leaves the To do list and keeps playing |
| Take it off | `"listChecked": "off", "hidden": true` | the next publish takes the show off the site |
| Undo | removes what the button wrote | back on the To do list (and on the site at the next publish) |

By hand: write or remove those entries, then publish. The list comes from `GET /api/hidden/noguide` (`scripts/lib/hidden.js`).

### Heard by listening (the last Hidden tab)

B, 25 Oct 2026: "yes" to an approval page for the listening trial. `scripts/listen-trial.py <show-slug>` listens to about two minutes of each file
the guess gate hides and names the episode from what is said (a local model; the transcript and its reasons go to `catalog/cache/listen/<slug>.json`,
never to the site). The tab lists each suggestion with **Watch** (the preview player), **Yes, place it** and **Not right**. Nothing reaches the site
until a person presses Yes.

| Button | What it does | Read by |
|---|---|---|
| Yes, place it | `POST /api/override/<slug>` with `{ "map": { "placeFiles": { "<item>|<name>": "2x5" } }, "pull": { "rejectFiles": ["<item>|<name>"] }, "rematch": true }`: the file takes that episode (an earlier Reject of the same file is cleared) and the show is re-matched; it plays after the next publish | scripts/match.js |
| Not right | `POST /api/listen/dismiss` with `{ "url": "<file url>" }`: the suggestion leaves the list (`catalog/cache/listen/dismissed.json`, not in git); `{ "url": "...", "undo": true }` brings it back | HQ only |

By hand, no AI: run `C:/Users/bryan/hardware-lab/Scripts/python.exe -I scripts/listen-trial.py <show-slug>` to get suggestions for a show; to place one
without HQ, add the placeFiles entry to `catalog/overrides.json` as in the table above and run `node scripts/match.js --slug <show-slug>`. The list
comes from `GET /api/listen`.

## University: Void University's courses (15 Nov 2026)

Bryan: "build the system that we will use to put these together in the future as HQ". The University tab shows, for
each of the 15 areas, what was found (open courses, old books, government guides, with licences), the courses proposed
and started, and what each unit still needs. Buttons: Check sources, Build preview, Open preview, Build public copy;
in an area: Scaffold (a proposed course becomes a course file), Copy brief (the whole prompt for a Claude chat to write
one unit), Rewrite brief (an old book into plain English), and Live (only live courses go in the public copy).
By hand: `node scripts/uni.js status`, `check`, `scaffold`, `brief`, `rewrite`, `media` (recount the Archive lectures), `build [--site]`. The full recipe, with the
deploy line, is profiles/university/docs/COURSE-RECIPE.md.

## Areas: Void TV, Kids, University (15 Nov 2026)

Bryan, 15 Nov 2026: "Yes, as recommended" (plan and build order: docs/PLAN-hq-areas.md). A switcher next to HQ in the header
picks the area; each has its own tabs. **Void TV**: the tabs above, plus Publish now and the player lab, which show only
there. **University**: Overview (the buttons, counts and recipe), Courses (every course started, with Listen, Set times
and Live), Areas (an area's sources, proposed courses and briefs), Source check, and Help (each button's by-hand
command). **Kids** (Bryan, 18 Nov 2026: one HQ, "Void TV should hold all of it in just different tabs"; Kids runs fully from HQ with no AI
help by 28 Nov): **Shows** (approve, deny, undo and add a show; counts of approved, playing, approved with no episodes yet
and to decide; for an approved show with no episodes, why, from profiles/kids/catalog/strict-report.json; writes
profiles/kids/list.json as approve.js does, with a dated backup list.before-hq-<date>.json before the first change of a
day; code scripts/lib/kidshq.js, test tests/kidshq.test.js) and **Help** (each button by hand). Kids jobs run in
C:Usersryanoid-kids. Next: Hunt more, Build and Deploy, breaks and voice, Analytics (docs/PLAN-hq-areas.md K2 to K5). Old links still work (#shows, #university/<area>).
Test: tests/hq.test.js, "HQ has three areas".

**Hindi** (Bryan, 20 Nov 2026: "this needs area inside voidtv hq please , a tab"; hindi.voidtv.net, plan audit/drafts/PLAN-hindi.md).
The site is built on the local branch hindi in C:\Users\bryan\void-hindi (beside this folder; HINDI_ROOT points HQ elsewhere),
the Kids pattern: HQ reads that folder and runs its jobs there; no Hindi site code is on master. Everything is in English with
each title's Hindi name beside it. **Overview** (what plays, the Archive's Hindi shelf, the friends' review sheet to send),
**Shows and films** (Keep, Drop or Clear each title; writes the Hindi catalog/overrides.json with the switches voidtv.net
reads: a show dropped is "hidden": true, a film kept is "approved": true and dropped "rejected": true; a dated backup
overrides.before-hq-<date>.json before the first change of a day), **Friends' picks** (add a file a friend sent back from the
review sheet; counted once; kept in the git-ignored profiles/hindi/reviews), **Hunt and build** (rebuild the list, read the
shelf, hunt, rebuild the review sheet; one job at a time, inside the Hindi folder; Stop only kills a process that is still
that job), and **Help** (each button by hand). Code scripts/lib/hindihq.js and scripts/hq/hindi.js; test tests/hindihq.test.js.

## People enjoying it (18 Nov 2026)

Bryan: "just are you enjoying Void TV", one button ("if you're not enjoying it you're not on the site"). voidtv.net asks "Enjoying
voidtv.net?" with one button, **Yes, I am**, after 10 minutes of watching in a visit (when the viewer pauses) or when an episode plays
to its end; at most once in 30 days per device (localStorage voidtv:enjoy), and it fades after 25 s if ignored. The footer link
"Enjoying it? Tap here" opens it any time. After the tap: thanks and the CASH donation line. A tap is one anonymous `act` event with
`x enjoy` and the show just watched. HQ > Analytics shows "said they enjoy it" and "People enjoying it" by day and by show (report
`enjoy` in scripts/hq.js). voidtv.net only: off on Kids and other profiles. Code: scripts/lib/app.js (enjoyAsk, enjoyCard); test:
tests/enjoy.test.js.

## HQ says when something fails or ends (21 Nov 2026)

Build audit 19 Nov 2026, H2 to H8. Before, a refused save or job start showed nothing, a started job said "started" for 4
seconds and never how it ended, and a failed lookup read as an empty list.

- **A message with a coloured edge stays until you press Dismiss.** Red: it failed or was refused. Amber: it is waiting or
  held. Green: it finished. A plain note still goes away after 4 seconds. Messages stack in the bottom right corner.
- **A refused press says what was refused**: "Not saved: ...", "The hunt job did not start: ...", "The order was not saved:
  ...". Under those there is a net: anything a button's work throws ends in "That did not go through (...)".
- **A job started from HQ is watched until it ends**, on whatever tab you are by then: "... finished.", "... stopped.", or
  "... failed (exit 1). Open the Jobs tab and press its log to see why." A re-match after a decision and the doctor say
  nothing more when they end well inside a minute; after a minute they say "is taking longer than a minute" and then the
  ending. A publish ends in publish's own words (pushed, held, refused, failed).
- **Jobs tab**: the two lists draw themselves again every 15 seconds while anything runs; an open log stays open; pressing
  the tab you are on draws it again. Leaving the tab stops the log reading.
- **Shows list**: saving a decision, changing the show list or the end of any job drops the kept list, so the next look is
  fresh.
- **A lookup that failed says so, in amber**: "Could not check which jobs are running (...)" and "Could not read the
  scheduled tasks (...)". "No builder jobs running" and "none found" now only mean that.
- **Health box**: a check older than 30 hours is amber even when its lights were green, and says "That is an old check and
  may no longer be true: press Run doctor".
- **Arrows and crosses have names**: hover one to read it (Move up, Move down, Take off the home page, Remove this alias,
  Stop excluding this item, Delete this shape). The crosses on a show page still save at once; the tip says so.

By hand, no HQ: a job's own log is `catalog/cache/hq-<job>-<id>.log`; its exit code is in `catalog/cache/hq-jobs.json`.
Tests: `node --test tests/hq-page.test.js` (the page's own job-watching code run with a made-up clock) and the lookup test
in `tests/hq.test.js`.

## Events the site sends

`view` (page, slug) · `play` (slug, season x episode, file) · `tick` every 60 s while playing (position,
duration) · `search` (query, result count) · `tune` (channel) · `act` (like / list / hide; `x enjoy` is a tap on "Enjoying voidtv.net? Yes, I am", see below) · `report`
(slug, episode, file) · `error` (slug, episode, file, code). Each point also carries country, region,
city, device, browser, referrer host and the anonymous session id.

## What B does once in the Cloudflare dashboard

- Pages project `voidtvsite` -> Settings -> Bindings -> Add -> Analytics Engine: variable
  `VOIDTV_EVENTS`, dataset `voidtv_events`. Until this exists the function accepts events and drops
  them, so nothing breaks.
- An API token with "Account Analytics: Read", pasted into `backend/.env` as `CF_ANALYTICS_TOKEN`
  (account id `CF_ACCOUNT_ID` is the long hex in the dashboard URL). Only HQ on this PC uses it.
