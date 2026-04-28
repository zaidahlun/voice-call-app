/**
 * Signaling Server untuk WebRTC Voice Call
 * - Serves static files dari folder public/
 * - WebSocket relay untuk: register, call-offer, call-answer, call-reject, call-end, ice-candidate
 *
 * Mengimplementasikan tahap B (Connect ke Signaling Server) dari flowchart.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/* ---------- HTTP server (static files) ---------- */
const server = http.createServer((req, res) => {
  let urlPath = req.url.split('?')[0];
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.join(PUBLIC_DIR, urlPath);

  // prevent path traversal
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); return res.end('Forbidden');
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not Found');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

/* ---------- WebSocket signaling ---------- */
const wss = new WebSocketServer({ server });

/** userId -> WebSocket */
const users = new Map();

function send(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function relay(toId, payload) {
  const target = users.get(toId);
  if (target) send(target, payload);
}

function broadcastUserList() {
  const list = Array.from(users.keys());
  const payload = { type: 'user-list', users: list };
  users.forEach((ws) => send(ws, payload));
}

function genId() {
  return 'user-' + Math.random().toString(36).slice(2, 7);
}

wss.on('connection', (ws) => {
  let userId = null;
  console.log('[ws] new connection');

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    switch (msg.type) {
      /* ---- C: User Login / Get ID ---- */
      case 'register': {
        let id = (msg.userId || '').trim();
        if (!id) id = genId();
        // jika sudah ada, tambahkan suffix
        if (users.has(id)) id = id + '-' + Math.random().toString(36).slice(2, 4);
        userId = id;
        users.set(userId, ws);
        send(ws, { type: 'registered', userId });
        broadcastUserList();
        console.log(`[ws] registered: ${userId}`);
        break;
      }

      /* ---- J/Q: Forward offer / answer ---- */
      /* ---- M: forward call-reject; T: forward ICE; X/Y: forward call-end ---- */
      case 'call-offer':
      case 'call-answer':
      case 'call-reject':
      case 'call-end':
      case 'ice-candidate': {
        if (!msg.to) return;
        relay(msg.to, { ...msg, from: userId });
        break;
      }

      default:
        // ignore
        break;
    }
  });

  ws.on('close', () => {
    if (userId) {
      users.delete(userId);
      broadcastUserList();
      console.log(`[ws] disconnected: ${userId}`);
    }
  });

  ws.on('error', (e) => console.error('[ws] error:', e.message));
});

server.listen(PORT, () => {
  console.log(`\n  Voice Call App running:`);
  console.log(`  → http://localhost:${PORT}\n`);
  console.log(`  Buka di 2 browser tab / device berbeda untuk test.\n`);
});
