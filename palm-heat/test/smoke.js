'use strict';
// Starts the real server, joins over WebSocket with one human and two bots,
// and plays a full 10-round game with a simple human strategy.
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');

const PORT = 18000 + Math.floor(Math.random() * 1000);
const srv = spawn(process.execPath, [process.env.SERVER_ENTRY || path.join(__dirname, '..', 'server', 'index.js')], {
  env: { ...process.env, PORT: String(PORT), BOT_DELAY_MS: '1' }, stdio: ['ignore', 'pipe', 'inherit'],
});
const done = (code, msg) => { console.log(msg); srv.kill(); process.exit(code); };
setTimeout(() => done(1, 'smoke: timed out'), 90000);

function get(p) {
  return new Promise((res, rej) => http.get(`http://localhost:${PORT}${p}`, (r) => {
    let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => res({ status: r.statusCode, body: b }));
  }).on('error', rej));
}

srv.stdout.once('data', async () => {
  const health = await get('/healthz');
  const page = await get('/r/ABCDE');
  const meta = JSON.parse((await get('/api/meta')).body);
  const font = await get('/fonts/bungee.woff2');
  if (health.body !== 'ok' || !page.body.includes('Palm Heat') || meta.SQUARES.length !== 32 || font.status !== 200) {
    return done(1, 'smoke: http checks failed');
  }
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  let me = null, started = false, moves = 0, lastKey = '';
  const send = (m) => ws.send(JSON.stringify(m));
  ws.on('open', () => send({ t: 'create', name: 'Tester' }));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'error') console.log('server said:', m.msg);
    if (m.t === 'seated') { me = m.id; send({ t: 'addBot' }); send({ t: 'addBot' }); send({ t: 'setRounds', rounds: 15 }); return; }
    if (m.t !== 'room') return;
    if (!m.game) {
      if (m.lobby.seats.length === 3 && m.lobby.rounds === 15 && !started) { started = true; send({ t: 'start' }); }
      return;
    }
    const g = m.game;
    if (g.phase === 'over') {
      const w = g.players.find((p) => p.id === g.winner);
      return done(0, `smoke ok: ${w.name} won in round ${g.round}, ${moves} human moves`);
    }
    if (g.waitingOn !== me) return;
    const p = g.players.find((x) => x.id === me);
    let mv;
    if (g.trade && g.trade.to === me) mv = { type: 'respondTrade', accept: false };
    else if (g.phase === 'roll') mv = p.inLockup && p.cash > 100 ? { type: 'bail' } : { type: 'roll' };
    else if (g.phase === 'buy') mv = { type: p.cash > 400 ? 'buy' : 'pass' };
    else if (g.phase === 'heist') mv = { type: 'heist', go: p.heat < 2 };
    else mv = { type: 'end' };
    const key = JSON.stringify(mv) + (g.log.length ? g.log[g.log.length - 1].n : 0);
    if (key === lastKey) return;
    lastKey = key;
    moves++;
    send({ t: 'move', move: mv });
  });
});
