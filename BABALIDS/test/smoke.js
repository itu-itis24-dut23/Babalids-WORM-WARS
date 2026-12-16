// Basit uçtan uca test: sunucuyu başlatır, iki bot bağlar, hareket/kanca/ateş dener
// ve istemci tahmininin sunucuyla aynı sonucu verdiğini kontrol eder.
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import * as C from '../shared/constants.js';
import { Terrain } from '../shared/terrain.js';
import { newPlayerState, stepPlayer, findSpawn, collides } from '../shared/physics.js';

const PORT = 3999;
let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'OK  ' : 'HATA'} ${msg}`); if (!cond) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- 1) Fizik: uzak atılan kanca daha çok hız kazandırır ---
function hookSpeedTest(dist) {
  const t = new Terrain(1);
  t.cells.fill(0);
  for (let x = 0; x < C.MAP_W; x++) for (let y = 0; y < 6; y++) t.cells[y * C.MAP_W + x] = C.ROCK; // tavan
  const p = newPlayerState(C.WORLD_W / 2, 12 + dist);
  let maxV = 0;
  for (let i = 0; i < 180; i++) {
    stepPlayer(p, { b: C.IN_HOOK, aim: -Math.PI / 2 }, t, C.DT);
    maxV = Math.max(maxV, Math.hypot(p.vx, p.vy));
    if (p.hs === 2 && p.rope <= C.HOOK_MIN + 1) break;
  }
  return maxV;
}
const vShort = hookSpeedTest(120), vLong = hookSpeedTest(480);
ok(vLong > vShort * 1.4, `uzak kanca daha hızlı çeker (kısa ${vShort.toFixed(0)} px/s, uzun ${vLong.toFixed(0)} px/s)`);

// --- 1b) Yürüyerek kazma ve W ile tırmanma ---
{
  const t = new Terrain(1);
  t.cells.fill(0);
  for (let y = 0; y < C.MAP_H; y++) for (let x = 0; x < C.MAP_W; x++) {
    if (y > 300) t.cells[y * C.MAP_W + x] = C.DIRT;            // zemin
    if (x > 520 && y > 150) t.cells[y * C.MAP_W + x] = C.DIRT; // sağda duvar
  }
  const p = newPlayerState(1000, 600 - C.PLAYER_R - 1);
  let digs = 0;
  for (let i = 0; i < 120; i++) if (stepPlayer(p, { b: C.IN_RIGHT, aim: 0 }, t, C.DT)) digs++;
  ok(digs > 5 && p.x > 1050, `sağa yürüyünce duvarı kazarak ilerler (${digs} kazma, x=${p.x.toFixed(0)})`);
  const q = newPlayerState(1030, 600 - C.PLAYER_R - 1);
  const t2 = new Terrain(1); t2.cells.fill(0);
  for (let y = 0; y < C.MAP_H; y++) for (let x = 0; x < C.MAP_W; x++) {
    if (y > 300) t2.cells[y * C.MAP_W + x] = C.ROCK;
    if (x > 520) t2.cells[y * C.MAP_W + x] = C.ROCK; // kazılamaz duvar
  }
  q.x = 1042 - C.PLAYER_R - 1;
  const y0 = q.y;
  for (let i = 0; i < 60; i++) stepPlayer(q, { b: C.IN_JUMP | C.IN_RIGHT, aim: 0 }, t2, C.DT);
  ok(y0 - q.y > 120, `W ile duvara tırmanır (${(y0 - q.y).toFixed(0)} px yükseldi)`);
}

// --- 2) Harita aynı tohumdan aynı çıkar, oyma deterministik ---
const a = new Terrain(12345), b = new Terrain(12345);
a.carve(500, 400, 40); b.carve(500, 400, 40);
ok(Buffer.compare(Buffer.from(a.cells), Buffer.from(b.cells)) === 0, 'aynı tohum + aynı oyma = aynı harita');
let solid = 0; for (const c of a.cells) if (c) solid++;
ok(solid / a.cells.length > 0.25 && solid / a.cells.length < 0.75, `harita doluluk oranı makul (%${Math.round(solid / a.cells.length * 100)})`);
const sp = findSpawn(a, 0);
ok(!collides(a, sp.x, sp.y) && sp.x < C.WORLD_W / 2, 'takım 0 sol yarıda boş bir yerde doğar');

// --- 3) Sunucu uçtan uca ---
const srv = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'pipe' });
srv.stderr.on('data', (d) => process.stderr.write(d));
await sleep(600);

function bot(name, room) {
  const ws = new WebSocket(`ws://localhost:${PORT}`);
  const st = { ws, msgs: [], id: 0, seed: 0, carves: [], snaps: [] };
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    st.msgs.push(m);
    if (m.t === 'welcome') { st.id = m.id; st.seed = m.seed; st.carves = m.carves.slice(); }
    if (m.t === 'map') { st.seed = m.seed; st.carves = []; }
    if (m.t === 'c') st.carves.push([m.x, m.y, m.r, m.b]);
    if (m.t === 's') { m.nc = st.carves.length; st.snaps.push(m); }
  });
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name, room })));
  return st;
}

const A = bot('Ali', 'TEST1');
const B = bot('Banu', 'TEST1');
await sleep(500);
ok(A.id && B.id && A.id !== B.id, 'iki oyuncu aynı odaya girdi');
const roster = A.msgs.filter((m) => m.t === 'roster').pop();
ok(roster && roster.players.length === 2, 'oda listesinde 2 oyuncu var');
ok(roster && new Set(roster.players.map((p) => p.team)).size === 2, 'oyuncular farklı takımlara dağıtıldı');

