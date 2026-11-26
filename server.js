const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const rooms = new Map();

function send(ws, data) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(data));
}
function makeCode() {
  let code;
  do { code = String(Math.floor(100000 + Math.random() * 900000)); }
  while (rooms.has(code));
  return code;
}
function removeClient(ws) {
  const room = ws.roomCode && rooms.get(ws.roomCode);
  if (!room) return;
  if (room.host === ws) {
    if (room.guest) send(room.guest, { type: 'peer-left' });
    rooms.delete(ws.roomCode);
  } else if (room.guest === ws) {
    room.guest = null;
    send(room.host, { type: 'peer-left' });
  }
}
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, service: 'jojo-chess-server', rooms: rooms.size }));
  }
  const file = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const full = path.resolve(PUBLIC_DIR, file);
  if (!full.startsWith(PUBLIC_DIR + path.sep) && full !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    const ext = path.extname(full);
    const type = ext === '.html' ? 'text/html; charset=utf-8' : 'application/octet-stream';
    res.writeHead(200, { 'content-type': type });
    res.end(data);
  });
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/ws') { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});
wss.on('connection', ws => {
  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return send(ws, { type: 'error', message: 'Некорректный пакет' }); }
    if (msg.type === 'create-room') {
      if (ws.roomCode) return;
      const code = makeCode();
      const room = { host: ws, guest: null, snapshot: msg.snapshot || null };
      rooms.set(code, room);
      ws.roomCode = code; ws.role = 'host';
      return send(ws, { type: 'room-created', code });
    }
    if (msg.type === 'join-room') {
      const code = String(msg.code || '');
      const room = rooms.get(code);
      if (!room) return send(ws, { type: 'error', message: 'Комната не найдена. Проверь код.' });
      if (room.guest) return send(ws, { type: 'error', message: 'В комнате уже есть второй игрок.' });
      room.guest = ws; ws.roomCode = code; ws.role = 'guest';
      send(ws, { type: 'joined', code, snapshot: room.snapshot });
      send(room.host, { type: 'peer-joined' });
      return;
    }
    if (msg.type === 'state') {
      const room = ws.roomCode && rooms.get(ws.roomCode);
      if (!room) return send(ws, { type: 'error', message: 'Ты не находишься в комнате.' });
      room.snapshot = msg.data;
      const other = ws === room.host ? room.guest : room.host;
      if (other) send(other, { type: 'state', data: msg.data });
    }
  });
  ws.on('close', () => removeClient(ws));
  ws.on('error', () => removeClient(ws));
});
server.listen(PORT, '0.0.0.0', () => {
  console.log(`JOJO CHESS server listening on http://0.0.0.0:${PORT}`);
});
