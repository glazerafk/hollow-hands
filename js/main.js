// HOLLOW HANDS — two hands, no legs. A VR horror game with arm-swing locomotion.
import * as THREE from 'three';
import { buildMap } from '../shared/map.js';
import { MonsterSim, MSTATE } from '../shared/ai.js';
import { makeGorilla, makeMonster, makeLocalHand, COLORS } from './models.js';
import { Sfx } from './audio.js';
import { buildWorld } from './world.js';
import { P2PNet, Voice } from './p2p.js';
import { unlockAdmin, signAdmin, verifyAdmin, adminUnlocked } from './admin.js';
import { WorldUI } from './ui.js';

const MAP = buildMap();
const UP = new THREE.Vector3(0, 1, 0);
const ADMIN_NAME = 'GLAZERGTAG';

// ---------- saved settings ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('hh_' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('hh_' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const cleanName = n => String(n || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);

const S = {
  name: cleanName(store.get('name', '')) || 'GORILLA' + Math.floor(1000 + Math.random() * 9000),
  color: store.get('color', 0) | 0,
  mode: 'regular',
  room: store.get('room', 'LOBBY'),
  isAdmin: false, adminInfo: null, pendingAdminName: false,
  myId: 0, online: false, started: false,
  players: new Map(), streams: new Map(),
  caught: 0, tags: 0,
};
if (S.name === ADMIN_NAME) S.pendingAdminName = true; // must re-verify with code each session

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation?.(1);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const world = buildWorld(scene, MAP);
const rig = new THREE.Group(); scene.add(rig);
const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.03, 250);
camera.rotation.order = 'YXZ';
camera.position.set(0, 1.0, 0);
rig.add(camera);
rig.position.set(MAP.spawn.x, 0, MAP.spawn.z);
const listener = new THREE.AudioListener(); camera.add(listener);
const sfx = new Sfx(listener);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

// ---------- controllers ----------
const grips = [0, 1].map(i => {
  const g = renderer.xr.getControllerGrip(i); rig.add(g);
  g.addEventListener('connected', e => { g.userData.hand = e.data.handedness; g.userData.src = e.data; });
  g.addEventListener('disconnected', () => { g.userData.hand = null; g.userData.src = null; });
  return g;
});
const gripFor = side => grips.find(g => g.userData.hand === side);
const haptic = (i, v, ms) => { try { gripFor(i === 0 ? 'left' : 'right')?.userData.src?.gamepad?.hapticActuators?.[0]?.pulse(v, ms); } catch { /* ignore */ } };

// ---------- local hands ----------
let handMeshes = [];
function rebuildLocalHands() {
  handMeshes.forEach(h => scene.remove(h));
  handMeshes = [0, 1].map(() => { const h = makeLocalHand(S.mode, S.color); scene.add(h); return h; });
}
rebuildLocalHands();

// ---------- collision ----------
const colliders = world.colliders;
const _push = new THREE.Vector3(), _n = new THREE.Vector3();
function collide(p, r) {
  _push.set(0, 0, 0); let best = 0, hit = false;
  for (const b of colliders) {
    const mn = b.min, mx = b.max;
    if (p.x < mn[0] - r || p.x > mx[0] + r || p.y < mn[1] - r || p.y > mx[1] + r || p.z < mn[2] - r || p.z > mx[2] + r) continue;
    const cx = Math.max(mn[0], Math.min(p.x, mx[0])), cy = Math.max(mn[1], Math.min(p.y, mx[1])), cz = Math.max(mn[2], Math.min(p.z, mx[2]));
    let dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= r * r) continue;
    let pen;
    if (d2 > 1e-10) { const d = Math.sqrt(d2); dx /= d; dy /= d; dz /= d; pen = r - d; }
    else {
      const ds = [p.x - mn[0], mx[0] - p.x, p.y - mn[1], mx[1] - p.y, p.z - mn[2], mx[2] - p.z];
      let k = 0; for (let i = 1; i < 6; i++) if (ds[i] < ds[k]) k = i;
      dx = dy = dz = 0;
      if (k === 0) dx = -1; else if (k === 1) dx = 1; else if (k === 2) dy = -1; else if (k === 3) dy = 1; else if (k === 4) dz = -1; else dz = 1;
      pen = ds[k] + r;
    }
    _push.x += dx * pen; _push.y += dy * pen; _push.z += dz * pen;
    if (pen > best) { best = pen; _n.set(dx, dy, dz); }
    hit = true;
  }
  return hit ? { push: _push.clone(), n: _n.clone() } : null;
}

// ---------- player physics ----------
const HAND_R = 0.07, HEAD_R = 0.18;
const P = {
  vel: new THREE.Vector3(), grounded: false, init: false, samples: [],
  hands: [0, 1].map(() => ({ touch: false, n: new THREE.Vector3(0, 1, 0), world: new THREE.Vector3(), lastLocal: new THREE.Vector3() })),
  attackT: 0,
};
const worldOf = (local, out) => out.copy(local).applyAxisAngle(UP, rig.rotation.y).add(rig.position);
const _hl = [new THREE.Vector3(), new THREE.Vector3()], _d = new THREE.Vector3(), _move = new THREE.Vector3(), _head = new THREE.Vector3();

