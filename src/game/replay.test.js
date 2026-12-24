import { describe, expect, it } from 'vitest';
import { FIXED_DT } from './constants.js';
import {
  createInputRecorder,
  createSeededRng,
  isValidInputLog,
  replayRun,
} from './replay.js';
import { createWorld } from './world.js';

describe('deterministic replay verification', () => {
  it('replays identical score and stats from seed + sparse input log', () => {
    const seed = 424242;
    const world = createWorld({ rng: createSeededRng(seed) });
    world.reset({ startImmediately: true });
    const recorder = createInputRecorder();

    for (let f = 0; f < 180; f += 1) {
      const snap = {
        left: false,
        right: true,
        jump: f >= 20 && f <= 34,
        down: false,
        dash: f === 60,
        jumpPressed: f === 20 || f === 95,
        jumpReleased: f === 35,
        dashPressed: f === 60,
      };
      recorder.record(snap);
      world.step(snap, FIXED_DT);
      if (world.state === 'gameover') break;
    }

    const expected = world.getSummary();
    const replayed = replayRun(seed, recorder.export());

    expect(replayed.valid).toBe(true);
    expect(replayed.summary).toEqual(expected);
  });

  it('produces different worlds for different seeds', () => {
    const runA = replayRun(101, { frames: 120, changes: [[0, 2]] });
    const runB = replayRun(202, { frames: 120, changes: [[0, 2]] });
    expect(runA.valid).toBe(true);
    expect(runB.valid).toBe(true);
    expect(createSeededRng(101)()).not.toBe(createSeededRng(202)());
  });

  it('rejects malformed or out-of-range input logs', () => {
    expect(isValidInputLog(null)).toBe(false);
    expect(isValidInputLog({ frames: -1, changes: [] })).toBe(false);
    expect(isValidInputLog({ frames: 10, changes: [[10, 1]] })).toBe(false);
    expect(isValidInputLog({ frames: 10, changes: [[2, 1], [2, 2]] })).toBe(false);
    expect(isValidInputLog({ frames: 10, changes: [[0, 300]] })).toBe(false);
    expect(replayRun(1, { frames: 10, changes: [[99, 1]] })).toEqual({
      valid: false,
      reason: 'invalid-input-log',
    });
  });
});
