// Peer-to-peer multiplayer + voice, no game server needed.
// Uses the free public PeerJS broker only to introduce players; game data and voice
// go directly between headsets. The first player in a room claims the room's host id
// and runs the room (monsters, catches, admin). If the host leaves, someone else takes over.
import { Room, cleanRoom } from '../shared/room.js';

const APP = 'hollowhands-v1';
const hostIdFor = room => `${APP}-${room}-host`;
const randId = room => `${APP}-${room}-${Math.random().toString(36).slice(2, 10)}`;
const Peer = window.Peer;

export class P2PNet {
  // handlers: onMessage(m), onClose(wasConnected), makeHello(peerId) -> Promise<hello>, onCall(call), roomCode()
  constructor(handlers, map, verifyAdmin) {
    this.h = handlers; this.map = map; this.verifyAdmin = verifyAdmin;
    this.gen = 0; this.peer = null; this.conn = null; this.room = null; this.isHost = false;
    this.connected = false; this.kicked = false;
  }
  get myPeerId() { return this.peer?.id || ''; }

  connect() { this.join(); }

  teardown() {
    this.gen++;
    clearInterval(this.tickTimer); this.tickTimer = null;
    try { this.conn?.close(); } catch { /* ignore */ }
    try { this.peer?.destroy(); } catch { /* ignore */ }
    this.peer = null; this.conn = null; this.room = null; this.isHost = false; this.connected = false;
  }

  join() {
    if (this.kicked) return;
    if (!Peer) { this.h.onClose(false); return; }
    this.teardown();
    const gen = this.gen, code = cleanRoom(this.h.roomCode());
    const peer = new Peer(hostIdFor(code), { debug: 0 });
    let settled = false;
    peer.on('open', () => { if (gen !== this.gen) return; settled = true; this.peer = peer; this.becomeHost(code, gen); });
    peer.on('error', (err) => {
      if (gen !== this.gen) return;
      if (!settled) {
        settled = true; peer.destroy();
        if (err.type === 'unavailable-id') this.joinAsClient(code, gen);
        else this.fail(gen);
      }
    });
    peer.on('disconnected', () => { if (gen === this.gen && !peer.destroyed) peer.reconnect(); });
    peer.on('call', c => { if (gen === this.gen) this.h.onCall(c); });
  }

  fail(gen) { // broker unreachable (no internet?): play solo and retry later
    if (gen !== this.gen) return;
    const was = this.connected; this.connected = false;
    this.h.onClose(was);
    setTimeout(() => { if (gen === this.gen) this.join(); }, 6000);
  }

  becomeHost(code, gen) {
    this.isHost = true;
    const room = this.room = new Room(this.map, code, this.verifyAdmin);
    const me = this.me = room.add(this.peer.id, m => queueMicrotask(() => { if (gen === this.gen) this.h.onMessage(m); }), () => {});
    this.peer.on('connection', conn => {
      conn.on('open', () => {
        if (gen !== this.gen) return conn.close();
        const p = room.add(conn.peer, m => { if (conn.open) conn.send(m); }, () => conn.close());
        conn.on('data', d => room.handle(p, d));
        conn.on('close', () => room.remove(p));
        conn.on('error', () => room.remove(p));
      });
    });
    let last = performance.now();
    this.tickTimer = setInterval(() => {
      const now = performance.now(); room.tick(Math.min(0.1, (now - last) / 1000)); last = now;
    }, 50);
    this.connected = true;
    this.h.makeHello(this.peer.id).then(hello => { if (gen === this.gen) room.handle(me, hello); });
  }

  joinAsClient(code, gen) {
    const peer = new Peer(randId(code), { debug: 0 });
    this.peer = peer;
    let opened = false, lost = false;
    const lose = () => {
      if (lost || gen !== this.gen) return; lost = true;
      const was = this.connected; this.connected = false;
      this.h.onClose(was);
      if (!this.kicked) setTimeout(() => { if (gen === this.gen) this.join(); }, 400 + Math.random() * 1600); // try to become the new host
    };
    peer.on('open', () => {
      if (gen !== this.gen) return;
      const conn = peer.connect(hostIdFor(code), { serialization: 'json', reliable: true });
      this.conn = conn;
      conn.on('open', async () => {
        if (gen !== this.gen) return;
        opened = true; this.connected = true;
        conn.send(await this.h.makeHello(peer.id));
      });
      conn.on('data', m => { if (gen === this.gen) this.h.onMessage(m); });
      conn.on('close', lose);
      conn.on('error', lose);
      setTimeout(() => { if (!opened) lose(); }, 9000);
    });
    peer.on('error', err => { if (gen !== this.gen) return; if (!opened || err.type === 'peer-unavailable') lose(); });
    peer.on('disconnected', () => { if (gen === this.gen && !peer.destroyed) peer.reconnect(); });
    peer.on('call', c => { if (gen === this.gen) this.h.onCall(c); });
  }

  send(o) {
    if (this.isHost && this.room && this.me) this.room.handle(this.me, o);
    else if (this.conn?.open) this.conn.send(o);
  }
}

export class Voice {
  constructor(net, onRemoteStream) {
    this.net = net; this.onRemoteStream = onRemoteStream;
    this.calls = new Map(); this.stream = null; this.muted = false; this.status = 'OFF';
  }
  async start() {
    if (this.stream) return;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      this.status = 'ON';
    } catch (e) {
      console.warn('mic unavailable', e);
      this.status = 'NO MIC';
      const ctx = new AudioContext(); // silent stream so we can still hear others
      this.stream = ctx.createMediaStreamDestination().stream;
    }
    this.setMuted(this.muted);
  }
  setMuted(m) { this.muted = m; this.stream?.getAudioTracks().forEach(t => (t.enabled = !m)); }
  call(peerId) {
    if (!this.net.peer || !this.stream || this.calls.has(peerId)) return;
    this.wire(peerId, this.net.peer.call(peerId, this.stream));
  }
  answer(c) {
    if (this.calls.has(c.peer)) this.calls.get(c.peer).close();
    c.answer(this.stream || undefined);
    this.wire(c.peer, c);
  }
  wire(id, c) {
    if (!c) return;
    this.calls.set(id, c);
    c.on('stream', s => this.onRemoteStream(id, s));
    const end = () => { if (this.calls.get(id) === c) this.calls.delete(id); };
    c.on('close', end); c.on('error', end);
  }
  drop(id) { const c = this.calls.get(id); if (c) { c.close(); this.calls.delete(id); } }
  dropAll() { for (const id of [...this.calls.keys()]) this.drop(id); }
}
