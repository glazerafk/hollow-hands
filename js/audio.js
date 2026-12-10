// Synthesized sound effects (no audio files needed).
import * as THREE from 'three';

export class Sfx {
  constructor(listener) {
    this.listener = listener;
    this.ctx = listener.context;
    const sr = this.ctx.sampleRate;
    const make = (dur, fn) => {
      const n = Math.floor(dur * sr), b = this.ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
      fn(d, sr, n); return b;
    };
    const lp = (d, k) => { let y = 0; for (let i = 0; i < d.length; i++) { y += (d[i] - y) * k; d[i] = y; } };
    const norm = (d, peak = 0.9) => { let m = 0; for (const v of d) m = Math.max(m, Math.abs(v)); if (m) for (let i = 0; i < d.length; i++) d[i] *= peak / m; };

    this.buf = {
      growl: make(1.8, (d, sr, n) => {
        let ph = 0;
        for (let i = 0; i < n; i++) {
          const t = i / sr, f = 55 + 25 * Math.sin(t * 3.1) + Math.random() * 8;
          ph += f / sr;
          const saw = (ph % 1) * 2 - 1, env = Math.min(1, t * 4) * Math.min(1, (1.8 - t) * 2);
          d[i] = (saw * 0.6 + (Math.random() * 2 - 1) * 0.7) * env * (0.55 + 0.45 * Math.sin(t * 2 * Math.PI * 14));
        }
        lp(d, 0.08); norm(d);
      }),
      screech: make(1.0, (d, sr, n) => {
        let p1 = 0, p2 = 0;
        for (let i = 0; i < n; i++) {
          const t = i / sr, f = 950 - 500 * t + Math.sin(t * 60) * 40;
          p1 += f / sr; p2 += (f * 1.47) / sr;
          const env = Math.min(1, t * 30) * Math.pow(1 - t, 1.5);
          d[i] = (((p1 % 1) * 2 - 1) * 0.5 + ((p2 % 1) * 2 - 1) * 0.3 + (Math.random() * 2 - 1) * 0.5) * env;
        }
        lp(d, 0.35); norm(d);
      }),
      thump: make(0.12, (d, sr, n) => {
        for (let i = 0; i < n; i++) { const t = i / sr; d[i] = (Math.sin(2 * Math.PI * 110 * t * (1 - t * 2)) * 0.8 + (Math.random() * 2 - 1) * 0.4 * Math.exp(-t * 80)) * Math.exp(-t * 30); }
        norm(d, 0.8);
      }),
      heart: make(0.5, (d, sr, n) => {
        for (let i = 0; i < n; i++) {
          const t = i / sr, b = (t0) => t > t0 ? Math.sin(2 * Math.PI * 55 * (t - t0)) * Math.exp(-(t - t0) * 22) : 0;
          d[i] = b(0) + 0.7 * b(0.22);
        }
        norm(d, 0.9);
      }),
      wind: make(6, (d, sr, n) => {
        for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
        lp(d, 0.02);
        for (let i = 0; i < n; i++) { const t = i / sr; d[i] *= 0.6 + 0.4 * Math.sin(t * Math.PI / 3) ** 2; }
        const fade = sr * 0.5; // loop crossfade-ish
        for (let i = 0; i < fade; i++) { d[i] *= i / fade; d[n - 1 - i] *= i / fade; }
        norm(d, 0.5);
      }),
      sting: make(1.4, (d, sr, n) => {
        let ph = 0;
        for (let i = 0; i < n; i++) {
          const t = i / sr; ph += (1400 - 900 * t) / sr;
          d[i] = (Math.sin(2 * Math.PI * 40 * t) * Math.exp(-t * 3) * 1.2 + ((ph % 1) * 2 - 1) * 0.4 * Math.exp(-t * 2) + (Math.random() * 2 - 1) * 0.6 * Math.exp(-t * 4));
        }
        norm(d, 1);
      }),
      click: make(0.05, (d, sr, n) => { for (let i = 0; i < n; i++) { const t = i / sr; d[i] = Math.sin(2 * Math.PI * 1800 * t) * Math.exp(-t * 120); } }),
      chime: make(0.9, (d, sr, n) => { for (let i = 0; i < n; i++) { const t = i / sr; d[i] = (Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 660 * t) * 0.6) * Math.exp(-t * 4) * 0.5; } }),
      chomp: make(0.6, (d, sr, n) => { for (let i = 0; i < n; i++) { const t = i / sr; d[i] = (Math.random() * 2 - 1) * Math.exp(-((t % 0.2) * 25)) * (1 - t); } lp(d, 0.2); norm(d); }),
    };
  }

  play(name, vol = 1, rate = 1) {
    if (this.ctx.state !== 'running') return;
    const s = this.ctx.createBufferSource(), g = this.ctx.createGain();
    s.buffer = this.buf[name]; s.playbackRate.value = rate; g.gain.value = vol;
    s.connect(g).connect(this.listener.getInput()); s.start();
  }

  playAt(name, obj, vol = 1, rate = 1, ref = 2.5) {
    if (this.ctx.state !== 'running') return;
    const a = new THREE.PositionalAudio(this.listener);
    a.setBuffer(this.buf[name]); a.setRefDistance(ref); a.setRolloffFactor(1.6); a.setVolume(vol); a.setPlaybackRate(rate);
    a.onEnded = () => { a.isPlaying = false; obj.remove(a); a.disconnect(); };
    obj.add(a); a.play();
  }

  startAmbience() {
    if (this.wind) return;
    this.wind = new THREE.Audio(this.listener);
    this.wind.setBuffer(this.buf.wind); this.wind.setLoop(true); this.wind.setVolume(0.25); this.wind.play();
  }
}
