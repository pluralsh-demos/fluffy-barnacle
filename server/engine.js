'use strict';
// Server-authoritative rules for Palm Heat. Every move goes through
// applyMove(); illegal moves throw GameError before anything changes.
const B = require('./board');
const { SQUARES, GROUPS, RULES } = B;

class GameError extends Error {}
const fail = (msg) => { throw new GameError(msg); };
const COLORS = ['#E0462F', '#2F6FED', '#F0B429', '#1F9D73', '#9B4DCA', '#F2557F'];

function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const d6 = (g) => 1 + Math.floor(g.rng() * 6);

// ---------- lookups ----------
const getPlayer = (g, id) => g.players.find((p) => p.id === id) || fail('No such player.');
const cur = (g) => g.players[g.turn];
const active = (g) => g.players.filter((p) => !p.out);
const groupSquares = (group) => SQUARES.filter((s) => s.group === group).map((s) => s.i);
const ownsGroup = (g, pid, group) => groupSquares(group).every((i) => g.props[i].owner === pid);
const owned = (g, pid) => Object.keys(g.props).map(Number).filter((i) => g.props[i].owner === pid);
const groupBuilt = (g, group) => groupSquares(group).some((i) => g.props[i].level > 0);

function rentFor(g, i, diceTotal, mult = 1) {
  const s = SQUARES[i], pr = g.props[i];
  let rent = 0;
  if (s.type === 'front') {
    rent = pr.level > 0 ? s.rent[pr.level] : s.rent[0] * (ownsGroup(g, pr.owner, s.group) ? 2 : 1);
  } else if (s.type === 'marina') {
    const n = owned(g, pr.owner).filter((j) => SQUARES[j].type === 'marina').length;
    rent = B.MARINA_RENT[n - 1];
  } else if (s.type === 'utility') {
    const n = owned(g, pr.owner).filter((j) => SQUARES[j].type === 'utility').length;
    rent = diceTotal * B.UTILITY_MULT[n - 1];
  }
  return rent * mult;
}

function netWorth(g, p) {
  let w = p.cash;
  for (const i of owned(g, p.id)) {
    const s = SQUARES[i], pr = g.props[i];
    w += pr.mortgaged ? s.price / 2 : s.price + (s.group ? pr.level * GROUPS[s.group].upgrade : 0);
  }
  return w;
}

// ---------- log + events (events drive sounds and animations) ----------
function log(g, text) {
  g.log.push({ n: ++g.logSeq, text });
  if (g.log.length > 120) g.log.shift();
}
function ev(g, type, pid, extra = {}) {
  g.events.push({ n: ++g.evSeq, type, pid, ...extra });
  if (g.events.length > 40) g.events.shift();
}

// ---------- money ----------
// Sell upgrades (evenly, highest first), then mortgage cheapest properties
// until the player has `need` cash or nothing is left.
function liquidate(g, p, need) {
  let sold = 0, mortgaged = 0;
  while (p.cash < need) {
    const built = owned(g, p.id).filter((i) => g.props[i].level > 0);
    if (built.length) {
      const i = built.sort((a, b) => g.props[b].level - g.props[a].level || SQUARES[a].price - SQUARES[b].price)[0];
      g.props[i].level--;
      p.cash += GROUPS[SQUARES[i].group].upgrade / 2;
      sold++;
      continue;
    }
    const free = owned(g, p.id).filter((i) => !g.props[i].mortgaged).sort((a, b) => SQUARES[a].price - SQUARES[b].price);
    if (!free.length) break;
    g.props[free[0]].mortgaged = true;
    p.cash += SQUARES[free[0]].price / 2;
    mortgaged++;
  }
  if (sold || mortgaged) {
    const bits = [sold && `sold ${sold} upgrade${sold > 1 ? 's' : ''}`, mortgaged && `mortgaged ${mortgaged} propert${mortgaged > 1 ? 'ies' : 'y'}`].filter(Boolean);
    log(g, `${p.name} ${bits.join(' and ')} to raise cash.`);
  }
}

// Returns false if the payer went bankrupt.
function pay(g, from, toId, amount) {
  if (amount <= 0 || from.out) return true;
  if (from.cash < amount) liquidate(g, from, amount);
  if (from.cash < amount) { bankrupt(g, from, toId); return false; }
  from.cash -= amount;
  if (toId) getPlayer(g, toId).cash += amount;
  return true;
}

