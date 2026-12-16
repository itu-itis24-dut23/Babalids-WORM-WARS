// Oyuncu fiziği: yürüme, zıplama, kanca, çarpışma.
// Hem sunucu (otorite) hem istemci (tahmin / prediction) aynı fonksiyonu çalıştırır.
import * as C from './constants.js';

const R = C.PLAYER_R;

function ring(radius, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return pts;
}
const BODY = ring(R, 16);
const PROBE = ring(R + 2.5, 24);
const FEET = BODY.filter(([, oy]) => oy > R * 0.45);

export function collides(t, x, y) {
  if (t.solid(x, y)) return true;
  for (let i = 0; i < BODY.length; i++) {
    if (t.solid(x + BODY[i][0], y + BODY[i][1])) return true;
  }
  return false;
}

export function surfaceNormal(t, x, y) {
  let nx = 0, ny = 0;
  for (let i = 0; i < PROBE.length; i++) {
    const [ox, oy] = PROBE[i];
    if (t.solid(x + ox, y + oy)) { nx -= ox; ny -= oy; }
  }
  const len = Math.hypot(nx, ny);
  if (len < 1e-6) return [0, -1];
  return [nx / len, ny / len];
}

function onGround(t, p) {
  for (let i = 0; i < FEET.length; i++) {
    if (t.solid(p.x + FEET[i][0], p.y + FEET[i][1] + 2)) return true;
  }
  return false;
}

function approach(v, target, amount) {
  if (v < target) return Math.min(target, v + amount);
  return Math.max(target, v - amount);
}

export function newPlayerState(x, y) {
  return {
    x, y, vx: 0, vy: 0, aim: 0,
    grounded: false, jumpHeld: false,
    hs: 0,          // kanca durumu: 0 yok, 1 uçuyor, 2 takılı
    hx: 0, hy: 0, hvx: 0, hvy: 0, hd: 0, rope: 0,
    hookLock: false, // kanca tuşu bırakılmadan yeniden atılmasın
    digCd: 0
  };
}

function touchingWall(t, p) {
  for (const s of [-1, 1]) {
    if (t.solid(p.x + s * (R + 2), p.y) || t.solid(p.x + s * (R + 2), p.y + R * 0.5)) return s;
  }
  return 0;
}

// p'yi dt kadar ilerletir. inp: { b: bitler, aim }
// canDig true ise kazma araziyi hemen oyar. Kazma olduysa { x, y, r } döner, yoksa null.
export function stepPlayer(p, inp, t, dt, canDig = true) {
  const b = inp.b | 0;
  const left = b & C.IN_LEFT, right = b & C.IN_RIGHT, jump = b & C.IN_JUMP;
  const hook = b & C.IN_HOOK, down = b & C.IN_DOWN;
  p.aim = inp.aim;
  const ca = Math.cos(p.aim), sa = Math.sin(p.aim);

  // --- Kanca kontrolü ---
  if (!hook) { p.hs = 0; p.hookLock = false; }
  else if (p.hs === 0 && !p.hookLock) {
    p.hs = 1; p.hookLock = true;
    p.hx = p.x + ca * R; p.hy = p.y + sa * R;
    p.hvx = ca * C.HOOK_SPEED; p.hvy = sa * C.HOOK_SPEED;
    p.hd = 0;
  }
  if (p.hs === 1) {
    const steps = Math.ceil((C.HOOK_SPEED * dt) / 3);
    const sx = (p.hvx * dt) / steps, sy = (p.hvy * dt) / steps, sl = Math.hypot(sx, sy);
    for (let i = 0; i < steps; i++) {
      p.hx += sx; p.hy += sy; p.hd += sl;
      if (t.solid(p.hx, p.hy)) {
        p.hs = 2;
        p.rope = Math.max(C.HOOK_MIN, Math.hypot(p.hx - p.x, p.hy - p.y));
        break;
      }
      if (p.hd > C.HOOK_MAX) { p.hs = 0; break; }
    }
  }
  if (p.hs === 2 && !t.solid(p.hx, p.hy)) p.hs = 0; // takıldığı yer patladıysa kopar

  p.grounded = onGround(t, p);
  const dir = (right ? 1 : 0) - (left ? 1 : 0);

  // --- Kazma: gidilmek istenen yön toprakla kapalıysa toprağı oy ---
  let dug = null;
  p.digCd = Math.max(0, (p.digCd || 0) - dt);
  const ddy = (down && p.hs !== 2 ? 1 : 0) - (jump ? 1 : 0);
  if ((dir !== 0 || ddy !== 0) && p.digCd <= 0) {
    const l = Math.hypot(dir, ddy), ux = dir / l, uy = ddy / l;
    let blocked = collides(t, p.x + ux * 3, p.y + uy * 3);
    // düz zeminde küçük tümsekler kazılmasın, üstünden çıkılsın
    if (blocked && ddy === 0 && p.grounded) blocked = collides(t, p.x + ux * 3, p.y - 5);
    if (blocked) {
      p.digCd = C.DIG_COOLDOWN;
      dug = { x: Math.round((p.x + ux * 6) * 10) / 10, y: Math.round((p.y + uy * 6) * 10) / 10, r: C.DIG_RADIUS };
      if (canDig) t.carve(dug.x, dug.y, dug.r, false);
    }
  }

  // --- Yatay hareket ---
  if (p.hs === 2) {
    // kancadayken A/D ip yönüne dik itiş verir (sallanmayı büyütür)
    if (dir !== 0) {
      const dx = p.hx - p.x, dy = p.hy - p.y, d = Math.hypot(dx, dy) || 1;
      let tx = -dy / d, ty = dx / d;
      if (tx * dir < 0) { tx = -tx; ty = -ty; }
      p.vx += tx * C.SWING_ACC * dt; p.vy += ty * C.SWING_ACC * dt;
    }
  } else if (p.grounded) {
    if (dir !== 0) {
      if (p.vx * dir < C.WALK_SPEED) p.vx = approach(p.vx, dir * C.WALK_SPEED, C.GROUND_ACC * dt);
      else p.vx = approach(p.vx, dir * C.WALK_SPEED, C.GROUND_DEC * 0.35 * dt); // momentumu yavaş yavaş kaybet
    } else {
      p.vx = approach(p.vx, 0, C.GROUND_DEC * dt);
    }
  } else if (dir !== 0 && p.vx * dir < C.WALK_SPEED) {
    p.vx += dir * C.AIR_ACC * dt;
  }

  if (jump && !p.jumpHeld && p.grounded) {
    p.vy = Math.min(p.vy, 0) - C.JUMP_V;
    p.grounded = false;
  }
  p.jumpHeld = !!jump;

  p.vy += C.GRAVITY * dt;

  // --- W ile duvara tırmanma ---
  if (jump && !p.grounded && p.hs !== 2 && touchingWall(t, p) && p.vy > -C.CLIMB_SPEED) {
    p.vy = -C.CLIMB_SPEED;
  }

  // --- Kanca çekişi ---
  if (p.hs === 2) {
    const dx = p.hx - p.x, dy = p.hy - p.y, d = Math.hypot(dx, dy) || 1;
    if (down) p.rope = Math.min(C.HOOK_MAX, p.rope + C.HOOK_REEL_OUT * dt);
    else if (d > C.HOOK_MIN + 2) {
      const pull = C.HOOK_PULL + (jump ? C.HOOK_CLIMB_ACC : 0); // W: ipe tırman
      p.vx += (dx / d) * pull * dt;
      p.vy += (dy / d) * pull * dt;
    }
  }

  const sp = Math.hypot(p.vx, p.vy);
  if (sp > C.MAX_SPEED) { p.vx *= C.MAX_SPEED / sp; p.vy *= C.MAX_SPEED / sp; }

  moveAndCollide(p, t, dt);

  // --- İp kısıtı: ip boyundan uzağa gidemezsin, teğet hız korunur (sallanma) ---
  if (p.hs === 2) {
    const dx = p.x - p.hx, dy = p.y - p.hy, d = Math.hypot(dx, dy) || 1;
    if (!down) p.rope = Math.max(C.HOOK_MIN, Math.min(p.rope, d));
    if (d > p.rope) {
      const ux = dx / d, uy = dy / d;
      const tx = p.hx + ux * p.rope, ty = p.hy + uy * p.rope;
      if (!collides(t, tx, ty)) { p.x = tx; p.y = ty; }
      const vr = p.vx * ux + p.vy * uy;
      if (vr > 0) { p.vx -= ux * vr; p.vy -= uy * vr; }
    }
  }
  return dug;
}

