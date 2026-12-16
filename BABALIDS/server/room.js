// Bir lobi (oda): oyuncular, takımlar, mermiler, skor ve ayarlar.
// Sunucu otoriterdir: hasar, patlama, ölüm ve skor sadece burada hesaplanır.
import * as C from '../shared/constants.js';
import { WEAPONS } from '../shared/weapons.js';
import { Terrain } from '../shared/terrain.js';
import { newPlayerState, stepPlayer, findSpawn, collides } from '../shared/physics.js';

const r1 = (v) => Math.round(v * 10) / 10;
const r3 = (v) => Math.round(v * 1000) / 1000;

export class Room {
  constructor(code, onEmpty) {
    this.code = code;
    this.onEmpty = onEmpty;
    this.players = new Map();
    this.nextId = 1;
    this.projectiles = [];
    this.nextProjId = 1;
    this.hostId = 0;
    this.settings = { banned: [], killLimit: 20, timeLimit: 10 };
    this.tickCount = 0;
    this.newRound();
    this.last = performance.now();
    this.acc = 0;
    this.timer = setInterval(() => this.loop(), 1000 / C.TICK_RATE / 2);
  }

  newRound() {
    this.seed = (Math.random() * 0xffffffff) >>> 0;
    this.terrain = new Terrain(this.seed);
    this.carves = [];
    this.projectiles = [];
    this.scores = [0, 0];
    this.state = 'play';
    this.roundEndsAt = Date.now() + this.settings.timeLimit * 60000;
    this.restartAt = 0;
    for (const p of this.players.values()) {
      p.kills = 0; p.deaths = 0;
      this.respawn(p);
    }
    this.broadcast({ t: 'map', seed: this.seed, carves: [], endsAt: this.roundEndsAt });
    this.sendRoster();
  }

  // ---- oyuncu yönetimi ----
  addPlayer(ws, name) {
    if (this.players.size >= C.MAX_PLAYERS) return null;
    const id = this.nextId++;
    const counts = [0, 0];
    for (const p of this.players.values()) counts[p.team]++;
    const team = counts[0] <= counts[1] ? 0 : 1;
    const p = {
      id, ws, name, team, kills: 0, deaths: 0,
      st: newPlayerState(0, 0), hp: C.MAX_HP, alive: false, respawnAt: 0,
      weapon: this.firstAllowed(), cd: 0,
      inputs: [], lastSeq: 0, lastInput: { b: 0, aim: 0 }, lastInputAt: Date.now(),
    };
    this.players.set(id, p);
    if (!this.hostId) this.hostId = id;
    this.respawn(p);
    this.send(p, {
      t: 'welcome', id, room: this.code, seed: this.seed, carves: this.carves,
      endsAt: this.roundEndsAt, now: Date.now(),
    });
    this.sendRoster();
    this.feed(`${name} katıldı`);
    return p;
  }

  removePlayer(p) {
    this.players.delete(p.id);
    if (this.hostId === p.id) {
      const next = this.players.values().next().value;
      this.hostId = next ? next.id : 0;
    }
    this.feed(`${p.name} ayrıldı`);
    if (this.players.size === 0) { clearInterval(this.timer); this.onEmpty(this); return; }
    this.sendRoster();
  }

  respawn(p) {
    const s = findSpawn(this.terrain, p.team);
    const keepAim = p.st ? p.st.aim : 0;
    p.st = newPlayerState(s.x, s.y);
    p.st.aim = keepAim;
    p.hp = C.MAX_HP;
    p.alive = true;
    p.cd = 0;
  }

  firstAllowed() {
    const i = WEAPONS.findIndex((w) => !this.settings.banned.includes(w.id));
    return i < 0 ? 0 : i;
  }

