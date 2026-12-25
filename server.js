// Serves the site and introduces two browsers to each other.
// File data never passes through here: only WebRTC offers, answers and ICE candidates do.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomInt } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0/O or 1/I
const CODE_LENGTH = 8;
const MAX_ROOMS = 10_000;
const MAX_FAILED_JOINS = 10;

const PAGES = {
  '/': ['index.html', 'text/html'],
  '/transfer': ['transfer.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/home.js': ['home.js', 'text/javascript'],
  '/app.js': ['app.js', 'text/javascript'],
  '/particles.js': ['particles.js', 'text/javascript'],
  '/sha256.js': ['sha256.js', 'text/javascript'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/fonts/geist.woff2': ['fonts/geist.woff2', 'font/woff2'],
  '/fonts/geist-mono.woff2': ['fonts/geist-mono.woff2', 'font/woff2'],
};

const HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-cache',
};

function iceServers() {
  const { STUN_URLS, TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL } = process.env;
  const split = (s) => s.split(',').map((u) => u.trim()).filter(Boolean);
  const servers = [
    { urls: split(STUN_URLS || 'stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478') },
  ];
  if (TURN_URLS) {
    servers.push({ urls: split(TURN_URLS), username: TURN_USERNAME, credential: TURN_CREDENTIAL });
  }
  return servers;
}

function lanAddress() {
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    if (/^(docker|br-|veth|vEthernet|virbr|utun|tun|tailscale)/i.test(name)) continue;
    const found = addresses.find((a) => a.family === 'IPv4' && !a.internal);
    if (found) return found.address;
  }
  return null;
}

async function handleRequest(req, res) {
  const send = (status, type, body) => {
    res.writeHead(status, { ...HEADERS, 'Content-Type': type });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain', 'Method not allowed');

  let url;
  try {
    url = new URL(req.url, 'http://internal');
  } catch {
    return send(400, 'text/plain', 'Bad request');
  }

  if (url.pathname === '/healthz') return send(200, 'text/plain', 'ok');

  if (url.pathname === '/config.json') {
    // A phone can't open "localhost", so local runs put the LAN address in the invite.
    const [, host, port = '80'] = /^(localhost|127\.0\.0\.1)(?::(\d+))?$/.exec(req.headers.host ?? '') ?? [];
    const lan = host && lanAddress();
    return send(200, 'application/json', JSON.stringify({
      iceServers: iceServers(),
      lanOrigin: lan ? `http://${lan}:${port}` : null,
    }));
  }

  if (url.pathname === '/qr.json') {
    const text = url.searchParams.get('text') ?? '';
    if (!text || text.length > 300) return send(400, 'text/plain', 'Bad request');
    const { modules } = QRCode.create(text);
    return send(200, 'application/json', JSON.stringify({
      size: modules.size,
      cells: Array.from(modules.data, (dark) => (dark ? '1' : '0')).join(''),
    }));
  }

  const page = Object.hasOwn(PAGES, url.pathname) && PAGES[url.pathname];
  if (!page) return send(404, 'text/plain', 'Not found');
  const body = await readFile(new URL(`./public/${page[0]}`, import.meta.url));
  send(200, page[1].startsWith('text/') ? `${page[1]}; charset=utf-8` : page[1], body);
}

export function createApp({ roomTtlMs = 5 * 60_000 } = {}) {
  const server = createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      console.error(error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  const rooms = new Map(); // code -> { code, host, guest, timer }
  const wss = new WebSocketServer({ server, path: '/signal', maxPayload: 64 * 1024 });

  const send = (socket, message) => {
    if (socket?.readyState === 1) socket.send(JSON.stringify(message));
  };
  const other = (room, socket) => (room.host === socket ? room.guest : room.host);

  function closeRoom(room) {
    clearTimeout(room.timer);
    rooms.delete(room.code);
    if (room.host) room.host.room = null;
    if (room.guest) room.guest.room = null;
  }

  function newCode() {
    let code;
    do {
      code = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    } while (rooms.has(code));
    return code;
  }

  function handleMessage(socket, message) {
    if (message.type === 'create' && !socket.room) {
      if (rooms.size >= MAX_ROOMS) return send(socket, { type: 'error', reason: 'busy' });
      const room = { code: newCode(), host: socket, guest: null };
      room.timer = setTimeout(() => {
        send(socket, { type: 'error', reason: 'expired' });
        closeRoom(room);
      }, roomTtlMs);
      rooms.set(room.code, room);
      socket.room = room;
      return send(socket, { type: 'created', code: room.code, ttl: roomTtlMs });
    }

    if (message.type === 'join' && !socket.room) {
      const room = rooms.get(String(message.code));
      if (!room || room.guest) {
        send(socket, { type: 'error', reason: 'not-found' });
        socket.failedJoins += 1;
        if (socket.failedJoins >= MAX_FAILED_JOINS) socket.close();
        return;
      }
      clearTimeout(room.timer);
      room.guest = socket;
      socket.room = room;
      send(socket, { type: 'joined' });
      return send(room.host, { type: 'peer-joined' });
    }

    if (message.type === 'signal' && socket.room) {
      send(other(socket.room, socket), { type: 'signal', data: message.data });
    }
  }

  wss.on('connection', (socket) => {
    socket.alive = true;
    socket.room = null;
    socket.failedJoins = 0;
    socket.on('pong', () => { socket.alive = true; });
    socket.on('error', () => {}); // 'close' always follows
    socket.on('message', (raw) => {
      let message;
      try {
        message = JSON.parse(raw);
      } catch {
        return;
      }
      if (message && typeof message === 'object') handleMessage(socket, message);
    });
    socket.on('close', () => {
      const { room } = socket;
      if (!room) return;
      send(other(room, socket), { type: 'peer-left' });
      closeRoom(room);
    });
  });

  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.alive) {
        socket.terminate();
        continue;
      }
      socket.alive = false;
      socket.ping();
    }
  }, 30_000);
  server.on('close', () => clearInterval(heartbeat));

  return { server, wss };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 3000;
  createApp().server.listen(port, () => {
    const lan = lanAddress();
    console.log(`DropFile is running at http://localhost:${port}`);
    if (lan) console.log(`On your network:       http://${lan}:${port}`);
  });
}