function moveAndCollide(p, t, dt) {
  let remaining = dt;
  for (let iter = 0; iter < 64 && remaining > 1e-6; iter++) {
    const speed = Math.hypot(p.vx, p.vy);
    if (speed < 1e-3) break;
    const sdt = Math.min(remaining, 1.5 / speed);
    remaining -= sdt;
    const nx = p.x + p.vx * sdt, ny = p.y + p.vy * sdt;
    if (!collides(t, nx, ny)) { p.x = nx; p.y = ny; continue; }

    // yokuş çıkma
    if (p.grounded && Math.abs(p.vx) > Math.abs(p.vy)) {
      let stepped = false;
      for (let up = 1; up <= 5; up++) {
        if (!collides(t, nx, ny - up)) { p.x = nx; p.y = ny - up; stepped = true; break; }
      }
      if (stepped) continue;
    }

    const [cx, cy] = surfaceNormal(t, nx, ny);
    const vn = p.vx * cx + p.vy * cy;
    if (vn < 0) {
      const bounce = vn < -520 ? 0.3 : 0;
      p.vx -= cx * vn * (1 + bounce);
      p.vy -= cy * vn * (1 + bounce);
    }
    // kalan hızla kaymayı dene
    const sx = p.x + p.vx * sdt, sy = p.y + p.vy * sdt;
    if (!collides(t, sx, sy)) { p.x = sx; p.y = sy; }
  }
  // arazinin içinde kaldıysak dışarı it
  if (collides(t, p.x, p.y)) {
    const [cx, cy] = surfaceNormal(t, p.x, p.y);
    for (let i = 0; i < 12 && collides(t, p.x, p.y); i++) { p.x += cx; p.y += cy; }
  }
}

// Doğma noktası arar: takım 0 sol yarı, takım 1 sağ yarı.
export function findSpawn(t, team, rand = Math.random) {
  for (let tries = 0; tries < 400; tries++) {
    const side = 0.06 + rand() * 0.34;
    const x = (team === 0 ? side : 1 - side) * C.WORLD_W;
    const y = (0.08 + rand() * 0.75) * C.WORLD_H;
    if (collides(t, x, y)) continue;
    // altında 250 px içinde zemin olsun
    for (let dy = 0; dy < 250; dy += 4) {
      if (collides(t, x, y + dy)) return { x, y: y + dy - 4 };
    }
  }
  return { x: C.WORLD_W / 2, y: C.WORLD_H * 0.2 };
}
