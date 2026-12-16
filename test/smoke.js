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
    if (m.t === 'c') st.carves.push([m.x, m.y, m.r]);
    if (m.t === 's') st.snaps.push(m);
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

// Tahmin kontrolü: ilk snapshot'tan başlayıp girdileri yerelde oynat, sunucuyla karşılaştır
const snaps = A.snaps;
const first = snaps.find((s) => s.a === 0);
const lastS = snaps.find((s) => s.a === sent[sent.length - 1][0]);
const meFirst = first.p.find((p) => p[0] === A.id);
const meLast = lastS.p.find((p) => p[0] === A.id);
const t = new Terrain(A.seed);
const p = newPlayerState(meFirst[1], meFirst[2]);
p.vx = meFirst[3]; p.vy = meFirst[4];
// sunucu, girdi gelmeden önceki 300ms'de oyuncuyu boş girdiyle düşürmüş olabilir; o yüzden gecikmeli snapshot'ı al
const firstAckSnap = snaps.find((s) => s.a > 0);
const prev = snaps[snaps.indexOf(firstAckSnap) - 1];
const base = prev.p.find((q) => q[0] === A.id);
Object.assign(p, { x: base[1], y: base[2], vx: base[3], vy: base[4], hs: base[9], hx: base[10], hy: base[11], hvx: base[12], hvy: base[13], hd: base[14], rope: base[15], grounded: !!(base[16] & 1), jumpHeld: !!(base[16] & 2), hookLock: !!(base[16] & 4) });
// patlamalar haritayı değiştirdiği için oymaları da sırayla uygulamak gerekir; roket kendi yakınına düşmediyse etkisi yok
for (const inp of sent) {
  if (inp[0] <= prev.a) continue;
  if (inp[0] > lastS.a) break;
  stepPlayer(p, { b: inp[1], aim: inp[2] }, t, C.DT);
}
const err = Math.hypot(p.x - meLast[1], p.y - meLast[2]);
ok(err < 6, `istemci tahmini sunucuyla uyumlu (fark ${err.toFixed(2)} px)`);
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