function handLocal(i, out) {
  const g = gripFor(i === 0 ? 'left' : 'right');
  if (g) return out.copy(g.position);
  return out.copy(camera.position).add(new THREE.Vector3(i === 0 ? -0.2 : 0.2, -0.5, -0.25).applyAxisAngle(UP, camera.rotation.y));
}

function onHandHit(i, speed) {
  haptic(i, Math.min(1, 0.2 + speed * 0.15), 40);
  if (speed > 0.6) sfx.play('thump', Math.min(1, 0.25 + speed * 0.12), 0.9 + Math.random() * 0.2);
}

function stepVR(dt, now) {
  const yaw = rig.rotation.y;
  handLocal(0, _hl[0]); handLocal(1, _hl[1]);
  if (!P.init) { P.hands.forEach((h, i) => h.lastLocal.copy(_hl[i])); P.init = true; }
  const jumpMul = S.mode === 'monster' ? 1.5 : 1.3, maxSpeed = S.mode === 'monster' ? 8.5 : 7;

  // 1) hands planted on surfaces drag the body
  _move.set(0, 0, 0); let n = 0;
  for (let i = 0; i < 2; i++) {
    const h = P.hands[i];
    _d.copy(_hl[i]).sub(h.lastLocal).applyAxisAngle(UP, yaw);
    if (!h.touch) continue;
    if (_d.dot(h.n) > 0.0025) { h.touch = false; continue; } // pulling away from surface = release
    _move.sub(_d); n++;
  }
  if (n) {
    _move.divideScalar(n);
    if (_move.length() > 0.3) _move.setLength(0.3);
    rig.position.add(_move);
    P.samples.push(_move.clone().divideScalar(Math.max(dt, 1e-3)));
    if (P.samples.length > 5) P.samples.shift();
    P.vel.set(0, 0, 0);
    P.grounded = true;
  } else {
    if (P.grounded) { // just let go: launch with the hand velocity
      const v = new THREE.Vector3();
      P.samples.forEach(s => v.add(s));
      if (P.samples.length) v.divideScalar(P.samples.length);
      P.vel.copy(v).multiplyScalar(jumpMul);
      if (P.vel.length() > maxSpeed) P.vel.setLength(maxSpeed);
      P.samples.length = 0;
      P.grounded = false;
    }
    P.vel.y = Math.max(-25, P.vel.y - 9.8 * dt);
    rig.position.addScaledVector(P.vel, dt);
  }

  // 2) hands can't go through things
  for (let i = 0; i < 2; i++) {
    const h = P.hands[i];
    worldOf(_hl[i], h.world);
    const c = collide(h.world, HAND_R);
    if (c) {
      rig.position.add(c.push);
      if (!h.touch) { h.touch = true; onHandHit(i, P.vel.length() + _d.length() / Math.max(dt, 1e-3) * 0.3); }
      h.n.copy(c.n);
      const vn = P.vel.dot(c.n); if (vn < 0) P.vel.addScaledVector(c.n, -vn);
    } else if (h.touch) {
      if (!collide(h.world, HAND_R + 0.03)) h.touch = false;
    }
    h.lastLocal.copy(_hl[i]);
  }
  // 3) head collision
  worldOf(camera.position, _head);
  const c = collide(_head, HEAD_R);
  if (c) { rig.position.add(c.push); const vn = P.vel.dot(c.n); if (vn < 0) P.vel.addScaledVector(c.n, -vn); }
  for (let i = 0; i < 2; i++) worldOf(_hl[i], P.hands[i].world);
}

// desktop controls (testing / PC players)
const keys = {};
let typeMode = false, walkPhase = 0;
function stepDesktop(dt) {
  const yaw = rig.rotation.y;
  const f = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)), r = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const wish = new THREE.Vector3();
  if (!typeMode) {
    if (keys.KeyW) wish.add(f); if (keys.KeyS) wish.sub(f); if (keys.KeyD) wish.add(r); if (keys.KeyA) wish.sub(r);
  }
  const speed = S.mode === 'monster' ? 5 : 4.2;
  if (wish.lengthSq()) wish.normalize().multiplyScalar(speed);
  const k = Math.min(1, dt * (P.grounded ? 10 : 2));
  P.vel.x += (wish.x - P.vel.x) * k; P.vel.z += (wish.z - P.vel.z) * k;
  if (!typeMode && keys.Space && P.grounded) { P.vel.y = S.mode === 'monster' ? 6.5 : 5.5; P.grounded = false; }
  P.vel.y = Math.max(-25, P.vel.y - 9.8 * dt);
  rig.position.addScaledVector(P.vel, dt);
  P.grounded = false;
  for (let it = 0; it < 2; it++) {
    for (const [oy, rr] of [[0.35, 0.35], [1.0, 0.2]]) {
      const p = rig.position.clone(); p.y += oy;
      const c = collide(p, rr);
      if (c) {
        rig.position.add(c.push);
        if (c.n.y > 0.5) P.grounded = true;
        const vn = P.vel.dot(c.n); if (vn < 0) P.vel.addScaledVector(c.n, -vn);
      }
    }
  }
  // fake arms swinging
  const moving = Math.hypot(P.vel.x, P.vel.z);
  walkPhase += dt * moving * 2.4;
  P.attackT = Math.max(0, P.attackT - dt);
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? -1 : 1, sw = Math.sin(walkPhase + i * Math.PI) * Math.min(1, moving / 3);
    const local = new THREE.Vector3(0.22 * s, 0.45 + Math.max(0, sw) * 0.15, -0.35 - sw * 0.2);
    if (i === 1 && P.attackT > 0) local.set(0.12, 0.85, -0.75);
    worldOf(local, P.hands[i].world);
  }
}

