// VoidTV rooms on Cloudflare: one Durable Object per room, named by its code. Licence: GPL-2.0-or-later (play/LICENSE).
// Bryan, 20 Nov 2026: "Yes, phone controllers". The site's Function (functions/api/room/[[path]].js) hands each socket here;
// the room core (play/rooms/room.js, the same one the local server runs and the tests check) does the rest. A room lives in
// memory. Only while it waits for its screen is a note of it stored (Bryan, 29 Nov 2026: "Yes"): its code, kind, key, join
// address, lock, opening time, when the wait ends and the number of the last try taken, and nothing anyone sent. Only a locked room's note also has its phones' seats and random passes,
// so the lock does not turn its own phones away (29 Nov 2026: "Yes, fix it"). The note is deleted when the screen
// is back or the room ends. Cloudflare forgets a room with no line open, which is a host gone to send the code to a friend.
// Deploy (Bryan's own terminal, once): cd play/rooms/worker && npx wrangler deploy. Then bind it to the Pages project as ROOMS.
import R from '../room.js';

const send = (s, t) => { try { s.send(t); } catch (e) { /* gone */ } };
const close = (s, code, why) => { try { s.close(code, why); } catch (e) { /* gone */ } };

export class Room {
  constructor(state) {
    this.state = state; this.room = null;
    state.blockConcurrencyWhile(async () => {
      const n = await state.storage.get('note');
      if (!n) return;
      if (n.away >= Date.now()) this.room = R.createRoom({ code: n.code, kind: n.kind, key: n.key, saved: n, send, close });
      else await state.storage.delete('note');
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/lookup') {
      const open = this.room && this.room.open;
      return new Response(JSON.stringify(open ? { kind: this.room.kind } : { error: 'No room by that code' }),
        { status: open ? 200 : 404, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('A room speaks WebSocket', { status: 426 });
    const pair = new WebSocketPair(), client = pair[0], server = pair[1];
    server.accept();
    if (url.pathname === '/open' && url.searchParams.get('key')) {
      // The same screen's next page (the shelf opening a game) takes its waiting room back with the room's key.
      const room = this.room;
      if (room && room.reclaim(server, url.searchParams.get('key'), url.searchParams.get('kind') || undefined, Number(url.searchParams.get('n')) || 0)) {
        server.addEventListener('message', (e) => room.message(server, typeof e.data === 'string' ? e.data : ''));
        server.addEventListener('close', () => this.left(room, server));
        server.addEventListener('error', () => this.left(room, server));
        await this.state.storage.delete('note');   // after the listeners: nothing the screen says meanwhile is lost
      } else if (!room) close(server, R.CLOSE.noRoom, 'No room by that code');
    } else if (url.pathname === '/open') {
      if (this.room && this.room.open) { close(server, R.CLOSE.full, 'This room already has a screen'); return new Response(null, { status: 101, webSocket: client }); }
      const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const room = R.createRoom({ code: url.searchParams.get('code'), kind: url.searchParams.get('kind'), send, close, key });
      this.room = room;
      room.addHost(server, url.searchParams.get('origin') || '');
      server.addEventListener('message', (e) => room.message(server, typeof e.data === 'string' ? e.data : ''));
      server.addEventListener('close', () => this.left(room, server));
      server.addEventListener('error', () => this.left(room, server));
      await this.state.storage.delete('note');
      await this.state.storage.setAlarm(Date.now() + 60 * 1000);
    } else if (url.pathname === '/join') {
      const room = this.room;
      if (!room || !room.open) { close(server, R.CLOSE.noRoom, 'No room by that code'); return new Response(null, { status: 101, webSocket: client }); }
      if (room.addPhone(server, url.searchParams.get('t')) !== null) {
        server.addEventListener('message', (e) => room.message(server, typeof e.data === 'string' ? e.data : ''));
        server.addEventListener('close', () => { room.drop(server); close(server); });
        server.addEventListener('error', () => { room.drop(server); close(server); });
      }
    } else close(server, 4400, 'Unknown');
    return new Response(null, { status: 101, webSocket: client });
  }

  // The screen's page closed: a room that now waits for it is noted down first, then looked at again. Only then is the close
  // answered: at this compatibility date the runtime does not answer it, and a page not answered never hears its line closed.
  async left(room, sock) {
    try {
      if (room.drop(sock) === 'away' && room === this.room) {
        await this.state.storage.put('note', room.note());
        await this.state.storage.setAlarm(Date.now() + 46 * 1000);
      }
    } finally { close(sock); }
  }

  // Once a minute while the room is open: end it if it has been idle 30 minutes or open 4 hours.
  async alarm() {
    if (!this.room) { await this.state.storage.delete('note'); return; }
    // tick() first: a room whose wait ran out is no longer open, and tick() is what tells its phones the screen is gone
    // (28 Nov 2026: asked the other way round, they were never told; the local server always had it this way).
    if (this.room.tick() === 'ended' || !this.room.open) { this.room = null; await this.state.storage.delete('note'); return; }
    // While a room waits for its screen, look again soon, so a screen that never comes back lets its phones go.
    await this.state.storage.setAlarm(Date.now() + (this.room.waiting ? 15 : 60) * 1000);
  }
}

// The Worker itself answers nothing: rooms are reached only through the site's Function.
export default { fetch: () => new Response('Not found', { status: 404 }) };
