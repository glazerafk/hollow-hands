// In-world UI: pressable buttons, the name/room computer, admin board, scoreboard, mode buttons.
import * as THREE from 'three';
import { COLORS, COLOR_NAMES } from './models.js';

function labelTex(text, bg, fg, w = 128, h = 128, font = 46) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(0,0,0,0.6)'; g.lineWidth = 6; g.strokeRect(0, 0, w, h);
  g.fillStyle = fg; g.font = `bold ${font}px monospace`; g.textAlign = 'center'; g.textBaseline = 'middle';
  const lines = String(text).split('\n');
  lines.forEach((l, i) => g.fillText(l, w / 2, h / 2 + (i - (lines.length - 1) / 2) * font * 1.05));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

class Screen {
  constructor(w, h, pw, ph) {
    this.c = document.createElement('canvas'); this.c.width = w; this.c.height = h;
    this.tex = new THREE.CanvasTexture(this.c); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), new THREE.MeshBasicMaterial({ map: this.tex, fog: false }));
  }
  draw(lines, color = '#7dff7d', bg = '#031006', size = 26) {
    const g = this.c.getContext('2d'), { width: w, height: h } = this.c;
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.font = `bold ${size}px monospace`; g.textBaseline = 'top';
    lines.forEach((l, i) => {
      if (Array.isArray(l)) { g.fillStyle = l[1]; g.fillText(l[0], 14, 12 + i * size * 1.25); }
      else { g.fillStyle = color; g.fillText(l, 14, 12 + i * size * 1.25); }
    });
    for (let y = 0; y < h; y += 4) { g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(0, y, w, 1); }
    this.tex.needsUpdate = true;
  }
}

export class Pressables {
  constructor() { this.list = []; }
  add(mesh, onPress) {
    mesh.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(mesh).expandByScalar(0.01);
    const p = { mesh, box, onPress, inside: [false, false], enabled: true, last: 0 };
    this.list.push(p); return p;
  }
  // VR: poke with hand spheres
  update(handPositions, now, onPressed) {
    for (const p of this.list) {
      if (!p.enabled || !p.mesh.visible) continue;
      for (let i = 0; i < handPositions.length; i++) {
        const inside = p.box.distanceToPoint(handPositions[i]) < 0.03;
        if (inside && !p.inside[i] && now - p.last > 250) { p.last = now; p.onPress(); onPressed?.(i, p); this.flash(p); }
        p.inside[i] = inside;
      }
    }
  }
  // desktop: raycast
  raycast(raycaster) {
    const meshes = this.list.filter(p => p.enabled && p.mesh.visible).map(p => p.mesh);
    const hit = raycaster.intersectObjects(meshes, false)[0];
    if (!hit || hit.distance > 4) return false;
    const p = this.list.find(q => q.mesh === hit.object);
    p.onPress(); this.flash(p); return true;
  }
  flash(p) {
    const m = p.mesh; const y = m.position.y;
    m.position.y = y - 0.012; setTimeout(() => (m.position.y = y), 120);
  }
}

