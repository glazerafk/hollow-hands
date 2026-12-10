// Builds the visible world from the shared map: dark haunted forest, cabin, tower, blood.
import * as THREE from 'three';
import { canvasTex, splatter, bumpySphere, bloodTexture } from './models.js';

export function buildWorld(scene, MAP) {
  scene.background = new THREE.Color(0x07090c);
  scene.fog = new THREE.FogExp2(0x090c10, 0.05);

  scene.add(new THREE.HemisphereLight(0x5a6a7a, 0x1a120c, 1.15));
  const moon = new THREE.DirectionalLight(0x8fa3c8, 0.7); moon.position.set(-20, 30, 10); scene.add(moon);

  const flicker = [];
  const addLamp = (x, y, z, color, intensity, dist) => {
    const l = new THREE.PointLight(color, intensity, dist, 1.6); l.position.set(x, y, z); scene.add(l);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color, fog: false }));
    bulb.position.copy(l.position); scene.add(bulb);
    flicker.push({ l, base: intensity, bulb });
  };
  addLamp(MAP.cabin.x, MAP.cabin.h - 0.4, MAP.cabin.z, 0xffa860, 6, 12);
  addLamp(MAP.spawn.x, 2.6, MAP.spawn.z - 1.5, 0xff3020, 4, 14);

  // ground
  const groundTex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#1b1712'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 6000; i++) {
      const c = Math.random(); g.fillStyle = c < 0.5 ? `rgba(40,52,28,${Math.random() * 0.6})` : c < 0.8 ? `rgba(60,45,30,${Math.random() * 0.5})` : `rgba(0,0,0,${Math.random() * 0.5})`;
      g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 4, 2 + Math.random() * 4);
    }
  });
  groundTex.wrapS = groundTex.wrapT = THREE.RepeatWrapping; groundTex.repeat.set(24, 24);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; scene.add(ground);

  // materials
  const wood = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#3b2a1c'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 32) { g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(0, y, w, 2); }
    for (let i = 0; i < 300; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '90,65,40' : '20,12,6'},0.3)`; g.fillRect(Math.random() * w, Math.random() * h, 20 + Math.random() * 60, 1); }
  });
  wood.wrapS = wood.wrapT = THREE.RepeatWrapping;
  const cabinTex = canvasTex(512, 256, (g, w, h) => {
    g.fillStyle = '#2e2117'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 28) { g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(0, y, w, 3); }
    for (let i = 0; i < 400; i++) { g.fillStyle = 'rgba(80,55,35,0.25)'; g.fillRect(Math.random() * w, Math.random() * h, 30 + Math.random() * 80, 1); }
    // bloody handprints + claw marks
    g.fillStyle = 'rgba(110,0,0,0.85)';
    for (let i = 0; i < 6; i++) {
      const x = Math.random() * w, y = 60 + Math.random() * 150;
      g.beginPath(); g.ellipse(x, y, 10, 13, 0, 0, 6.28); g.fill();
      for (let f = 0; f < 4; f++) g.fillRect(x - 10 + f * 6, y - 30, 4, 18);
      g.fillRect(x - 1, y + 10, 3, 20 + Math.random() * 40);
    }
    g.strokeStyle = 'rgba(15,8,4,0.9)'; g.lineWidth = 3;
    for (let k = 0; k < 3; k++) { const x = Math.random() * w, y = Math.random() * 120; for (let s = 0; s < 4; s++) { g.beginPath(); g.moveTo(x + s * 9, y); g.lineTo(x + s * 9 + 25, y + 70); g.stroke(); } }
    splatter(g, w, h, 8, 0.8);
  });
  cabinTex.wrapS = cabinTex.wrapT = THREE.RepeatWrapping;
  const mats = {
    wood: new THREE.MeshStandardMaterial({ map: wood, roughness: 0.95 }),
    cabin: new THREE.MeshStandardMaterial({ map: cabinTex, roughness: 0.95 }),
    roof: new THREE.MeshStandardMaterial({ color: 0x1d1510, roughness: 1 }),
    rock: new THREE.MeshStandardMaterial({ color: 0x45464a, roughness: 1, flatShading: true }),
  };

  for (const b of MAP.boxes) {
    if (!b.visible) continue;
    const sx = b.max[0] - b.min[0], sy = b.max[1] - b.min[1], sz = b.max[2] - b.min[2];
    let geo;
    if (b.kind === 'rock') {
      geo = bumpySphere(0.5, 1, 0.35); geo.scale(sx * 1.05, sy * 2, sz * 1.05); geo.translate(0, -sy * 0.45, 0);
    } else {
      geo = new THREE.BoxGeometry(sx, sy, sz);
      const uv = geo.attributes.uv; // scale UVs to world size so textures don't stretch
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(sx, sz) / 2, uv.getY(i) * Math.max(sy, 0.5) / 2);
    }
    const m = new THREE.Mesh(geo, mats[b.kind] || mats.wood);
    m.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    scene.add(m);
  }

  // trees (instanced)
  const N = MAP.trees.length;
  const barkTex = canvasTex(64, 256, (g, w, h) => {
    g.fillStyle = '#221a13'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 120; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.6})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 10 + Math.random() * 40); }
  });
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.85, 1, 1, 8), new THREE.MeshStandardMaterial({ map: barkTex, roughness: 1 }), N);
  const cones = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 7), new THREE.MeshStandardMaterial({ color: 0x0f1d14, roughness: 1, flatShading: true }), N * 3);
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  MAP.trees.forEach((t, i) => {
    trunks.setMatrixAt(i, mtx.compose(p.set(t.x, t.h / 2, t.z), q.identity(), s.set(t.r, t.h, t.r)));
    for (let k = 0; k < 3; k++) {
      const y = t.h * (0.45 + k * 0.2), rr = (3 - k) * 0.9 + 0.6;
      cones.setMatrixAt(i * 3 + k, mtx.compose(p.set(t.x, y + 1.5, t.z), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), i + k), s.set(rr, 3.2, rr)));
    }
  });
  scene.add(trunks, cones);

  // permanent gore around the map
  const goreMat = new THREE.MeshStandardMaterial({ map: bloodTexture(0x5a1010, 40), roughness: 0.3 });
  for (let i = 0; i < 6; i++) {
    const a = i * 1.7 + 0.5, r = 10 + i * 4;
    const pile = new THREE.Mesh(bumpySphere(0.35, 1, 0.6), goreMat);
    pile.position.set(Math.cos(a) * r, 0.1, Math.sin(a) * r); pile.scale.set(1.3, 0.5, 1); scene.add(pile);
  }

  // big "RUN" written in blood on the cabin front
  const runTex = canvasTex(512, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.fillStyle = 'rgba(120,0,0,0.92)'; g.font = 'bold 170px serif'; g.textAlign = 'center'; g.fillText('RUN', w / 2, 180);
    for (let i = 0; i < 25; i++) g.fillRect(80 + Math.random() * 350, 120 + Math.random() * 60, 4, 20 + Math.random() * 70);
  });
  const run = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.1), new THREE.MeshBasicMaterial({ map: runTex, transparent: true }));
  run.position.set(MAP.cabin.x + 2.6, 2.0, MAP.cabin.z + MAP.cabin.d + 0.01); scene.add(run);

  // blood decals (dynamic, when someone gets caught)
  const decalTex = canvasTex(256, 256, (g, w, h) => { g.clearRect(0, 0, w, h); splatter(g, w, h, 1, 1); g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(100,0,0,0.9)'; g.beginPath(); g.arc(128, 128, 60, 0, 6.28); g.fill(); splatter(g, w, h, 18, 0.9); });
  const decalMat = new THREE.MeshStandardMaterial({ map: decalTex, transparent: true, depthWrite: false, roughness: 0.2, polygonOffset: true, polygonOffsetFactor: -2 });
  const decals = [];
  const addBlood = (x, z, size = 1.6) => {
    const d = new THREE.Mesh(new THREE.PlaneGeometry(size, size), decalMat);
    d.rotation.set(-Math.PI / 2, 0, Math.random() * 6.28); d.position.set(x, 0.012 + decals.length * 0.0004, z);
    scene.add(d); decals.push(d);
    if (decals.length > 40) scene.remove(decals.shift());
  };
  for (let i = 0; i < 10; i++) addBlood((Math.random() - 0.5) * 60, (Math.random() - 0.5) * 60, 1 + Math.random() * 2);
  addBlood(MAP.cabin.x - 1, MAP.cabin.z + MAP.cabin.d + 1.2, 2.2);

  // collision list for the player
  const colliders = MAP.boxes.map(b => ({ min: b.min, max: b.max }));

  return {
    colliders, addBlood,
    update(t) {
      for (const f of flicker) {
        const k = Math.random() < 0.03 ? 0.1 : 0.85 + Math.sin(t * 13 + f.base) * 0.1 + Math.random() * 0.1;
        f.l.intensity = f.base * k;
      }
    },
  };
}
