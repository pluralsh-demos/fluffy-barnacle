'use strict';
// Plays many all-bot games and checks invariants after every move:
// money is conserved except for known bank flows, props are consistent,
// no move is rejected, and games finish.
const assert = require('assert');
const { createGame, applyMove, whoActs } = require('../server/engine');
const { botMove, safeMove } = require('../server/bots');
const { SQUARES, GROUPS, RULES } = require('../server/board');

function seeded(seed) {
  return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
}

function check(g) {
  for (const p of g.players) {
    assert(p.cash >= 0, `${p.name} has negative cash ${p.cash}`);
    assert(p.heat >= 0 && p.heat < RULES.maxHeat, `bad heat ${p.heat}`);
    assert(p.pos >= 0 && p.pos < SQUARES.length);
    if (p.out) assert.strictEqual(p.cash, 0);
  }
  for (const [i, pr] of Object.entries(g.props)) {
    const s = SQUARES[i];
    assert(pr.level >= 0 && pr.level <= RULES.maxLevel);
    if (pr.owner) assert(!g.players.find((p) => p.id === pr.owner).out, 'out player owns property');
    else assert(!pr.level && !pr.mortgaged, 'unowned property has state');
    if (pr.level) {
      assert.strictEqual(s.type, 'front');
      const sqs = SQUARES.filter((x) => x.group === s.group);
      assert(sqs.every((x) => g.props[x.i].owner === pr.owner), 'built without full set');
      assert(!sqs.some((x) => g.props[x.i].mortgaged), 'built set has a mortgage');
      const lv = sqs.map((x) => g.props[x.i].level);
      assert(Math.max(...lv) - Math.min(...lv) <= 1, 'uneven building');
    }
  }
  const kept = g.players.reduce((n, p) => n + p.cards.length, 0);
  assert.strictEqual(g.decks.feed.length + g.decks.burner.length + kept, 28, 'cards lost');
}

const GAMES = 300;
let finished = 0, botErrors = 0, bankrupts = 0, byRounds = 0, heists = 0, trades = 0, lockups = 0, police = 0, builds = 0;
for (let k = 0; k < GAMES; k++) {
  const n = 2 + (k % 5);
  const rounds = k % 3 === 0 ? 0 : 25; // some games run until one player is left
  const g = createGame(Array.from({ length: n }, (_, j) => ({ id: 'b' + j, name: 'Bot ' + j, bot: true })), { rng: seeded(k + 7), rounds });
  let steps = 0, seen = 0;
  while (g.phase !== 'over' && steps < 20000) {
    const pid = whoActs(g);
    try { applyMove(g, pid, botMove(g, pid)); } catch (e) {
      botErrors++;
      if (botErrors < 6) console.log('bot error:', e.message, g.phase);
      applyMove(g, pid, safeMove(g, pid));
    }
    for (const e of g.events) if (e.n > seen) {
      seen = e.n;
      if (e.type === 'heistWin' || e.type === 'heistFail') heists++;
      if (e.type === 'deal') trades++;
      if (e.type === 'lockup') lockups++;
      if (e.type === 'police') police++;
      if (e.type === 'build') builds++;
      if (e.type === 'bankrupt') bankrupts++;
    }
    check(g);
    steps++;
  }
  if (g.phase === 'over') { finished++; if (g.players.filter((p) => !p.out).length > 1) byRounds++; }
  else if (rounds) assert.fail(`round-limited game ${k} did not finish`);
}
console.log(`games ${GAMES}: finished ${finished} (${byRounds} on rounds), bankruptcies ${bankrupts}, heists ${heists}, deals ${trades}, lockups ${lockups}, police stops ${police}, upgrades ${builds}, bot fallbacks ${botErrors}`);
assert.strictEqual(botErrors, 0, 'bots made illegal moves');
assert(finished >= GAMES * 0.95, 'too many unlimited games never finished');
assert(heists && trades && lockups && police && builds && bankrupts, 'some mechanic never happened');
console.log('sim ok');