  // ---- mesajlar ----
  onMessage(p, m) {
    switch (m.t) {
      case 'in': {
        if (!Array.isArray(m.i)) return;
        for (const it of m.i.slice(0, 20)) {
          if (!Array.isArray(it)) continue;
          const seq = it[0] | 0;
          if (seq <= p.lastSeq) continue;
          let aim = +it[2];
          if (!Number.isFinite(aim)) aim = 0;
          p.inputs.push({ seq, b: it[1] & 63, aim, w: it[3] | 0 });
        }
        // çok birikirse (hile veya kopma) eskileri at
        if (p.inputs.length > 30) p.inputs.splice(0, p.inputs.length - 30);
        p.lastInputAt = Date.now();
        break;
      }
      case 'ping':
        this.send(p, { t: 'pong', c: m.c });
        break;
      case 'team': {
        const target = 1 - p.team;
        const counts = [0, 0];
        for (const q of this.players.values()) counts[q.team]++;
        if (counts[target] > counts[p.team]) return; // takımlar dengesizleşmesin
        p.team = target;
        if (p.alive) { p.alive = false; p.respawnAt = Date.now() + 1000; }
        this.sendRoster();
        break;
      }
      case 'settings': {
        if (p.id !== this.hostId) return;
        const s = this.settings;
        if (Array.isArray(m.banned)) {
          const ids = m.banned.filter((x) => WEAPONS.some((w) => w.id === x));
          if (ids.length < WEAPONS.length) s.banned = ids; // en az bir silah açık kalmalı
        }
        if (Number.isFinite(m.killLimit)) s.killLimit = Math.max(1, Math.min(200, m.killLimit | 0));
        if (Number.isFinite(m.timeLimit)) {
          const nt = Math.max(1, Math.min(60, m.timeLimit | 0));
          if (nt !== s.timeLimit) { s.timeLimit = nt; this.roundEndsAt = Date.now() + nt * 60000; this.broadcast({ t: 'time', endsAt: this.roundEndsAt }); }
        }
        for (const q of this.players.values()) {
          if (s.banned.includes(WEAPONS[q.weapon].id)) q.weapon = this.firstAllowed();
        }
        this.sendRoster();
        break;
      }
      case 'restart':
        if (p.id === this.hostId) this.newRound();
        break;
      case 'shuffle': {
        if (p.id !== this.hostId) return;
        const list = [...this.players.values()].sort(() => Math.random() - 0.5);
        list.forEach((q, i) => { q.team = i % 2; });
        this.newRound();
        break;
      }
      case 'chat': {
        const text = String(m.text || '').slice(0, 120).trim();
        if (text) this.broadcast({ t: 'chat', id: p.id, name: p.name, team: p.team, text });
        break;
      }
    }
  }

  // ---- ana döngü ----
  loop() {
    const now = performance.now();
    this.acc += (now - this.last) / 1000;
    this.last = now;
    if (this.acc > 0.25) this.acc = 0.25;
    while (this.acc >= C.DT) {
      this.acc -= C.DT;
      this.tick();
    }
  }

  tick() {
    this.tickCount++;
    const now = Date.now();

    if (this.state === 'play') {
      for (const p of this.players.values()) this.updatePlayer(p, now);
      this.updateProjectiles();
      for (const p of this.players.values()) {
        if (!p.alive && p.respawnAt && now >= p.respawnAt) { this.respawn(p); }
      }
      if (now >= this.roundEndsAt) this.endRound();
    } else if (this.state === 'ended') {
      // tur arası: girdileri tüket ama oyna(t)ma
      for (const p of this.players.values()) {
        if (p.inputs.length) { p.lastSeq = p.inputs[p.inputs.length - 1].seq; p.inputs.length = 0; }
      }
      if (now >= this.restartAt) this.newRound();
    }

    if (this.tickCount % C.SNAPSHOT_EVERY === 0) this.sendSnapshot();
  }

  updatePlayer(p, now) {
    // Her adımda en fazla 3 girdi işle: gecikmeli gelen paketleri yakala ama hızlanma hilesine izin verme
    let processed = 0;
    while (p.inputs.length && processed < 3) {
      const inp = p.inputs.shift();
      p.lastSeq = inp.seq;
      p.lastInput = inp;
      this.simulate(p, inp);
      processed++;
    }
    // girdi hiç gelmiyorsa (sekme arka planda, kopma) oyuncu yine de düşsün
    if (processed === 0 && now - p.lastInputAt > 300) {
      this.simulate(p, { b: 0, aim: p.lastInput.aim, w: p.weapon });
    }
  }