function teleport(x, y, z) {
  rig.position.set(x, y, z);
  P.vel.set(0, 0, 0); P.grounded = false; P.init = false; P.samples.length = 0;
  P.hands.forEach(h => (h.touch = false));
}
const respawn = () => teleport(MAP.spawn.x + (Math.random() - 0.5) * 2, 0.3, MAP.spawn.z + (Math.random() - 0.5) * 2);

// snap turn around the head
let turnCool = 0;
function snapTurn(a) {
  const before = worldOf(camera.position, new THREE.Vector3());
  rig.rotation.y += a;
  const after = worldOf(camera.position, new THREE.Vector3());
  rig.position.add(before.sub(after));
}
let lastY = false;
function handleControllers(dt) {
  turnCool -= dt;
  const right = gripFor('right')?.userData.src?.gamepad, left = gripFor('left')?.userData.src?.gamepad;
  if (right && turnCool <= 0) {
    const x = right.axes[2] ?? right.axes[0] ?? 0;
    if (Math.abs(x) > 0.7) { snapTurn(x > 0 ? -Math.PI / 4 : Math.PI / 4); turnCool = 0.3; }
  }
  const y = !!left?.buttons?.[5]?.pressed; // Y button = mute toggle
  if (y && !lastY) { voice.setMuted(!voice.muted); banner(voice.muted ? 'MIC MUTED' : 'MIC ON', 1.5); ui.refresh(); }
  lastY = y;
}

// ---------- effects attached to the camera ----------
const redMat = new THREE.MeshBasicMaterial({ color: 0x8a0000, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, fog: false });
const redSphere = new THREE.Mesh(new THREE.SphereGeometry(0.25, 16, 12), redMat); redSphere.renderOrder = 999; camera.add(redSphere);
const scare = makeMonster(1.1); scare.group.visible = false; scare.tag.visible = false; camera.add(scare.group);
let scareT = 0, flashT = 0;

const bannerCanvas = document.createElement('canvas'); bannerCanvas.width = 1024; bannerCanvas.height = 160;
const bannerTex = new THREE.CanvasTexture(bannerCanvas); bannerTex.colorSpace = THREE.SRGBColorSpace;
const bannerMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.19), new THREE.MeshBasicMaterial({ map: bannerTex, transparent: true, depthTest: false, fog: false }));
bannerMesh.position.set(0, 0.22, -1.1); bannerMesh.renderOrder = 1000; bannerMesh.visible = false; camera.add(bannerMesh);
let bannerT = 0;
function banner(text, secs = 4) {
  const g = bannerCanvas.getContext('2d');
  g.clearRect(0, 0, 1024, 160); g.fillStyle = 'rgba(0,0,0,0.65)'; g.fillRect(0, 20, 1024, 120);
  g.fillStyle = '#ff3a3a'; g.font = 'bold 64px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(text).slice(0, 28), 512, 80);
  bannerTex.needsUpdate = true; bannerMesh.visible = true; bannerT = secs;
  const hud = document.getElementById('announce'); if (hud) { hud.textContent = text; hud.style.opacity = 1; }
}

function onCaught() {
  S.caught++;
  sfx.play('sting', 1);
  haptic(0, 1, 500); haptic(1, 1, 500);
  scare.group.visible = true; scareT = 0.85; flashT = 1.6;
  setTimeout(() => { respawn(); banner('YOU WERE CAUGHT', 2.5); }, 800);
  ui.refresh();
}

