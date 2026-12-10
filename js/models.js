// Procedural models: gorilla (players + bots) and the monster (AI + monster-mode players).
// Two hands, no legs. Everything is built from primitives + canvas textures.
import * as THREE from 'three';

export const COLORS = [0x3b2a1f, 0x5e3b26, 0x1f1f22, 0x6d6d70, 0x7a1717, 0x1b3f7a, 0x2a5f2a, 0x8a6a1c, 0x5d2a7a];
export const COLOR_NAMES = ['BROWN', 'RUST', 'BLACK', 'GREY', 'RED', 'BLUE', 'GREEN', 'GOLD', 'PURPLE'];
const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();

export function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const hex = c => '#' + c.toString(16).padStart(6, '0');

export function splatter(g, w, h, n, alphaMul = 1) {
  for (let i = 0; i < n; i++) {
    const x = Math.random() * w, y = Math.random() * h, r = 2 + Math.random() * Math.random() * w * 0.09;
    const dark = Math.random() < 0.5;
    g.fillStyle = dark ? `rgba(60,0,0,${0.85 * alphaMul})` : `rgba(130,5,5,${0.8 * alphaMul})`;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    for (let k = 0; k < 6; k++) { // spray
      const a = Math.random() * 6.28, d = r * (1.2 + Math.random() * 2.5);
      g.beginPath(); g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, r * 0.15 * Math.random() + 1, 0, 6.28); g.fill();
    }
    if (Math.random() < 0.6) { // drip
      g.fillRect(x - r * 0.15, y, r * 0.3, r * (2 + Math.random() * 5));
    }
  }
}

export function bloodTexture(base, amount = 30) {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = hex(base); g.fillRect(0, 0, w, h);
    for (let i = 0; i < 1800; i++) { // skin mottling
      const s = Math.random() * 0.25 - 0.12;
      g.fillStyle = `rgba(${s > 0 ? 255 : 0},${s > 0 ? 255 : 0},${s > 0 ? 240 : 0},${Math.abs(s)})`;
      g.fillRect(Math.random() * w, Math.random() * h, 3, 3);
    }
    g.strokeStyle = 'rgba(70,40,70,0.35)'; g.lineWidth = 1.5; // veins
    for (let i = 0; i < 14; i++) {
      g.beginPath(); let x = Math.random() * w, y = Math.random() * h; g.moveTo(x, y);
      for (let k = 0; k < 8; k++) { x += (Math.random() - 0.5) * 30; y += Math.random() * 20; g.lineTo(x, y); }
      g.stroke();
    }
    splatter(g, w, h, amount);
  });
}

function furTexture(base) {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = hex(base); g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      const l = Math.random() < 0.5 ? 255 : 0, a = Math.random() * 0.18;
      g.strokeStyle = `rgba(${l},${l},${l},${a})`; g.lineWidth = 1;
      const x = Math.random() * w, y = Math.random() * h;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 4, y + 4 + Math.random() * 6); g.stroke();
    }
  });
}

const furCache = new Map();
export function furMat(color) {
  if (!furCache.has(color)) furCache.set(color, new THREE.MeshStandardMaterial({ map: furTexture(color), roughness: 1, flatShading: true }));
  return furCache.get(color);
}

const hash3 = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
export function bumpySphere(r, detail = 2, amp = 0.1) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    _v.fromBufferAttribute(p, i);
    const k = 1 + (hash3(Math.round(_v.x * 1e4), Math.round(_v.y * 1e4), Math.round(_v.z * 1e4)) - 0.5) * amp;
    _v.multiplyScalar(k); p.setXYZ(i, _v.x, _v.y, _v.z);
  }
  g.computeVertexNormals();
  return g;
}

export class Limb {
  constructor(mat, r0, r1, parent) {
    const g = new THREE.CylinderGeometry(r1, r0, 1, 7);
    g.translate(0, 0.5, 0);
    this.mesh = new THREE.Mesh(g, mat);
    parent.add(this.mesh);
  }
  set(from, to) {
    _v.subVectors(to, from);
    const len = _v.length() || 1e-4;
    this.mesh.position.copy(from);
    this.mesh.quaternion.setFromUnitVectors(UP, _v.multiplyScalar(1 / len));
    this.mesh.scale.set(1, len, 1);
  }
}

export function makeNameTag(text) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false }));
  sp.scale.set(0.6, 0.15, 1);
  sp.setText = (t, color = '#ffffff') => {
    const g = c.getContext('2d'); g.clearRect(0, 0, 256, 64);
    g.font = 'bold 34px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(0, 8, 256, 48);
    g.fillStyle = color; g.fillText(t, 128, 33); tex.needsUpdate = true;
  };
  sp.setText(text);
  return sp;
}

