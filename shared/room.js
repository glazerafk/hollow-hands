// Room logic, run by whichever player is the room host (peer-to-peer, no server).
// Speaks the same message protocol the game client already understands.
import { MonsterSim } from './ai.js';

export const ADMIN_NAME = 'GLAZERGTAG';
export const cleanName = n => String(n || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
export const cleanRoom = n => String(n || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'LOBBY';

export class Room {
  // verifyAdmin: async (peerId, signature) => boolean
  constructor(map, code, verifyAdmin) {
    this.map = map; this.code = code; this.verify = verifyAdmin;
    this.players = new Map();
    this.sim = new MonsterSim(map);
    this.sim.populate(3, 6);
    this.nextId = 1;
    this.adminT = 0;
  }

  add(peer, send, close) {
    const p = { id: this.nextId++, peer, send, close, name: '', color: 0, mode: 'regular', isAdmin: false, state: null,
      caught: 0, tags: 0, lastCaught: 0, joined: false };
    this.players.set(p.id, p);
    return p;
  }
  remove(p) {
    if (!this.players.delete(p.id)) return;
    if (p.joined) this.broadcast({ t: 'leave', id: p.id });
  }
  info(p) { return { id: p.id, peer: p.peer, name: p.name, color: p.color, mode: p.mode, admin: p.isAdmin, caught: p.caught, tags: p.tags }; }
  broadcast(o, except) { for (const p of this.players.values()) if (p.joined && p !== except) p.send(o); }
  pushInfo(p) { this.broadcast({ t: 'pinfo', p: this.info(p) }); }

  setName(p, raw) {
    let n = cleanName(raw);
    if (!n) n = 'GORILLA' + p.id;
    if (n === ADMIN_NAME && !p.isAdmin) {
      p.send({ t: 'nameRejected', reason: 'RESERVED NAME. ENTER ADMIN CODE ON THE ADMIN PAGE.' });
      if (!p.name) p.name = 'GORILLA' + p.id;
      return;
    }
    p.name = n;
  }

  catchPlayer(t, x, z, by) {
    const now = Date.now();
    if (now - t.lastCaught < 4000) return false;
    t.lastCaught = now; t.caught++;
    t.send({ t: 'caught', by });
    this.broadcast({ t: 'kill', x, z });
    this.pushInfo(t);
    return true;
  }

  async handle(p, m) {
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'hello': {
        if (p.joined) return;
        if (m.adminSig && await this.verify(p.peer, m.adminSig)) p.isAdmin = true;
        if (!this.players.has(p.id)) return; // left while verifying
        p.color = Math.max(0, Math.min(8, m.color | 0));
        p.mode = m.mode === 'monster' ? 'monster' : 'regular';
        this.setName(p, m.name);
        p.joined = true;
        p.send({ t: 'welcome', id: p.id, room: this.code, isAdmin: p.isAdmin, name: p.name,
          players: [...this.players.values()].filter(q => q !== p && q.joined).map(q => this.info(q)),
          speedMul: this.sim.speedMul, frozen: this.sim.frozen });
        this.broadcast({ t: 'join', p: this.info(p) }, p);
        break;
      }
      case 's':
        if (Array.isArray(m.h) && m.h.length === 7 && Array.isArray(m.l) && Array.isArray(m.r)) p.state = { h: m.h, l: m.l, r: m.r };
        break;
      case 'name': this.setName(p, m.name); p.send({ t: 'forceName', name: p.name, quiet: true }); this.pushInfo(p); break;
      case 'color': p.color = Math.max(0, Math.min(8, m.color | 0)); this.pushInfo(p); break;
      case 'mode': p.mode = m.mode === 'monster' ? 'monster' : 'regular'; this.pushInfo(p); break;
      case 'adminProof':
        if (m.sig && await this.verify(p.peer, m.sig)) {
          p.isAdmin = true; p.send({ t: 'adminOk' });
          if (cleanName(m.name) === ADMIN_NAME) p.name = ADMIN_NAME;
          p.send({ t: 'forceName', name: p.name, quiet: true }); this.pushInfo(p); this.sendAdminState();
        } else p.send({ t: 'adminBad' });
        break;
      case 'tag': {
        if (p.mode !== 'monster' || !p.state) return;
        const t = this.players.get(m.target);
        if (!t || t.mode !== 'regular' || !t.state) return;
        const [hx, hy, hz] = t.state.h;
        const near = [p.state.l, p.state.r, p.state.h].some(q => Math.hypot(q[0] - hx, q[1] - hy, q[2] - hz) < 1.6);
        if (near && this.catchPlayer(t, hx, hz, 'player')) { p.tags++; this.pushInfo(p); }
        break;
      }
      case 'tagBot': {
        if (p.mode !== 'monster' || !p.state) return;
        const b = this.sim.bots.find(q => q.id === m.id && q.alive);
        if (!b) return;
        if ([p.state.l, p.state.r].some(q => Math.hypot(q[0] - b.x, q[2] - b.z) < 1.8)) {
          this.sim.killBot(b.id); this.broadcast({ t: 'kill', x: b.x, z: b.z }); p.tags++; this.pushInfo(p);
        }
        break;
      }
      case 'admin': if (p.isAdmin) this.adminCmd(p, m); break;
    }
  }

  adminCmd(p, m) {
    const sim = this.sim, t = m.target != null ? this.players.get(m.target) : null;
    const say = text => p.send({ t: 'announce', text, small: true });
    switch (m.cmd) {
      case 'spawnMonster': { const h = p.state?.h; sim.spawnMonster(h ? h[0] + 6 : undefined, h ? h[2] + 6 : undefined); say('MONSTER SPAWNED'); break; }
      case 'clearMonsters': sim.clearMonsters(); say('MONSTERS CLEARED'); break;
      case 'spawnBot': sim.spawnBot(); break;
      case 'freeze': sim.frozen = !sim.frozen; this.broadcast({ t: 'announce', text: sim.frozen ? 'THE MONSTERS ARE FROZEN' : 'THE MONSTERS ARE AWAKE' }); break;
      case 'speed': sim.speedMul = Math.max(0.25, Math.min(3, Math.round((sim.speedMul + (+m.value || 0)) * 100) / 100)); say('MONSTER SPEED x' + sim.speedMul); break;
      case 'kick': if (t && !t.isAdmin) { t.send({ t: 'kicked' }); setTimeout(() => t.close?.(), 300); } break;
      case 'toSpawn': if (t) t.send({ t: 'teleport', x: this.map.spawn.x, y: 0.2, z: this.map.spawn.z }); break;
      case 'setMode': if (t && (m.value === 'regular' || m.value === 'monster')) { t.mode = m.value; t.send({ t: 'forceMode', mode: t.mode }); this.pushInfo(t); } break;
      case 'rename': if (t) { const n = cleanName(m.value); if (n && n !== ADMIN_NAME) { t.name = n; t.send({ t: 'forceName', name: n }); this.pushInfo(t); } } break;
      case 'bringAll': if (p.state) for (const q of this.players.values()) if (q !== p)
        q.send({ t: 'teleport', x: p.state.h[0] + (Math.random() - 0.5) * 2, y: p.state.h[1] + 0.3, z: p.state.h[2] + (Math.random() - 0.5) * 2 }); break;
      case 'announce': { const text = String(m.value || '').slice(0, 80).toUpperCase(); if (text) this.broadcast({ t: 'announce', text }); break; }
    }
    this.sendAdminState();
  }

  sendAdminState() {
    const s = { t: 'adminState', rooms: [{ code: this.code, monsters: this.sim.monsters.length, bots: this.sim.bots.length,
      speedMul: this.sim.speedMul, frozen: this.sim.frozen, players: [...this.players.values()].filter(p => p.joined).map(p => this.info(p)) }] };
    for (const p of this.players.values()) if (p.isAdmin) p.send(s);
  }

  tick(dt) {
    const now = Date.now(), prey = [], hunters = [];
    for (const p of this.players.values()) {
      if (!p.state || !p.joined) continue;
      const o = { id: p.id, x: p.state.h[0], y: p.state.h[1], z: p.state.h[2] };
      if (p.mode === 'monster') hunters.push(o);
      else if (now - p.lastCaught > 4000) prey.push(o);
    }
    for (const e of this.sim.update(dt, prey, hunters)) {
      if (e.type === 'caught') { const t = this.players.get(e.id); if (t) this.catchPlayer(t, e.x, e.z, 'monster'); }
      else if (e.type === 'kill') this.broadcast({ t: 'kill', x: e.x, z: e.z });
    }
    const ps = {};
    for (const p of this.players.values()) if (p.state && p.joined) ps[p.id] = p.state;
    this.broadcast({ t: 'snap', p: ps, ...this.sim.snapshot() });
    this.adminT += dt;
    if (this.adminT > 1.5) { this.adminT = 0; this.sendAdminState(); }
  }
}