// A: sağa yürü + ateş (roket), kanca at; girdileri kaydet
const sent = [];
let seq = 0;
const aimA = -0.6;
for (let i = 0; i < 90; i++) {
  const bits = C.IN_RIGHT | (i > 20 && i < 70 ? C.IN_HOOK : 0) | (i === 5 ? C.IN_JUMP : 0);
  const inp = [++seq, bits, aimA, 2];
  sent.push(inp);
  A.ws.send(JSON.stringify({ t: 'in', i: [inp] }));
  await sleep(1000 / 60);
}
await sleep(400);
const sentAll = sent.slice();
for (let i = 0; i < 40; i++) {
  A.ws.send(JSON.stringify({ t: 'in', i: [[++seq, i % 20 === 0 ? C.IN_FIRE : 0, 0.3, 2]] }));
  await sleep(1000 / 60);
}
await sleep(600);
ok(A.carves.length > 0 || A.msgs.some((m) => m.t === 's' && m.pr.length), 'roket ateşlendi (mermi veya patlama görüldü)');

// Tahmin kontrolü: gerçek oyundaki gibi her snapshot'tan ~6 adım (100 ms) ileri oynat ve sunucuyla karşılaştır
const snaps = A.snaps;
const errs = [];
for (let i = 0; i < snaps.length; i++) {
  const s0 = snaps[i];
  if (s0.a < 1) continue;
  const s1 = snaps.find((s) => s.a >= s0.a + 6 && s.a <= sent[sent.length - 1][0]);
  if (!s1) break;
  const t = new Terrain(A.seed);
  for (const [x, y, r, b] of A.carves.slice(0, s0.nc)) t.carve(x, y, r, b !== 2);
  const q = s0.p.find((x) => x[0] === A.id);
  const p = newPlayerState(0, 0);
  Object.assign(p, { x: q[1], y: q[2], vx: q[3], vy: q[4], aim: q[5], hs: q[9], hx: q[10], hy: q[11], hvx: q[12], hvy: q[13], hd: q[14], rope: q[15], grounded: !!(q[16] & 1), jumpHeld: !!(q[16] & 2), hookLock: !!(q[16] & 4), digCd: q[18] });
  for (const inp of sent) if (inp[0] > s0.a && inp[0] <= s1.a) stepPlayer(p, { b: inp[1], aim: inp[2] }, t, C.DT);
  const r = s1.p.find((x) => x[0] === A.id);
  errs.push(Math.hypot(p.x - r[1], p.y - r[2]));
}
errs.sort((a, b) => a - b);
const med = errs[errs.length >> 1], max = errs[errs.length - 1];
ok(med < 1 && errs.filter((e) => e > 8).length <= 2, `istemci tahmini sunucuyla uyumlu (${errs.length} ölçüm, ortanca ${med.toFixed(2)} px, en kötü ${max.toFixed(1)} px)`);
const base = snaps.find((s) => s.a >= 1).p.find((x) => x[0] === A.id);
const meLast = snaps.filter((s) => s.a <= sent[sent.length - 1][0]).pop().p.find((x) => x[0] === A.id);
ok(Math.abs(meLast[1] - base[1]) > 20, `oyuncu hareket etti (${base[1]} → ${meLast[1]})`);

// Ayarlar: yönetici (A) roketi yasaklar
A.ws.send(JSON.stringify({ t: 'settings', banned: ['rocket'], killLimit: 5, timeLimit: 3 }));
await sleep(200);
const r2 = B.msgs.filter((m) => m.t === 'roster').pop();
ok(r2.settings.banned.includes('rocket') && r2.settings.killLimit === 5, 'yönetici silah yasakladı, herkes gördü');
B.ws.send(JSON.stringify({ t: 'settings', banned: [] }));
await sleep(200);
const r3 = A.msgs.filter((m) => m.t === 'roster').pop();
ok(r3.settings.banned.includes('rocket'), 'yönetici olmayan ayar değiştiremez');
A.ws.send(JSON.stringify({ t: 'settings', banned: ['blaster', 'shotgun', 'rocket', 'grenade', 'rail'] }));
await sleep(200);
ok(A.msgs.filter((m) => m.t === 'roster').pop().settings.banned.length < 5, 'tüm silahlar yasaklanamaz');

// Kapasite: 12 kişi sınırı
const extra = [];
for (let i = 0; i < 11; i++) extra.push(bot('Bot' + i, 'TEST1'));
await sleep(800);
ok(extra.filter((e) => e.id).length === 10 && extra.some((e) => e.msgs.some((m) => m.t === 'full')), '12 kişi sınırı çalışıyor');

// Bant genişliği kaba ölçüm: 12 kişilik odada bir snapshot boyutu
const big = A.snaps[A.snaps.length - 1];
const bytes = JSON.stringify(big).length;
ok(bytes < 4000, `12 kişide snapshot boyutu ${bytes} bayt (~${Math.round(bytes * 30 / 1024)} KB/sn)`);

for (const s of [A, B, ...extra]) s.ws.close();
await sleep(200);
srv.kill();
console.log(failed ? `\n${failed} test başarısız` : '\nTüm testler geçti');
process.exit(failed ? 1 : 0);