// ---------------- GORILLA ----------------
export function makeGorilla(colorIdx = 0) {
  const group = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0x241a15, roughness: 0.85, flatShading: true });
  const skinL = new THREE.MeshStandardMaterial({ color: 0x3a2c24, roughness: 0.85, flatShading: true });
  const white = new THREE.MeshStandardMaterial({ color: 0xdedbd0, roughness: 0.4 });
  const black = new THREE.MeshBasicMaterial({ color: 0x050505 });
  let fur = furMat(COLORS[colorIdx] ?? COLORS[0]);

  const head = new THREE.Group(); group.add(head);
  const skull = new THREE.Mesh(bumpySphere(0.16, 2, 0.12), fur); skull.scale.set(1, 0.95, 1.05); head.add(skull);
  const crest = new THREE.Mesh(bumpySphere(0.09, 1, 0.15), fur); crest.position.set(0, 0.12, 0.03); crest.scale.set(0.8, 1, 1.3); head.add(crest);
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10), skin); face.position.set(0, -0.02, -0.085); face.scale.set(1, 0.95, 0.7); head.add(face);
  const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), skinL); muzzle.position.set(0, -0.075, -0.15); muzzle.scale.set(1.2, 0.8, 0.75); head.add(muzzle);
  const brow = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.045, 0.07), skin); brow.position.set(0, 0.04, -0.155); brow.rotation.x = 0.25; head.add(brow);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), white); eye.position.set(0.048 * s, 0.0, -0.17); head.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), black); pupil.position.set(0.048 * s, 0.0, -0.188); head.add(pupil);
    const nos = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 5), black); nos.position.set(0.022 * s, -0.06, -0.21); head.add(nos);
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), skin); ear.position.set(0.15 * s, 0.0, 0.0); ear.scale.set(0.5, 1, 1); head.add(ear);
  }

  const body = new THREE.Group(); group.add(body);
  const torso = new THREE.Mesh(bumpySphere(1, 2, 0.08), fur); torso.scale.set(0.27, 0.33, 0.22); body.add(torso);
  const chest = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 10), skinL); chest.scale.set(0.17, 0.2, 0.1); chest.position.set(0, 0.04, -0.14); body.add(chest);
  const shoulderMeshes = [-1, 1].map(s => { const m = new THREE.Mesh(bumpySphere(0.1, 1, 0.12), fur); m.position.set(0.22 * s, 0.14, 0); body.add(m); return m; });

  const arms = [new Limb(fur, 0.075, 0.06, group), new Limb(fur, 0.075, 0.06, group)];
  const hands = [0, 1].map(() => {
    const h = new THREE.Group();
    const palm = new THREE.Mesh(bumpySphere(0.07, 1, 0.12), fur); palm.scale.set(1, 0.8, 1.15); h.add(palm);
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Mesh(new THREE.SphereGeometry(0.024, 6, 5), skin);
      f.position.set((i - 1.5) * 0.028, -0.035, -0.06); h.add(f);
    }
    group.add(h); return h;
  });

  const tag = makeNameTag(''); group.add(tag);
  const shoulder = [new THREE.Vector3(), new THREE.Vector3()];

  return {
    kind: 'gorilla', group, head, body, hands, arms, tag,
    setColor(i) {
      fur = furMat(COLORS[i] ?? COLORS[0]);
      group.traverse(o => { if (o.isMesh && o.material.map && o.material !== skin) o.material = fur; });
    },
    // world-space pose: head position + quaternion, left/right hand positions
    update(hp, hq, lp, rp) {
      head.position.copy(hp); head.quaternion.copy(hq);
      _e.setFromQuaternion(hq, 'YXZ');
      body.rotation.set(0, _e.y, 0);
      _v2.set(0, -0.36, 0.07).applyAxisAngle(UP, _e.y);
      body.position.copy(hp).add(_v2);
      body.updateMatrixWorld();
      for (let i = 0; i < 2; i++) {
        shoulder[i].set(i === 0 ? -0.22 : 0.22, 0.14, 0).applyMatrix4(body.matrixWorld);
        const hpos = i === 0 ? lp : rp;
        hands[i].position.copy(hpos);
        hands[i].rotation.set(0, _e.y, 0);
        arms[i].set(shoulder[i], hpos);
      }
      tag.position.set(hp.x, hp.y + 0.32, hp.z);
    },
  };
}

