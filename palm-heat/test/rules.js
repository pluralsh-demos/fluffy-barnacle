'use strict';
const assert = require('assert');
const { createGame, applyMove, whoActs } = require('../server/engine');
const { SQUARES } = require('../server/board');

// rng that replays a fixed list of d6 results (as 0..1 values), then 0.
function dice(...rolls) {
  const q = rolls.map((r) => (r - 1) / 6 + 0.01);
  return () => (q.length ? q.shift() : 0.01);
}
function setup(rolls = [], opts = {}) {
  const g = createGame([{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Bo' }], { rng: () => 0.01, rounds: 0, ...opts });
  g.turn = 0; g.phase = 'roll';
  g.rng = dice(...rolls);
  return g;
}
const [A, B] = [0, 1];
const own = (g, i, pid, extra = {}) => Object.assign(g.props[i], { owner: pid, ...extra });

// Passing Payday pays $200 and cools heat; buying works.
{
  const g = setup([3, 4]);
  g.players[A].pos = 30; g.players[A].heat = 2;
  applyMove(g, 'a', { type: 'roll' }); // 30 + 7 = 37 -> 5 (Mangrove Marina)
  assert.strictEqual(g.players[A].pos, 5);
  assert.strictEqual(g.players[A].cash, 1700);
  assert.strictEqual(g.players[A].heat, 1);
  assert.strictEqual(g.phase, 'buy');
  applyMove(g, 'a', { type: 'buy' });
  assert.strictEqual(g.props[5].owner, 'a');
  assert.strictEqual(g.phase, 'end');
}

// Rent doubles on a full set; upgrades must be even; marina rent scales.
{
  const g = setup([1, 2]);
  own(g, 1, 'b'); own(g, 3, 'b');
  applyMove(g, 'a', { type: 'roll' }); // 0 -> 3 Airboat Tours: 4 * 2
  assert.strictEqual(g.players[A].cash, 1500 - 8);
  assert.strictEqual(g.players[B].cash, 1500 + 8);
  applyMove(g, 'a', { type: 'end' });
  applyMove(g, 'b', { type: 'build', sq: 1 });
  assert.throws(() => applyMove(g, 'b', { type: 'build', sq: 1 }), /evenly/);
  applyMove(g, 'b', { type: 'build', sq: 3 });
  assert.throws(() => applyMove(g, 'b', { type: 'mortgage', sq: 1 }), /Sell the upgrades/);
  assert.throws(() => applyMove(g, 'b', { type: 'trade', to: 'a', give: [1], get: [] }), /Sell the upgrades/);
}
{
  const g = setup([2, 3]);
  own(g, 5, 'b'); own(g, 14, 'b'); own(g, 21, 'b');
  applyMove(g, 'a', { type: 'roll' }); // -> 5, three marinas = 100
  assert.strictEqual(g.players[A].cash, 1400);
}

// Heist: inside man always succeeds; a failed heist at heat 3 busts you.
{
  const g = setup([6, 6]);
  g.players[A].pos = 0; g.players[A].cards.push({ kind: 'inside', deck: 'burner', idx: g.decks.burner.pop() });
  g.rng = dice(6, 6); // 12 -> Armored Truck
  applyMove(g, 'a', { type: 'roll' });
  assert.strictEqual(g.phase, 'heist');
  applyMove(g, 'a', { type: 'heist', go: true });
  assert.strictEqual(g.players[A].cash, 1650);
  assert.strictEqual(g.players[A].heat, 1);
  assert.strictEqual(g.phase, 'roll'); // rolled doubles, goes again
}
{
  const g = setup([5, 6, 1, 2]); // 11 -> wait, need 12: use pos
  g.players[A].pos = 1; g.players[A].heat = 3;
  g.rng = dice(5, 6, 1, 2); // 1 + 11 = 12, heist dice 1+2 = fail
  applyMove(g, 'a', { type: 'roll' });
  applyMove(g, 'a', { type: 'heist', go: true });
  assert.strictEqual(g.players[A].inLockup, true);
  assert.strictEqual(g.players[A].pos, 8);
  assert.strictEqual(g.players[A].heat, 2);
  assert.strictEqual(g.phase, 'end');
}

// Lockup: three missed doubles forces bail; bribes lower heat.
{
  const g = setup();
  g.players[A].inLockup = true; g.players[A].pos = 8;
  for (const r of [[1, 2], [3, 4]]) {
    g.rng = dice(...r);
    applyMove(g, 'a', { type: 'roll' });
    assert.strictEqual(g.players[A].inLockup, true);
    g.phase = 'roll'; g.turn = 0;
  }
  g.rng = dice(1, 3);
  applyMove(g, 'a', { type: 'roll' });
  assert.strictEqual(g.players[A].inLockup, false);
  assert.strictEqual(g.players[A].pos, 12);
  assert.strictEqual(g.players[A].cash, 1450);
}
{
  const g = setup();
  g.players[A].heat = 3;
  applyMove(g, 'a', { type: 'bribe' });
  assert.strictEqual(g.players[A].heat, 2);
  assert.strictEqual(g.players[A].cash, 1400);
}

// Trades: offer, answer, transfer.
{
  const g = setup();
  own(g, 9, 'b');
  applyMove(g, 'a', { type: 'trade', to: 'b', give: [], get: [9], giveCash: 300, getCash: 0 });
  assert.strictEqual(whoActs(g), 'b');
  assert.throws(() => applyMove(g, 'a', { type: 'roll' }), /Wait for the answer/);
  applyMove(g, 'b', { type: 'respondTrade', accept: true });
  assert.strictEqual(g.props[9].owner, 'a');
  assert.strictEqual(g.players[A].cash, 1200);
  assert.strictEqual(g.players[B].cash, 1800);
  assert.strictEqual(whoActs(g), 'a');
}

// Can't pay: upgrades sold, then mortgages, then bankruptcy hands everything to the creditor.
{
  const g = setup([1, 2]);
  own(g, 1, 'b'); own(g, 3, 'b', { level: 4 });
  g.props[1].level = 3;
  own(g, 30, 'a', { level: 0 });
  g.players[A].cash = 10;
  applyMove(g, 'a', { type: 'roll' }); // rent 320 at Airboat Tours
  assert(g.players[A].out);
  assert.strictEqual(g.props[30].owner, 'b');
  assert.strictEqual(g.props[30].mortgaged, true);
  assert.strictEqual(g.winner, 'b');
  assert.strictEqual(g.phase, 'over');
}

// Round limit: richest wins.
{
  const g = setup([], { rounds: 1 });
  g.players[B].cash = 5000;
  g.rng = dice(1, 2);
  applyMove(g, 'a', { type: 'roll' });
  if (g.phase === 'buy') applyMove(g, 'a', { type: 'pass' });
  applyMove(g, 'a', { type: 'end' });
  g.rng = dice(1, 2);
  applyMove(g, 'b', { type: 'roll' });
  if (g.phase === 'buy') applyMove(g, 'b', { type: 'pass' });
  applyMove(g, 'b', { type: 'end' });
  assert.strictEqual(g.phase, 'over');
  assert.strictEqual(g.winner, 'b');
}
assert.strictEqual(SQUARES.length, 32);
console.log('rules ok');