// ---------- remote players ----------
function nameColor(info) { return info.admin ? '#ffd040' : info.mode === 'monster' ? '#ff4040' : '#ffffff'; }
function buildAvatar(pl) {
  if (pl.avatar) scene.remove(pl.avatar.group);
  pl.avatar = pl.info.mode === 'monster' ? makeMonster(1.15) : makeGorilla(pl.info.color);
  pl.kind = pl.info.mode;
  scene.add(pl.avatar.group);
  pl.avatar.tag.setText(pl.info.name, nameColor(pl.info));
  if (pl.audio) pl.avatar.head.add(pl.audio);
  pl.avatar.group.visible = !!pl.has;
}
function addPlayer(info) {
  let pl = S.players.get(info.id);
  if (!pl) {
    pl = { info, has: false, cur: { h: new THREE.Vector3(), q: new THREE.Quaternion(), l: new THREE.Vector3(), r: new THREE.Vector3() },
      tgt: { h: new THREE.Vector3(), q: new THREE.Quaternion(), l: new THREE.Vector3(), r: new THREE.Vector3() }, lastTag: 0 };
    S.players.set(info.id, pl);
  }
  pl.info = info;
  if (!pl.avatar || pl.kind !== info.mode) buildAvatar(pl);
  else { if (pl.avatar.setColor) pl.avatar.setColor(info.color); pl.avatar.tag.setText(info.name, nameColor(info)); }
  if (S.streams.has(info.peer)) attachVoice(info.id);
  ui.refresh();
}
function removePlayer(id) {
  const pl = S.players.get(id);
  if (pl) {
    scene.remove(pl.avatar.group); pl.audio?.disconnect();
    S.streams.delete(pl.info.peer); voice.drop(pl.info.peer);
  }
  S.players.delete(id);
  ui.refresh();
}
function clearPlayers() { for (const id of [...S.players.keys()]) removePlayer(id); }

function attachVoice(id) {
  const pl = S.players.get(id), stream = pl && S.streams.get(pl.info.peer);
  if (!pl || !stream || pl.audio) return;
  const el = new Audio(); el.srcObject = stream; el.muted = true; el.play().catch(() => {}); // Chrome needs this for WebAudio
  pl.audioEl = el;
  const a = new THREE.PositionalAudio(listener);
  a.setMediaStreamSource(stream); a.setRefDistance(1.5); a.setRolloffFactor(1.3); a.setVolume(1.4);
  pl.audio = a; pl.avatar.head.add(a);
}

function updateRemote(dt) {
  const k = 1 - Math.exp(-14 * dt);
  for (const pl of S.players.values()) {
    if (!pl.has) continue;
    pl.cur.h.lerp(pl.tgt.h, k); pl.cur.q.slerp(pl.tgt.q, k); pl.cur.l.lerp(pl.tgt.l, k); pl.cur.r.lerp(pl.tgt.r, k);
    pl.avatar.group.visible = true;
    pl.avatar.update(pl.cur.h, pl.cur.q, pl.cur.l, pl.cur.r);
  }
}

// ---------- AI monsters + bots ----------
const AI = { monsters: new Map(), bots: new Map() };
function clearAI() {
  for (const o of AI.monsters.values()) scene.remove(o.model.group);
  for (const o of AI.bots.values()) scene.remove(o.model.group);
  AI.monsters.clear(); AI.bots.clear();
}
function applyAISnapshot(m, b) {
  const seenM = new Set(), seenB = new Set();
  for (const [id, x, y, z, h, st, spd] of m) {
    seenM.add(id);
    let o = AI.monsters.get(id);
    if (!o) {
      o = { model: makeMonster(1.35), x, z, h, phase: Math.random() * 6, growlT: 2 + Math.random() * 4, state: st, twitch: 0 };
      o.model.tag.visible = false; scene.add(o.model.group); AI.monsters.set(id, o);
    }
    if (st !== o.state) {
      if (st === MSTATE.chase && o.state === MSTATE.roam) sfx.playAt('screech', o.model.head, 1.2, 0.8 + Math.random() * 0.3, 4);
      if (st === MSTATE.eat) sfx.playAt('chomp', o.model.head, 1.5, 1, 3);
    }
    Object.assign(o, { tx: x, ty: y, tz: z, th: h, state: st, spd });
  }
  for (const [id, o] of AI.monsters) if (!seenM.has(id)) { scene.remove(o.model.group); AI.monsters.delete(id); }
  for (const [id, x, y, z, h, alive, spd] of b) {
    seenB.add(id);
    let o = AI.bots.get(id);
    if (!o) {
      o = { model: makeGorilla((id * 3) % COLORS.length), x, z, y, h, phase: Math.random() * 6 };
      o.model.tag.visible = false; scene.add(o.model.group); AI.bots.set(id, o);
    }
    if (!alive && o.alive) o.model.group.visible = false;
    if (alive && !o.alive) { o.x = x; o.z = z; }
    Object.assign(o, { tx: x, ty: y, tz: z, th: h, alive: !!alive, spd });
  }
  for (const [id, o] of AI.bots) if (!seenB.has(id)) { scene.remove(o.model.group); AI.bots.delete(id); }
}

