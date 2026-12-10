// Shared world layout. Used by the game client (rendering + collision)
// and by the server (monster AI navigation). Deterministic: same map everywhere.

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const BOUNDS = 38;
export const SPAWN = { x: 0, y: 0, z: 4 };

export function buildMap() {
  const R = mulberry32(1337);
  const r = (a, b) => a + R() * (b - a);
  const boxes = []; // {min:[x,y,z], max:[x,y,z], kind, visible}
  const trees = []; // {x, z, r, h}
  const B = BOUNDS;
  const box = (min, max, kind, visible = true) => boxes.push({ min, max, kind, visible });

  // ground + invisible boundary walls
  box([-80, -2, -80], [80, 0, 80], 'ground', false);
  box([-B - 2, 0, -B - 2], [B + 2, 40, -B], 'wall', false);
  box([-B - 2, 0, B], [B + 2, 40, B + 2], 'wall', false);
  box([-B - 2, 0, -B], [-B, 40, B], 'wall', false);
  box([B, 0, -B], [B + 2, 40, B], 'wall', false);

  // cabin (door faces spawn, +z side)
  const cx = 0, cz = -9, w = 4, d = 3, h = 3.2, t = 0.25;
  box([cx - w, 0, cz - d], [cx + w, h, cz - d + t], 'cabin');            // back
  box([cx - w, 0, cz - d], [cx - w + t, h, cz + d], 'cabin');            // left
  box([cx + w - t, 0, cz - d], [cx + w, h, cz + d], 'cabin');            // right
  box([cx - w, 0, cz + d - t], [cx - 1.1, h, cz + d], 'cabin');          // front-left
  box([cx + 1.1, 0, cz + d - t], [cx + w, h, cz + d], 'cabin');          // front-right
  box([cx - 1.1, 2.3, cz + d - t], [cx + 1.1, h, cz + d], 'cabin');      // above door
  box([cx - w - 0.3, h, cz - d - 0.3], [cx + w + 0.3, h + 0.25, cz + d + 0.3], 'roof');

  // lookout tower
  const tx = -14, tz = 12;
  for (const [ox, oz] of [[-1.5, -1.5], [1.2, -1.5], [-1.5, 1.2], [1.2, 1.2]])
    box([tx + ox, 0, tz + oz], [tx + ox + 0.3, 9.2, tz + oz + 0.3], 'wood');
  for (const y of [3, 6, 9]) box([tx - 1.7, y, tz - 1.7], [tx + 1.7, y + 0.2, tz + 1.7], 'wood');

  // rocks
  for (let i = 0; i < 16; i++) {
    const x = r(-B + 4, B - 4), z = r(-B + 4, B - 4);
    if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 8 || Math.hypot(x - cx, z - cz) < 7) continue;
    const sx = r(0.8, 2.2), sz = r(0.8, 2.2), sy = r(0.5, 2.4);
    box([x - sx, 0, z - sz], [x + sx, sy, z + sz], 'rock');
  }

  // logs (low climbable beams)
  for (let i = 0; i < 8; i++) {
    const x = r(-B + 6, B - 6), z = r(-B + 6, B - 6);
    if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 7) continue;
    if (R() < 0.5) box([x - 3, 0, z - 0.35], [x + 3, 0.7, z + 0.35], 'wood');
    else box([x - 0.35, 0, z - 3], [x + 0.35, 0.7, z + 3], 'wood');
  }

  // trees (climbable trunks) — some with platforms
  let tries = 0;
  while (trees.length < 55 && tries++ < 2000) {
    const x = r(-B + 2, B - 2), z = r(-B + 2, B - 2);
    if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 7.5) continue;
    if (Math.abs(x - cx) < 6.5 && Math.abs(z - cz) < 5.5) continue;
    if (Math.abs(x - tx) < 3.5 && Math.abs(z - tz) < 3.5) continue;
    if (trees.some(q => Math.hypot(q.x - x, q.z - z) < 3.2)) continue;
    const tr = r(0.3, 0.55), th = r(9, 15);
    trees.push({ x, z, r: tr, h: th });
    box([x - tr, 0, z - tr], [x + tr, th, z + tr], 'tree', false);
    if (R() < 0.28) {
      const py = r(3.5, 6.5);
      box([x - 1.4, py, z - 1.4], [x + 1.4, py + 0.18, z + 1.4], 'wood');
    }
  }

  // AI navigation footprints
  const circles = trees.map(q => ({ x: q.x, z: q.z, r: q.r + 0.2 }));
  const rects = boxes
    .filter(b => b.kind !== 'ground' && b.kind !== 'wall' && b.kind !== 'tree' && b.min[1] < 1.4 && b.max[1] > 0.2)
    .map(b => ({ x0: b.min[0], z0: b.min[2], x1: b.max[0], z1: b.max[2] }));

  return {
    boxes, trees, circles, rects, bounds: B, spawn: SPAWN,
    cabin: { x: cx, z: cz, w, d, h },
    tower: { x: tx, z: tz },
    computer: { x: cx, y: 0, z: cz - d + 0.9 },      // inside cabin, back wall, faces +z
    adminBoard: { x: cx + 2.7, y: 0, z: cz - d + 0.6 },
    scoreboard: { x: cx - 2.7, y: 1.7, z: cz - d + 0.3 },
    modeButtons: { regular: { x: -1.8, z: 1.2 }, monster: { x: 1.8, z: 1.2 } },
  };
}
