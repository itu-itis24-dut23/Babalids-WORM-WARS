// İstemci: bağlantı, girdi, kendi oyuncunu tahmin etme (prediction), diğerlerini yumuşatma (interpolation), arayüz.
import * as C from '/shared/constants.js';
import { WEAPONS } from '/shared/weapons.js';
import { Terrain } from '/shared/terrain.js';
import { newPlayerState, stepPlayer } from '/shared/physics.js';
import { Renderer } from './render.js';

const $ = (id) => document.getElementById(id);
const renderer = new Renderer($('game'));
const INTERP_DELAY = 100; // ms: diğer oyuncular bu kadar geriden, akıcı çizilir

const g = {
  ws: null, myId: 0, roomCode: '', hostId: 0,
  terrain: null, settings: { banned: [], killLimit: 20, timeLimit: 10 },
  roster: new Map(), net: new Map(), // net: id -> { buf: [...] }
  scores: [0, 0], endsAt: 0, clockOffset: 0, state: 'play',
  me: null, meAlive: false, meHp: 100, seq: 0, pending: [], outbox: [],
  prevX: 0, prevY: 0, offX: 0, offY: 0, weapon: 0,
  projectiles: [], projT: 0, drawPlayers: [], rtt: 0,
  deadUntil: 0,
};

// ---------------- giriş ekranı ----------------
const params = new URLSearchParams(location.search);
$('nameInput').value = localStorage.getItem('kanca-name') || '';
$('roomInput').value = (params.get('oda') || '').toUpperCase() || Math.random().toString(36).slice(2, 7).toUpperCase();
$('joinBtn').onclick = join;
for (const el of [$('nameInput'), $('roomInput')]) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
if (!$('nameInput').value) $('nameInput').focus();