const _hp = new THREE.Vector3(), _q = new THREE.Quaternion(), _eu = new THREE.Euler(0, 0, 0, 'YXZ'), _lp = new THREE.Vector3(), _rp = new THREE.Vector3();
const lerpAngle = (a, b, t) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return a + d * t; };
function updateAI(dt, t) {
  const k = 1 - Math.exp(-10 * dt);
  const myHead = camera.getWorldPosition(new THREE.Vector3());
  let nearest = 1e9;
  for (const o of AI.monsters.values()) {
    o.x += (o.tx - o.x) * k; o.z += (o.tz - o.z) * k; o.h = lerpAngle(o.h, o.th, k);
    const st = o.state, frozen = st === MSTATE.frozen;
    if (!frozen) o.phase += dt * (1.5 + (o.spd || 0) * 2.2);
    const fx = Math.sin(o.h), fz = Math.cos(o.h), sx = Math.cos(o.h), sz = -Math.sin(o.h);
    let headY = 1.55 + Math.sin(o.phase * 2) * 0.05, fwd = 0.35, pitch = -0.15, jaw = 0.55 + Math.sin(t * 7 + o.phase) * 0.12;
    let reachF = 0.6 + Math.sin(o.phase) * 0.45, reachF2 = 0.6 + Math.sin(o.phase + Math.PI) * 0.45;
    let ly = 0.05 + Math.max(0, Math.cos(o.phase)) * 0.35, ry = 0.05 + Math.max(0, Math.cos(o.phase + Math.PI)) * 0.35;
    if (st === MSTATE.lunge) { headY = 1.35; fwd = 0.7; jaw = 1.0; reachF = reachF2 = 1.2; ly = ry = 1.3; }
    else if (st === MSTATE.wait) { pitch = 0.7; reachF = reachF2 = 0.4; ly = 2.2 + Math.sin(t * 6) * 0.2; ry = 2.2 + Math.cos(t * 6) * 0.2; jaw = 0.9; }
    else if (st === MSTATE.eat) { headY = 0.75; fwd = 0.7; pitch = -0.9; jaw = 0.3 + Math.abs(Math.sin(t * 9)) * 0.7; reachF = reachF2 = 0.8; ly = ry = 0.05; }
    else if (frozen) { jaw = 0.4; }
    o.twitch -= dt;
    let tw = 0;
    if (!frozen && o.twitch < 0) { if (o.twitch < -0.12) o.twitch = 0.5 + Math.random() * 2.5; tw = (Math.random() - 0.5) * 0.9; }
    _hp.set(o.x + fx * fwd, headY, o.z + fz * fwd);
    _eu.set(pitch, o.h + Math.PI + tw, tw * 0.6); _q.setFromEuler(_eu);
    _lp.set(o.x + fx * reachF - sx * 0.45, ly, o.z + fz * reachF - sz * 0.45);
    _rp.set(o.x + fx * reachF2 + sx * 0.45, ry, o.z + fz * reachF2 + sz * 0.45);
    o.model.jaw.rotation.x = jaw;
    o.model.update(_hp, _q, _lp, _rp);
    if (!frozen) {
      o.growlT -= dt;
      if (o.growlT <= 0) { sfx.playAt('growl', o.model.head, 1.6, 0.75 + Math.random() * 0.35, 3); o.growlT = st === MSTATE.chase || st === MSTATE.lunge ? 1.8 + Math.random() * 2 : 4 + Math.random() * 6; }
      nearest = Math.min(nearest, Math.hypot(o.x - myHead.x, o.z - myHead.z));
    }
  }
  for (const o of AI.bots.values()) {
    if (!o.alive) { o.model.group.visible = false; continue; }
    o.model.group.visible = true;
    o.x += (o.tx - o.x) * k; o.z += (o.tz - o.z) * k; o.y += ((o.ty || 0) - o.y) * k; o.h = lerpAngle(o.h, o.th, k);
    o.phase += dt * (2 + (o.spd || 0) * 2.5);
    const fx = Math.sin(o.h), fz = Math.cos(o.h), sx = Math.cos(o.h), sz = -Math.sin(o.h);
    _hp.set(o.x, 0.85 + o.y, o.z);
    _eu.set(0, o.h + Math.PI, 0); _q.setFromEuler(_eu);
    _lp.set(o.x + fx * (0.3 + Math.sin(o.phase) * 0.25) - sx * 0.3, 0.06 + Math.max(0, Math.sin(o.phase)) * 0.15 + o.y * 0.5, o.z + fz * (0.3 + Math.sin(o.phase) * 0.25) - sz * 0.3);
    _rp.set(o.x + fx * (0.3 - Math.sin(o.phase) * 0.25) + sx * 0.3, 0.06 + Math.max(0, -Math.sin(o.phase)) * 0.15 + o.y * 0.5, o.z + fz * (0.3 - Math.sin(o.phase) * 0.25) + sz * 0.3);
    o.model.update(_hp, _q, _lp, _rp);
  }
  return nearest;
}

// heartbeat when a monster is close
let heartT = 0;
function heartbeat(dt, nearest) {
  if (S.mode !== 'regular' || nearest > 14) return;
  heartT -= dt;
  if (heartT <= 0) { const f = nearest / 14; sfx.play('heart', 0.3 + (1 - f) * 0.7, 1); heartT = 0.35 + f * 1.1; haptic(0, 0.15 * (1 - f), 30); }
}