// ---------------- MONSTER ----------------
let monsterMats = null;
function getMonsterMats() {
  if (monsterMats) return monsterMats;
  monsterMats = {
    skin: new THREE.MeshStandardMaterial({ map: bloodTexture(0x9a9a88, 26), roughness: 0.7, flatShading: true }),
    skinGore: new THREE.MeshStandardMaterial({ map: bloodTexture(0x7a5a52, 60), roughness: 0.5, flatShading: true }),
    socket: new THREE.MeshBasicMaterial({ color: 0x050000 }),
    eye: new THREE.MeshBasicMaterial({ color: 0xff1a00, fog: false }),
    teeth: new THREE.MeshStandardMaterial({ color: 0xd8cfa8, roughness: 0.5 }),
    gums: new THREE.MeshStandardMaterial({ color: 0x4a0606, roughness: 0.3 }),
    blood: new THREE.MeshStandardMaterial({ color: 0x5a0000, roughness: 0.15, metalness: 0.1 }),
    claw: new THREE.MeshStandardMaterial({ color: 0x1a1410, roughness: 0.4 }),
  };
  return monsterMats;
}

export function makeMonster(scale = 1) {
  const M = getMonsterMats();
  const group = new THREE.Group();
  const head = new THREE.Group(); group.add(head);
  const hs = new THREE.Group(); hs.scale.setScalar(scale); head.add(hs);

  const skull = new THREE.Mesh(bumpySphere(0.17, 2, 0.18), M.skin); skull.scale.set(0.85, 1.15, 1.1); skull.position.set(0, 0.04, 0.02); hs.add(skull);
  for (const s of [-1, 1]) {
    const sock = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), M.socket); sock.position.set(0.062 * s, 0.05, -0.15); hs.add(sock);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.019, 8, 6), M.eye); eye.position.set(0.062 * s, 0.05, -0.183); hs.add(eye);
  }
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), M.gums); mouth.position.set(0, -0.12, -0.11); mouth.scale.set(1, 1.2, 0.8); hs.add(mouth);
  const tooth = new THREE.ConeGeometry(0.011, 0.05, 5);
  for (let i = 0; i < 9; i++) { // upper teeth
    const a = (i / 8 - 0.5) * 2.2, t = new THREE.Mesh(tooth, M.teeth);
    t.position.set(Math.sin(a) * 0.075, -0.07, -0.13 - Math.cos(a) * 0.06); t.rotation.x = Math.PI; t.scale.y = 0.8 + Math.random() * 0.9; hs.add(t);
  }
  const jaw = new THREE.Group(); jaw.position.set(0, -0.08, -0.03); jaw.rotation.x = 0.55; hs.add(jaw);
  const jawM = new THREE.Mesh(bumpySphere(0.09, 1, 0.2), M.skinGore); jawM.scale.set(1, 0.45, 1.4); jawM.position.set(0, -0.1, -0.08); jaw.add(jawM);
  for (let i = 0; i < 8; i++) {
    const a = (i / 7 - 0.5) * 2.0, t = new THREE.Mesh(tooth, M.teeth);
    t.position.set(Math.sin(a) * 0.07, -0.06, -0.09 - Math.cos(a) * 0.07); t.scale.y = 0.8 + Math.random() * 0.8; jaw.add(t);
  }
  for (let i = 0; i < 4; i++) { // blood drips from jaw
    const d = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.003, 0.08 + Math.random() * 0.14, 4), M.blood);
    d.position.set((Math.random() - 0.5) * 0.12, -0.18 - Math.random() * 0.05, -0.14 - Math.random() * 0.05); jaw.add(d);
  }

  const body = new THREE.Group(); group.add(body);
  const bs = new THREE.Group(); bs.scale.setScalar(scale); body.add(bs);
  const torso = new THREE.Mesh(bumpySphere(1, 2, 0.12), M.skin); torso.scale.set(0.22, 0.42, 0.16); bs.add(torso);
  for (let i = 0; i < 5; i++) { // ribs
    const rib = new THREE.Mesh(new THREE.TorusGeometry(0.17 - i * 0.012, 0.011, 4, 14, Math.PI), M.skin);
    rib.position.set(0, 0.18 - i * 0.07, -0.02); rib.rotation.set(Math.PI / 2 + 0.25, 0, Math.PI); rib.scale.z = 0.9; bs.add(rib);
  }
  for (let i = 0; i < 6; i++) { // spine
    const v = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 5), M.skin); v.position.set(0, 0.3 - i * 0.11, 0.15); bs.add(v);
  }
  const wound = new THREE.Mesh(bumpySphere(0.09, 1, 0.4), M.gums); wound.position.set(0.06, -0.08, -0.13); wound.scale.set(1, 1.3, 0.4); bs.add(wound);
  // no legs: torso ends in a torn, dripping stump
  const stump = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.45, 8), M.skinGore); stump.rotation.x = Math.PI; stump.position.y = -0.55; bs.add(stump);
  for (let i = 0; i < 5; i++) {
    const g = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.004, 0.2 + Math.random() * 0.35, 4), M.blood);
    g.position.set((Math.random() - 0.5) * 0.18, -0.8 - Math.random() * 0.15, (Math.random() - 0.5) * 0.12); bs.add(g);
  }

  const upper = [new Limb(M.skin, 0.05 * scale, 0.04 * scale, group), new Limb(M.skin, 0.05 * scale, 0.04 * scale, group)];
  const lower = [new Limb(M.skin, 0.04 * scale, 0.028 * scale, group), new Limb(M.skinGore, 0.04 * scale, 0.028 * scale, group)];
  const neck = new Limb(M.skin, 0.05 * scale, 0.045 * scale, group);
  const hands = [0, 1].map(() => {
    const h = new THREE.Group(), hs2 = new THREE.Group(); hs2.scale.setScalar(scale); h.add(hs2);
    const palm = new THREE.Mesh(bumpySphere(0.055, 1, 0.2), M.skinGore); palm.scale.set(1, 0.6, 1.2); hs2.add(palm);
    for (let i = 0; i < 4; i++) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.15, 5), M.claw);
      c.position.set((i - 1.5) * 0.026, -0.02, -0.12); c.rotation.x = -Math.PI / 2 - 0.4; hs2.add(c);
    }
    group.add(h); return h;
  });
  const tag = makeNameTag(''); group.add(tag);
  const shoulder = [new THREE.Vector3(), new THREE.Vector3()], elbow = new THREE.Vector3(), neckBase = new THREE.Vector3();

  return {
    kind: 'monster', group, head, body, hands, tag, jaw,
    update(hp, hq, lp, rp) {
      head.position.copy(hp); head.quaternion.copy(hq);
      _e.setFromQuaternion(hq, 'YXZ');
      body.rotation.set(0.25, _e.y, 0, 'YXZ');
      _v2.set(0, -0.5 * scale, 0.14 * scale).applyAxisAngle(UP, _e.y);
      body.position.copy(hp).add(_v2);
      body.updateMatrixWorld();
      neckBase.set(0, 0.36, 0.02).applyMatrix4(body.matrixWorld);
      neck.set(neckBase, _v.set(0, -0.05 * scale, 0.05 * scale).applyQuaternion(hq).add(hp));
      for (let i = 0; i < 2; i++) {
        const s = i === 0 ? -1 : 1;
        shoulder[i].set(0.2 * s, 0.28, 0).applyMatrix4(body.matrixWorld);
        const hpos = i === 0 ? lp : rp;
        // elbow bends outward and up: insect-like
        elbow.addVectors(shoulder[i], hpos).multiplyScalar(0.5);
        _v.set(0.22 * s * scale, 0.18 * scale, 0.05).applyAxisAngle(UP, _e.y);
        elbow.add(_v);
        upper[i].set(shoulder[i], elbow);
        lower[i].set(elbow, hpos);
        hands[i].position.copy(hpos);
        _q.setFromAxisAngle(UP, _e.y);
        hands[i].quaternion.copy(_q);
      }
      tag.position.set(hp.x, hp.y + 0.45 * scale, hp.z);
    },
  };
}

// local first-person hands
export function makeLocalHand(kind, colorIdx) {
  const g = new THREE.Group();
  if (kind === 'monster') {
    const M = getMonsterMats();
    const palm = new THREE.Mesh(bumpySphere(0.055, 1, 0.2), M.skinGore); palm.scale.set(1, 0.6, 1.2); g.add(palm);
    for (let i = 0; i < 4; i++) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.15, 5), M.claw);
      c.position.set((i - 1.5) * 0.026, -0.02, -0.12); c.rotation.x = -Math.PI / 2 - 0.4; g.add(c);
    }
  } else {
    const palm = new THREE.Mesh(bumpySphere(0.07, 1, 0.12), furMat(COLORS[colorIdx] ?? COLORS[0])); palm.scale.set(1, 0.8, 1.15); g.add(palm);
    const skin = new THREE.MeshStandardMaterial({ color: 0x241a15, roughness: 0.85, flatShading: true });
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Mesh(new THREE.SphereGeometry(0.024, 6, 5), skin);
      f.position.set((i - 1.5) * 0.028, -0.035, -0.06); g.add(f);
    }
  }
  return g;
}