  simulate(p, inp) {
    if (!p.alive) return;
    if (inp.w >= 0 && inp.w < WEAPONS.length && !this.settings.banned.includes(WEAPONS[inp.w].id)) p.weapon = inp.w;
    const dug = stepPlayer(p.st, inp, this.terrain, C.DT, true);
    if (dug) this.recordCarve(dug.x, dug.y, dug.r, 2); // kazma: arazi zaten oyuldu, sadece duyur
    p.cd -= C.DT;
    if ((inp.b & C.IN_FIRE) && p.cd <= 0) {
      const w = WEAPONS[p.weapon];
      if (!this.settings.banned.includes(w.id)) {
        p.cd = w.cooldown;
        this.fire(p, w);
      }
    }
  }

  fire(p, w) {
    const st = p.st;
    for (let i = 0; i < w.pellets; i++) {
      const a = st.aim + (Math.random() - 0.5) * 2 * w.spread;
      const ca = Math.cos(a), sa = Math.sin(a);
      const speed = w.speed * (w.pellets > 1 ? 0.85 + Math.random() * 0.3 : 1);
      const inherit = w.id === 'rail' ? 0 : 0.25;
      this.projectiles.push({
        id: this.nextProjId++, w, owner: p.id, team: p.team,
        x: st.x + ca * (C.PLAYER_R + 3), y: st.y + sa * (C.PLAYER_R + 3),
        vx: ca * speed + st.vx * inherit, vy: sa * speed + st.vy * inherit,
        age: 0,
      });
    }
  }

  updateProjectiles() {
    const t = this.terrain;
    const keep = [];
    for (const pr of this.projectiles) {
      const w = pr.w;
      pr.age += C.DT;
      pr.vy += w.grav * C.DT;
      const dist = Math.hypot(pr.vx, pr.vy) * C.DT;
      const steps = Math.max(1, Math.ceil(dist / 3));
      let dead = false;
      for (let s = 0; s < steps && !dead; s++) {
        const nx = pr.x + (pr.vx * C.DT) / steps, ny = pr.y + (pr.vy * C.DT) / steps;
        // oyuncu çarpışması
        for (const p of this.players.values()) {
          if (!p.alive || p.id === pr.owner) continue;
          const dx = p.st.x - nx, dy = p.st.y - ny;
          const rr = C.PLAYER_R + w.r;
          if (dx * dx + dy * dy <= rr * rr) {
            if (w.blast) this.explode(pr, nx, ny);
            else {
              if (p.team !== pr.team) this.damage(p, w.dmg, pr.owner, w);
              const sp = Math.hypot(pr.vx, pr.vy) || 1;
              p.st.vx += (pr.vx / sp) * w.kb; p.st.vy += (pr.vy / sp) * w.kb;
            }
            dead = true; break;
          }
        }
        if (dead) break;
        if (t.solid(nx, ny)) {
          if (w.bounce) {
            // sek: hızı yüzey normaline göre yansıt
            const n = normalFor(t, nx, ny);
            const vn = pr.vx * n[0] + pr.vy * n[1];
            pr.vx = (pr.vx - 2 * vn * n[0]) * w.bounce;
            pr.vy = (pr.vy - 2 * vn * n[1]) * w.bounce;
            break;
          }
          if (w.blast) this.explode(pr, nx, ny);
          else this.carve(nx, ny, w.carve, false);
          dead = true; break;
        }
        pr.x = nx; pr.y = ny;
      }
      if (!dead && pr.age >= w.life) {
        if (w.blast) this.explode(pr, pr.x, pr.y);
        dead = true;
      }
      if (!dead && (pr.x < -100 || pr.x > C.WORLD_W + 100 || pr.y > C.WORLD_H + 100)) dead = true;
      if (!dead) keep.push(pr);
    }
    this.projectiles = keep;
  }

