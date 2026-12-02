'use strict';
// Every sound in Palm Heat is synthesized here with the Web Audio API:
// no audio files. Browsers only allow audio after a click or key press,
// so the context is created lazily by unlock().
window.Sound = (() => {
  let ctx = null, master = null, sfxBus = null, musicBus = null, noiseBuf = null;
  let sfxOn = localStorage.getItem('ph-sfx') !== 'off';
  let musicOn = localStorage.getItem('ph-music') === 'on';
  let musicTimer = null, nextNote = 0, step = 0;

  function unlock() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createDynamicsCompressor();
      master.connect(ctx.destination);
      sfxBus = ctx.createGain(); sfxBus.gain.value = 0.55; sfxBus.connect(master);
      musicBus = ctx.createGain(); musicBus.gain.value = 0.22; musicBus.connect(master);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    if (musicOn && !musicTimer) startMusic();
  }

  // ---- building blocks ----
  function env(g, t, a, peak, dur) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }
  function tone(type, freq, t, dur, peak = 0.3, bus = sfxBus, attack = 0.005) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    env(g, t, attack, peak, dur);
    o.connect(g); g.connect(bus);
    o.start(t); o.stop(t + dur + 0.05);
    return o;
  }
  function noise(t, dur, peak, filterType, freq, q = 1, bus = sfxBus) {
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noiseBuf; f.type = filterType; f.frequency.value = freq; f.Q.value = q;
    env(g, t, 0.003, peak, dur);
    src.connect(f); f.connect(g); g.connect(bus);
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.05);
  }
  const ready = () => ctx && sfxOn;

  // ---- effects ----
  const fx = {
    dice() { // plastic dice skittering on a table
      const t = ctx.currentTime;
      for (let i = 0; i < 7; i++) noise(t + i * 0.045 + Math.random() * 0.02, 0.04, 0.5 - i * 0.05, 'bandpass', 2500 + Math.random() * 2500, 4);
    },
    step() { const t = ctx.currentTime; tone('triangle', 520 + Math.random() * 60, t, 0.06, 0.08); },
    cash() { // register drawer thunk, then two bells
      const t = ctx.currentTime;
      noise(t, 0.08, 0.4, 'lowpass', 900);
      tone('sine', 1318, t + 0.07, 0.5, 0.25); tone('sine', 2637, t + 0.07, 0.3, 0.06);
      tone('sine', 1760, t + 0.15, 0.6, 0.25); tone('sine', 3520, t + 0.15, 0.35, 0.05);
    },
    pay() { const t = ctx.currentTime; tone('triangle', 660, t, 0.12, 0.2); tone('triangle', 440, t + 0.1, 0.2, 0.2); },
    siren() { // two-tone wail with a lowpass so it sits under the music
      const t = ctx.currentTime, o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'square'; f.type = 'lowpass'; f.frequency.value = 1800;
      for (let i = 0; i < 4; i++) {
        o.frequency.setValueAtTime(i % 2 ? 960 : 720, t + i * 0.38);
        o.frequency.linearRampToValueAtTime(i % 2 ? 900 : 760, t + i * 0.38 + 0.36);
      }
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.13, t + 0.05);
      g.gain.setValueAtTime(0.13, t + 1.35); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
      o.connect(f); f.connect(g); g.connect(sfxBus); o.start(t); o.stop(t + 1.65);
    },
    engine() { // engine rev for heists
      const t = ctx.currentTime, o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'sawtooth'; o.frequency.setValueAtTime(55, t);
      o.frequency.exponentialRampToValueAtTime(150, t + 0.5); o.frequency.exponentialRampToValueAtTime(90, t + 0.9);
      f.type = 'lowpass'; f.frequency.value = 700;
      env(g, t, 0.05, 0.35, 1.0);
      o.connect(f); f.connect(g); g.connect(sfxBus); o.start(t); o.stop(t + 1.05);
    },
    phone() { const t = ctx.currentTime; for (let i = 0; i < 2; i++) { tone('sine', 1250, t + i * 0.22, 0.12, 0.2); tone('sine', 1660, t + i * 0.22 + 0.06, 0.1, 0.15); } },
    feed() { const t = ctx.currentTime; const o = tone('sine', 500, t, 0.18, 0.25); o.frequency.exponentialRampToValueAtTime(1400, t + 0.12); tone('sine', 1760, t + 0.14, 0.15, 0.12); },
    heistWin() { const t = ctx.currentTime; [523, 659, 784, 1047, 1319].forEach((f, i) => tone('square', f, t + i * 0.08, 0.25, 0.09)); tone('sawtooth', 131, t, 0.6, 0.12); },
    heistFail() { const t = ctx.currentTime; const o = tone('sawtooth', 300, t, 0.9, 0.15); o.frequency.exponentialRampToValueAtTime(70, t + 0.85); },
    build() { const t = ctx.currentTime; for (let i = 0; i < 3; i++) { noise(t + i * 0.14, 0.07, 0.5, 'lowpass', 600); tone('sine', 180, t + i * 0.14, 0.08, 0.2); } },
    lockup() { // cell door: inharmonic metal partials plus a thud
      const t = ctx.currentTime;
      noise(t, 0.15, 0.6, 'lowpass', 400);
      [233, 377, 529, 811, 1187].forEach((f, i) => tone('sine', f, t + 0.01, 1.2 - i * 0.15, 0.12));
    },
    payday() { fx.cash(); const t = ctx.currentTime; [784, 988, 1175].forEach((f, i) => tone('triangle', f, t + 0.35 + i * 0.07, 0.3, 0.12)); },
    beach() { const t = ctx.currentTime; noise(t, 1.2, 0.18, 'lowpass', 1200, 0.5); tone('sine', 880, t + 0.2, 0.4, 0.08); tone('sine', 1109, t + 0.35, 0.5, 0.08); },
    offer() { const t = ctx.currentTime; tone('triangle', 988, t, 0.1, 0.18); tone('triangle', 1319, t + 0.09, 0.16, 0.18); },
    deal() { fx.cash(); },
    decline() { const t = ctx.currentTime; tone('triangle', 330, t, 0.15, 0.2); tone('triangle', 262, t + 0.12, 0.25, 0.2); },
    bankrupt() { const t = ctx.currentTime; [392, 370, 349, 262].forEach((f, i) => tone('sawtooth', f, t + i * 0.3, i === 3 ? 0.9 : 0.28, 0.1)); },
    win() { const t = ctx.currentTime; [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone('square', f, t + i * 0.11, 0.35, 0.08)); tone('sawtooth', 131, t, 1.2, 0.1); },
    turn() { const t = ctx.currentTime; tone('sine', 1047, t, 0.12, 0.15); tone('sine', 1568, t + 0.1, 0.2, 0.12); },
    click() { const t = ctx.currentTime; tone('square', 1800, t, 0.02, 0.05); },
  };

  function play(name) {
    if (!ready() || !fx[name]) return;
    try { fx[name](); } catch (e) { /* ignore audio glitches */ }
  }

  // ---- music: a laid-back synth groove generated on the fly ----
  const BPM = 96, SIX = 60 / BPM / 4;
  const ROOTS = [57, 53, 48, 55]; // A, F, C, G (MIDI), one bar each
  const BASS = [0, null, 12, null, 0, 0, null, 7, 0, null, 12, null, 10, null, 7, null];
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function scheduleStep(t, s) {
    const bar = Math.floor(s / 16) % 4, i = s % 16, root = ROOTS[bar] - 12;
    if (BASS[i] !== null) {
      const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'sawtooth'; o.frequency.value = mtof(root + BASS[i]);
      f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(200, t + SIX * 1.8);
      env(g, t, 0.005, 0.5, SIX * 1.9);
      o.connect(f); f.connect(g); g.connect(musicBus); o.start(t); o.stop(t + SIX * 2);
    }
    if (i % 8 === 4) { // off-beat chord stab
      const third = bar === 0 ? 3 : 4; // minor on A, major otherwise
      [0, third, 7, 12].forEach((n) => tone('triangle', mtof(ROOTS[bar] + 12 + n), t, SIX * 2.5, 0.05, musicBus));
    }
    if (i % 2 === 0) noise(t, 0.03, i % 4 === 2 ? 0.18 : 0.08, 'highpass', 7000, 1, musicBus);
    if (i % 8 === 0) { const o = tone('sine', 120, t, 0.3, 0.6, musicBus); o.frequency.exponentialRampToValueAtTime(45, t + 0.25); }
    if (i === 12 && bar % 2 === 1) noise(t, 0.12, 0.3, 'bandpass', 1800, 0.8, musicBus);
  }
  function startMusic() {
    if (!ctx || musicTimer) return;
    nextNote = ctx.currentTime + 0.1;
    musicTimer = setInterval(() => {
      while (nextNote < ctx.currentTime + 0.25) { scheduleStep(nextNote, step++); nextNote += SIX; }
    }, 60);
  }
  function stopMusic() { clearInterval(musicTimer); musicTimer = null; }

  return {
    unlock, play,
    get sfx() { return sfxOn; },
    get music() { return musicOn; },
    setSfx(on) { sfxOn = on; localStorage.setItem('ph-sfx', on ? 'on' : 'off'); if (on) { unlock(); play('click'); } },
    setMusic(on) { musicOn = on; localStorage.setItem('ph-music', on ? 'on' : 'off'); if (on) { unlock(); startMusic(); } else stopMusic(); },
  };
})();
