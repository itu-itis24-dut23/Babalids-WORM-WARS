// Yıkılabilir arazi. Sunucu ve istemci aynı tohumdan (seed) aynı haritayı üretir,
// sonra aynı "oyma" (carve) olaylarını uygular. Böylece ağdan harita göndermeye gerek kalmaz.
import { CELL, MAP_W, MAP_H, EMPTY, DIRT, ROCK, BURNT } from './constants.js';

function hash2(x, y, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smooth(t) { return t * t * (3 - 2 * t); }

function valueNoise(x, y, seed) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = smooth(x - ix), fy = smooth(y - iy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
}

function fbm(x, y, seed) {
  let sum = 0, amp = 0.5, freq = 1 / 95, norm = 0;
  for (let o = 0; o < 4; o++) {
    sum += valueNoise(x * freq, y * freq, seed + o * 1013) * amp;
    norm += amp; amp *= 0.5; freq *= 2;
  }
  return sum / norm;
}

export class Terrain {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.w = MAP_W;
    this.h = MAP_H;
    this.cells = new Uint8Array(MAP_W * MAP_H);
    this.onChange = null; // (x0, y0, x1, y1) hücre aralığı değişince çağrılır
    this.generate();
  }

  generate() {
    const { w, h, cells, seed } = this;
    const half = w >> 1;
    for (let y = 0; y < h; y++) {
      const depth = y / h;
      for (let x = 0; x < half; x++) {
        let v = fbm(x, y, seed) + (depth - 0.45) * 0.55;
        // ortada geniş bir boşluk, iki takım arasında çatışma alanı
        const mid = Math.abs(x - half) / half;
        if (mid < 0.12 && depth < 0.7) v -= (0.12 - mid) * 0.9;
        const t = v > 0.53 ? DIRT : EMPTY;
        cells[y * w + x] = t;
        cells[y * w + (w - 1 - x)] = t; // ayna: iki taraf da adil
      }
    }
    // kırılmaz çerçeve
    const B = 4;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x < B || y < B || x >= w - B || y >= h - B) cells[y * w + x] = ROCK;
      }
    }
  }

  cellAt(cx, cy) {
    if (cx < 0 || cy < 0 || cx >= this.w || cy >= this.h) return ROCK;
    return this.cells[cy * this.w + cx];
  }

  solid(x, y) {
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    if (cx < 0 || cy < 0 || cx >= this.w || cy >= this.h) return true;
    return this.cells[cy * this.w + cx] !== EMPTY;
  }

  // (x, y, r) piksel cinsinden daire şeklinde oyar.
  carve(x, y, r, burnEdge = true) {
    const ccx = x / CELL, ccy = y / CELL, cr = r / CELL;
    const burn = burnEdge ? cr + 2.5 : cr;
    const x0 = Math.max(0, Math.floor(ccx - burn)), x1 = Math.min(this.w - 1, Math.ceil(ccx + burn));
    const y0 = Math.max(0, Math.floor(ccy - burn)), y1 = Math.min(this.h - 1, Math.ceil(ccy + burn));
    const r2 = cr * cr, b2 = burn * burn;
    for (let cy = y0; cy <= y1; cy++) {
      const dy = cy + 0.5 - ccy;
      for (let cx = x0; cx <= x1; cx++) {
        const dx = cx + 0.5 - ccx;
        const d2 = dx * dx + dy * dy;
        const i = cy * this.w + cx;
        const c = this.cells[i];
        if (c === ROCK || c === EMPTY) continue;
        if (d2 <= r2) this.cells[i] = EMPTY;
        else if (d2 <= b2) this.cells[i] = BURNT;
      }
    }
    if (this.onChange) this.onChange(x0, y0, x1, y1);
  }
}