  explode(pr, x, y) {
    const w = pr.w;
    this.carve(x, y, w.carve, true);
    const R = w.blast * 1.5;
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const dx = p.st.x - x, dy = p.st.y - y, d = Math.hypot(dx, dy);
      if (d > R) continue;
      const f = 1 - d / R;
      const self = p.id === pr.owner;
      if (self) this.damage(p, w.dmg * f * 0.4, pr.owner, w);
      else if (p.team !== pr.team) this.damage(p, w.dmg * f, pr.owner, w);
      // geri tepme herkese (roketle zıplama mümkün)
      const ux = d > 0.01 ? dx / d : 0, uy = d > 0.01 ? dy / d : -1;
      p.st.vx += ux * w.kb * f; p.st.vy += uy * w.kb * f - 80 * f;
      p.st.hs = p.st.hs === 1 ? 0 : p.st.hs;
    }
  }

  carve(x, y, r, boom) {
    x = r1(x); y = r1(y);
    this.terrain.carve(x, y, r);
    this.recordCarve(x, y, r, boom ? 1 : 0);
  }

  // b: 0 mermi izi, 1 patlama, 2 kazma (yanık izi bırakmaz)
  recordCarve(x, y, r, b) {
    this.carves.push([x, y, r, b]);
    this.broadcast({ t: 'c', x, y, r, b });
  }

  damage(p, amount, attackerId, w) {
    if (!p.alive || this.state !== 'play') return;
    p.hp -= amount;
    if (p.hp > 0) return;
    p.hp = 0;
    p.alive = false;
    p.deaths++;
    p.respawnAt = Date.now() + C.RESPAWN_TIME * 1000;
    const k = this.players.get(attackerId);
    if (k && k.id !== p.id) {
      k.kills++;
      this.scores[k.team]++;
    } else if (k && k.id === p.id) {
      this.scores[1 - p.team]++; // intihar rakibe puan
    }
    this.broadcast({ t: 'kill', k: k ? k.id : 0, v: p.id, w: w.name, x: r1(p.st.x), y: r1(p.st.y) });
    this.sendRoster();
    if (this.scores[0] >= this.settings.killLimit || this.scores[1] >= this.settings.killLimit) this.endRound();
  }

  endRound() {
    if (this.state !== 'play') return;
    this.state = 'ended';
    this.restartAt = Date.now() + 8000;
    const winner = this.scores[0] === this.scores[1] ? -1 : (this.scores[0] > this.scores[1] ? 0 : 1);
    this.projectiles = [];
    this.broadcast({ t: 'end', winner, scores: this.scores, restartAt: this.restartAt, now: Date.now() });
    this.sendRoster();
  }

  // ---- ağ ----
  sendSnapshot() {
    const ps = [];
    for (const p of this.players.values()) {
      const s = p.st;
      ps.push([
        p.id, r1(s.x), r1(s.y), r1(s.vx), r1(s.vy), r3(s.aim),
        Math.ceil(p.hp), p.weapon, p.alive ? 1 : 0,
        s.hs, r1(s.hx), r1(s.hy), r1(s.hvx), r1(s.hvy), r1(s.hd), r1(s.rope),
        (s.grounded ? 1 : 0) | (s.jumpHeld ? 2 : 0) | (s.hookLock ? 4 : 0),
        Math.max(0, Math.round(p.cd * 100) / 100),
        r3(s.digCd),
      ]);
    }
    const prs = this.projectiles.map((pr) => [pr.id, WEAPONS.indexOf(pr.w), r1(pr.x), r1(pr.y), r1(pr.vx), r1(pr.vy)]);
    for (const p of this.players.values()) {
      this.send(p, { t: 's', k: this.tickCount, a: p.lastSeq, p: ps, pr: prs, sc: this.scores });
    }
  }

  sendRoster() {
    const players = [...this.players.values()].map((p) => ({
      id: p.id, name: p.name, team: p.team, kills: p.kills, deaths: p.deaths,
    }));
    this.broadcast({
      t: 'roster', players, host: this.hostId, settings: this.settings,
      scores: this.scores, state: this.state,
    });
  }

  feed(text) { this.broadcast({ t: 'feed', text }); }

  send(p, msg) {
    if (p.ws.readyState === 1) p.ws.send(JSON.stringify(msg));
  }

  broadcast(msg) {
    const data = JSON.stringify(msg);
    for (const p of this.players.values()) if (p.ws.readyState === 1) p.ws.send(data);
  }
}

function normalFor(t, x, y) {
  let nx = 0, ny = 0;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const ox = Math.cos(a) * 5, oy = Math.sin(a) * 5;
    if (t.solid(x + ox, y + oy)) { nx -= ox; ny -= oy; }
  }
  const len = Math.hypot(nx, ny);
  return len < 1e-6 ? [0, -1] : [nx / len, ny / len];
}

export { collides };