export class WorldUI {
  constructor(scene, MAP, api) {
    this.api = api;
    this.press = new Pressables();
    this.page = 'NAME';
    this.buffer = '';
    this.msg = '';
    this.adminSel = 0;

    // ---------- computer ----------
    const C = MAP.computer;
    const comp = new THREE.Group(); comp.position.set(C.x, 0, C.z); scene.add(comp);
    const deskMat = new THREE.MeshStandardMaterial({ color: 0x2a1d13, roughness: 0.9 });
    const desk = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.72, 0.6), deskMat); desk.position.set(0, 0.36, -0.1); comp.add(desk);
    const mon = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.62, 0.12), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.6 }));
    mon.position.set(0, 1.12, -0.3); comp.add(mon);
    this.screen = new Screen(640, 400, 0.86, 0.54); this.screen.mesh.position.set(0, 1.12, -0.236); comp.add(this.screen.mesh);
    const glow = new THREE.PointLight(0x40ff60, 0.8, 3); glow.position.set(0, 1.1, 0.2); comp.add(glow);

    const kb = new THREE.Group(); kb.position.set(0, 0.76, 0.02); kb.rotation.x = -0.35; comp.add(kb);
    const rows = [
      ['NAME', 'ROOM', 'COLOR', 'MODE', 'MIC', 'ADMIN'],
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
      ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
      ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
      ['Z', 'X', 'C', 'V', 'B', 'N', 'M', 'DEL', 'ENTER'],
    ];
    scene.updateMatrixWorld(true);
    const keyGeo = new THREE.BoxGeometry(1, 0.03, 1);
    rows.forEach((row, ri) => {
      const wide = ri === 0;
      row.forEach((k, ki) => {
        const big = wide || k === 'DEL' || k === 'ENTER';
        const kw = wide ? 0.2 : big ? 0.12 : 0.085;
        const total = row.reduce((s, kk) => s + (wide ? 0.2 : (kk === 'DEL' || kk === 'ENTER') ? 0.12 : 0.085) + 0.012, 0);
        let x = -total / 2;
        for (let j = 0; j < ki; j++) x += (wide ? 0.2 : (row[j] === 'DEL' || row[j] === 'ENTER') ? 0.12 : 0.085) + 0.012;
        x += kw / 2;
        const color = wide ? '#5a1010' : k === 'ENTER' ? '#1c5a1c' : k === 'DEL' ? '#5a3a10' : '#d8d2c0';
        const fg = wide || k === 'ENTER' || k === 'DEL' ? '#ffffff' : '#111111';
        const mat = new THREE.MeshStandardMaterial({ map: labelTex(k, color, fg, wide || big ? 256 : 128, 128, wide || big ? 52 : 64), roughness: 0.6 });
        const mesh = new THREE.Mesh(keyGeo, [mat, mat, mat, mat, mat, mat]);
        mesh.scale.set(kw, 1, 0.075);
        mesh.position.set(x, 0, -0.2 + ri * 0.09);
        kb.add(mesh); mesh.updateMatrixWorld(true);
        this.press.add(mesh, () => this.key(k));
      });
    });

    // ---------- admin board (only visible to admins) ----------
    const A = MAP.adminBoard;
    this.admin = new THREE.Group(); this.admin.position.set(A.x, 0, A.z); this.admin.visible = false; scene.add(this.admin);
    const post = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.9, 0.08), new THREE.MeshStandardMaterial({ color: 0x140808 }));
    post.position.set(0, 1.1, -0.05); this.admin.add(post);
    this.adminScreen = new Screen(512, 300, 1.1, 0.64); this.adminScreen.mesh.position.set(0, 1.7, 0.0); this.admin.add(this.adminScreen.mesh);
    const abtn = [
      ['SPAWN\nMONSTER', () => api.admin('spawnMonster')], ['CLEAR\nMONSTERS', () => api.admin('clearMonsters')], ['FREEZE\nTOGGLE', () => api.admin('freeze')],
      ['SPEED\n-', () => api.admin('speed', { value: -0.25 })], ['SPEED\n+', () => api.admin('speed', { value: 0.25 })], ['SPAWN\nGORILLA', () => api.admin('spawnBot')],
      ['NEXT\nPLAYER', () => { this.adminSel++; this.refresh(); }], ['KICK', () => this.adminTarget('kick')], ['SEND TO\nSPAWN', () => this.adminTarget('toSpawn')],
      ['MAKE\nMONSTER', () => this.adminTarget('setMode', 'monster')], ['MAKE\nGORILLA', () => this.adminTarget('setMode', 'regular')], ['BRING\nALL', () => api.admin('bringAll')],
    ];
    const btnGeo = new THREE.BoxGeometry(0.33, 0.16, 0.05);
    abtn.forEach(([label, fn], i) => {
      const mat = new THREE.MeshStandardMaterial({ map: labelTex(label, '#3a0000', '#ff5050', 256, 128, 38) });
      const b = new THREE.Mesh(btnGeo, mat);
      b.position.set(-0.36 + (i % 3) * 0.36, 1.26 - Math.floor(i / 3) * 0.19, 0.01);
      this.admin.add(b); b.updateMatrixWorld(true);
      this.press.add(b, fn);
    });

    // ---------- scoreboard ----------
    const S = MAP.scoreboard;
    this.board = new Screen(512, 400, 1.3, 1.0);
    this.board.mesh.position.set(S.x, S.y, S.z); scene.add(this.board.mesh);

    // ---------- mode buttons ----------
    const mkMode = (pos, label, color, mode) => {
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.38, 0.8, 10), new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.9 }));
      ped.position.set(pos.x, 0.4, pos.z); scene.add(ped);
      const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.08, 16), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.5 }));
      btn.position.set(pos.x, 0.84, pos.z); scene.add(btn);
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.5), new THREE.MeshBasicMaterial({ map: labelTex(label, '#0a0a0a', hexStr(color), 512, 180, 62), fog: false }));
      sign.position.set(pos.x, 1.8, pos.z); scene.add(sign);
      btn.updateMatrixWorld(true);
      this.press.add(btn, () => api.setMode(mode));
      return sign;
    };
    this.signReg = mkMode(MAP.modeButtons.regular, 'REGULAR', 0x30c040, 'regular');
    this.signMon = mkMode(MAP.modeButtons.monster, 'BE THE\nMONSTER', 0xd01010, 'monster');

    this.refresh();
  }

  key(k) {
    this.api.sfx('click');
    if (['NAME', 'ROOM', 'COLOR', 'MODE', 'MIC', 'ADMIN'].includes(k)) { this.page = k; this.buffer = ''; this.msg = ''; return this.refresh(); }
    if (k === 'DEL') { this.buffer = this.buffer.slice(0, -1); return this.refresh(); }
    const st = this.api.state();
    if (k === 'ENTER') {
      if (this.page === 'NAME') {
        if (this.buffer) { const r = this.api.setName(this.buffer); this.msg = r || 'NAME SET!'; this.buffer = ''; }
      } else if (this.page === 'ROOM') { this.api.setRoom(this.buffer || 'LOBBY'); this.msg = 'JOINING ' + (this.buffer || 'LOBBY'); this.buffer = ''; }
      else if (this.page === 'MIC') { this.api.toggleMic(); }
      else if (this.page === 'ADMIN') { if (this.buffer) { this.api.adminLogin(this.buffer); this.msg = 'CHECKING...'; this.buffer = ''; } }
      return this.refresh();
    }
    if (this.page === 'COLOR' && /[1-9]/.test(k)) { this.api.setColor(+k - 1); return this.refresh(); }
    if (this.page === 'MODE') { if (k === '1') this.api.setMode('regular'); if (k === '2') this.api.setMode('monster'); return this.refresh(); }
    const max = this.page === 'ROOM' ? 10 : 12;
    if (/^[A-Z0-9]$/.test(k) && this.buffer.length < max && ['NAME', 'ROOM', 'ADMIN'].includes(this.page)) this.buffer += k;
    this.refresh();
    return st;
  }

  typeFromKeyboard(e) { // desktop: physical keyboard types into the computer
    const k = e.key.toUpperCase();
    if (k === 'BACKSPACE') this.key('DEL'); else if (k === 'ENTER') this.key('ENTER'); else if (/^[A-Z0-9]$/.test(k)) this.key(k); else return false;
    return true;
  }

  adminTarget(cmd, value) {
    const st = this.api.state();
    const list = st.players;
    if (!list.length) return;
    const t = list[this.adminSel % list.length];
    this.api.admin(cmd, { target: t.id, value });
  }

  setMessage(m) { this.msg = m; this.refresh(); }

  refresh() {
    const st = this.api.state();
    const lines = [
      ['HOLLOW HANDS TERMINAL', '#ff4040'],
      `NAME: ${st.name}   ROOM: ${st.room}`,
      `MODE: ${st.mode === 'monster' ? 'MONSTER' : 'REGULAR'}  COLOR: ${COLOR_NAMES[st.color]}`,
      `MIC: ${st.mic}  ${st.online ? 'ONLINE ' + (st.players.length + 1) + ' IN ROOM' : 'OFFLINE (SOLO)'}`,
      ['---------- ' + this.page + ' ----------', '#ffcc40'],
    ];
    const help = {
      NAME: ['TYPE A NEW NAME, PRESS ENTER'],
      ROOM: ['TYPE A ROOM CODE, PRESS ENTER', 'EMPTY + ENTER = LOBBY'],
      COLOR: ['PRESS 1-9 TO PICK A FUR COLOR', COLOR_NAMES.map((n, i) => i + 1 + ':' + n).slice(0, 5).join(' '), COLOR_NAMES.map((n, i) => i + 1 + ':' + n).slice(5).join(' ')],
      MODE: ['1 = REGULAR (RUN FROM MONSTERS)', '2 = BE THE MONSTER (HUNT GORILLAS)'],
      MIC: ['PRESS ENTER TO MUTE / UNMUTE'],
      ADMIN: st.isAdmin ? [['ADMIN ACCESS GRANTED', '#40ff40'], 'ADMIN BOARD IS TO YOUR RIGHT'] : ['TYPE THE ADMIN CODE, PRESS ENTER'],
    }[this.page];
    lines.push(...help);
    if (['NAME', 'ROOM', 'ADMIN'].includes(this.page)) lines.push(['> ' + (this.page === 'ADMIN' ? '*'.repeat(this.buffer.length) : this.buffer) + '_', '#ffffff']);
    if (this.msg) lines.push([this.msg, '#ff8080']);
    this.screen.draw(lines);

    this.admin.visible = st.isAdmin;
    if (st.isAdmin) {
      const sel = st.players.length ? st.players[this.adminSel % st.players.length] : null;
      const a = st.adminInfo || {};
      this.adminScreen.draw([
        ['ADMIN PANEL - ' + st.name, '#ff4040'],
        `ROOM ${st.room}  MONSTERS ${a.monsters ?? '?'}`,
        `SPEED x${a.speedMul ?? 1}  ${a.frozen ? 'FROZEN' : 'ACTIVE'}`,
        `PLAYERS: ${st.players.length + 1}`,
        ['TARGET: ' + (sel ? sel.name + ' (' + sel.mode + ')' : 'NONE'), '#ffff60'],
      ], '#ff9090', '#120202', 28);
    }

    const rowsB = [['   ' + st.room + ' - PLAYERS', '#ff4040'], ['NAME         MODE    CAUGHT TAGS', '#888']];
    const all = [{ name: st.name, mode: st.mode, caught: st.caught, tags: st.tags, me: true }, ...st.players];
    for (const p of all.slice(0, 10)) {
      const row = (p.name.padEnd(12) + ' ' + (p.mode === 'monster' ? 'MONSTER' : 'GORILLA').padEnd(8) + String(p.caught ?? 0).padStart(4) + String(p.tags ?? 0).padStart(6));
      rowsB.push([row, p.me ? '#ffff60' : p.mode === 'monster' ? '#ff5050' : '#d0d0d0']);
    }
    this.board.draw(rowsB, '#ddd', '#0a0505', 24);
  }
}

function hexStr(c) { return '#' + c.toString(16).padStart(6, '0'); }
export { COLORS };
