import { FIXED_DT } from './constants.js';
import { createWorld } from './world.js';

// Deterministic Mulberry32 PRNG keyed by a 32-bit unsigned integer seed.
export function createSeededRng(seed) {
  let state = seed >>> 0;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BIT_LEFT = 1 << 0;
const BIT_RIGHT = 1 << 1;
const BIT_JUMP = 1 << 2;
const BIT_DOWN = 1 << 3;
const BIT_DASH = 1 << 4;
const BIT_JUMP_PRESSED = 1 << 5;
const BIT_JUMP_RELEASED = 1 << 6;
const BIT_DASH_PRESSED = 1 << 7;

export function encodeInputFrame(snap) {
  let mask = 0;
  if (snap?.left) mask |= BIT_LEFT;
  if (snap?.right) mask |= BIT_RIGHT;
  if (snap?.jump) mask |= BIT_JUMP;
  if (snap?.down) mask |= BIT_DOWN;
  if (snap?.dash) mask |= BIT_DASH;
  if (snap?.jumpPressed) mask |= BIT_JUMP_PRESSED;
  if (snap?.jumpReleased) mask |= BIT_JUMP_RELEASED;
  if (snap?.dashPressed) mask |= BIT_DASH_PRESSED;
  return mask;
}

export function decodeInputFrame(mask) {
  const m = Number(mask) | 0;
  return {
    left: Boolean(m & BIT_LEFT),
    right: Boolean(m & BIT_RIGHT),
    jump: Boolean(m & BIT_JUMP),
    down: Boolean(m & BIT_DOWN),
    dash: Boolean(m & BIT_DASH),
    jumpPressed: Boolean(m & BIT_JUMP_PRESSED),
    jumpReleased: Boolean(m & BIT_JUMP_RELEASED),
    dashPressed: Boolean(m & BIT_DASH_PRESSED),
  };
}

export function createInputRecorder() {
  let frame = 0;
  let lastMask = -1;
  const changes = [];

  return {
    record(snap) {
      const mask = encodeInputFrame(snap);
      if (mask !== lastMask) {
        changes.push([frame, mask]);
        lastMask = mask;
      }
      frame += 1;
    },
    export() {
      return {
        frames: frame,
        changes: changes.slice(),
      };
    },
    reset() {
      frame = 0;
      lastMask = -1;
      changes.length = 0;
    },
    get frameCount() {
      return frame;
    },
  };
}

export function isValidInputLog(inputLog, maxFrames = 60 * 60 * 15) {
  if (!inputLog || typeof inputLog !== 'object') return false;
  const { frames, changes } = inputLog;
  if (!Number.isInteger(frames) || frames < 0 || frames > maxFrames) return false;
  if (!Array.isArray(changes) || changes.length > frames + 1) return false;
  let prevFrame = -1;
  for (const entry of changes) {
    if (!Array.isArray(entry) || entry.length !== 2) return false;
    const [f, m] = entry;
    if (!Number.isInteger(f) || f <= prevFrame || f >= frames) return false;
    if (!Number.isInteger(m) || m < 0 || m > 255) return false;
    prevFrame = f;
  }
  return true;
}

export function replayRun(seed, inputLog, { maxFrames = 60 * 60 * 15 } = {}) {
  if (!isValidInputLog(inputLog, maxFrames)) {
    return { valid: false, reason: 'invalid-input-log' };
  }

  const world = createWorld({ rng: createSeededRng(seed) });
  world.reset({ startImmediately: true });

  const { frames, changes } = inputLog;
  let changeIndex = 0;
  let currentMask = 0;
  let simulatedFrames = 0;

  for (let f = 0; f < frames; f += 1) {
    if (changeIndex < changes.length && changes[changeIndex][0] === f) {
      currentMask = changes[changeIndex][1];
      changeIndex += 1;
    }
    world.step(decodeInputFrame(currentMask), FIXED_DT);
    simulatedFrames += 1;
    if (world.state === 'gameover') {
      break;
    }
  }

  return {
    valid: true,
    finished: world.state === 'gameover',
    frames: simulatedFrames,
    summary: world.getSummary(),
  };
}
