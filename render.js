// Çizim: arazi, arka plan, oyuncular, mermiler, parçacıklar.
// Arazi tek bir küçük tuvale (1 piksel = 1 hücre) çizilir ve büyütülerek gösterilir: hafif ve hızlı.
import * as C from '/shared/constants.js';
import { WEAPONS } from '/shared/weapons.js';

function hash(x, y) {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.tc = document.createElement('canvas');
    this.tc.width = C.MAP_W; this.tc.height = C.MAP_H;
    this.tctx = this.tc.getContext('2d');
    this.img = this.tctx.createImageData(C.MAP_W, C.MAP_H);
    this.particles = [];
    this.worms = new Map(); // oyuncu id -> gövde halkaları (sadece görsel)
    this.cam = { x: C.WORLD_W / 2, y: C.WORLD_H / 2 };
    this.scale = 1;
    this.buildBackground();
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.round(innerWidth * dpr);
    this.canvas.height = Math.round(innerHeight * dpr);
    // her ekranda yaklaşık aynı görüş alanı: ~1150 x 650 dünya pikseli
    this.scale = Math.min(this.canvas.width / 1150, this.canvas.height / 650);
  }

  // ---------- arazi ----------
  setTerrain(t) {
    this.terrain = t;
    t.onChange = (x0, y0, x1, y1) => this.paint(x0 - 1, y0 - 1, x1 + 1, y1 + 1);
    this.paint(0, 0, C.MAP_W - 1, C.MAP_H - 1);
  }

  paint(x0, y0, x1, y1) {
    const t = this.terrain, d = this.img.data, W = C.MAP_W, H = C.MAP_H;
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W - 1, x1); y1 = Math.min(H - 1, y1);
    const cells = t.cells;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * W + x, o = i * 4;
        const v = cells[i];
        if (v === C.EMPTY) { d[o + 3] = 0; continue; }
        // yumuşak doku: 4x4 blok gürültüsü + çok hafif hücre gürültüsü
        const n = hash(x >> 2, y >> 2) * 0.7 + hash(x, y) * 0.3;
        let r, g, b;
        if (v === C.ROCK) {
          const k = 46 + n * 10; r = k; g = k * 0.95; b = k * 1.3;
        } else {
          const above = (y > 0 && cells[i - W] === C.EMPTY) ? 1 : (y > 1 && cells[i - 2 * W] === C.EMPTY) ? 2 : (y > 2 && cells[i - 3 * W] === C.EMPTY) ? 3 : 0;
          const edge = (x > 0 && cells[i - 1] === C.EMPTY) || (x < W - 1 && cells[i + 1] === C.EMPTY) || (y < H - 1 && cells[i + W] === C.EMPTY);
          const depth = y / H;
          if (v === C.BURNT) {
            r = 58 + n * 10; g = 36 + n * 6; b = 34 + n * 6;
            if (above || edge) { r += 50; g += 22; b += 6; }
          } else if (above) {
            // üstte yosun tabakası
            r = 84 + n * 16; g = 196 + n * 22 - above * 24; b = 120 + n * 12;
          } else {
            // toprak: yukarıda sıcak kil rengi, derinde koyu kahve
            r = 168 - depth * 80 + n * 14; g = 108 - depth * 52 + n * 10; b = 74 - depth * 30 + n * 8;
            if (edge) { r += 30; g += 22; b += 14; }
            if (hash(x, y) > 0.985) { r += 50; g += 40; b += 20; } // küçük taşlar
          }
        }
        d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
      }
    }
    this.tctx.putImageData(this.img, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
  }

  buildBackground() {
    // uzak tepeler: bir kez çizilir, kamera ile yavaşça kayar (paralaks)
    const bg = document.createElement('canvas');
    bg.width = 2400; bg.height = 600;
    const g = bg.getContext('2d');
    const layers = [['#2a2257', 0.55, 90], ['#211a45', 0.7, 60]];
    for (const [col, base, amp] of layers) {
      g.fillStyle = col;
      g.beginPath(); g.moveTo(0, 600);
      for (let x = 0; x <= 2400; x += 20) {
        const y = 600 * base - Math.sin(x * 0.004 + amp) * amp - Math.sin(x * 0.011) * amp * 0.4;
        g.lineTo(x, y);
      }
      g.lineTo(2400, 600); g.fill();
    }
    this.bg = bg;
    this.stars = Array.from({ length: 90 }, (_, i) => [hash(i, 1), hash(i, 2) * 0.6, hash(i, 3)]);
  }

  // ---------- parçacıklar ----------
  burst(x, y, count, color, speed, life) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, s = speed * (0.3 + Math.random() * 0.7);
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - speed * 0.3, life, max: life, color, size: 1.5 + Math.random() * 2.5 });
    }
  }
  explosion(x, y, r) {
    this.particles.push({ flash: true, x, y, r: r * 1.6, life: 0.18, max: 0.18 });
    this.burst(x, y, Math.min(40, 10 + r), '#ffb36b', 260 + r * 4, 0.6);
    this.burst(x, y, Math.min(30, 6 + r * 0.6), '#7a4f7f', 200 + r * 3, 0.9);
  }

  // ---------- kare çizimi ----------
  draw(g, dt) {
    const ctx = this.ctx, cw = this.canvas.width, ch = this.canvas.height, s = this.scale;
    // kamera
    const halfW = cw / s / 2, halfH = ch / s / 2;
    this.cam.x = Math.max(halfW, Math.min(C.WORLD_W - halfW, this.cam.x));
    this.cam.y = Math.max(halfH, Math.min(C.WORLD_H - halfH, this.cam.y));
    if (halfW * 2 > C.WORLD_W) this.cam.x = C.WORLD_W / 2;
    if (halfH * 2 > C.WORLD_H) this.cam.y = C.WORLD_H / 2;
    const cx = this.cam.x, cy = this.cam.y;

    // gökyüzü
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const grad = ctx.createLinearGradient(0, 0, 0, ch);
    grad.addColorStop(0, '#150f30'); grad.addColorStop(0.6, '#2d1f55'); grad.addColorStop(1, '#4a2a5e');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, cw, ch);
    ctx.fillStyle = '#ffffff';
    for (const [sx, sy, sz] of this.stars) {
      const x = ((sx * cw * 1.3 - cx * 0.05 * s) % cw + cw) % cw;
      ctx.globalAlpha = 0.3 + sz * 0.5;
      ctx.fillRect(x, sy * ch - cy * 0.03 * s, 1 + sz * 1.5, 1 + sz * 1.5);
    }
    ctx.globalAlpha = 1;
    const bgScale = ch / 600;
    const bx = -((cx * 0.25 * s) % (2400 * bgScale));
    ctx.drawImage(this.bg, bx, ch - 600 * bgScale - (cy - C.WORLD_H / 2) * 0.1 * s, 2400 * bgScale, 600 * bgScale);
    ctx.drawImage(this.bg, bx + 2400 * bgScale, ch - 600 * bgScale - (cy - C.WORLD_H / 2) * 0.1 * s, 2400 * bgScale, 600 * bgScale);

    // dünya
    ctx.setTransform(s, 0, 0, s, cw / 2 - cx * s, ch / 2 - cy * s);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.tc, 0, 0, C.WORLD_W, C.WORLD_H);

    // mermiler
    for (const pr of g.projectiles) {
      const w = WEAPONS[pr.w];
      ctx.strokeStyle = w.color; ctx.lineWidth = w.r * 0.9; ctx.lineCap = 'round';
      const sp = Math.hypot(pr.vx, pr.vy) || 1, tl = Math.min(28, sp * 0.02);
      ctx.beginPath(); ctx.moveTo(pr.x - (pr.vx / sp) * tl, pr.y - (pr.vy / sp) * tl); ctx.lineTo(pr.x, pr.y); ctx.stroke();
      ctx.fillStyle = w.color;
      ctx.beginPath(); ctx.arc(pr.x, pr.y, w.r, 0, Math.PI * 2); ctx.fill();
    }

    // oyuncular
    const seen = new Set();
    for (const p of g.drawPlayers) { seen.add(p.id); this.drawPlayer(p, p.id === g.myId, dt); }
    for (const id of this.worms.keys()) if (!seen.has(id)) this.worms.delete(id);

    // parçacıklar
    const keep = [];
    for (const q of this.particles) {
      q.life -= dt;
      if (q.life <= 0) continue;
      keep.push(q);
      const a = q.life / q.max;
      if (q.flash) {
        ctx.globalAlpha = a * 0.8; ctx.fillStyle = '#fff2c8';
        ctx.beginPath(); ctx.arc(q.x, q.y, q.r * (1.2 - a * 0.4), 0, Math.PI * 2); ctx.fill();
        continue;
      }
      q.vy += 700 * dt; q.x += q.vx * dt; q.y += q.vy * dt;
      ctx.globalAlpha = Math.min(1, a * 1.5); ctx.fillStyle = q.color;
      ctx.fillRect(q.x - q.size / 2, q.y - q.size / 2, q.size, q.size);
    }
    this.particles = keep;
    ctx.globalAlpha = 1;
  }

  // Solucan gövdesi: başı takip eden, yerçekimiyle sarkan ve zemine yatan halkalar.
  updateWorm(p, dt) {
    const N = 10, GAP = 4.3;
    let segs = this.worms.get(p.id);
    if (!segs || Math.hypot(segs[0].x - p.x, segs[0].y - p.y) > 120) {
      const back = Math.cos(p.aim) >= 0 ? -1 : 1;
      segs = Array.from({ length: N }, (_, i) => ({ x: p.x + back * i * GAP, y: p.y }));
      this.worms.set(p.id, segs);
    }
    segs[0].x = p.x; segs[0].y = p.y;
    const t = this.terrain;
    for (let i = 1; i < N; i++) {
      const s = segs[i], prev = segs[i - 1];
      s.y += 90 * dt; // sarkma
      const dx = s.x - prev.x, dy = s.y - prev.y, d = Math.hypot(dx, dy) || 1;
      if (d > GAP) { s.x = prev.x + (dx / d) * GAP; s.y = prev.y + (dy / d) * GAP; }
      const rr = this.segR(i);
      for (let k = 0; k < 6 && t && t.solid(s.x, s.y + rr * 0.8); k++) s.y -= 1; // zeminin üstünde dur
    }
    return segs;
  }

  segR(i) { return 7.6 - i * 0.42; }

  drawPlayer(p, isMe, dt = 0.016) {
    const ctx = this.ctx, R = C.PLAYER_R;
    const col = C.TEAM_COLORS[p.team] || '#ccc';
    const dark = C.TEAM_DARK[p.team] || '#888';
    // ip
    if (p.hs) {
      ctx.strokeStyle = '#e8e2c8'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.hx, p.hy); ctx.stroke();
      ctx.fillStyle = '#ffe9a0';
      ctx.beginPath(); ctx.arc(p.hx, p.hy, 2.6, 0, Math.PI * 2); ctx.fill();
    }
    const ca = Math.cos(p.aim), sa = Math.sin(p.aim);
    // gövde: önce koyu dış hat, sonra çizgili halkalar (kuyruktan başa)
    const segs = this.updateWorm(p, dt);
    ctx.fillStyle = isMe ? '#ffffff' : '#1a1030';
    for (let i = segs.length - 1; i >= 1; i--) {
      ctx.beginPath(); ctx.arc(segs[i].x, segs[i].y, this.segR(i) + 1.3, 0, Math.PI * 2); ctx.fill();
    }
    for (let i = segs.length - 1; i >= 1; i--) {
      ctx.fillStyle = i % 3 === 0 ? dark : col;
      ctx.beginPath(); ctx.arc(segs[i].x, segs[i].y, this.segR(i), 0, Math.PI * 2); ctx.fill();
    }
    // namlu
    ctx.strokeStyle = '#2a2440'; ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(p.x + ca * 4, p.y + sa * 4); ctx.lineTo(p.x + ca * (R + 7), p.y + sa * (R + 7)); ctx.stroke();
    ctx.strokeStyle = WEAPONS[p.w] ? WEAPONS[p.w].color : '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(p.x + ca * (R + 2), p.y + sa * (R + 2)); ctx.lineTo(p.x + ca * (R + 7), p.y + sa * (R + 7)); ctx.stroke();
    // baş
    ctx.fillStyle = isMe ? '#ffffff' : '#1a1030';
    ctx.beginPath(); ctx.arc(p.x, p.y, R + 1.3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(p.x, p.y, R, 0, Math.PI * 2); ctx.fill();
    // alın bandı
    ctx.strokeStyle = dark; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(p.x, p.y, R - 1.4, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
    // yanak
    ctx.fillStyle = '#ffffff33';
    ctx.beginPath(); ctx.arc(p.x - 3, p.y - 3, 3, 0, Math.PI * 2); ctx.fill();
    // gözler (nişan yönüne bakar)
    const face = ca >= 0 ? 1 : -1;
    for (const side of [-1, 1]) {
      const ex = p.x + face * 2.5 + side * 3.4, ey = p.y - 2.5;
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ex, ey, 3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#1a1030'; ctx.beginPath(); ctx.arc(ex + ca * 1.4, ey + sa * 1.4, 1.4, 0, Math.PI * 2); ctx.fill();
    }
    // ağız
    ctx.strokeStyle = '#1a1030'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(p.x + face * 2.5, p.y + 3, 2.2, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
    // isim ve can
    ctx.font = '600 9px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = '#000a'; ctx.fillText(p.name || '', p.x + 0.6, p.y - R - 9.4);
    ctx.fillStyle = isMe ? '#fff' : col; ctx.fillText(p.name || '', p.x, p.y - R - 10);
    if (!isMe) {
      ctx.fillStyle = '#0008'; ctx.fillRect(p.x - 11, p.y - R - 7, 22, 3);
      ctx.fillStyle = p.hp > 35 ? '#6fe39a' : '#ff6b5e'; ctx.fillRect(p.x - 11, p.y - R - 7, 22 * Math.max(0, p.hp) / 100, 3);
    }
  }

  screenToWorld(sx, sy) {
    const dpr = this.canvas.width / innerWidth;
    return {
      x: (sx * dpr - this.canvas.width / 2) / this.scale + this.cam.x,
      y: (sy * dpr - this.canvas.height / 2) / this.scale + this.cam.y,
    };
  }
}