function bankrupt(g, p, toId) {
  const to = toId ? getPlayer(g, toId) : null;
  log(g, `${p.name} is broke and out of the game${to ? `. ${to.name} takes everything` : ''}.`);
  ev(g, 'bankrupt', p.id);
  for (const i of owned(g, p.id)) {
    if (to) g.props[i].owner = to.id;
    else g.props[i] = { owner: null, level: 0, mortgaged: false };
  }
  if (to) to.cash += p.cash;
  for (const c of p.cards) g.decks[c.deck].push(c.idx);
  p.cards = [];
  p.cash = 0;
  p.out = true;
  p.inLockup = false;
  if (g.trade && (g.trade.from === p.id || g.trade.to === p.id)) g.trade = null;
  const left = active(g);
  if (left.length === 1) finish(g, left[0].id, `${left[0].name} is the last hustler standing!`);
}

function finish(g, winnerId, text) {
  g.winner = winnerId;
  g.phase = 'over';
  g.trade = null;
  log(g, text);
  ev(g, 'win', winnerId);
}

// ---------- heat ----------
function addHeat(g, p, n) {
  if (n < 0) { p.heat = Math.max(0, p.heat + n); return; }
  p.heat += n;
  ev(g, 'heat', p.id, { heat: p.heat });
  if (p.heat >= RULES.maxHeat) {
    log(g, `${p.name}'s heat maxed out. The cops close in!`);
    sendToLockup(g, p);
  }
}

function sendToLockup(g, p) {
  p.pos = B.LOCKUP;
  p.inLockup = true;
  p.lockupTries = 0;
  p.heat = Math.min(p.heat, RULES.lockupHeat);
  g.canRollAgain = false;
  log(g, `${p.name} goes to County Lockup.`);
  ev(g, 'lockup', p.id);
}

// ---------- movement and landing ----------
function moveBy(g, p, steps, ctx) {
  const from = p.pos;
  p.pos = (from + steps) % SQUARES.length;
  ev(g, 'move', p.id, { from, to: p.pos });
  if (from + steps >= SQUARES.length) {
    p.cash += RULES.payday;
    p.heat = Math.max(0, p.heat - 1);
    log(g, `${p.name} passed Payday: +$${RULES.payday}, and laid low (heat -1).`);
    ev(g, 'payday', p.id);
  }
  land(g, p, ctx);
}
function advanceTo(g, p, target, ctx) {
  const steps = (target - p.pos + SQUARES.length) % SQUARES.length;
  moveBy(g, p, steps || SQUARES.length, ctx);
}

function land(g, p, ctx = {}) {
  const s = SQUARES[p.pos];
  switch (s.type) {
    case 'front': case 'marina': case 'utility': {
      const pr = g.props[s.i];
      if (!pr.owner) { g.phase = 'buy'; return; }
      if (pr.owner === p.id) return;
      if (pr.mortgaged) { log(g, `${s.name} is mortgaged, so ${p.name} pays nothing.`); return; }
      const total = ctx.diceTotal || d6(g) + d6(g);
      const rent = rentFor(g, s.i, total, ctx.mult || 1);
      const owner = getPlayer(g, pr.owner);
      log(g, `${p.name} pays ${owner.name} $${rent} at ${s.name}.`);
      ev(g, 'rent', p.id, { to: owner.id, amount: rent });
      pay(g, p, owner.id, rent);
      return;
    }
    case 'tax':
      log(g, `${p.name} pays the ${s.name}: $${s.amount}.`);
      ev(g, 'pay', p.id, { amount: s.amount });
      pay(g, p, null, s.amount);
      return;
    case 'feed': case 'burner': return drawCard(g, p, s.type);
    case 'heist': g.phase = 'heist'; return;
    case 'busted': log(g, `${p.name} hit the Checkpoint.`); sendToLockup(g, p); return;
    case 'beach':
      p.heat = Math.max(0, p.heat - 2);
      log(g, `${p.name} blends in at the Beach Party (heat -2).`);
      ev(g, 'beach', p.id);
      return;
    default: return;
  }
}