// ---------- offline / solo ----------
let localSim = null;
function startOffline() {
  if (S.online || localSim) return;
  clearAI();
  localSim = new MonsterSim(MAP); localSim.populate(3, 6);
  banner('SOLO MODE (NO SERVER)', 3);
  ui.refresh();
}
let soloImmune = 0;
function runLocalSim(dt) {
  const head = camera.getWorldPosition(new THREE.Vector3());
  soloImmune -= dt;
  const me = { id: 'me', x: head.x, y: head.y, z: head.z };
  const events = localSim.update(dt, S.mode === 'regular' && soloImmune <= 0 ? [me] : [], S.mode === 'monster' ? [me] : []);
  for (const e of events) {
    if (e.type === 'caught') { soloImmune = 4; onCaught(); world.addBlood(e.x, e.z); }
    if (e.type === 'kill') world.addBlood(e.x, e.z);
  }
  const snap = localSim.snapshot();
  applyAISnapshot(snap.m, snap.b);
}

// ---------- tagging as the monster ----------
function monsterTagging(now) {
  if (S.mode !== 'monster') return;
  const reach = renderer.xr.isPresenting ? 0.5 : (P.attackT > 0 ? 1.6 : -1);
  if (reach < 0) return;
  const hands = P.hands.map(h => h.world);
  for (const [id, pl] of S.players) {
    if (pl.info.mode !== 'regular' || !pl.has || now - pl.lastTag < 1000) continue;
    const body = pl.cur.h.clone(); body.y -= 0.35;
    if (hands.some(h => h.distanceTo(pl.cur.h) < reach || h.distanceTo(body) < reach + 0.1)) {
      pl.lastTag = now; net.send({ t: 'tag', target: id }); haptic(0, 0.8, 120); haptic(1, 0.8, 120);
    }
  }
  for (const [id, o] of AI.bots) {
    if (!o.alive) continue;
    const bp = new THREE.Vector3(o.x, 0.6 + o.y, o.z);
    if (hands.some(h => h.distanceTo(bp) < reach + 0.15)) {
      o.alive = false; o.model.group.visible = false;
      sfx.play('chomp', 1); haptic(0, 1, 150); haptic(1, 1, 150);
      S.tags++;
      if (S.online) net.send({ t: 'tagBot', id });
      else { localSim?.killBot(id); world.addBlood(o.x, o.z); }
      ui.refresh();
    }
  }
}

// ---------- network ----------
const net = new P2PNet({
  onMessage(m) {
    switch (m.t) {
      case 'welcome':
        S.online = true; S.myId = m.id; S.room = m.room; S.isAdmin = m.isAdmin; S.name = m.name;
        if (localSim) { localSim = null; clearAI(); }
        clearPlayers(); voice.dropAll();
        for (const p of m.players) addPlayer(p);
        for (const p of m.players) if (net.myPeerId > p.peer) voice.call(p.peer);
        if (S.pendingAdminName && !S.isAdmin) { ui.page = 'ADMIN'; ui.setMessage('ENTER ADMIN CODE FOR ' + ADMIN_NAME); }
        else if (S.pendingAdminName && S.isAdmin) { S.pendingAdminName = false; setName(ADMIN_NAME); }
        banner(S.isAdmin ? 'WELCOME ADMIN ' + S.name : 'JOINED ' + S.room, 2.5);
        ui.refresh();
        break;
      case 'join': addPlayer(m.p); if (net.myPeerId > m.p.peer) voice.call(m.p.peer); sfx.play('chime', 0.4); break;
      case 'leave': removePlayer(m.id); break;
      case 'pinfo':
        if (m.p.id === S.myId) { S.caught = m.p.caught; S.tags = m.p.tags; ui.refresh(); }
        else addPlayer(m.p);
        break;
      case 'snap':
        for (const [id, st] of Object.entries(m.p)) {
          const pl = S.players.get(+id); if (!pl) continue;
          pl.tgt.h.fromArray(st.h); pl.tgt.q.fromArray(st.h, 3); pl.tgt.l.fromArray(st.l); pl.tgt.r.fromArray(st.r);
          if (!pl.has) { pl.has = true; pl.cur.h.copy(pl.tgt.h); pl.cur.q.copy(pl.tgt.q); pl.cur.l.copy(pl.tgt.l); pl.cur.r.copy(pl.tgt.r); }
        }
        applyAISnapshot(m.m, m.b);
        break;
      case 'caught': onCaught(); break;
      case 'kill': {
        world.addBlood(m.x, m.z);
        const o = new THREE.Object3D(); o.position.set(m.x, 1, m.z); scene.add(o);
        sfx.playAt('chomp', o, 1.5); setTimeout(() => scene.remove(o), 1500);
        break;
      }
      case 'announce': banner(m.text, m.small ? 2.5 : 5); sfx.play('chime', 0.6); break;
      case 'nameRejected': ui.page = 'ADMIN'; ui.setMessage(m.reason); break;
      case 'forceName': S.name = m.name; store.set('name', m.name); if (!m.quiet) banner('ADMIN RENAMED YOU: ' + m.name); ui.refresh(); break;
      case 'forceMode': setMode(m.mode, false); break;
      case 'teleport': teleport(m.x, m.y, m.z); break;
      case 'kicked': net.kicked = true; banner('KICKED BY ADMIN', 10); break;
      case 'adminOk':
        S.isAdmin = true; store.set('adminCode', S.tryCode);
        if (S.pendingAdminName) { S.pendingAdminName = false; S.name = ADMIN_NAME; store.set('name', ADMIN_NAME); }
        ui.setMessage('ADMIN ACCESS GRANTED'); banner('ADMIN PANEL UNLOCKED', 3);
        break;
      case 'adminBad': store.set('adminCode', ''); ui.setMessage('WRONG CODE'); break;
      case 'adminState': S.adminInfo = m.rooms.find(r => r.code === S.room) || null; ui.refresh(); break;
    }
  },
  onClose(was) {
    if (was) { S.online = false; clearPlayers(); voice.dropAll(); banner('RECONNECTING...', 3); }
    if (S.started) setTimeout(() => { if (!S.online) startOffline(); }, 4000);
  },
  roomCode: () => S.room,
  onCall: (c) => voice.answer(c),
  async makeHello(peerId) {
    const code = store.get('adminCode', '');
    if (code && !adminUnlocked()) await unlockAdmin(code);
    return { t: 'hello', name: S.pendingAdminName ? ADMIN_NAME : S.name, color: S.color, mode: S.mode, room: S.room,
      adminSig: adminUnlocked() ? await signAdmin(peerId) : undefined };
  },
}, MAP, verifyAdmin);
const voice = new Voice(net, (peerId, stream) => {
  S.streams.set(peerId, stream);
  const pl = [...S.players.values()].find(p => p.info.peer === peerId);
  if (pl) attachVoice(pl.info.id);
});
voice.setMuted(store.get('muted', false));

