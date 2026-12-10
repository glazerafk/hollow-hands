// Monster + gorilla-bot AI. Runs on the server (multiplayer) or in the
// client (offline / solo). Positions are on the ground plane (x, z).

export const MSTATE = { roam: 0, chase: 1, lunge: 2, wait: 3, eat: 4, frozen: 5 };

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

export class MonsterSim {
  constructor(map) {
    this.map = map;
    this.monsters = [];
    this.bots = [];
    this.speedMul = 1;
    this.frozen = false;
    this.nextId = 1;
    this.t = 0;
  }

  populate(nMonsters = 3, nBots = 6) {
    for (let i = 0; i < nMonsters; i++) this.spawnMonster();
    for (let i = 0; i < nBots; i++) this.spawnBot();
  }

  blocked(x, z, r) {
    for (const c of this.map.circles) if (Math.hypot(x - c.x, z - c.z) < c.r + r) return true;
    for (const b of this.map.rects) if (x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r) return true;
    return false;
  }

  randomPoint(minSpawnDist = 12) {
    const B = this.map.bounds - 3, s = this.map.spawn, c = this.map.cabin;
    for (let i = 0; i < 80; i++) {
      const x = rand(-B, B), z = rand(-B, B);
      if (Math.hypot(x - s.x, z - s.z) < minSpawnDist) continue;
      if (Math.abs(x - c.x) < c.w + 1 && Math.abs(z - c.z) < c.d + 1) continue;
      if (this.blocked(x, z, 1)) continue;
      return { x, z };
    }
    return { x: 0, z: -28 };
  }

  spawnMonster(x, z) {
    const p = x == null ? this.randomPoint(16) : { x, z };
    const m = { id: this.nextId++, x: p.x, y: 0, z: p.z, h: rand(-3, 3), spd: 0, state: 0,
      wx: p.x, wz: p.z, wt: 0, lunge: 0, cool: 0, pause: 0 };
    this.monsters.push(m);
    return m;
  }

  spawnBot() {
    const p = this.randomPoint(6);
    const b = { id: this.nextId++, x: p.x, y: 0, z: p.z, h: rand(-3, 3), spd: 0, alive: true, resp: 0,
      wx: p.x, wz: p.z, wt: 0, phase: rand(0, 6) };
    this.bots.push(b);
    return b;
  }

  clearMonsters() { this.monsters.length = 0; }

  killBot(id) {
    const b = this.bots.find(q => q.id === id && q.alive);
    if (!b) return null;
    b.alive = false; b.resp = 10;
    return b;
  }