function drawCard(g, p, deck) {
  const list = deck === 'feed' ? B.FEED : B.BURNER;
  const idx = g.decks[deck].shift();
  const c = list[idx];
  g.card = { n: ++g.cardSeq, deck, text: c.text, pid: p.id };
  log(g, `${p.name} — ${deck === 'feed' ? 'The Feed' : 'Burner Phone'}: ${c.text}`);
  ev(g, deck, p.id);
  if (c.fx === 'keep') { p.cards.push({ kind: c.card, deck, idx }); return; }
  g.decks[deck].push(idx);
  const others = () => active(g).filter((o) => o.id !== p.id);
  switch (c.fx) {
    case 'collect': p.cash += c.amount; ev(g, 'cash', p.id); break;
    case 'pay': pay(g, p, null, c.amount); break;
    case 'collectEach': for (const o of others()) pay(g, o, p.id, c.amount); ev(g, 'cash', p.id); break;
    case 'payEach': for (const o of others()) { if (p.out) break; pay(g, p, o.id, c.amount); } break;
    case 'heat': addHeat(g, p, c.amount); break;
    case 'mugshot': for (const o of others()) pay(g, o, p.id, c.amount); addHeat(g, p, c.heat); break;
    case 'job': p.cash += c.amount; ev(g, 'cash', p.id); addHeat(g, p, c.heat); break;
    case 'advance': advanceTo(g, p, c.to); break;
    case 'back': {
      const from = p.pos;
      p.pos = (p.pos - c.steps + SQUARES.length) % SQUARES.length;
      ev(g, 'move', p.id, { from, to: p.pos });
      land(g, p);
      break;
    }
    case 'nearest': {
      let t = p.pos;
      do { t = (t + 1) % SQUARES.length; } while (SQUARES[t].type !== c.type);
      advanceTo(g, p, t, { mult: c.mult });
      break;
    }
    case 'repairs': {
      let cost = 0;
      for (const i of owned(g, p.id)) {
        const lv = g.props[i].level;
        cost += lv === RULES.maxLevel ? c.empire : lv * c.house;
      }
      if (cost) pay(g, p, null, cost);
      log(g, `${p.name} pays $${cost} in storm repairs.`);
      break;
    }
    case 'lockup': sendToLockup(g, p); break;
    default: break;
  }
}

// ---------- turns ----------
function startTurn(g, idx) {
  g.turn = idx;
  g.phase = 'roll';
  g.dice = null;
  g.heistDice = null;
  g.doublesRun = 0;
  g.canRollAgain = false;
  g.tradesThisTurn = 0;
  const p = cur(g);
  log(g, `${p.name}'s turn.`);
  // Police sweep: the hotter you are, the likelier a stop.
  if (!p.inLockup && p.heat >= 3) {
    const roll = d6(g);
    if (roll <= p.heat - 2) {
      const fine = 40 * p.heat;
      log(g, `Police stop! ${p.name} is pulled over and pays a $${fine} fine (heat -1).`);
      ev(g, 'police', p.id, { amount: fine });
      p.heat -= 1;
      pay(g, p, null, fine);
    }
  }
  if (p.out && !g.winner) nextTurn(g);
}

function nextTurn(g) {
  const n = g.players.length;
  let i = g.turn;
  do { i = (i + 1) % n; } while (g.players[i].out);
  if (i <= g.turn) {
    g.round++;
    if (g.maxRounds && g.round > g.maxRounds) return endByRounds(g);
  }
  startTurn(g, i);
}

function endByRounds(g) {
  const ranked = active(g).map((p) => ({ p, w: netWorth(g, p) })).sort((a, b) => b.w - a.w);
  log(g, `Time's up after ${g.maxRounds} rounds. Final net worth: ${ranked.map((r) => `${r.p.name} $${r.w}`).join(', ')}.`);
  g.round = g.maxRounds;
  finish(g, ranked[0].p.id, `${ranked[0].p.name} runs the town with $${ranked[0].w}!`);
}

function finishLanding(g) {
  const p = cur(g);
  if (g.winner || p.out) return;
  g.phase = !p.inLockup && g.canRollAgain ? 'roll' : 'end';
}

function createGame(players, opts = {}) {
  if (players.length < RULES.minPlayers || players.length > RULES.maxPlayers) fail(`${RULES.minPlayers} to ${RULES.maxPlayers} players can play.`);
  const rng = opts.rng || Math.random;
  const g = {
    players: players.map((p, k) => ({
      id: p.id, name: p.name, bot: !!p.bot, color: COLORS[k % COLORS.length],
      cash: RULES.startCash, pos: 0, heat: 0, inLockup: false, lockupTries: 0, cards: [], out: false,
    })),
    props: {}, turn: 0, phase: 'roll', dice: null, heistDice: null, doublesRun: 0, canRollAgain: false,
    trade: null, tradesThisTurn: 0, tradeSeq: 0, card: null, cardSeq: 0,
    decks: { feed: shuffle(B.FEED.map((_, i) => i), rng), burner: shuffle(B.BURNER.map((_, i) => i), rng) },
    log: [], logSeq: 0, events: [], evSeq: 0, round: 1,
    maxRounds: opts.rounds === undefined ? RULES.defaultRounds : opts.rounds, winner: null, rng,
  };
  for (const s of SQUARES) if (B.OWNABLE.has(s.type)) g.props[s.i] = { owner: null, level: 0, mortgaged: false };
  log(g, 'The sun is up and the town is for sale.');
  startTurn(g, Math.floor(rng() * g.players.length));
  return g;
}