function join() {
  const name = $('nameInput').value.trim() || 'Oyuncu';
  const room = $('roomInput').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'GENEL';
  localStorage.setItem('kanca-name', name);
  $('joinBtn').disabled = true;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}`);
  g.ws = ws;
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', name, room }));
  ws.onmessage = (e) => onMessage(JSON.parse(e.data));
  ws.onclose = () => {
    $('joinBtn').disabled = false;
    if (g.myId) { banner('Bağlantı koptu', 'Sayfayı yenileyip tekrar gir'); }
    else $('joinError').textContent = 'Sunucuya bağlanılamadı.';
  };
}

function send(m) { if (g.ws && g.ws.readyState === 1) g.ws.send(JSON.stringify(m)); }

// ---------------- ağ mesajları ----------------
function loadMap(seed, carves) {
  g.terrain = new Terrain(seed);
  for (const [x, y, r, b] of carves) g.terrain.carve(x, y, r, b !== 2);
  renderer.setTerrain(g.terrain);
  g.projectiles = [];
  g.pending = [];
}

function onMessage(m) {
  switch (m.t) {
    case 'welcome':
      g.myId = m.id; g.roomCode = m.room;
      g.clockOffset = m.now - Date.now();
      g.endsAt = m.endsAt;
      loadMap(m.seed, m.carves);
      g.me = newPlayerState(0, 0);
      $('join').classList.add('hidden');
      $('hud').classList.remove('hidden');
      $('roomCode').textContent = m.room;
      history.replaceState(null, '', `?oda=${m.room}`);
      break;
    case 'full':
      $('joinError').textContent = 'Bu oda dolu (en fazla 12 kişi).';
      break;
    case 'map':
      loadMap(m.seed, m.carves);
      g.endsAt = m.endsAt; g.state = 'play';
      hideBanner();
      break;
    case 'time': g.endsAt = m.endsAt; break;
    case 's': onSnapshot(m); break;
    case 'c':
      if (!g.terrain) return;
      g.terrain.carve(m.x, m.y, m.r, m.b !== 2);
      if (m.b === 2) renderer.burst(m.x, m.y, 3, '#a0704f', 90, 0.4);
      else if (m.b) renderer.explosion(m.x, m.y, m.r);
      else renderer.burst(m.x, m.y, 5, '#c9a7d6', 160, 0.35);
      break;
    case 'kill': {
      const k = g.roster.get(m.k), v = g.roster.get(m.v);
      const vt = v ? v.team : 0;
      renderer.burst(m.x, m.y, 26, C.TEAM_COLORS[vt], 320, 0.9);
      const kn = k ? span(k.name, k.team) : '?';
      const vn = v ? span(v.name, v.team) : '?';
      addFeed(m.k === m.v ? `${vn} kendini patlattı` : `${kn} <small>[${esc(m.w)}]</small> ${vn}`);
      if (m.v === g.myId) g.deadUntil = performance.now() + C.RESPAWN_TIME * 1000;
      break;
    }
    case 'feed': addFeed(esc(m.text)); break;
    case 'roster':
      g.roster = new Map(m.players.map((p) => [p.id, p]));
      g.hostId = m.host; g.settings = m.settings; g.scores = m.scores; g.state = m.state;
      updateWeaponsBar(); updateMenu(); updateScoreboard();
      break;
    case 'end': {
      g.state = 'ended';
      const t = m.winner < 0 ? 'Berabere!' : `${C.TEAM_NAMES[m.winner]} takımı kazandı!`;
      banner(t, `${m.scores[0]} – ${m.scores[1]} · yeni harita birazdan`);
      $('scoreboard').classList.remove('hidden');
      setTimeout(() => $('scoreboard').classList.add('hidden'), 7000);
      break;
    }
    case 'chat': addChat(m); break;
    case 'pong': g.rtt = performance.now() - m.c; $('ping').textContent = `${Math.round(g.rtt)} ms`; break;
  }
}

function onSnapshot(m) {
  const now = performance.now();
  g.scores = m.sc;
  g.projectiles = m.pr.map(([id, w, x, y, vx, vy]) => ({ id, w, x, y, vx, vy }));
  g.projT = now;
  const seen = new Set();
  for (const a of m.p) {
    const [id, x, y, vx, vy, aim, hp, w, alive, hs, hx, hy, hvx, hvy, hd, rope, flags] = a;
    seen.add(id);
    if (id === g.myId) { reconcile(a, m.a); continue; }
    let n = g.net.get(id);
    if (!n) { n = { buf: [] }; g.net.set(id, n); }
    n.buf.push({ t: now, x, y, vx, vy, aim, hp, w, alive, hs, hx, hy });
    if (n.buf.length > 30) n.buf.shift();
  }
  for (const id of g.net.keys()) if (!seen.has(id)) g.net.delete(id);
}

// Sunucunun gönderdiği kendi durumunu al, henüz onaylanmamış girdileri yeniden oynat.
function reconcile(a, ack) {
  const [, x, y, vx, vy, aim, hp, w, alive, hs, hx, hy, hvx, hvy, hd, rope, flags, , digCd] = a;
  const wasAlive = g.meAlive;
  g.meHp = hp;
  g.meAlive = !!alive;
  g.pending = g.pending.filter((i) => i.seq > ack);
  if (!alive) return;
  const before = { x: g.me.x, y: g.me.y };
  Object.assign(g.me, {
    x, y, vx, vy, hs, hx, hy, hvx, hvy, hd, rope, digCd,
    grounded: !!(flags & 1), jumpHeld: !!(flags & 2), hookLock: !!(flags & 4),
  });
  for (const inp of g.pending) stepPlayer(g.me, inp, g.terrain, C.DT, false);
  if (wasAlive) {
    // küçük düzeltmeleri anında değil, birkaç karede yumuşakça uygula
    g.offX += before.x - g.me.x; g.offY += before.y - g.me.y;
    if (Math.hypot(g.offX, g.offY) > 80) { g.offX = 0; g.offY = 0; }
  } else {
    g.offX = 0; g.offY = 0; g.prevX = g.me.x; g.prevY = g.me.y;
  }
}

// ---------------- girdi ----------------
const keys = new Set();
let mouse = { x: innerWidth / 2, y: innerHeight / 2, l: false, r: false };
let typing = false;

addEventListener('keydown', (e) => {
  if (!g.myId) return;
  if (typing) {
    if (e.key === 'Enter') {
      const text = $('chatInput').value.trim();
      if (text) send({ t: 'chat', text });
      closeChat();
    } else if (e.key === 'Escape') closeChat();
    return;
  }
  if (e.key === 'Enter') { openChat(); e.preventDefault(); return; }
  if (e.key === 'Tab') { $('scoreboard').classList.remove('hidden'); e.preventDefault(); return; }
  if (e.key === 'Escape') { $('menu').classList.toggle('hidden'); return; }
  if (e.code === 'KeyH') { $('help').classList.toggle('hidden'); return; }
  if (e.code === 'KeyQ') { cycleWeapon(-1); return; }
  if (e.code === 'KeyE') { cycleWeapon(1); return; }
  const num = parseInt(e.key, 10);
  if (num >= 1 && num <= WEAPONS.length) selectWeapon(num - 1);
  keys.add(e.code);
  if (e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (e.key === 'Tab' && g.state !== 'ended') $('scoreboard').classList.add('hidden');
});
addEventListener('blur', () => { keys.clear(); mouse.l = mouse.r = false; });
const cv = $('game');
cv.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
cv.addEventListener('mousedown', (e) => { if (e.button === 0) mouse.l = true; if (e.button === 2) mouse.r = true; });
addEventListener('mouseup', (e) => { if (e.button === 0) mouse.l = false; if (e.button === 2) mouse.r = false; });
cv.addEventListener('contextmenu', (e) => e.preventDefault());
cv.addEventListener('wheel', (e) => { cycleWeapon(e.deltaY > 0 ? 1 : -1); e.preventDefault(); }, { passive: false });

function allowed(i) { return !g.settings.banned.includes(WEAPONS[i].id); }
function selectWeapon(i) { if (allowed(i)) { g.weapon = i; updateWeaponsBar(); } }
function cycleWeapon(d) {
  for (let k = 1; k <= WEAPONS.length; k++) {
    const i = (g.weapon + d * k + WEAPONS.length * 10) % WEAPONS.length;
    if (allowed(i)) { g.weapon = i; break; }
  }
  updateWeaponsBar();
}

function sampleInput() {
  const k = (c) => keys.has(c);
  let b = 0;
  if (k('KeyA') || k('ArrowLeft')) b |= C.IN_LEFT;
  if (k('KeyD') || k('ArrowRight')) b |= C.IN_RIGHT;
  if (k('KeyW') || k('Space') || k('ArrowUp')) b |= C.IN_JUMP;
  if (k('KeyS') || k('ArrowDown')) b |= C.IN_DOWN;
  if (mouse.r || k('ShiftLeft') || k('ShiftRight')) b |= C.IN_HOOK;
  if (mouse.l) b |= C.IN_FIRE;
  const wpos = renderer.screenToWorld(mouse.x, mouse.y);
  const aim = Math.atan2(wpos.y - (g.me.y + g.offY), wpos.x - (g.me.x + g.offX));
  return { b, aim: Math.round(aim * 1000) / 1000, w: g.weapon };
}

// ---------------- ana döngü ----------------
let last = performance.now(), acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (!g.myId || !g.terrain) return;
  if (!allowed(g.weapon)) cycleWeapon(1);

  acc += dt;
  let steps = 0;
  while (acc >= C.DT && steps < 8) {
    acc -= C.DT; steps++;
    const inp = typing ? { b: 0, aim: g.me.aim, w: g.weapon } : sampleInput();
    inp.seq = ++g.seq;
    g.pending.push(inp);
    if (g.pending.length > 180) g.pending.shift();
    g.outbox.push([inp.seq, inp.b, inp.aim, inp.w]);
    g.prevX = g.me.x; g.prevY = g.me.y;
    if (g.meAlive && g.state === 'play') stepPlayer(g.me, inp, g.terrain, C.DT, true); // kazmayı da anında göster
  }
  if (acc > C.DT) acc = 0;
  if (g.outbox.length) { send({ t: 'in', i: g.outbox }); g.outbox = []; }

  // düzeltme ofsetini sönümle
  const decay = Math.pow(0.0005, dt);
  g.offX *= decay; g.offY *= decay;

  // çizilecek oyuncular
  const alpha = acc / C.DT;
  const list = [];
  const meR = g.roster.get(g.myId);
  if (g.meAlive && meR) {
    list.push({
      id: g.myId, name: meR.name, team: meR.team, hp: g.meHp, w: g.weapon,
      x: g.prevX + (g.me.x - g.prevX) * alpha + g.offX,
      y: g.prevY + (g.me.y - g.prevY) * alpha + g.offY,
      vx: g.me.vx, vy: g.me.vy, aim: g.me.aim, hs: g.me.hs, hx: g.me.hx, hy: g.me.hy,
    });
  }
  const rt = now - INTERP_DELAY;
  for (const [id, n] of g.net) {
    const s = sampleBuffer(n.buf, rt);
    const r = g.roster.get(id);
    if (!s || !s.alive || !r) continue;
    list.push({ id, name: r.name, team: r.team, ...s });
  }
  g.drawPlayers = list;

  // mermileri son bilinen hızla ileri taşı
  const pdt = Math.min(0.1, (now - g.projT) / 1000);
  const projs = g.projectiles.map((p) => ({ ...p, x: p.x + p.vx * pdt, y: p.y + p.vy * pdt }));

  // kamera
  if (g.meAlive) {
    const cx = g.me.x + g.offX, cy = g.me.y + g.offY;
    const look = renderer.screenToWorld(mouse.x, mouse.y);
    const tx = cx + (look.x - cx) * 0.25, ty = cy + (look.y - cy) * 0.25;
    const f = 1 - Math.pow(0.0001, dt);
    renderer.cam.x += (tx - renderer.cam.x) * f;
    renderer.cam.y += (ty - renderer.cam.y) * f;
  }

  renderer.draw({ myId: g.myId, drawPlayers: list, projectiles: projs }, dt);
  updateHud(now);
}
requestAnimationFrame(frame);

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function sampleBuffer(buf, t) {
  if (!buf.length) return null;
  if (t <= buf[0].t) return buf[0];
  for (let i = buf.length - 2; i >= 0; i--) {
    const a = buf[i], b = buf[i + 1];
    if (t >= a.t) {
      if (t > b.t) return b;
      // ölüm/doğma anında ışınlanmayı yumuşatma
      if (!a.alive || !b.alive || Math.hypot(b.x - a.x, b.y - a.y) > 150) return b;
      const k = (t - a.t) / (b.t - a.t || 1);
      return {
        ...b,
        x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k,
        vx: b.vx, vy: b.vy, aim: lerpAngle(a.aim, b.aim, k),
        hx: b.hs === a.hs ? a.hx + (b.hx - a.hx) * k : b.hx,
        hy: b.hs === a.hs ? a.hy + (b.hy - a.hy) * k : b.hy,
      };
    }
  }
  return buf[buf.length - 1];
}

setInterval(() => send({ t: 'ping', c: performance.now() }), 2000);

// ---------------- arayüz ----------------
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function span(name, team) { return `<b style="color:${C.TEAM_COLORS[team]}">${esc(name)}</b>`; }

function addFeed(html) {
  const d = document.createElement('div');
  d.innerHTML = html;
  $('feed').prepend(d);
  setTimeout(() => d.remove(), 6000);
  while ($('feed').children.length > 6) $('feed').lastChild.remove();
}

function addChat(m) {
  const d = document.createElement('div');
  d.innerHTML = `${span(m.name, m.team)}: ${esc(m.text)}`;
  $('chatLog').append(d);
  setTimeout(() => d.remove(), 12000);
  while ($('chatLog').children.length > 8) $('chatLog').firstChild.remove();
}
function openChat() { typing = true; keys.clear(); $('chatInput').classList.remove('hidden'); $('chatInput').value = ''; $('chatInput').focus(); }
function closeChat() { typing = false; $('chatInput').classList.add('hidden'); $('chatInput').blur(); }

function banner(title, sub = '') { $('banner').innerHTML = `${esc(title)}<small>${esc(sub)}</small>`; $('banner').classList.remove('hidden'); }
function hideBanner() { $('banner').classList.add('hidden'); }

function updateWeaponsBar() {
  $('weapons').innerHTML = WEAPONS.map((w, i) =>
    `<div class="${i === g.weapon ? 'sel' : ''} ${allowed(i) ? '' : 'ban'}" style="color:${w.color}"><i>${i + 1}</i>${esc(w.name)}</div>`).join('');
}

let lastHudSec = -1;
function updateHud(now) {
  $('score0').textContent = g.scores[0];
  $('score1').textContent = g.scores[1];
  const left = Math.max(0, g.endsAt - (Date.now() + g.clockOffset));
  const sec = Math.ceil(left / 1000);
  if (sec !== lastHudSec) {
    lastHudSec = sec;
    $('clock').firstChild.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    $('limit').textContent = `${g.settings.killLimit} leşe kadar`;
  }
  const hp = g.meAlive ? g.meHp : 0;
  $('hpBar').style.width = `${hp}%`;
  $('hpText').textContent = g.meAlive ? hp : 'Öldün';
  if (g.state === 'play') {
    if (!g.meAlive && g.deadUntil > now) banner('Öldün', `${Math.ceil((g.deadUntil - now) / 1000)} sn sonra yeniden doğacaksın`);
    else if (g.meAlive && $('banner').textContent.startsWith('Öldün')) hideBanner();
  }
}

function updateScoreboard() {
  const rows = [0, 1].map((team) => {
    const ps = [...g.roster.values()].filter((p) => p.team === team).sort((a, b) => b.kills - a.kills);
    return `<tr><th colspan="3" style="color:${C.TEAM_COLORS[team]}">${C.TEAM_NAMES[team]} · ${g.scores[team]}</th></tr>` +
      ps.map((p) => `<tr><td>${esc(p.name)}${p.id === g.hostId ? ' ★' : ''}${p.id === g.myId ? ' (sen)' : ''}</td><td>${p.kills} leş</td><td>${p.deaths} ölüm</td></tr>`).join('');
  }).join('');
  $('scoreboard').innerHTML = `<table>${rows}</table>`;
}

function updateMenu() {
  const isHost = g.myId === g.hostId;
  const host = g.roster.get(g.hostId);
  $('hostNote').textContent = isHost ? 'Lobinin yöneticisi sensin: ayarları sen değiştirebilirsin.' : `Ayarları lobi yöneticisi ${host ? host.name : ''} değiştirebilir.`;
  $('banList').innerHTML = WEAPONS.map((w) =>
    `<label><input type="checkbox" data-id="${w.id}" ${g.settings.banned.includes(w.id) ? 'checked' : ''} ${isHost ? '' : 'disabled'}> ${esc(w.name)} yasak</label>`).join('');
  if (document.activeElement !== $('killLimit')) $('killLimit').value = g.settings.killLimit;
  if (document.activeElement !== $('timeLimit')) $('timeLimit').value = g.settings.timeLimit;
  $('killLimit').disabled = $('timeLimit').disabled = !isHost;
  for (const b of document.querySelectorAll('#menu .host')) b.disabled = !isHost;
}

$('applyBtn').onclick = () => {
  const banned = [...document.querySelectorAll('#banList input:checked')].map((i) => i.dataset.id);
  if (banned.length >= WEAPONS.length) { alert('En az bir silah açık kalmalı.'); return; }
  send({ t: 'settings', banned, killLimit: +$('killLimit').value, timeLimit: +$('timeLimit').value });
};
$('restartBtn').onclick = () => send({ t: 'restart' });
$('shuffleBtn').onclick = () => send({ t: 'shuffle' });
$('teamBtn').onclick = () => send({ t: 'team' });
$('closeMenu').onclick = () => $('menu').classList.add('hidden');
$('copyBtn').onclick = async () => {
  const url = `${location.origin}${location.pathname}?oda=${g.roomCode}`;
  try { await navigator.clipboard.writeText(url); $('copyBtn').textContent = 'Kopyalandı!'; }
  catch { prompt('Bu bağlantıyı arkadaşlarına gönder:', url); }
  setTimeout(() => { $('copyBtn').textContent = 'Bağlantıyı kopyala'; }, 1500);
};
updateWeaponsBar();