  avoid(x, z, range) {
    let ax = 0, az = 0;
    for (const c of this.map.circles) {
      const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz) || 1e-3, g = d - c.r;
      if (g < range) { const w = (range - g) / range; ax += dx / d * w; az += dz / d * w; }
    }
    for (const b of this.map.rects) {
      const px = clamp(x, b.x0, b.x1), pz = clamp(z, b.z0, b.z1);
      const dx = x - px, dz = z - pz, d = Math.hypot(dx, dz) || 1e-3;
      if (d < range) { const w = (range - d) / range; ax += dx / d * w; az += dz / d * w; }
    }
    return [ax, az];
  }

  pushOut(o, r) {
    for (const c of this.map.circles) {
      const dx = o.x - c.x, dz = o.z - c.z, d = Math.hypot(dx, dz) || 1e-3;
      if (d < c.r + r) { o.x = c.x + dx / d * (c.r + r); o.z = c.z + dz / d * (c.r + r); }
    }
    for (const b of this.map.rects) {
      if (o.x > b.x0 - r && o.x < b.x1 + r && o.z > b.z0 - r && o.z < b.z1 + r) {
        const opts = [[o.x - (b.x0 - r), 'x', b.x0 - r], [(b.x1 + r) - o.x, 'x', b.x1 + r],
                      [o.z - (b.z0 - r), 'z', b.z0 - r], [(b.z1 + r) - o.z, 'z', b.z1 + r]];
        opts.sort((a, c) => a[0] - c[0]);
        o[opts[0][1]] = opts[0][2];
      }
    }
    const B = this.map.bounds - 0.5;
    o.x = clamp(o.x, -B, B); o.z = clamp(o.z, -B, B);
  }

  steer(o, tx, tz, speed, turnRate, dt) {
    let dx = tx - o.x, dz = tz - o.z;
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl; dz /= dl;
    const [ax, az] = this.avoid(o.x, o.z, 1.4);
    dx += ax * 1.6; dz += az * 1.6;
    const want = Math.atan2(dx, dz);
    o.h = wrap(o.h + clamp(wrap(want - o.h), -turnRate * dt, turnRate * dt));
    o.spd += (speed - o.spd) * Math.min(1, dt * 4);
    o.x += Math.sin(o.h) * o.spd * dt;
    o.z += Math.cos(o.h) * o.spd * dt;
    this.pushOut(o, 0.45);
  }

  // prey: regular-mode players [{id,x,y,z}] (y = head height), hunters: monster-mode players
  update(dt, prey, hunters) {
    const events = [];
    this.t += dt;

    for (const m of this.monsters) {
      if (this.frozen) { m.state = MSTATE.frozen; m.spd = 0; continue; }
      m.cool = Math.max(0, m.cool - dt);
      if (m.pause > 0) { m.pause -= dt; m.state = MSTATE.eat; m.spd = 0; continue; }

      let best = null, bd = 22;
      for (const p of prey) {
        const d = Math.hypot(p.x - m.x, p.z - m.z);
        if (d < bd) { bd = d; best = { kind: 'p', id: p.id, x: p.x, y: p.y, z: p.z }; }
      }
      for (const b of this.bots) {
        if (!b.alive) continue;
        const d = Math.hypot(b.x - m.x, b.z - m.z) * 1.2;
        if (d < bd) { bd = d; best = { kind: 'b', id: b.id, x: b.x, y: 1, z: b.z }; }
      }

      let tx, tz, speed, turn = 5;
      if (best) {
        const high = best.y > 2.9; // up a tree / tower: safe
        const realD = Math.hypot(best.x - m.x, best.z - m.z);
        if (high && realD < 4) {
          m.state = MSTATE.wait;
          const a = this.t * 0.7 + m.id;
          tx = best.x + Math.cos(a) * 2.2; tz = best.z + Math.sin(a) * 2.2; speed = 1.1;
        } else {
          tx = best.x; tz = best.z;
          if (m.lunge > 0) { m.lunge -= dt; m.state = MSTATE.lunge; speed = 6.2; turn = 2.2; }
          else if (realD < 4 && m.cool <= 0 && !high) { m.lunge = 0.55; m.cool = 2.4; m.state = MSTATE.lunge; speed = 6.2; turn = 2.2; }
          else { m.state = MSTATE.chase; speed = 3.4; }
        }
        if (!high && realD < 1.05) {
          if (best.kind === 'p') events.push({ type: 'caught', id: best.id, by: m.id, x: m.x, z: m.z });
          else { const b = this.killBot(best.id); if (b) events.push({ type: 'kill', x: b.x, z: b.z }); }
          m.pause = 2.6; m.lunge = 0;
        }
      } else {
        m.state = MSTATE.roam;
        m.wt -= dt;
        if (m.wt <= 0 || Math.hypot(m.wx - m.x, m.wz - m.z) < 1.5) {
          const p = this.randomPoint(0); m.wx = p.x; m.wz = p.z; m.wt = rand(8, 14);
        }
        tx = m.wx; tz = m.wz; speed = 1.3; turn = 2.5;
      }
      this.steer(m, tx, tz, speed * this.speedMul, turn, dt);
    }

    for (const b of this.bots) {
      if (!b.alive) {
        b.resp -= dt;
        if (b.resp <= 0) { const p = this.randomPoint(8); b.x = p.x; b.z = p.z; b.alive = true; b.spd = 0; }
        continue;
      }
      let threat = null, td = 11;
      const consider = (x, z) => { const d = Math.hypot(x - b.x, z - b.z); if (d < td) { td = d; threat = { x, z }; } };
      if (!this.frozen) for (const m of this.monsters) consider(m.x, m.z);
      for (const h of hunters) consider(h.x, h.z);
      let tx, tz, speed;
      if (threat) {
        tx = b.x + (b.x - threat.x) * 4; tz = b.z + (b.z - threat.z) * 4; speed = 3.7;
      } else {
        b.wt -= dt;
        if (b.wt <= 0 || Math.hypot(b.wx - b.x, b.wz - b.z) < 1.5) {
          const p = this.randomPoint(0); b.wx = p.x; b.wz = p.z; b.wt = rand(5, 10);
        }
        tx = b.wx; tz = b.wz; speed = 1.1;
      }
      this.steer(b, tx, tz, speed, 6, dt);
      b.phase += dt * (b.spd > 2 ? 9 : 5);
      b.y = Math.abs(Math.sin(b.phase)) * (b.spd > 2 ? 0.35 : 0.12);
    }
    return events;
  }

  snapshot() {
    const r2 = v => Math.round(v * 100) / 100;
    return {
      m: this.monsters.map(m => [m.id, r2(m.x), r2(m.y), r2(m.z), r2(m.h), m.state, r2(m.spd)]),
      b: this.bots.map(b => [b.id, r2(b.x), r2(b.y), r2(b.z), r2(b.h), b.alive ? 1 : 0, r2(b.spd)]),
    };
  }
}