// ---------- move validation helpers ----------
function needTurn(g, pid, phases) {
  if (g.phase === 'over') fail('The game is over.');
  if (cur(g).id !== pid) fail("It isn't your turn.");
  if (g.trade) fail('Wait for the answer to your trade offer.');
  if (phases && !phases.includes(g.phase)) fail(
    g.phase === 'buy' ? 'Buy or pass on this property first.'
      : g.phase === 'heist' ? 'Decide on the heist first.'
      : g.phase === 'roll' ? 'Roll the dice first.' : 'You already rolled. End your turn.',
  );
}
const MANAGE = ['roll', 'buy', 'heist', 'end'];
function ownProp(g, p, i) {
  const s = SQUARES[i];
  if (!s || !g.props[i]) fail('Pick a property.');
  if (g.props[i].owner !== p.id) fail('You do not own that.');
  return s;
}
function tradeable(g, ownerId, list) {
  if (!Array.isArray(list)) return [];
  const out = [...new Set(list.map(Number))];
  for (const i of out) {
    const s = SQUARES[i];
    if (!s || !g.props[i] || g.props[i].owner !== ownerId) fail('A property in that trade changed hands.');
    if (s.group && groupBuilt(g, s.group)) fail(`Sell the upgrades on ${GROUPS[s.group].name} before trading it.`);
  }
  return out;
}
const cashArg = (v) => {
  const n = Math.floor(Number(v) || 0);
  if (n < 0 || n > 1e6) fail('Bad cash amount.');
  return n;
};

// ---------- moves ----------
function applyMove(g, pid, m) {
  if (!m || typeof m.type !== 'string') fail('Bad move.');
  doMove(g, pid, m);
  if (!g.winner && cur(g).out) nextTurn(g);
}

