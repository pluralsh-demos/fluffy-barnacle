'use strict';
// HTTP static server + WebSocket game rooms. All state lives in memory, so
// run a single replica.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { createGame, applyMove, viewFor, whoActs, GameError } = require('./engine');
const { botMove, safeMove } = require('./bots');
const { RULES, SQUARES, GROUPS, KEEP_CARDS } = require('./board');

const PORT = Number(process.env.PORT) || 8080;
const PUBLIC = path.join(__dirname, '..', 'public');
const BOT_DELAY = Number(process.env.BOT_DELAY_MS ?? 1100);
const ROOM_TTL = 1000 * 60 * 60 * 3;
const BOT_NAMES = ['Dex', 'Marisol', 'Tiny Ray', 'Coco', 'Buck', 'Yolanda', 'Sal', 'Nadia'];
const TRADE_TIMEOUT = 120000;
const ROUND_CHOICES = [0, 15, 25, 40];

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  if (url.pathname === '/api/meta') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ SQUARES, GROUPS, RULES, KEEP_CARDS, ROUND_CHOICES }));
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || /^\/r\/[A-Z0-9]+$/i.test(rel)) rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('Not found'); }
    const ext = path.extname(file);
    res.writeHead(200, {
      'content-type': TYPES[ext] || 'application/octet-stream',
      'cache-control': ext === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    res.end(data);
  });
});

