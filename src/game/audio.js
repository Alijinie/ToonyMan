const MUTE_KEY = 'toonman:muted:v1';

// Pentatonic scale frequencies (C5 -> C7) for escalating shard chimes
const SHARD_SCALE = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];

function readInitialMute() {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function createAudioEngine() {
  let ctx = null;
  let master = null;
  let musicGain = null;
  let noiseBuffer = null;
  let muted = readInitialMute();
  let beatTimer = null;
  let beatStep = 0;
  let musicPlaying = false;
  let currentTempo = 112;

  function ensureContext() {
    if (ctx) return ctx;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.42;
      master.connect(ctx.destination);

      musicGain = ctx.createGain();
      musicGain.gain.value = 0.2;
      musicGain.connect(master);

      // Short reusable white noise buffer for thuds/whooshes/steps
      const length = Math.floor(ctx.sampleRate * 0.25);
      noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) {
        data[i] = Math.random() * 2 - 1;
      }
      return ctx;
    } catch {
      ctx = null;
      return null;
    }
  }

  function unlock() {
    const audio = ensureContext();
    if (!audio) return;
    if (audio.state === 'suspended') {
      audio.resume().catch(() => {});
    }
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    try {
      window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch {
      // Ignore storage quota / privacy errors
    }
    if (master && ctx) {
      master.gain.setTargetAtTime(muted ? 0 : 0.42, ctx.currentTime, 0.02);
    }
    return muted;
  }

  function toggleMute() {
    return setMuted(!muted);
  }

  function tone({
    type = 'sine',
    freq = 440,
    endFreq = freq,
    duration = 0.12,
    gain = 0.25,
    attack = 0.006,
    delay = 0,
    destination = master,
  }) {
    if (muted || !ctx || !destination || ctx.state !== 'running') return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(40, freq), now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(40, endFreq),
        now + duration,
      );
    }

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(gain, now + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(env);
    env.connect(destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function noiseBurst({
    duration = 0.08,
    filterType = 'lowpass',
    freq = 800,
    endFreq = freq,
    gain = 0.18,
    delay = 0,
  }) {
    if (muted || !ctx || !noiseBuffer || !master || ctx.state !== 'running') {
      return;
    }
    const now = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(Math.max(60, freq), now);
    if (endFreq !== freq) {
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(60, endFreq),
        now + duration,
      );
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(gain, now + 0.005);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(env);
    env.connect(master);
    src.start(now);
    src.stop(now + duration + 0.02);
  }

  function playJump(isDouble = false) {
    if (isDouble) {
      tone({
        type: 'triangle',
        freq: 360,
        endFreq: 760,
        duration: 0.14,
        gain: 0.24,
      });
      tone({
        type: 'sine',
        freq: 540,
        endFreq: 1080,
        duration: 0.11,
        gain: 0.12,
        delay: 0.02,
      });
    } else {
      tone({
        type: 'triangle',
        freq: 210,
        endFreq: 490,
        duration: 0.13,
        gain: 0.26,
      });
    }
  }

  function playLand(intensity = 0.5) {
    const clamped = Math.max(0.15, Math.min(1, intensity));
    noiseBurst({
      duration: 0.09 + clamped * 0.06,
      filterType: 'lowpass',
      freq: 240 + clamped * 220,
      endFreq: 80,
      gain: 0.14 + clamped * 0.18,
    });
    tone({
      type: 'sine',
      freq: 115 + clamped * 30,
      endFreq: 52,
      duration: 0.09,
      gain: 0.12 + clamped * 0.14,
    });
  }

  function playDash() {
    noiseBurst({
      duration: 0.16,
      filterType: 'bandpass',
      freq: 1400,
      endFreq: 420,
      gain: 0.24,
    });
    tone({
      type: 'sawtooth',
      freq: 320,
      endFreq: 110,
      duration: 0.15,
      gain: 0.14,
    });
  }

  function playShard(combo = 1) {
    const index = Math.min(SHARD_SCALE.length - 1, Math.max(0, combo - 1));
    const freq = SHARD_SCALE[index];
    tone({
      type: 'sine',
      freq,
      endFreq: freq * 1.015,
      duration: 0.16,
      gain: 0.24,
    });
    tone({
      type: 'triangle',
      freq: freq * 1.5,
      endFreq: freq * 1.52,
      duration: 0.12,
      gain: 0.1,
      delay: 0.025,
    });
  }

  function playStomp() {
    tone({
      type: 'triangle',
      freq: 220,
      endFreq: 660,
      duration: 0.15,
      gain: 0.3,
    });
    noiseBurst({
      duration: 0.1,
      filterType: 'lowpass',
      freq: 900,
      endFreq: 180,
      gain: 0.2,
    });
  }

  function playBounce() {
    tone({
      type: 'sine',
      freq: 180,
      endFreq: 740,
      duration: 0.24,
      gain: 0.28,
    });
    tone({
      type: 'triangle',
      freq: 360,
      endFreq: 980,
      duration: 0.2,
      gain: 0.14,
      delay: 0.03,
    });
  }

  function playPowerup() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => {
      tone({
        type: 'triangle',
        freq: n,
        endFreq: n * 1.01,
        duration: 0.16,
        gain: 0.2,
        delay: i * 0.055,
      });
    });
  }

  function playHit() {
    tone({
      type: 'sawtooth',
      freq: 170,
      endFreq: 65,
      duration: 0.22,
      gain: 0.3,
    });
    noiseBurst({
      duration: 0.16,
      filterType: 'lowpass',
      freq: 700,
      endFreq: 110,
      gain: 0.26,
    });
  }

  function playShieldBreak() {
    tone({
      type: 'triangle',
      freq: 880,
      endFreq: 220,
      duration: 0.22,
      gain: 0.24,
    });
    noiseBurst({
      duration: 0.14,
      filterType: 'highpass',
      freq: 1800,
      endFreq: 600,
      gain: 0.16,
    });
  }

  function playZoneUp() {
    const notes = [392.0, 493.88, 587.33, 783.99];
    notes.forEach((n, i) => {
      tone({
        type: 'triangle',
        freq: n,
        duration: 0.24,
        gain: 0.18,
        delay: i * 0.07,
      });
    });
  }

  function playStyleBonus() {
    tone({
      type: 'sine',
      freq: 987.77,
      endFreq: 1318.51,
      duration: 0.14,
      gain: 0.16,
    });
  }

  function playGameOver() {
    const notes = [392.0, 349.23, 293.66, 220.0];
    notes.forEach((n, i) => {
      tone({
        type: 'sawtooth',
        freq: n,
        endFreq: n * 0.94,
        duration: 0.24,
        gain: 0.16,
        delay: i * 0.11,
      });
    });
  }

  function playStep() {
    noiseBurst({
      duration: 0.032,
      filterType: 'bandpass',
      freq: 420 + Math.random() * 140,
      gain: 0.055,
    });
  }

  // Subtle synthwave bassline pulse loop
  const BASS_PATTERN = [110, 110, 130.81, 110, 98, 98, 123.47, 130.81];
  const ARP_PATTERN = [220, 329.63, 440, 329.63, 196, 293.66, 392, 329.63];

  function scheduleBeat() {
    if (!musicPlaying || !ctx || muted || ctx.state !== 'running') return;
    const step = beatStep % 8;
    const bassFreq = BASS_PATTERN[step];
    tone({
      type: 'sawtooth',
      freq: bassFreq,
      endFreq: bassFreq * 0.98,
      duration: 0.19,
      gain: 0.16,
      attack: 0.008,
      destination: musicGain,
    });
    if (step % 2 === 0) {
      tone({
        type: 'triangle',
        freq: ARP_PATTERN[step],
        duration: 0.11,
        gain: 0.09,
        attack: 0.004,
        destination: musicGain,
      });
    }
    if (step === 0 || step === 4) {
      tone({
        type: 'sine',
        freq: 92,
        endFreq: 42,
        duration: 0.12,
        gain: 0.22,
        destination: musicGain,
      });
    }
    beatStep += 1;
  }

  function startMusic(tempo = 112) {
    currentTempo = Math.max(96, Math.min(146, tempo));
    musicPlaying = true;
    if (beatTimer !== null) {
      clearInterval(beatTimer);
    }
    const stepMs = Math.round((60 / currentTempo) * 500); // eighth-note pulse
    beatTimer = window.setInterval(scheduleBeat, stepMs);
  }

  function setMusicTempo(tempo) {
    const next = Math.round(Math.max(96, Math.min(146, tempo)));
    if (next === currentTempo || !musicPlaying) {
      currentTempo = next;
      return;
    }
    startMusic(next);
  }

  function stopMusic() {
    musicPlaying = false;
    if (beatTimer !== null) {
      clearInterval(beatTimer);
      beatTimer = null;
    }
  }

  function dispose() {
    stopMusic();
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
    }
  }

  return {
    unlock,
    get muted() {
      return muted;
    },
    setMuted,
    toggleMute,
    playJump,
    playLand,
    playDash,
    playShard,
    playStomp,
    playBounce,
    playPowerup,
    playHit,
    playShieldBreak,
    playZoneUp,
    playStyleBonus,
    playGameOver,
    playStep,
    startMusic,
    setMusicTempo,
    stopMusic,
    dispose,
  };
}
