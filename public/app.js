'use strict';
(() => {
  const $app = document.getElementById('app');
  const $sheet = document.getElementById('sheet-root');
  const $toast = document.getElementById('toast');

  const S = {
    ws: null, meta: null, seat: null, lobby: null, game: null, connected: false, retry: 0,
    name: localStorage.getItem('ph-name') || '',
    sheet: null,          // user-opened sheet
    seenEv: -1, seenCard: 0, shownOver: false,
    shown: {},            // pid -> board square the token is drawn on
    queue: [], running: false,
  };

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => '$' + Number(n).toLocaleString('en-US');
  const urlCode = () => (location.pathname.match(/^\/r\/([A-Z0-9]+)$/i) || [])[1];
  const SQ = (i) => S.meta.SQUARES[i];
  const GR = (k) => S.meta.GROUPS[k];
  const MANAGE = ['roll', 'buy', 'heist', 'end'];

  // ---------- connection ----------
  function connect() {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    S.ws = ws;
    ws.onopen = () => {
      S.connected = true; S.retry = 0;
      const code = urlCode();
      const token = code && localStorage.getItem('ph-token-' + code.toUpperCase());
      if (code && token) send({ t: 'join', code, token });
      render();
    };
    ws.onmessage = (e) => handle(JSON.parse(e.data));
    ws.onclose = () => {
      S.connected = false;
      if (S.ws !== ws) return;
      render();
      setTimeout(connect, Math.min(8000, 500 * 2 ** S.retry++));
    };
  }
  const send = (m) => S.ws && S.ws.readyState === 1 && S.ws.send(JSON.stringify(m));
  const move = (m) => { Sound.unlock(); send({ t: 'move', move: m }); };

  function handle(m) {
    if (m.t === 'seated') {
      S.seat = { code: m.code, id: m.id };
      localStorage.setItem('ph-token-' + m.code, m.token);
      if (urlCode() !== m.code) history.replaceState(null, '', '/r/' + m.code);
    } else if (m.t === 'room') {
      const prev = S.game;
      S.lobby = m.lobby; S.game = m.game;
      if (!S.game) { S.seenEv = -1; S.shown = {}; S.shownOver = false; }
      else {
        const newest = S.game.events.length ? S.game.events[S.game.events.length - 1].n : 0;
        if (prev && newest < S.seenEv) { S.seenEv = -1; S.shown = {}; S.shownOver = false; S.sheet = null; } // rematch
        ingest(prev);
      }
      if (S.sheet && !sheetValid()) S.sheet = null;
      render();
    } else if (m.t === 'error') {
      toast(m.msg);
    } else if (m.t === 'kicked' || m.t === 'left') {
      if (m.msg) toast(m.msg);
      S.seat = null; S.lobby = null; S.game = null; S.sheet = null;
      history.replaceState(null, '', '/');
      render();
    }
  }

  let toastTimer;
  function toast(msg) {
    $toast.textContent = msg;
    $toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $toast.classList.remove('show'), 3400);
  }

  // ---------- events -> sounds + token animation ----------
  function ingest(prev) {
    const g = S.game;
    const newest = g.events.length ? g.events[g.events.length - 1].n : 0;
    if (S.seenEv < 0) { // first state for this game: just place tokens
      S.seenEv = newest;
      for (const p of g.players) S.shown[p.id] = p.pos;
      return;
    }
    for (const e of g.events) if (e.n > S.seenEv) S.queue.push(e);
    S.seenEv = newest;
    if (prev && prev.turn !== g.turn && g.turn === S.seat.id && g.phase === 'roll') S.queue.push({ type: 'myturn' });
    run();
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function run() {
    if (S.running) return;
    S.running = true;
    while (S.queue.length) {
      const e = S.queue.shift();
      const fast = S.queue.length > 14;
      const me = S.seat && e.pid === S.seat.id;
      switch (e.type) {
        case 'dice': Sound.play('dice'); rollDiceAnim(); await wait(fast ? 0 : 320); break;
        case 'move': {
          if (fast) { S.shown[e.pid] = e.to; placeTokens(); break; }
          let steps = (e.to - e.from + 32) % 32;
          const back = steps > 28;
          if (back) steps = 32 - steps;
          const delay = Math.min(120, 1300 / Math.max(steps, 1));
          for (let k = 0; k < steps; k++) {
            S.shown[e.pid] = (S.shown[e.pid] + (back ? 31 : 1)) % 32;
            placeTokens();
            Sound.play('step');
            await wait(delay);
          }
          S.shown[e.pid] = e.to; placeTokens();
          await wait(120);
          break;
        }
        case 'lockup': S.shown[e.pid] = 8; placeTokens(); Sound.play('siren'); await wait(fast ? 0 : 500); Sound.play('lockup'); break;
        case 'payday': Sound.play('payday'); break;
        case 'buy': case 'deal': Sound.play('cash'); break;
        case 'cash': Sound.play('cash'); break;
        case 'rent': Sound.play(e.to === (S.seat && S.seat.id) ? 'cash' : 'pay'); break;
        case 'pay': Sound.play('pay'); break;
        case 'feed': Sound.play('feed'); await wait(fast ? 0 : 400); break;
        case 'burner': Sound.play('phone'); await wait(fast ? 0 : 450); break;
        case 'heistWin': Sound.play('engine'); await wait(fast ? 0 : 650); Sound.play('heistWin'); break;
        case 'heistFail': Sound.play('engine'); await wait(fast ? 0 : 650); Sound.play('heistFail'); break;
        case 'police': Sound.play('siren'); if (me) toast(`Police stop! You paid a ${money(e.amount)} fine.`); await wait(fast ? 0 : 900); break;
        case 'beach': Sound.play('beach'); break;
        case 'build': Sound.play('build'); break;
        case 'offer': Sound.play('offer'); break;
        case 'decline': Sound.play('decline'); break;
        case 'bankrupt': Sound.play('bankrupt'); await wait(fast ? 0 : 700); break;
        case 'win': Sound.play('win'); break;
        case 'myturn': Sound.play('turn'); toast('Your turn. Roll the dice.'); break;
        default: break;
      }
    }
    if (S.game) for (const p of S.game.players) S.shown[p.id] = p.pos;
    placeTokens();
    S.running = false;
  }

  function rollDiceAnim() {
    document.querySelectorAll('.die').forEach((d) => { d.classList.remove('roll'); void d.offsetWidth; d.classList.add('roll'); });
  }

  // ---------- helpers on game state ----------
  const me = () => S.game.players.find((p) => p.id === S.seat.id);
  const pl = (id) => S.game.players.find((p) => p.id === id);
  const nameOf = (id) => (pl(id) || {}).name || '?';
  const myTurn = () => S.game.phase !== 'over' && S.game.turn === S.seat.id;
  const canManage = () => myTurn() && !S.game.trade && MANAGE.includes(S.game.phase);
  const groupSqs = (k) => S.meta.SQUARES.filter((s) => s.group === k).map((s) => s.i);
  const ownsGroup = (pid, k) => groupSqs(k).every((i) => S.game.props[i].owner === pid);
  const groupBuilt = (k) => groupSqs(k).some((i) => S.game.props[i].level > 0);
  const ownedBy = (pid) => Object.keys(S.game.props).map(Number).filter((i) => S.game.props[i].owner === pid);
  const tradeable = (i) => { const s = SQ(i); return !s.group || !groupBuilt(s.group); };

  // ---------- home + lobby ----------
  function howTo() {
    const items = [
      ['Buy the town', 'Land on a front, marina or utility nobody owns and you can buy it. Others pay you when they land there.'],
      ['Own the whole street', 'A full color set doubles its rent and lets you add stash houses, up to an Empire.'],
      ['Heat', 'Heists and shady calls raise your heat. Hit 5 and the cops haul you to County Lockup.'],
      ['Heists', 'Armored Truck and Jewelry Store: roll 7 or more on two dice to cash in. Botch it and your heat jumps.'],
      ['Police stops', 'Start a turn at heat 3 or more and you might get pulled over and fined.'],
      ['Lay low', 'Passing Payday cools you off by 1, the Beach Party by 2, or slip someone $100.'],
      ['The Feed and Burner Phone', 'Viral moments and shady phone calls: windfalls, fines, trips across town, keepable favors.'],
      ['Deal', 'Trade properties and cash with anyone on your turn. Bots answer offers too.'],
    ];
    return `<section class="panel"><h2>How it works</h2><div class="how">${items.map(([h, p]) => `<div><h3>${h}</h3><p>${p}</p></div>`).join('')}</div></section>`;
  }

  function header() {
    return `<div class="sign" aria-label="Palm Heat"><h1>Palm<span> Heat</span></h1><p>A crime-caper property game for 2 to 6 players</p></div>`;
  }

  function renderHome() {
    $app.innerHTML = `<main class="lobby">${header()}
      <p class="lede">Buy up a sun-baked coastal town, squeeze rent out of your rivals, and pull the occasional heist. Just keep your heat down.</p>
      <section class="panel">
        <div class="field"><label for="nm">Your name</label><input type="text" id="nm" maxlength="18" autocomplete="nickname" value="${esc(S.name)}" placeholder="e.g. Jason"></div>
        <button class="btn" data-act="create">Start a table</button>
      </section>
      <section class="panel"><h2>Join a table</h2>
        <div class="row"><input type="text" id="code" maxlength="5" aria-label="Table code" placeholder="CODE" value="${esc(urlCode() || '')}">
        <button class="btn dark" data-act="join">Join</button></div>
      </section>
      ${howTo()}
      ${S.connected ? '' : '<p class="muted">Connecting…</p>'}
    </main>`;
  }

  function roundsLabel(n) { return n ? `${n} rounds, then the richest wins` : 'Until one player is left'; }

  function renderLobby() {
    const lb = S.lobby, host = lb.hostId === S.seat.id;
    const colors = ['#E0462F', '#2F6FED', '#F0B429', '#1F9D73', '#9B4DCA', '#F2557F'];
    const seats = lb.seats.map((s, i) => `<li><span class="chip" style="background:${colors[i % 6]}"></span>
      <span class="who">${esc(s.name)}${s.id === S.seat.id ? ' (you)' : ''}</span>
      <span class="muted">${s.bot ? 'Bot' : s.id === lb.hostId ? 'Host' : s.connected ? 'Ready' : 'Away'}</span>
      ${host && s.id !== S.seat.id ? `<button class="btn ghost small" data-act="remove" data-id="${s.id}">Remove</button>` : ''}</li>`).join('');
    const length = host
      ? `<div class="field"><label for="rounds">Game length</label><select id="rounds">${S.meta.ROUND_CHOICES.map((n) => `<option value="${n}" ${n === lb.rounds ? 'selected' : ''}>${roundsLabel(n)}</option>`).join('')}</select></div>`
      : `<p class="muted">Game length: ${roundsLabel(lb.rounds)}</p>`;
    $app.innerHTML = `<main class="lobby">${header()}
      <section class="panel">
        <p style="margin:0 0 .4rem">Share this code or link so friends can join.</p>
        <div class="row"><span class="code-big">${lb.code}</span><button class="btn ghost small" data-act="copy">Copy link</button></div>
        <ul class="seats">${seats}</ul>
        ${length}
        <div class="row">
          ${host ? `<button class="btn dark" data-act="addBot" ${lb.seats.length >= lb.maxPlayers ? 'disabled' : ''}>Add a bot</button>
                    <button class="btn" data-act="start" ${lb.seats.length < 2 ? 'disabled' : ''}>Start the game</button>`
                 : '<span class="muted">Waiting for the host to start…</span>'}
          <button class="linkish" data-act="leave">Leave table</button>
        </div>
        ${host && lb.seats.length < 2 ? '<p class="muted" style="margin:.8rem 0 0">You need at least 2 players. Add bots to play solo.</p>' : ''}
      </section>${howTo()}</main>`;
  }

  // ---------- board ----------
  function gridPos(i) {
    if (i === 0) return [9, 9];
    if (i < 8) return [9, 9 - i];
    if (i === 8) return [9, 1];
    if (i < 16) return [9 - (i - 8), 1];
    if (i === 16) return [1, 1];
    if (i < 24) return [1, 1 + (i - 16)];
    if (i === 24) return [1, 9];
    return [1 + (i - 24), 9];
  }

  const GLYPH = { feed: '#', burner: '☏', tax: '$', heist: '!', marina: '⚓', utility: '⚡' };
  const CORNER = {
    payday: ['PAYDAY', `Collect $200 as you pass`],
    lockup: ['<span>LOCKUP</span>', '<span>Just visiting</span>'],
    beach: ['BEACH PARTY', 'Heat −2'],
    busted: ['CHECK&shy;POINT', 'Go to Lockup'],
  };

  function squareHTML(s) {
    const [r, c] = gridPos(s.i);
    const pr = S.game.props[s.i];
    const owner = pr && pr.owner && pl(pr.owner);
    const cls = ['sq', `t-${s.type}`, CORNER[s.type] ? `corner c-${s.type}` : '', owner ? 'owned' : '', pr && pr.mortgaged ? 'mort' : ''].join(' ');
    const style = `grid-row:${r};grid-column:${c};${owner ? `--owner:${owner.color};` : ''}`;
    let inner;
    if (CORNER[s.type]) inner = `${CORNER[s.type][0]}<small>${CORNER[s.type][1]}</small>`;
    else {
      const band = s.group ? `<span class="band" style="background:${GR(s.group).color}"></span>` : '';
      const glyph = GLYPH[s.type] ? `<span class="glyph" aria-hidden="true">${GLYPH[s.type]}</span>` : '';
      let foot = '';
      if (pr && pr.level) foot = `<span class="lv">${pr.level === 4 ? '<b>EMPIRE</b>' : '<i></i>'.repeat(pr.level)}</span>`;
      else if (pr && pr.mortgaged) foot = '<span class="pr">Mortgaged</span>';
      else if (s.price && !owner) foot = `<span class="pr">${money(s.price)}</span>`;
      else if (s.type === 'tax') foot = `<span class="pr">${money(s.amount)}</span>`;
      else if (s.type === 'heist') foot = `<span class="pr">${money(s.payout)}</span>`;
      else if (owner) foot = `<span class="pr">${esc(owner.name)}</span>`;
      inner = `${band}<span class="nm">${esc(s.name)}</span>${s.group ? '' : glyph}${foot}`;
    }
    const label = `${s.name}${owner ? `, owned by ${owner.name}` : s.price ? `, ${money(s.price)}` : ''}`;
    return `<button type="button" class="${cls}" style="${style}" data-act="square" data-sq="${s.i}" aria-label="${esc(label)}">${inner}</button>`;
  }

  const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  function dieHTML(n, red) {
    return `<span class="die ${red ? 'red' : ''}" aria-label="${n || 'no roll'}">${Array.from({ length: 9 }, (_, k) => `<i class="${n && PIPS[n].includes(k) ? 'on' : ''}"></i>`).join('')}</span>`;
  }

  function heatHTML(h) {
    return `<span class="heat ${h >= 4 ? 'hot' : ''}" title="Heat ${h} of 5" aria-label="Heat ${h} of 5">${Array.from({ length: 5 }, (_, k) => `<i class="${k < h ? 'on' : ''}"></i>`).join('')}</span>`;
  }

  // What the current player is up to, and my buttons.
  function controls() {
    const g = S.game, p = me(), t = g.trade;
    let prompt = '', buttons = '';
    if (g.phase === 'over') {
      prompt = `${esc(nameOf(g.winner))} wins.`;
      buttons = '<button class="btn" data-act="showOver">See results</button>';
    } else if (t) {
      if (t.from === p.id) { prompt = `Waiting for ${esc(nameOf(t.to))} to answer your offer…`; buttons = '<button class="btn ghost" data-act="cancelTrade">Withdraw offer</button>'; }
      else if (t.to !== p.id) prompt = `${esc(nameOf(t.to))} is considering an offer from ${esc(nameOf(t.from))}.`;
      else prompt = 'You have an offer.';
    } else if (!myTurn()) {
      const c = pl(g.turn);
      const doing = { roll: 'is up', buy: `is deciding whether to buy ${esc(SQ(c.pos).name)}`, heist: `is casing the ${esc(SQ(c.pos).name)}`, end: 'is wrapping up their turn' }[g.phase];
      prompt = `${esc(c.name)} ${doing}.`;
    } else if (g.phase === 'roll' && p.inLockup) {
      prompt = `You're in County Lockup. Roll doubles to get out (try ${p.lockupTries + 1} of 3), post bail, or call your lawyer.`;
      buttons = `<button class="btn" data-act="roll">Roll for doubles</button>
        <button class="btn dark" data-act="bail" ${p.cash < S.meta.RULES.bail ? 'disabled' : ''}>Post ${money(S.meta.RULES.bail)} bail</button>
        ${p.cards.includes('lawyer') ? '<button class="btn dark" data-act="lawyer">Call your lawyer</button>' : ''}`;
    } else if (g.phase === 'roll') {
      prompt = g.canRollAgain ? 'Doubles! Roll again.' : 'Your move.';
      buttons = `<button class="btn" data-act="roll">Roll the dice</button>${extras(p)}`;
    } else if (g.phase === 'buy') {
      const s = SQ(p.pos), short = p.cash < s.price;
      prompt = `${esc(s.name)} is for sale.${short ? ' You are short: mortgage something from the board to afford it.' : ''}`;
      buttons = `<button class="btn" data-act="buy" ${short ? 'disabled' : ''}>Buy for ${money(s.price)}</button>
        <button class="btn dark" data-act="pass">Pass</button>`;
    } else if (g.phase === 'heist') {
      const s = SQ(p.pos), inside = p.cards.includes('inside');
      prompt = inside
        ? `The ${esc(s.name)}. Your inside man guarantees a ${money(s.payout)} score (heat +1).`
        : `The ${esc(s.name)}. Roll 7 or more to score ${money(s.payout)} (heat +1). Botch it and heat goes up 2${p.heat >= 3 ? ', which would put you in Lockup' : ''}.`;
      buttons = `<button class="btn danger" data-act="heistGo">Pull the job</button><button class="btn dark" data-act="heistNo">Keep driving</button>`;
    } else {
      prompt = 'Upgrade, mortgage or make a deal, then end your turn.';
      buttons = `<button class="btn" data-act="end">End turn</button>${extras(p)}`;
    }
    return { prompt, buttons };
  }
  function extras(p) {
    const others = S.game.players.filter((o) => !o.out && o.id !== p.id);
    return `${p.heat > 0 ? `<button class="btn dark" data-act="bribe" ${p.cash < S.meta.RULES.bribe ? 'disabled' : ''}>Bribe ${money(S.meta.RULES.bribe)} (heat −1)</button>` : ''}
      ${others.length ? '<button class="btn dark" data-act="openTrade">Make a deal</button>' : ''}`;
  }

  function phoneHTML() {
    const c = S.game.card;
    if (!c) return '<div class="phone"><div class="app"><b>Phone</b><span>no new messages</span></div>Land on The Feed or a Burner Phone to draw a card.</div>';
    const fresh = c.n !== S.seenCard;
    S.seenCard = c.n;
    return `<div class="phone ${fresh ? 'pop' : ''}"><div class="app"><b>${c.deck === 'feed' ? 'The Feed' : 'Burner Phone'}</b><span>${esc(nameOf(c.pid))}</span></div>${esc(c.text)}</div>`;
  }

  function renderTable() {
    const g = S.game, p = me();
    const cur = pl(g.turn);
    const { prompt, buttons } = controls();
    const phone = phoneHTML();
    const players = g.players.map((o) => `<div class="pl ${g.turn === o.id && g.phase !== 'over' ? 'turn' : ''} ${o.out ? 'out' : ''}">
      <span class="chip" style="background:${o.color}"></span>
      <span class="nm">${esc(o.name)}${o.id === p.id ? ' (you)' : ''}</span>
      <span class="cash">${money(o.cash)}</span>
      <span class="sub">${heatHTML(o.heat)}<span>worth ${money(o.worth)}</span>
        ${o.inLockup ? '<span class="tag red">Lockup</span>' : ''}${o.out ? '<span class="tag">Out</span>' : ''}
        ${o.cards.map((k) => `<span class="tag gold" title="${esc(S.meta.KEEP_CARDS[k])}">${k === 'lawyer' ? 'Lawyer' : 'Inside man'}</span>`).join('')}
        ${!o.bot && S.lobby.seats.find((s) => s.id === o.id && !s.connected) ? '<span class="tag">away</span>' : ''}</span>
    </div>`).join('');
    const center = `<div class="center">
        <div class="top"><span class="who">${g.phase === 'over' ? 'Game over' : esc(cur.name) + (cur.id === p.id ? ' (you)' : '')}</span>
          <span class="round">${g.maxRounds ? `Round ${g.round} of ${g.maxRounds}` : `Round ${g.round}`}</span></div>
        <div class="dice">${dieHTML(g.dice && g.dice[0])}${dieHTML(g.dice && g.dice[1])}${g.heistDice ? `<span style="width:10px"></span>${dieHTML(g.heistDice[0], true)}${dieHTML(g.heistDice[1], true)}` : ''}</div>
        <div class="ctl"><div class="prompt">${prompt}</div><div class="actions">${buttons}</div>${phone}</div>
      </div>`;
    $app.innerHTML = `<main class="table">
      <div class="board-col"><div class="board-wrap"><div class="board" id="board">${S.meta.SQUARES.map(squareHTML).join('')}${center}</div><div class="tokens" id="tokens"></div></div>
        <div class="dock ctl"><div class="prompt">${prompt}</div><div class="actions">${buttons}</div>${phone}</div></div>
      <aside class="side">
        <section class="card-p"><h2>Players <span class="toggles">
          <button class="toggle" data-act="sfx" aria-pressed="${Sound.sfx}">Sound</button>
          <button class="toggle" data-act="music" aria-pressed="${Sound.music}">Music</button></span></h2>${players}</section>
        <section class="card-p"><h2>Street talk <span class="muted" style="font:700 .8rem var(--narrow)">Table ${S.lobby.code}</span></h2>
          <ol class="log">${g.log.slice().reverse().map((e) => `<li>${esc(e.text)}</li>`).join('')}</ol></section>
        ${S.connected ? '' : '<p class="tag red">Reconnecting…</p>'}
      </aside></main>`;
    requestAnimationFrame(placeTokens);
  }

  function placeTokens() {
    const layer = document.getElementById('tokens'), board = document.getElementById('board');
    if (!layer || !board || !S.game) return;
    const W = board.clientWidth, H = board.clientHeight;
    const live = S.game.players.filter((p) => !p.out);
    for (const p of S.game.players) {
      let el = layer.querySelector(`[data-pid="${p.id}"]`);
      if (p.out) { if (el) el.remove(); continue; }
      if (!el) {
        el = document.createElement('span');
        el.className = 'token' + (p.id === S.seat.id ? ' me' : '');
        el.dataset.pid = p.id;
        el.style.setProperty('--c', p.color);
        el.textContent = p.name.slice(0, 1).toUpperCase();
        el.title = p.name;
        layer.appendChild(el);
      }
      const pos = S.shown[p.id] ?? p.pos;
      const sq = board.querySelector(`[data-sq="${pos}"]`);
      if (!sq) continue;
      const k = live.indexOf(p);
      const x = sq.offsetLeft + sq.offsetWidth * (0.3 + 0.2 * (k % 3));
      const y = sq.offsetTop + sq.offsetHeight * (0.45 + 0.25 * Math.floor(k / 3));
      el.style.left = (x / W) * 100 + '%';
      el.style.top = (y / H) * 100 + '%';
    }
  }
  window.addEventListener('resize', placeTokens);

  // ---------- sheets ----------
  function sheet(title, body, foot = '', closable = true, band = '') {
    return `<div class="scrim" ${closable ? 'data-act="scrim"' : ''}><div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      ${band ? `<div class="band-big" style="background:${band}"></div>` : ''}<h3>${esc(title)}</h3>${body}
      <div class="foot">${foot}${closable ? '<button class="btn ghost" data-act="close">Close</button>' : ''}</div></div></div>`;
  }

  const SPECIAL = {
    payday: `Pass or land here to collect ${'$200'} and lay low (heat −1).`,
    lockup: 'Just visiting, unless you were sent here. To get out: roll doubles (3 tries), post $50 bail, or use a lawyer card.',
    beach: 'Blend into the crowd: heat −2 when you land here.',
    busted: 'Police checkpoint. Go straight to County Lockup.',
    feed: 'Draw a card from The Feed: viral moments that can pay out, cost you, or send you across town.',
    burner: 'Answer the Burner Phone: shady jobs, favors you can keep, and stings.',
  };

  function squareSheet(i) {
    const s = SQ(i), pr = S.game.props[i];
    if (!pr) {
      let text = SPECIAL[s.type] || '';
      if (s.type === 'tax') text = `Pay ${money(s.amount)} to the bank.`;
      if (s.type === 'heist') text = `Land here and you can try for ${money(s.payout)}: roll 7 or more on two dice. Success raises heat by 1, failure by 2. An Inside Man card guarantees success.`;
      return sheet(s.name, `<p>${text}</p>`);
    }
    const owner = pr.owner && pl(pr.owner);
    let table = '';
    if (s.type === 'front') {
      const G = GR(s.group), full = owner && ownsGroup(owner.id, s.group);
      const rows = [['Rent', s.rent[0], pr.level === 0 && !full], ['Rent with the full set', s.rent[0] * 2, pr.level === 0 && full],
        ['With 1 stash house', s.rent[1], pr.level === 1], ['With 2 stash houses', s.rent[2], pr.level === 2],
        ['With 3 stash houses', s.rent[3], pr.level === 3], ['Empire', s.rent[4], pr.level === 4]];
      table = `<table class="rent">${rows.map(([a, b, now]) => `<tr class="${now && owner ? 'now' : ''}"><td>${a}</td><td>${money(b)}</td></tr>`).join('')}
        <tr><td>Each upgrade costs</td><td>${money(G.upgrade)}</td></tr><tr><td>Mortgage value</td><td>${money(s.price / 2)}</td></tr></table>`;
    } else if (s.type === 'marina') {
      table = `<table class="rent">${[1, 2, 3, 4].map((n) => `<tr><td>Owner has ${n} marina${n > 1 ? 's' : ''}</td><td>${money([25, 50, 100, 200][n - 1])}</td></tr>`).join('')}<tr><td>Mortgage value</td><td>${money(s.price / 2)}</td></tr></table>`;
    } else {
      table = `<table class="rent"><tr><td>Owner has 1 utility</td><td>4 × dice</td></tr><tr><td>Owner has both</td><td>10 × dice</td></tr><tr><td>Mortgage value</td><td>${money(s.price / 2)}</td></tr></table>`;
    }
    const status = owner ? `Owned by <b>${esc(owner.name)}</b>${pr.mortgaged ? ', mortgaged (no rent)' : ''}.` : `Unowned. Price ${money(s.price)}.`;
    let foot = '';
    if (owner && owner.id === S.seat.id && canManage()) {
      const p = me();
      if (s.type === 'front' && ownsGroup(p.id, s.group) && pr.level < 4) foot += `<button class="btn" data-act="build" data-sq="${i}">Upgrade (${money(GR(s.group).upgrade)})</button>`;
      if (pr.level > 0) foot += `<button class="btn dark" data-act="sell" data-sq="${i}">Sell upgrade (+${money(GR(s.group).upgrade / 2)})</button>`;
      if (!pr.mortgaged && pr.level === 0) foot += `<button class="btn dark" data-act="mortgage" data-sq="${i}">Mortgage (+${money(s.price / 2)})</button>`;
      if (pr.mortgaged) foot += `<button class="btn" data-act="unmortgage" data-sq="${i}">Pay off (${money(Math.ceil(s.price * 0.55))})</button>`;
    } else if (owner && owner.id === S.seat.id) {
      foot = '<span class="muted spacer">You can manage this on your turn.</span>';
    }
    return sheet(s.name, `<p>${status}</p>${table}`, foot, true, s.group ? GR(s.group).color : '');
  }

  function propList(ids, name, picked, disabled) {
    if (!ids.length) return '<p class="muted">Nothing to trade.</p>';
    return ids.map((i) => {
      const s = SQ(i), pr = S.game.props[i], ok = tradeable(i) && !disabled;
      return `<label class="pick"><input type="checkbox" data-act="tpick" data-side="${name}" data-sq="${i}" ${picked.has(i) ? 'checked' : ''} ${ok ? '' : 'disabled'}>
        <span class="sw" style="background:${s.group ? GR(s.group).color : '#999'}"></span>${esc(s.name)}${pr.mortgaged ? ' (mortgaged)' : ''}${tradeable(i) ? '' : ' (has upgrades)'}</label>`;
    }).join('');
  }

  function tradeSheet() {
    const t = S.sheet, p = me();
    const others = S.game.players.filter((o) => !o.out && o.id !== p.id);
    if (!others.find((o) => o.id === t.to)) t.to = others[0].id;
    const them = pl(t.to);
    const body = `<div class="tabs">${others.map((o) => `<button data-act="tto" data-id="${o.id}" aria-pressed="${o.id === t.to}">${esc(o.name)}</button>`).join('')}</div>
      <div class="trade-cols">
        <div><h4>You give</h4>${propList(ownedBy(p.id), 'give', t.give)}
          <div class="field" style="margin-top:.6rem"><label for="giveCash">Plus cash (you have ${money(p.cash)})</label><input type="number" id="giveCash" min="0" max="${p.cash}" step="10" value="${t.giveCash}"></div></div>
        <div><h4>${esc(them.name)} gives</h4>${propList(ownedBy(them.id), 'get', t.get)}
          <div class="field" style="margin-top:.6rem"><label for="getCash">Plus cash (they have ${money(them.cash)})</label><input type="number" id="getCash" min="0" max="${them.cash}" step="10" value="${t.getCash}"></div></div>
      </div><p class="muted">Sets with upgrades can't be traded until the upgrades are sold.</p>`;
    return sheet(`Make a deal with ${them.name}`, body, `<button class="btn" data-act="sendTrade" ${t.give.size || t.get.size ? '' : 'disabled'}>Send offer</button>`);
  }

  function incomingSheet() {
    const t = S.game.trade, from = pl(t.from);
    const list = (ids, cash) => {
      const items = ids.map((i) => `<li><span class="chip" style="background:${SQ(i).group ? GR(SQ(i).group).color : '#999'};border-radius:2px"></span>${esc(SQ(i).name)}${S.game.props[i].mortgaged ? ' (mortgaged)' : ''}</li>`);
      if (cash) items.push(`<li><b>${money(cash)}</b> cash</li>`);
      return items.length ? `<ul class="standings">${items.join('')}</ul>` : '<p class="muted">Nothing</p>';
    };
    const body = `<div class="trade-cols"><div><h4>You get</h4>${list(t.give, t.giveCash)}</div><div><h4>You give</h4>${list(t.get, t.getCash)}</div></div>
      <p class="muted">Unanswered offers are declined after 2 minutes.</p>`;
    return sheet(`${from.name} wants to make a deal`, body,
      '<button class="btn dark" data-act="declineTrade">Decline</button><button class="btn" data-act="acceptTrade">Accept</button>', false);
  }

  function overSheet() {
    const g = S.game, host = S.lobby.hostId === S.seat.id;
    const rank = g.players.slice().sort((a, b) => (a.out - b.out) || b.worth - a.worth);
    const body = `<ol class="standings">${rank.map((o) => `<li><span class="chip" style="background:${o.color}"></span>${esc(o.name)}${o.out ? ' (broke)' : ''}<b>${money(o.worth)}</b></li>`).join('')}</ol>`;
    return sheet(g.winner === S.seat.id ? 'You run this town!' : `${nameOf(g.winner)} wins`, body,
      `${host ? '<button class="btn" data-act="start">Play again</button>' : '<span class="muted spacer">The host can start a rematch.</span>'}<button class="btn dark" data-act="leave">Leave table</button>`);
  }

  function renderSheet() {
    let html = '';
    const g = S.game;
    if (!g) S.sheet = null;
    if (g && g.trade && g.trade.to === S.seat.id && g.phase !== 'over') html = incomingSheet();
    else if (S.sheet) {
      if (S.sheet.kind === 'square') html = squareSheet(S.sheet.sq);
      else if (S.sheet.kind === 'trade') html = tradeSheet();
      else if (S.sheet.kind === 'over') html = overSheet();
    }
    const had = $sheet.innerHTML !== '';
    $sheet.innerHTML = html;
    if (html && !had) { const f = $sheet.querySelector('.btn:not([disabled]), input, .tabs button'); if (f) f.focus(); }
  }

  function sheetValid() {
    const sh = S.sheet;
    if (!S.game) return false;
    if (sh.kind === 'trade') return myTurn() && ['roll', 'end'].includes(S.game.phase) && !S.game.trade;
    return true;
  }

  // ---------- events ----------
  function readTradeCash() {
    const a = document.getElementById('giveCash'), b = document.getElementById('getCash');
    if (a) S.sheet.giveCash = Math.max(0, Math.floor(Number(a.value) || 0));
    if (b) S.sheet.getCash = Math.max(0, Math.floor(Number(b.value) || 0));
  }

  document.addEventListener('click', (e) => {
    Sound.unlock();
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act, d = el.dataset;
    if (act === 'scrim' && e.target !== el) return;
    switch (act) {
      case 'create': case 'join': {
        const nm = document.getElementById('nm');
        S.name = (nm ? nm.value : S.name).trim();
        localStorage.setItem('ph-name', S.name);
        if (act === 'create') return send({ t: 'create', name: S.name });
        const code = document.getElementById('code').value.trim().toUpperCase();
        if (!code) return toast('Type the 5-letter table code first.');
        return send({ t: 'join', code, name: S.name, token: localStorage.getItem('ph-token-' + code) });
      }
      case 'addBot': return send({ t: 'addBot' });
      case 'remove': return send({ t: 'removeSeat', id: d.id });
      case 'start': S.sheet = null; return send({ t: 'start' });
      case 'leave': S.sheet = null; $sheet.innerHTML = ''; return send({ t: 'leave' });
      case 'copy': {
        const link = `${location.origin}/r/${S.lobby.code}`;
        (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).then(() => toast('Link copied.'), () => toast(link));
        return;
      }
      case 'sfx': Sound.setSfx(!Sound.sfx); return render();
      case 'music': Sound.setMusic(!Sound.music); return render();
      case 'roll': return move({ type: 'roll' });
      case 'bail': return move({ type: 'bail' });
      case 'lawyer': return move({ type: 'lawyer' });
      case 'buy': return move({ type: 'buy' });
      case 'pass': return move({ type: 'pass' });
      case 'heistGo': return move({ type: 'heist', go: true });
      case 'heistNo': return move({ type: 'heist', go: false });
      case 'bribe': return move({ type: 'bribe' });
      case 'end': return move({ type: 'end' });
      case 'cancelTrade': return move({ type: 'cancelTrade' });
      case 'acceptTrade': return move({ type: 'respondTrade', accept: true });
      case 'declineTrade': return move({ type: 'respondTrade', accept: false });
      case 'square': S.sheet = { kind: 'square', sq: Number(d.sq) }; return renderSheet();
      case 'build': case 'sell': case 'mortgage': case 'unmortgage': return move({ type: act, sq: Number(d.sq) });
      case 'openTrade': S.sheet = { kind: 'trade', to: null, give: new Set(), get: new Set(), giveCash: 0, getCash: 0 }; return renderSheet();
      case 'tto': readTradeCash(); S.sheet.to = d.id; S.sheet.get = new Set(); S.sheet.getCash = 0; return renderSheet();
      case 'tpick': {
        readTradeCash();
        const set = d.side === 'give' ? S.sheet.give : S.sheet.get, i = Number(d.sq);
        if (set.has(i)) set.delete(i); else set.add(i);
        return renderSheet();
      }
      case 'sendTrade': {
        readTradeCash();
        const t = S.sheet;
        S.sheet = null; renderSheet();
        return move({ type: 'trade', to: t.to, give: [...t.give], get: [...t.get], giveCash: t.giveCash, getCash: t.getCash });
      }
      case 'showOver': S.sheet = { kind: 'over' }; return renderSheet();
      case 'close': case 'scrim': S.sheet = null; return renderSheet();
      default: return;
    }
  });
  document.addEventListener('change', (e) => {
    if (e.target.id === 'rounds') send({ t: 'setRounds', rounds: Number(e.target.value) });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && S.sheet && !(S.game && S.game.trade && S.game.trade.to === S.seat.id)) { S.sheet = null; renderSheet(); }
    if (e.key === 'Enter' && e.target.id === 'code') document.querySelector('[data-act="join"]').click();
    if (e.key === 'Enter' && e.target.id === 'nm') document.querySelector('[data-act="create"]').click();
  });

  function render() {
    if (!S.meta) return;
    if (!S.seat || !S.lobby) renderHome();
    else if (!S.game) renderLobby();
    else {
      renderTable();
      if (S.game.phase === 'over' && !S.shownOver) { S.shownOver = true; S.sheet = { kind: 'over' }; }
    }
    renderSheet();
  }

  fetch('/api/meta').then((r) => r.json()).then((meta) => { S.meta = meta; render(); connect(); });
})();
