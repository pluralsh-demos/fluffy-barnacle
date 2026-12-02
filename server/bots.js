'use strict';
// Greedy bots. botMove() returns one move for the bot the game is waiting
// on; the server falls back to safeMove() if the engine rejects it.
const { SQUARES, GROUPS, RULES } = require('./board');
const { helpers } = require('./engine');
const { ownsGroup, groupSquares, owned, groupBuilt } = helpers;

const RESERVE = 150;
const memo = new WeakMap(); // game -> { offers: Map(key -> round) }
const memoFor = (g) => { if (!memo.has(g)) memo.set(g, { offers: new Map() }); return memo.get(g); };

// How much a property is worth to `pid` if they receive it (+) or give it away (-).
function valueOf(g, pid, i, receiving, otherId) {
  const s = SQUARES[i];
  let v = g.props[i].mortgaged ? s.price / 2 : s.price;
  if (s.type !== 'front') {
    const mine = owned(g, pid).filter((j) => SQUARES[j].type === s.type && j !== i).length;
    return v * (1 + 0.25 * mine);
  }
  const sqs = groupSquares(s.group);
  const mineOthers = sqs.filter((j) => j !== i && g.props[j].owner === pid).length;
  if (receiving) {
    if (mineOthers === sqs.length - 1) v += s.price * 1.5;
    else v += s.price * 0.3 * mineOthers;
  } else {
    const theirsOthers = sqs.filter((j) => j !== i && g.props[j].owner === otherId).length;
    if (theirsOthers === sqs.length - 1) v += s.price * 1.1;
    v += s.price * 0.3 * mineOthers;
  }
  return v;
}

function judgeTrade(g, bot, t) {
  // From the bot's side: it receives t.give + t.giveCash, gives t.get + t.getCash.
  let net = t.giveCash - t.getCash;
  for (const i of t.give) net += valueOf(g, bot.id, i, true, t.from);
  for (const i of t.get) net -= valueOf(g, bot.id, i, false, t.from);
  if (bot.cash - t.getCash < RESERVE / 2) return false;
  return net > 10;
}

function manage(g, bot, phase) {
  // Cool off when the heat is dangerous.
  if (bot.heat >= 4 && bot.cash >= RULES.bribe + 300) return { type: 'bribe' };

  // Build evenly on complete, unmortgaged sets.
  for (const key of Object.keys(GROUPS)) {
    if (!ownsGroup(g, bot.id, key)) continue;
    const sqs = groupSquares(key);
    if (sqs.some((i) => g.props[i].mortgaged)) continue;
    const cost = GROUPS[key].upgrade;
    const lowest = sqs.slice().sort((a, b) => g.props[a].level - g.props[b].level)[0];
    if (g.props[lowest].level < RULES.maxLevel && bot.cash - cost >= RESERVE + 100) return { type: 'build', sq: lowest };
  }

  // Pay off mortgages when flush, sets first.
  const mort = owned(g, bot.id).filter((i) => g.props[i].mortgaged)
    .sort((a, b) => Number(!!SQUARES[b].group && ownsGroup(g, bot.id, SQUARES[b].group)) - Number(!!SQUARES[a].group && ownsGroup(g, bot.id, SQUARES[a].group)));
  if (mort.length && bot.cash - Math.ceil(SQUARES[mort[0]].price * 0.55) >= 500) return { type: 'unmortgage', sq: mort[0] };

  // Try to get the last piece of a set, once per turn: a swap that also
  // completes one of their sets, or else cash.
  if (g.tradesThisTurn === 0) {
    const m = memoFor(g);
    for (const key of Object.keys(GROUPS)) {
      const sqs = groupSquares(key);
      const missing = sqs.filter((i) => g.props[i].owner !== bot.id);
      if (missing.length !== 1 || groupBuilt(g, key)) continue;
      const i = missing[0];
      const holder = g.props[i].owner && g.players.find((p) => p.id === g.props[i].owner);
      if (!holder || holder.out) continue;
      const memoKey = `${bot.id}:${i}:${holder.id}`;
      if (m.offers.has(memoKey) && g.round - m.offers.get(memoKey) < 3) continue;
      // A piece of ours that would complete one of their sets?
      const swap = owned(g, bot.id).find((j) => {
        const sj = SQUARES[j];
        if (!sj.group || sj.group === key || groupBuilt(g, sj.group)) return false;
        return groupSquares(sj.group).every((x) => x === j || g.props[x].owner === holder.id);
      });
      if (swap !== undefined) {
        m.offers.set(memoKey, g.round);
        return { type: 'trade', to: holder.id, give: [swap], get: [i], giveCash: 0, getCash: 0 };
      }
      const offer = Math.round(SQUARES[i].price * (1.9 + 0.4 * (g.round % 3)));
      if (bot.cash - offer < 200) continue;
      m.offers.set(memoKey, g.round);
      return { type: 'trade', to: holder.id, give: [], get: [i], giveCash: offer, getCash: 0 };
    }
  }
  return null;
}

function botMove(g, botId) {
  const bot = g.players.find((p) => p.id === botId);
  if (g.trade && g.trade.to === botId) return { type: 'respondTrade', accept: judgeTrade(g, bot, g.trade) };
  if (g.trade && g.trade.from === botId) return { type: 'cancelTrade' };

  switch (g.phase) {
    case 'roll':
      if (bot.inLockup) {
        if (bot.cards.some((c) => c.kind === 'lawyer')) return { type: 'lawyer' };
        if (bot.cash >= 500 && g.round < 15) return { type: 'bail' };
        return { type: 'roll' };
      }
      return manage(g, bot, 'roll') || { type: 'roll' };
    case 'buy': {
      const s = SQUARES[bot.pos];
      const completes = s.group && groupSquares(s.group).every((i) => i === s.i || g.props[i].owner === bot.id);
      if (bot.cash >= s.price && (bot.cash - s.price >= RESERVE || completes)) return { type: 'buy' };
      return { type: 'pass' };
    }
    case 'heist':
      return { type: 'heist', go: bot.cards.some((c) => c.kind === 'inside') || bot.heat <= 2 };
    case 'end':
      return manage(g, bot, 'end') || { type: 'end' };
    default:
      return null;
  }
}

function safeMove(g, pid) {
  if (g.trade && g.trade.to === pid) return { type: 'respondTrade', accept: false };
  if (g.trade && g.trade.from === pid) return { type: 'cancelTrade' };
  return { roll: { type: 'roll' }, buy: { type: 'pass' }, heist: { type: 'heist', go: false }, end: { type: 'end' } }[g.phase];
}

module.exports = { botMove, safeMove, judgeTrade };
