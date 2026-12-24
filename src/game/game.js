import idleUrl from '../../images/Idle.png';
import walkUrl from '../../images/Walk.png';
import runUrl from '../../images/Run.png';
import jumpUrl from '../../images/Jump.png';
import city1Url from '../../images/City1.png';
import city3Url from '../../images/City3.png';

import { createAudioEngine } from './audio.js';
import { FIXED_DT, MAX_FRAME_DT } from './constants.js';
import { createInputManager } from './input.js';
import { createInputRecorder, createSeededRng } from './replay.js';
import { createRenderer } from './renderer.js';
import { createSaveStore } from './storage.js';
import { createWorld } from './world.js';

const IMAGE_URLS = {
  idle: idleUrl,
  walk: walkUrl,
  run: runUrl,
  jump: jumpUrl,
  city1: city1Url,
  city3: city3Url,
};

function loadImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Could not load ${source}`));
    image.src = source;
  });
}

function formatTime(seconds) {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const remainder = safe % 60;
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

export function createGame({
  onRunFinished = () => {},
  onStakedRetryRequest = null,
} = {}) {
  const canvas = document.querySelector('#game-canvas');
  const stageHint = document.querySelector('#game-controls-hint');

  // HUD readouts
  const scoreValue = document.querySelector('#score-value');
  const bestValue = document.querySelector('#best-value');
  const shardsValue = document.querySelector('#shards-value');
  const zoneValue = document.querySelector('#zone-value');
  const timeValue = document.querySelector('#time-value');
  const heartsContainer = document.querySelector('#hearts-display');
  const muteButton = document.querySelector('#mute-button');
  const pauseButton = document.querySelector('#pause-button');
  const restartButton = document.querySelector('#restart-button');

  // Stage overlays
  const readyOverlay = document.querySelector('#ready-overlay');
  const readyBest = document.querySelector('#ready-best');
  const readyDistrict = document.querySelector('#ready-district');
  const playButton = document.querySelector('#play-button');

  const pauseOverlay = document.querySelector('#pause-overlay');
  const resumeButton = document.querySelector('#resume-button');
  const pauseRestartButton = document.querySelector('#pause-restart-button');

  const gameOverOverlay = document.querySelector('#gameover-overlay');
  const gameOverBadge = document.querySelector('#gameover-badge');
  const gameOverScore = document.querySelector('#go-score');
  const gameOverBest = document.querySelector('#go-best');
  const gameOverDistance = document.querySelector('#go-distance');
  const gameOverShards = document.querySelector('#go-shards');
  const gameOverStomps = document.querySelector('#go-stomps');
  const gameOverCombo = document.querySelector('#go-combo');
  const gameOverZone = document.querySelector('#go-zone');
  const retryButton = document.querySelector('#retry-button');

  const audio = createAudioEngine();
  const saveStore = createSaveStore('guest');
  const world = createWorld();
  const recorder = createInputRecorder();

  let imagesPromise = null;
  let images = null;
  let renderer = null;
  let input = null;

  let active = false;
  let rafId = 0;
  let lastTimestamp = 0;
  let accumulator = 0;
  let lastCamX = 0;
  let hintDismissed = false;
  let lastRenderedHearts = -1;
  let lastRenderedShield = false;
  let lastHudState = '';
  let gameOverRecorded = false;
  let activeStakedRun = null;

  function loadImages() {
    if (!imagesPromise) {
      imagesPromise = Promise.all(
        Object.entries(IMAGE_URLS).map(async ([key, source]) => [
          key,
          await loadImage(source),
        ]),
      )
        .then((entries) => {
          images = Object.fromEntries(entries);
          renderer = createRenderer(canvas, images);
          return images;
        })
        .catch((error) => {
          imagesPromise = null;
          throw error;
        });
    }
    return imagesPromise;
  }

  function prepare() {
    return loadImages();
  }

  function setPlayerSubject(subject) {
    saveStore.setSubject(subject);
    syncBestReadouts();
  }

  function syncBestReadouts() {
    const save = saveStore.getData();
    if (bestValue) bestValue.textContent = String(save.bestScore);
    if (readyBest) readyBest.textContent = String(save.bestScore);
    if (readyDistrict) readyDistrict.textContent = `Zone ${save.bestDistrict}`;
  }

  function syncMuteButton() {
    if (!muteButton) return;
    muteButton.setAttribute('aria-pressed', String(audio.muted));
    muteButton.setAttribute(
      'aria-label',
      audio.muted ? 'Unmute audio' : 'Mute audio',
    );
    muteButton.title = audio.muted ? 'Unmute (M)' : 'Mute (M)';
    muteButton.classList.toggle('is-muted', audio.muted);
  }

  function syncPauseButton() {
    if (!pauseButton) return;
    const isPaused = world.state === 'paused';
    pauseButton.setAttribute('aria-pressed', String(isPaused));
    pauseButton.setAttribute(
      'aria-label',
      isPaused ? 'Resume game' : 'Pause game',
    );
    pauseButton.title = isPaused ? 'Resume (Esc / P)' : 'Pause (Esc / P)';
    pauseButton.disabled = world.state !== 'playing' && world.state !== 'paused';
  }

  function syncOverlays() {
    const s = world.state;
    if (readyOverlay) readyOverlay.hidden = s !== 'ready';
    if (pauseOverlay) pauseOverlay.hidden = s !== 'paused';
    if (gameOverOverlay) gameOverOverlay.hidden = s !== 'gameover';
    syncPauseButton();

    if (s === 'ready') {
      syncBestReadouts();
    }
    if (s !== lastHudState) {
      lastHudState = s;
      if (s === 'paused') {
        audio.stopMusic();
        resumeButton?.focus({ preventScroll: true });
      } else if (s === 'playing') {
        const tempo = 110 + Math.min(28, (world.stats.district - 1) * 7);
        audio.startMusic(tempo);
        canvas.focus({ preventScroll: true });
      } else if (s === 'gameover') {
        audio.stopMusic();
        retryButton?.focus({ preventScroll: true });
      }
    }
  }

  function updateHeartsHud() {
    if (!heartsContainer) return;
    const hearts = world.player.hearts;
    const shield = world.player.shieldActive;
    if (hearts === lastRenderedHearts && shield === lastRenderedShield) return;
    lastRenderedHearts = hearts;
    lastRenderedShield = shield;

    const pips = [];
    for (let i = 0; i < 3; i += 1) {
      const filled = i < hearts;
      pips.push(
        `<span class="heart-pip ${filled ? 'is-full' : 'is-empty'}" aria-hidden="true"></span>`,
      );
    }
    if (shield) {
      pips.push(
        '<span class="shield-pip" title="Shield active" aria-hidden="true"></span>',
      );
    }
    heartsContainer.innerHTML = pips.join('');
    heartsContainer.setAttribute(
      'aria-label',
      `${hearts} of 3 hearts${shield ? ', shield active' : ''}`,
    );
  }

  function updateHud() {
    const { stats } = world;
    if (scoreValue) {
      const next = String(Math.floor(stats.score));
      if (scoreValue.textContent !== next) scoreValue.textContent = next;
    }
    const save = saveStore.getData();
    if (bestValue) {
      const liveBest = String(Math.max(save.bestScore, Math.floor(stats.score)));
      if (bestValue.textContent !== liveBest) bestValue.textContent = liveBest;
    }
    if (shardsValue) {
      const next = String(stats.shards);
      if (shardsValue.textContent !== next) shardsValue.textContent = next;
    }
    if (zoneValue) {
      const next = `Z${stats.district}`;
      if (zoneValue.textContent !== next) {
        zoneValue.textContent = next;
        zoneValue.title = world.district.name;
      }
    }
    if (timeValue) {
      const next = formatTime(world.runTime);
      if (timeValue.textContent !== next) timeValue.textContent = next;
    }
    updateHeartsHud();
  }

  function dismissHint() {
    if (hintDismissed) return;
    hintDismissed = true;
    stageHint?.classList.add('is-hidden');
  }

  function populateGameOver(summary) {
    if (gameOverRecorded) return;
    gameOverRecorded = true;
    const { save, isNewBest } = saveStore.recordRun(summary);

    if (gameOverBadge) gameOverBadge.hidden = !isNewBest;
    if (gameOverScore) gameOverScore.textContent = String(summary.score);
    if (gameOverBest) gameOverBest.textContent = String(save.bestScore);
    if (gameOverDistance) gameOverDistance.textContent = `${summary.distance}m`;
    if (gameOverShards) gameOverShards.textContent = String(summary.shards);
    if (gameOverStomps) gameOverStomps.textContent = String(summary.stomps);
    if (gameOverCombo) gameOverCombo.textContent = `×${summary.bestCombo}`;
    if (gameOverZone) gameOverZone.textContent = `Zone ${summary.district}`;
    syncBestReadouts();

    const finishedRun = activeStakedRun;
    const inputLog = finishedRun ? recorder.export() : null;
    activeStakedRun = null;
    onRunFinished({
      stakedRun: finishedRun,
      summary,
      inputLog,
    });
  }

  function processEvents(events) {
    if (!events.length) return;
    renderer?.handleWorldEvents(events);

    for (const ev of events) {
      if (ev.type === 'sound') {
        switch (ev.name) {
          case 'jump':
            audio.playJump(ev.isDouble);
            break;
          case 'land':
            audio.playLand(ev.intensity);
            break;
          case 'dash':
            audio.playDash();
            break;
          case 'shard':
            audio.playShard(ev.combo);
            break;
          case 'stomp':
            audio.playStomp();
            break;
          case 'bounce':
            audio.playBounce();
            break;
          case 'powerup':
            audio.playPowerup();
            break;
          case 'hit':
            audio.playHit();
            break;
          case 'shieldBreak':
            audio.playShieldBreak();
            break;
          case 'zoneUp':
            audio.playZoneUp();
            break;
          case 'styleBonus':
            audio.playStyleBonus();
            break;
          case 'gameover':
            audio.playGameOver();
            break;
          case 'step':
            audio.playStep();
            break;
          default:
            break;
        }
      } else if (ev.type === 'zoneChange') {
        const tempo = 110 + Math.min(28, (ev.district.number - 1) * 7);
        audio.setMusicTempo(tempo);
      } else if (ev.type === 'gameover') {
        populateGameOver(ev.summary);
      }
    }
  }

  function startRun({ stakedRun = null } = {}) {
    audio.unlock();
    dismissHint();
    gameOverRecorded = false;
    activeStakedRun = stakedRun;
    recorder.reset();
    renderer?.resetEffects();
    world.reset({
      startImmediately: true,
      rng: stakedRun ? createSeededRng(stakedRun.seed) : Math.random,
    });
    lastRenderedHearts = -1;
    lastRenderedShield = false;
    input?.clearAll();
    lastCamX = world.camera.x;
    updateHud();
    syncOverlays();
  }

  function startStakedRun({ runId, seed, poolId, label }) {
    if (!active) {
      start();
    }
    startRun({
      stakedRun: {
        runId,
        seed: seed >>> 0,
        poolId,
        label,
      },
    });
  }

  function beginFromReady() {
    audio.unlock();
    if (world.state === 'ready') {
      dismissHint();
      world.startPlaying();
      syncOverlays();
    } else if (world.state === 'gameover') {
      if (onStakedRetryRequest && activeStakedRun) {
        onStakedRetryRequest();
        return;
      }
      startRun();
    }
  }

  function togglePause() {
    if (!active) return;
    if (world.state === 'playing' || world.state === 'paused') {
      world.togglePause();
      input?.clearAll();
      syncOverlays();
    }
  }

  function toggleMute() {
    audio.unlock();
    audio.toggleMute();
    syncMuteButton();
  }

  function animate(timestamp) {
    if (!active) return;
    rafId = requestAnimationFrame(animate);

    const frameDt = Math.max(
      0,
      Math.min((timestamp - lastTimestamp) / 1000, MAX_FRAME_DT),
    );
    lastTimestamp = timestamp;
    accumulator += frameDt;

    while (accumulator >= FIXED_DT) {
      const snap = input.snapshot();
      if (activeStakedRun && world.state === 'playing') {
        recorder.record(snap);
      }
      world.step(snap, FIXED_DT);
      processEvents(world.consumeEvents());
      accumulator -= FIXED_DT;
    }

    const camVelX = frameDt > 0 ? (world.camera.x - lastCamX) / frameDt : 0;
    lastCamX = world.camera.x;

    renderer?.render(world, frameDt, camVelX);
    updateHud();
    syncOverlays();
  }

  function start() {
    if (active) return;
    if (!images || !renderer) {
      throw new Error('The game must be prepared before it can start.');
    }

    gameOverRecorded = false;
    renderer.resetEffects();
    world.reset({ startImmediately: false });
    lastRenderedHearts = -1;
    lastRenderedShield = false;
    lastHudState = '';
    hintDismissed = false;
    accumulator = 0;
    lastCamX = 0;
    lastTimestamp = performance.now();

    stageHint?.classList.remove('is-hidden');
    syncMuteButton();
    syncBestReadouts();
    updateHud();
    syncOverlays();

    active = true;
    input?.clearAll();
    canvas.focus({ preventScroll: true });
    rafId = requestAnimationFrame(animate);
  }

  function stop() {
    active = false;
    cancelAnimationFrame(rafId);
    audio.stopMusic();
    input?.clearAll();
    lastHudState = '';
  }

  input = createInputManager({
    isEnabled: () => active,
    onAnyAction: (action) => {
      audio.unlock();
      if (world.state === 'ready' && (action === 'right' || action === 'jump' || action === 'dash')) {
        beginFromReady();
      } else if (world.state === 'playing') {
        dismissHint();
      }
    },
    onPauseToggle: togglePause,
    onRestart: () => {
      if (activeStakedRun) {
        onStakedRetryRequest?.();
        return;
      }
      if (world.state === 'gameover' || world.state === 'paused') {
        startRun();
      }
    },
    onMuteToggle: toggleMute,
  });

  // UI button bindings
  playButton?.addEventListener('click', beginFromReady);
  resumeButton?.addEventListener('click', togglePause);
  pauseRestartButton?.addEventListener('click', () => {
    if (activeStakedRun) {
      onStakedRetryRequest?.();
      return;
    }
    startRun();
  });
  retryButton?.addEventListener('click', () => startRun());
  muteButton?.addEventListener('click', toggleMute);
  pauseButton?.addEventListener('click', togglePause);
  restartButton?.addEventListener('click', () => {
    audio.unlock();
    if (activeStakedRun) {
      onStakedRetryRequest?.();
      return;
    }
    if (world.state === 'ready') {
      beginFromReady();
    } else {
      startRun();
    }
  });
  canvas.addEventListener('pointerdown', () => {
    audio.unlock();
    canvas.focus({ preventScroll: true });
  });

  syncMuteButton();

  return {
    prepare,
    start,
    stop,
    startStakedRun,
    startFreeRun: () => startRun(),
    setPlayerSubject,
    get isActive() {
      return active;
    },
    get activeStakedRun() {
      return activeStakedRun;
    },
    resetInput: () => input?.clearAll(),
  };
}