// ---------- player actions (used by the computer + start screen) ----------
function setName(raw) {
  const n = cleanName(raw);
  if (!n) return 'INVALID NAME';
  if (n === ADMIN_NAME && !S.isAdmin) {
    S.pendingAdminName = true; ui.page = 'ADMIN';
    return 'RESERVED. ENTER ADMIN CODE';
  }
  S.name = n; store.set('name', n);
  net.send({ t: 'name', name: n });
  ui.refresh();
  return '';
}
function setMode(mode, send = true) {
  if (mode === S.mode) return;
  S.mode = mode;
  rebuildLocalHands();
  if (send) net.send({ t: 'mode', mode });
  banner(mode === 'monster' ? 'YOU ARE THE MONSTER' : 'YOU ARE A GORILLA', 3);
  sfx.play(mode === 'monster' ? 'screech' : 'chime', 0.7);
  ui.refresh();
}
const ui = new WorldUI(scene, MAP, {
  state: () => ({
    name: S.name, room: S.room, mode: S.mode, color: S.color, online: S.online, isAdmin: S.isAdmin, adminInfo: S.adminInfo,
    caught: S.caught, tags: S.tags,
    mic: voice.status + (voice.muted ? ' (MUTED)' : ''),
    players: [...S.players.values()].map(p => p.info),
  }),
  setName,
  setRoom: (code) => { S.room = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'LOBBY'; store.set('room', S.room); clearPlayers(); voice.dropAll(); S.online = false; net.join(); },
  setColor: (i) => { S.color = i; store.set('color', i); rebuildLocalHands(); net.send({ t: 'color', color: i }); },
  setMode,
  toggleMic: () => { voice.setMuted(!voice.muted); store.set('muted', voice.muted); },
  adminLogin: (code) => {
    if (!S.online) { ui.setMessage('CONNECT ONLINE FIRST'); return; }
    unlockAdmin(code).then(async ok => {
      if (!ok) { ui.setMessage('WRONG CODE'); return; }
      S.tryCode = code;
      net.send({ t: 'adminProof', sig: await signAdmin(net.myPeerId), name: S.pendingAdminName ? ADMIN_NAME : S.name });
    });
  },
  admin: (cmd, extra = {}) => { if (S.isAdmin) net.send({ t: 'admin', cmd, ...extra }); },
  sfx: (n) => sfx.play(n, 0.5),
});

function lockPointer() {
  try { const p = renderer.domElement.requestPointerLock?.(); p?.catch?.(() => {}); } catch { /* not allowed here */ }
}

// ---------- start ----------
async function start(vr) {
  const nameInput = document.getElementById('name');
  if (nameInput && nameInput.value && cleanName(nameInput.value) !== S.name) {
    const r = setName(nameInput.value);
    if (r) ui.setMessage(r);
  }
  if (vr) {
    try {
      const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
      await renderer.xr.setSession(session);
      P.init = false; rig.position.y = 0;
      session.addEventListener('end', () => { document.getElementById('overlay').style.display = 'flex'; camera.position.set(0, 1.0, 0); camera.rotation.set(0, 0, 0); });
    } catch (e) { alert('Could not start VR: ' + e.message); return; }
  } else {
    lockPointer();
  }
  document.getElementById('overlay').style.display = 'none';
  document.getElementById('hud').style.display = vr ? 'none' : 'block';
  listener.context.resume();
  sfx.startAmbience();
  if (!S.started) {
    S.started = true;
    await voice.start();
    net.connect();
    setTimeout(() => { if (!S.online) startOffline(); }, 6000);
    ui.refresh();
  }
}
window.HH = { start, S, rig, camera, AI, teleport, setMode }; // handy for debugging in the browser console

