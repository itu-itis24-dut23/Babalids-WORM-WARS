// HTTP (oyun dosyaları) + WebSocket (oyun trafiği) sunucusu. Tek port yeterli.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from './room.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

// Sadece client/ ve shared/ klasörleri dışarı açılır.
function resolveFile(urlPath) {
  let p = decodeURIComponent(urlPath.split('?')[0]);
  if (p === '/') p = '/index.html';
  const base = p.startsWith('/shared/') ? ROOT : path.join(ROOT, 'client');
  const full = path.normalize(path.join(base, p));
  const allowed = [path.join(ROOT, 'client') + path.sep, path.join(ROOT, 'shared') + path.sep];
  if (!allowed.some((a) => full.startsWith(a))) return null;
  return full;
}

const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200); res.end('ok'); return; }
  let file;
  try { file = resolveFile(req.url); } catch { file = null; }
  if (!file) { res.writeHead(404); res.end('Bulunamadı'); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('Bulunamadı'); return; }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

const rooms = new Map();

function cleanCode(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'GENEL';
}
function cleanName(s) {
  return String(s || '').replace(/[<>]/g, '').trim().slice(0, 16) || 'Oyuncu';
}

const wss = new WebSocketServer({ server, maxPayload: 16 * 1024, perMessageDeflate: false });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  let room = null;
  let player = null;

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (!player) {
      if (m.t !== 'join') return;
      const code = cleanCode(m.room);
      room = rooms.get(code);
      if (!room) {
        room = new Room(code, (r) => rooms.delete(r.code));
        rooms.set(code, room);
      }
      player = room.addPlayer(ws, cleanName(m.name));
      if (!player) {
        ws.send(JSON.stringify({ t: 'full' }));
        ws.close();
      }
      return;
    }
    room.onMessage(player, m);
  });

  ws.on('close', () => {
    if (room && player) room.removePlayer(player);
  });
});

// Ölü bağlantıları temizle
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 10000);

server.listen(PORT, () => {
  console.log(`Kanca Arena çalışıyor: http://localhost:${PORT}`);
});