// ---------- rooms ----------
const rooms = new Map();
const newId = () => crypto.randomBytes(9).toString('base64url');
function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do { code = Array.from({ length: 5 }, () => A[crypto.randomInt(A.length)]).join(''); } while (rooms.has(code));
  return code;
}
const cleanName = (s, fallback) => String(s || '').replace(/[^\p{L}\p{N} .'_-]/gu, '').trim().slice(0, 18) || fallback;

function makeRoom() {
  const room = { code: newCode(), seats: [], hostId: null, game: null, timer: null, tradeTimer: null, rounds: RULES.defaultRounds, touched: Date.now() };
  rooms.set(room.code, room);
  return room;
}

function send(ws, msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }

function lobbyView(room) {
  return {
    code: room.code, hostId: room.hostId, started: !!room.game, rounds: room.rounds,
    seats: room.seats.map((s) => ({ id: s.id, name: s.name, bot: s.bot, connected: s.bot || !!s.ws })),
    maxPlayers: RULES.maxPlayers,
  };
}

function broadcast(room) {
  room.touched = Date.now();
  const lobby = lobbyView(room);
  for (const s of room.seats) {
    if (!s.ws) continue;
    send(s.ws, { t: 'room', lobby, game: room.game ? viewFor(room.game, s.id) : null });
  }
  scheduleBot(room);
}

function scheduleBot(room) {
  clearTimeout(room.timer);
  const g = room.game;
  if (!g || g.phase === 'over') return;
  // A human who ignores a trade offer auto-declines it, so nobody hangs.
  const tradeKey = g.trade ? g.trade.n : null;
  if (tradeKey !== room.tradeKey) {
    clearTimeout(room.tradeTimer);
    room.tradeKey = tradeKey;
    const target = g.trade && room.seats.find((s) => s.id === g.trade.to);
    if (target && !target.bot) {
      room.tradeTimer = setTimeout(() => {
        if (room.game !== g || !g.trade || g.trade.n !== tradeKey) return;
        try { applyMove(g, target.id, { type: 'respondTrade', accept: false }); broadcast(room); } catch (e) { console.warn(e.message); }
      }, TRADE_TIMEOUT);
    }
  }
  const pid = whoActs(g);
  const seat = room.seats.find((s) => s.id === pid);
  if (!seat || !seat.bot) return;
  room.timer = setTimeout(() => {
    if (room.game !== g || whoActs(g) !== pid) return;
    try { applyMove(g, pid, botMove(g, pid)); } catch (e) {
      console.warn('bot fallback:', e.message);
      try { applyMove(g, pid, safeMove(g, pid)); } catch (e2) { console.error('bot stuck:', e2); return; }
    }
    broadcast(room);
  }, BOT_DELAY);
}

function startGame(room) {
  room.game = createGame(room.seats.map((s) => ({ id: s.id, name: s.name, bot: s.bot })), { rounds: room.rounds });
}

// ---------- sockets ----------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

wss.on('connection', (ws) => {
  let room = null;
  let seat = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  const err = (msg) => send(ws, { t: 'error', msg });

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return err('Bad message.'); }
    if (!m || typeof m.t !== 'string') return err('Bad message.');

    if (m.t === 'create' || m.t === 'join') {
      if (seat) return err('Already seated.');
      if (m.t === 'create') room = makeRoom();
      else {
        room = rooms.get(String(m.code || '').toUpperCase().trim());
        if (!room) return err('No game with that code. Check it and try again.');
      }
      seat = m.token && room.seats.find((s) => s.token === m.token && !s.bot);
      if (seat) {
        if (seat.ws && seat.ws !== ws) { send(seat.ws, { t: 'kicked', msg: 'You opened this game in another tab.' }); seat.ws.close(); }
      } else {
        if (room.game) { room = null; return err('That game has already started.'); }
        if (room.seats.length >= RULES.maxPlayers) { room = null; return err('That table is full.'); }
        seat = { id: newId(), token: newId(), name: cleanName(m.name, 'Player ' + (room.seats.length + 1)), bot: false };
        room.seats.push(seat);
        if (!room.hostId) room.hostId = seat.id;
      }
      seat.ws = ws;
      send(ws, { t: 'seated', code: room.code, token: seat.token, id: seat.id });
      return broadcast(room);
    }

    if (!room || !seat) return err('Join a game first.');
    const isHost = room.hostId === seat.id;

    switch (m.t) {
      case 'addBot': {
        if (!isHost) return err('Only the host can add bots.');
        if (room.game) return err('The game has started.');
        if (room.seats.length >= RULES.maxPlayers) return err('The table is full.');
        const used = new Set(room.seats.map((s) => s.name));
        const name = BOT_NAMES.find((n) => !used.has(n)) || 'Bot';
        room.seats.push({ id: newId(), token: null, name, bot: true, ws: null });
        return broadcast(room);
      }
      case 'removeSeat': {
        if (!isHost || room.game) return err('Only the host can do that before the game.');
        const target = room.seats.find((s) => s.id === m.id);
        if (!target || target.id === seat.id) return err('Pick another seat.');
        room.seats = room.seats.filter((s) => s !== target);
        if (target.ws) { send(target.ws, { t: 'kicked', msg: 'The host removed you from the table.' }); target.ws.close(); }
        return broadcast(room);
      }
      case 'setRounds': {
        if (!isHost || (room.game && room.game.phase !== 'over')) return err('Only the host can change this before the game.');
        const n = Number(m.rounds);
        if (!ROUND_CHOICES.includes(n)) return err('Pick one of the offered game lengths.');
        room.rounds = n;
        return broadcast(room);
      }
      case 'rename': {
        if (room.game) return err('Names are locked once the game starts.');
        seat.name = cleanName(m.name, seat.name);
        return broadcast(room);
      }
      case 'start': {
        if (!isHost) return err('Only the host can start.');
        if (room.game && room.game.phase !== 'over') return err('The game is already running.');
        if (room.seats.length < RULES.minPlayers) return err('Add a player or a bot first.');
        startGame(room);
        return broadcast(room);
      }
      case 'move': {
        if (!room.game) return err('The game has not started.');
        try { applyMove(room.game, seat.id, m.move); } catch (e) {
          if (e instanceof GameError) return err(e.message);
          console.error(e);
          return err('Something went wrong with that move.');
        }
        return broadcast(room);
      }
      case 'leave': {
        if (!room.game) {
          room.seats = room.seats.filter((s) => s !== seat);
          if (room.hostId === seat.id) room.hostId = (room.seats.find((s) => !s.bot) || {}).id || null;
        }
        seat.ws = null;
        const r = room; room = null; seat = null;
        if (!r.seats.some((s) => !s.bot)) { clearTimeout(r.timer); clearTimeout(r.tradeTimer); rooms.delete(r.code); } else broadcast(r);
        return send(ws, { t: 'left' });
      }
      default: return err('Unknown message.');
    }
  });

  ws.on('close', () => {
    if (seat && seat.ws === ws) {
      seat.ws = null;
      if (room) broadcast(room);
    }
  });
});

// keepalive + room cleanup
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
  const now = Date.now();
  for (const [code, room] of rooms) {
    const anyone = room.seats.some((s) => s.ws);
    if (!anyone && now - room.touched > ROOM_TTL) { clearTimeout(room.timer); clearTimeout(room.tradeTimer); rooms.delete(code); }
  }
}, 30000).unref();

server.listen(PORT, () => console.log(`Palm Heat listening on :${PORT}`));

function shutdown() {
  console.log('shutting down');
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

module.exports = { server, rooms };