// overlay wiring
const nameEl = document.getElementById('name');
if (nameEl) nameEl.value = S.name;
document.getElementById('play').onclick = () => start(false);
const vrBtn = document.getElementById('vr');
if (navigator.xr) navigator.xr.isSessionSupported('immersive-vr').then(ok => {
  if (ok) { vrBtn.disabled = false; vrBtn.textContent = 'ENTER VR'; } else vrBtn.textContent = 'VR NOT AVAILABLE';
}).catch(() => {});
else vrBtn.textContent = location.protocol === 'http:' && location.hostname !== 'localhost' ? 'VR NEEDS HTTPS' : 'VR NOT AVAILABLE';
vrBtn.onclick = () => start(true);

// desktop input
addEventListener('keydown', e => {
  if (document.activeElement?.tagName === 'INPUT') return;
  if (e.code === 'Tab' && S.started) {
    e.preventDefault();
    const near = worldOf(camera.position, new THREE.Vector3()).distanceTo(new THREE.Vector3(MAP.computer.x, 1, MAP.computer.z)) < 3;
    typeMode = !typeMode && near;
    document.getElementById('typemode').style.display = typeMode ? 'block' : 'none';
    return;
  }
  if (typeMode && ui.typeFromKeyboard(e)) { e.preventDefault(); return; }
  keys[e.code] = true;
  if (e.code === 'KeyM' && S.started) { voice.setMuted(!voice.muted); store.set('muted', voice.muted); banner(voice.muted ? 'MIC MUTED' : 'MIC ON', 1.5); ui.refresh(); }
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('mousemove', e => {
  if (document.pointerLockElement !== renderer.domElement) return;
  rig.rotation.y -= e.movementX * 0.0025;
  camera.rotation.x = Math.max(-1.4, Math.min(1.4, camera.rotation.x - e.movementY * 0.0025));
});
const raycaster = new THREE.Raycaster();
renderer.domElement.addEventListener('mousedown', () => {
  if (!S.started || renderer.xr.isPresenting) return;
  if (document.pointerLockElement !== renderer.domElement) { lockPointer(); return; }
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  if (!ui.press.raycast(raycaster) && S.mode === 'monster') P.attackT = 0.3;
});

// ---------- main loop ----------
const clock = new THREE.Clock();
let t = 0, sendT = 0;
const _hw = new THREE.Vector3(), _hq = new THREE.Quaternion(), _gq = new THREE.Quaternion();
const r3 = v => Math.round(v * 1000) / 1000;
renderer.setAnimationLoop(() => {
  const dt = Math.min(0.05, clock.getDelta()); t += dt;
  const now = performance.now();
  if (S.started) {
    if (renderer.xr.isPresenting) { handleControllers(dt); stepVR(dt, now); }
    else stepDesktop(dt);
    if (rig.position.y < -15) respawn();

    for (let i = 0; i < 2; i++) {
      handMeshes[i].position.copy(P.hands[i].world);
      const g = renderer.xr.isPresenting ? gripFor(i === 0 ? 'left' : 'right') : null;
      if (g) handMeshes[i].quaternion.copy(g.getWorldQuaternion(_gq));
      else handMeshes[i].rotation.set(camera.rotation.x * 0.5, rig.rotation.y + camera.rotation.y, 0);
    }
    if (renderer.xr.isPresenting) ui.press.update(P.hands.map(h => h.world), now, (i) => haptic(i, 0.5, 40));

    monsterTagging(now);
    if (!S.online && localSim) runLocalSim(dt);
    updateRemote(dt);
    const nearest = updateAI(dt, t);
    heartbeat(dt, nearest);

    sendT -= dt;
    if (S.online && sendT <= 0) {
      sendT = 0.05;
      camera.getWorldPosition(_hw); camera.getWorldQuaternion(_hq);
      net.send({ t: 's', h: [r3(_hw.x), r3(_hw.y), r3(_hw.z), r3(_hq.x), r3(_hq.y), r3(_hq.z), r3(_hq.w)],
        l: P.hands[0].world.toArray().map(r3), r: P.hands[1].world.toArray().map(r3) });
    }
  }
  // effects
  if (scareT > 0) {
    scareT -= dt;
    const shake = (Math.random() - 0.5) * 0.04;
    scare.jaw.rotation.x = 0.9 + Math.random() * 0.4;
    const lunge = Math.max(0, scareT - 0.5) * 0.6; // face rushes in, then holds
    scare.update(_hp.set(shake, -0.12 + shake, -0.48 - lunge), _q.setFromEuler(_eu.set(0.1, Math.PI, shake)), _lp.set(-0.3, -0.1, -0.35), _rp.set(0.3, -0.1, -0.35));
    if (scareT <= 0) scare.group.visible = false;
  }
  if (flashT > 0) { flashT -= dt; redMat.opacity = Math.min(0.85, flashT * 0.6); } else redMat.opacity = 0;
  if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) { bannerMesh.visible = false; const hud = document.getElementById('announce'); if (hud) hud.style.opacity = 0; } }
  world.update(t);
  renderer.render(scene, camera);
});