function doMove(g, pid, m) {
  const p = getPlayer(g, pid);
  if (p.out) fail('You are out of the game.');
  switch (m.type) {
    case 'roll': {
      needTurn(g, pid, ['roll']);
      const a = d6(g), b = d6(g);
      const doubles = a === b;
      g.dice = [a, b];
      ev(g, 'dice', pid, { dice: g.dice });
      log(g, `${p.name} rolled ${a} + ${b}${doubles ? ' (doubles)' : ''}.`);
      if (p.inLockup) {
        if (doubles) {
          p.inLockup = false;
          log(g, `${p.name} slips out of Lockup on doubles.`);
        } else if (++p.lockupTries >= 3) {
          log(g, `${p.name} has to post $${RULES.bail} bail after three tries.`);
          p.inLockup = false;
          if (!pay(g, p, null, RULES.bail)) return;
        } else {
          g.phase = 'end';
          return;
        }
        g.canRollAgain = false;
      } else if (doubles && ++g.doublesRun === 3) {
        log(g, `${p.name} rolled doubles three times. Speeding!`);
        sendToLockup(g, p);
        g.phase = 'end';
        return;
      } else {
        g.canRollAgain = doubles;
      }
      moveBy(g, p, a + b, { diceTotal: a + b });
      if (g.phase !== 'buy' && g.phase !== 'heist') finishLanding(g);
      return;
    }
    case 'bail': {
      needTurn(g, pid, ['roll']);
      if (!p.inLockup) fail('You are not in Lockup.');
      if (p.cash < RULES.bail) fail(`Bail is $${RULES.bail}. Raise cash first.`);
      pay(g, p, null, RULES.bail);
      p.inLockup = false;
      log(g, `${p.name} posts $${RULES.bail} bail.`);
      ev(g, 'pay', pid, { amount: RULES.bail });
      return;
    }
    case 'lawyer': {
      needTurn(g, pid, ['roll']);
      if (!p.inLockup) fail('You are not in Lockup.');
      const k = p.cards.findIndex((c) => c.kind === 'lawyer');
      if (k < 0) fail('You have no lawyer card.');
      const [c] = p.cards.splice(k, 1);
      g.decks[c.deck].push(c.idx);
      p.inLockup = false;
      log(g, `${p.name}'s lawyer gets them out of Lockup.`);
      ev(g, 'free', pid);
      return;
    }
    case 'buy': {
      needTurn(g, pid, ['buy']);
      const s = SQUARES[p.pos];
      if (p.cash < s.price) fail(`You need $${s.price}. Mortgage something or pass.`);
      p.cash -= s.price;
      g.props[s.i].owner = pid;
      log(g, `${p.name} bought ${s.name} for $${s.price}.`);
      ev(g, 'buy', pid, { sq: s.i });
      finishLanding(g);
      return;
    }
    case 'pass': {
      needTurn(g, pid, ['buy']);
      log(g, `${p.name} passed on ${SQUARES[p.pos].name}.`);
      finishLanding(g);
      return;
    }
    case 'heist': {
      needTurn(g, pid, ['heist']);
      const s = SQUARES[p.pos];
      if (m.go) {
        const k = p.cards.findIndex((c) => c.kind === 'inside');
        let ok;
        if (k >= 0) {
          const [c] = p.cards.splice(k, 1);
          g.decks[c.deck].push(c.idx);
          ok = true;
          g.heistDice = null;
          log(g, `${p.name}'s inside man opens the doors.`);
        } else {
          g.heistDice = [d6(g), d6(g)];
          ok = g.heistDice[0] + g.heistDice[1] >= RULES.heistTarget;
        }
        if (ok) {
          p.cash += s.payout;
          log(g, `${p.name} pulled off the ${s.name} heist: +$${s.payout}, heat +1.`);
          ev(g, 'heistWin', pid, { amount: s.payout, dice: g.heistDice });
          addHeat(g, p, 1);
        } else {
          log(g, `${p.name}'s ${s.name} heist went wrong (rolled ${g.heistDice.join(' + ')}). Heat +2.`);
          ev(g, 'heistFail', pid, { dice: g.heistDice });
          addHeat(g, p, 2);
        }
      } else {
        log(g, `${p.name} kept driving past the ${s.name}.`);
      }
      finishLanding(g);
      return;
    }
    case 'build': {
      needTurn(g, pid, MANAGE);
      const s = ownProp(g, p, m.sq);
      if (s.type !== 'front') fail('Only fronts can be upgraded.');
      if (!ownsGroup(g, pid, s.group)) fail(`You need all of ${GROUPS[s.group].name} first.`);
      const sqs = groupSquares(s.group);
      if (sqs.some((i) => g.props[i].mortgaged)) fail('Pay off the mortgages in this set first.');
      const pr = g.props[s.i];
      if (pr.level >= RULES.maxLevel) fail('That is already an Empire.');
      if (pr.level > Math.min(...sqs.map((i) => g.props[i].level))) fail('Upgrade the set evenly: do the others first.');
      const cost = GROUPS[s.group].upgrade;
      if (p.cash < cost) fail(`An upgrade costs $${cost}.`);
      p.cash -= cost;
      pr.level++;
      log(g, `${p.name} upgraded ${s.name} to ${pr.level === RULES.maxLevel ? 'an Empire' : `${pr.level} stash house${pr.level > 1 ? 's' : ''}`}.`);
      ev(g, 'build', pid, { sq: s.i });
      return;
    }
    case 'sell': {
      needTurn(g, pid, MANAGE);
      const s = ownProp(g, p, m.sq);
      const pr = g.props[s.i];
      if (!pr.level) fail('There is nothing built there.');
      if (pr.level < Math.max(...groupSquares(s.group).map((i) => g.props[i].level))) fail('Sell evenly: start with the most built-up one.');
      pr.level--;
      p.cash += GROUPS[s.group].upgrade / 2;
      log(g, `${p.name} sold an upgrade on ${s.name}.`);
      return;
    }
    case 'mortgage': {
      needTurn(g, pid, MANAGE);
      const s = ownProp(g, p, m.sq);
      const pr = g.props[s.i];
      if (pr.mortgaged) fail('Already mortgaged.');
      if (s.group && groupBuilt(g, s.group)) fail('Sell the upgrades in this set first.');
      pr.mortgaged = true;
      p.cash += s.price / 2;
      log(g, `${p.name} mortgaged ${s.name} for $${s.price / 2}.`);
      return;
    }
    case 'unmortgage': {
      needTurn(g, pid, MANAGE);
      const s = ownProp(g, p, m.sq);
      const pr = g.props[s.i];
      if (!pr.mortgaged) fail('That is not mortgaged.');
      const cost = Math.ceil(s.price * 0.55);
      if (p.cash < cost) fail(`Paying it off costs $${cost}.`);
      p.cash -= cost;
      pr.mortgaged = false;
      log(g, `${p.name} paid off the mortgage on ${s.name}.`);
      return;
    }
    case 'bribe': {
      needTurn(g, pid, ['roll', 'end']);
      if (p.heat <= 0) fail('Nobody is looking for you.');
      if (p.cash < RULES.bribe) fail(`A bribe costs $${RULES.bribe}.`);
      p.cash -= RULES.bribe;
      p.heat--;
      log(g, `${p.name} slipped someone $${RULES.bribe} (heat -1).`);
      ev(g, 'pay', pid, { amount: RULES.bribe });
      return;
    }
    case 'trade': {
      needTurn(g, pid, ['roll', 'end']);
      if (g.tradesThisTurn >= 3) fail('That is enough offers for one turn.');
      const to = getPlayer(g, m.to);
      if (to.id === pid || to.out) fail('Pick another player.');
      const give = tradeable(g, pid, m.give), get = tradeable(g, to.id, m.get);
      const giveCash = cashArg(m.giveCash), getCash = cashArg(m.getCash);
      if (!give.length && !get.length) fail('A trade needs at least one property.');
      if (giveCash > p.cash) fail('You do not have that much cash.');
      if (getCash > to.cash) fail(`${to.name} does not have that much cash.`);
      g.trade = { n: ++g.tradeSeq, from: pid, to: to.id, give, get, giveCash, getCash };
      g.tradesThisTurn++;
      log(g, `${p.name} offers ${to.name} a deal.`);
      ev(g, 'offer', pid, { to: to.id });
      return;
    }
    case 'cancelTrade': {
      if (!g.trade || g.trade.from !== pid) fail('No offer to cancel.');
      g.trade = null;
      log(g, `${p.name} withdrew the offer.`);
      return;
    }
    case 'respondTrade': {
      const t = g.trade;
      if (!t || t.to !== pid) fail('No offer waiting for you.');
      g.trade = null;
      const from = getPlayer(g, t.from);
      if (!m.accept) { log(g, `${p.name} turned down ${from.name}'s deal.`); ev(g, 'decline', pid); return; }
      try {
        tradeable(g, from.id, t.give);
        tradeable(g, p.id, t.get);
        if (from.cash < t.giveCash || p.cash < t.getCash) fail('cash');
      } catch (e) {
        log(g, `The deal between ${from.name} and ${p.name} fell through: things changed.`);
        return;
      }
      for (const i of t.give) g.props[i].owner = p.id;
      for (const i of t.get) g.props[i].owner = from.id;
      from.cash += t.getCash - t.giveCash;
      p.cash += t.giveCash - t.getCash;
      log(g, `${p.name} took ${from.name}'s deal.`);
      ev(g, 'deal', pid, { from: from.id });
      return;
    }
    case 'end': {
      needTurn(g, pid, ['end']);
      return nextTurn(g);
    }
    default: fail('Unknown move.');
  }
}

function whoActs(g) {
  if (g.phase === 'over') return null;
  if (g.trade) return g.trade.to;
  return cur(g).id;
}

function viewFor(g, pid) {
  return {
    you: pid,
    players: g.players.map((p) => ({
      id: p.id, name: p.name, bot: p.bot, color: p.color, cash: p.cash, pos: p.pos, heat: p.heat,
      inLockup: p.inLockup, lockupTries: p.lockupTries, cards: p.cards.map((c) => c.kind), out: p.out,
      worth: netWorth(g, p),
    })),
    props: g.props, turn: cur(g).id, phase: g.phase, dice: g.dice, heistDice: g.heistDice,
    canRollAgain: g.canRollAgain, trade: g.trade, card: g.card, round: g.round, maxRounds: g.maxRounds,
    winner: g.winner, waitingOn: whoActs(g), log: g.log.slice(-60), events: g.events.slice(-30),
  };
}

module.exports = {
  createGame, applyMove, viewFor, whoActs, GameError,
  helpers: { rentFor, netWorth, ownsGroup, groupSquares, owned, groupBuilt },
};
