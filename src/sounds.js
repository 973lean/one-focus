// Sounds: small synthesized cues for reminders (no audio files). The settings
// clean-up is pure (main uses it); play() needs a browser page (the reminder
// popup, Settings for a preview).
//
// settings.sounds: { on, volume: 'low' | 'mid' | 'high', start, done, block, over, break, quality }
// each cue: one of NAMES, or 'off'.
(function (root) {
  const NAMES = ['chime', 'bell', 'glass', 'drop', 'pulse', 'lift'];
  const CUES = ['start', 'done', 'block', 'over', 'break', 'quality']; // what can sound
  const VOLUME = { low: 0.3, mid: 0.55, high: 0.85 };
  const DEFAULTS = { on: true, volume: 'mid', start: 'lift', done: 'glass', block: 'chime', over: 'pulse', break: 'bell', quality: 'drop' };

  function clean(s) {
    s = s && typeof s === 'object' ? s : {};
    const out = { on: s.on === undefined ? DEFAULTS.on : !!s.on, volume: VOLUME[s.volume] ? s.volume : DEFAULTS.volume };
    for (const c of CUES) out[c] = s[c] === 'off' || NAMES.includes(s[c]) ? s[c] : DEFAULTS[c];
    return out;
  }
  // The sound a reminder kind makes: { name, volume } or null.
  function forKind(s, kind) {
    const c = clean(s);
    const name = c[kind];
    return c.on && name && name !== 'off' ? { name, volume: VOLUME[c.volume] } : null;
  }

  // ---- synthesis (browser only) ----
  let ctx = null;
  function play(name, volume = VOLUME.mid) {
    if (typeof window === 'undefined' || !NAMES.includes(name)) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = ctx || new AC();
    if (ctx.state === 'suspended') ctx.resume();
    const t0 = ctx.currentTime + 0.02;
    // A soft low-pass and a touch of space on everything: rounder, less "beep".
    const out = ctx.createGain();
    out.gain.value = volume * 0.6;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 6000;
    const dly = ctx.createDelay();
    dly.delayTime.value = 0.13;
    const fb = ctx.createGain();
    fb.gain.value = 0.18;
    out.connect(lp).connect(ctx.destination);
    lp.connect(dly).connect(fb).connect(dly);
    fb.connect(ctx.destination);
    // One note: quick attack, long exponential fade.
    const tone = (freq, at, dur, gain, type = 'sine', glideTo) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t0 + at);
      if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t0 + at + 0.14);
      g.gain.setValueAtTime(0.0001, t0 + at);
      g.gain.linearRampToValueAtTime(gain, t0 + at + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
      o.connect(g).connect(out);
      o.start(t0 + at);
      o.stop(t0 + at + dur + 0.05);
    };
    if (name === 'chime') {
      tone(1318.5, 0, 1.4, 0.22); // E6
      tone(1975.5, 0.09, 1.2, 0.13); // B6
      tone(659.3, 0, 1.0, 0.05);
    } else if (name === 'bell') {
      // Inharmonic partials, like a small struck bell.
      [[1, 0.24, 2.2], [2, 0.07, 1.4], [2.76, 0.09, 1.2], [5.4, 0.035, 0.6]].forEach(([m, g, d]) => tone(880 * m, 0, d, g));
    } else if (name === 'glass') {
      tone(2093, 0, 0.55, 0.15); // C7
      tone(3136, 0, 0.35, 0.05);
      tone(2093, 0.2, 0.45, 0.05);
    } else if (name === 'drop') {
      tone(1200, 0, 0.4, 0.24, 'sine', 520); // a falling droplet
      tone(1560, 0.16, 0.3, 0.06, 'sine', 900);
    } else if (name === 'pulse') {
      tone(880, 0, 0.35, 0.2, 'triangle'); // A5
      tone(1318.5, 0.16, 0.5, 0.17, 'triangle'); // E6
    } else if (name === 'lift') {
      [1046.5, 1318.5, 1568].forEach((f, i) => tone(f, i * 0.07, 0.7 - i * 0.1, 0.14)); // C E G, rising
    }
  }

  const api = { NAMES, CUES, VOLUME, DEFAULTS, clean, forKind, play };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Sounds = api;
})(this);
