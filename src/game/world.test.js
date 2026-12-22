import { describe, expect, it } from 'vitest';
import { DISTRICT_LENGTH, FIXED_DT, GROUND_Y, PLAYER_HEIGHT } from './constants.js';
import { createWorld } from './world.js';

const NO_INPUT = {
  left: false,
  right: false,
  jump: false,
  down: false,
  dash: false,
  jumpPressed: false,
  jumpReleased: false,
  dashPressed: false,
};

function stepFrames(world, count, input = NO_INPUT) {
  for (let i = 0; i < count; i += 1) {
    world.step(input, FIXED_DT);
  }
}

describe('createWorld physics & gameplay', () => {
  it('starts in ready state with player grounded on the curb', () => {
    const world = createWorld({ rng: () => 0.2 });
    expect(world.state).toBe('ready');
    expect(world.player.onGround).toBe(true);
    expect(world.player.y + world.player.h).toBe(GROUND_Y);
    expect(world.player.hearts).toBe(3);
  });

  it('supports variable jump height and double jump', () => {
    const fullJumpWorld = createWorld({ rng: () => 0.2 });
    fullJumpWorld.startPlaying();
    fullJumpWorld.step({ ...NO_INPUT, jump: true, jumpPressed: true }, FIXED_DT);
    stepFrames(fullJumpWorld, 14, { ...NO_INPUT, jump: true });

    const shortHopWorld = createWorld({ rng: () => 0.2 });
    shortHopWorld.startPlaying();
    shortHopWorld.step({ ...NO_INPUT, jump: true, jumpPressed: true }, FIXED_DT);
    stepFrames(shortHopWorld, 3, { ...NO_INPUT, jump: true });
    shortHopWorld.step({ ...NO_INPUT, jumpReleased: true }, FIXED_DT);
    stepFrames(shortHopWorld, 10, NO_INPUT);

    // Full hold reaches higher (smaller y) than early release
    expect(fullJumpWorld.player.y).toBeLessThan(shortHopWorld.player.y - 20);

    // Double jump kicks in mid-air and boosts upward velocity
    fullJumpWorld.step({ ...NO_INPUT, jump: true, jumpPressed: true }, FIXED_DT);
    expect(fullJumpWorld.player.doubleJumpAvailable).toBe(false);
    expect(fullJumpWorld.player.vy).toBeLessThan(-500);
  });

  it('buffers jump pressed slightly before landing', () => {
    const world = createWorld({ rng: () => 0.2 });
    world.startPlaying();
    // Drop slightly above ground
    world.player.onGround = false;
    world.player.coyoteTimer = 0;
    world.player.doubleJumpAvailable = false;
    world.player.y = GROUND_Y - PLAYER_HEIGHT - 18;
    world.player.vy = 260;

    // Press jump while still descending above ground
    world.step({ ...NO_INPUT, jump: true, jumpPressed: true }, FIXED_DT);
    stepFrames(world, 6, { ...NO_INPUT, jump: true });

    // Should have automatically launched upward upon landing
    expect(world.player.vy).toBeLessThan(-350);
    expect(world.player.onGround).toBe(false);
  });

  it('executes dash with burst velocity, invulnerability window, and cooldown', () => {
    const world = createWorld({ rng: () => 0.2 });
    world.startPlaying();
    world.step({ ...NO_INPUT, dash: true, dashPressed: true }, FIXED_DT);

    expect(world.player.dashTimer).toBeGreaterThan(0);
    expect(world.player.dashCooldownTimer).toBeGreaterThan(0);
    expect(world.player.vx).toBeGreaterThan(700);
    expect(world.player.afterimages.length).toBeGreaterThanOrEqual(1);
  });

  it('never decreases distance score when moving left and collects shards for combos', () => {
    const world = createWorld({ rng: () => 0.2 });
    world.startPlaying();
    stepFrames(world, 50, { ...NO_INPUT, right: true });
    expect(world.stats.shards).toBeGreaterThan(0);
    expect(world.stats.combo).toBeGreaterThan(1);

    // First reverse until braking completes, then verify distance/score never drop moving left
    stepFrames(world, 10, { ...NO_INPUT, left: true });
    const peakScore = world.stats.score;
    const peakDistance = world.stats.distance;
    stepFrames(world, 20, { ...NO_INPUT, left: true });
    expect(world.stats.distance).toBe(peakDistance);
    expect(world.stats.score).toBe(peakScore);
  });

  it('toggles pause and freezes simulation while paused', () => {
    const world = createWorld({ rng: () => 0.2 });
    world.startPlaying();
    world.togglePause();
    expect(world.state).toBe('paused');
    const frozenX = world.player.x;
    stepFrames(world, 20, { ...NO_INPUT, right: true });
    expect(world.player.x).toBe(frozenX);
    world.togglePause();
    expect(world.state).toBe('playing');
  });

  it('advances districts cleanly when crossing DISTRICT_LENGTH gate', () => {
    const world = createWorld({ rng: () => 0.2 });
    world.startPlaying();
    // Pre-generate gates up to district 2, then cross it
    world.player.x = DISTRICT_LENGTH - 10;
    world.step(NO_INPUT, FIXED_DT);
    world.player.x = DISTRICT_LENGTH + 10;
    world.step(NO_INPUT, FIXED_DT);
    expect(world.stats.district).toBe(2);
    expect(world.district.bgKey).toBe('city3');
  });

  it('emits stomp event and bounces upward when stomping a drone from above', () => {
    const world = createWorld({ rng: () => 0.2 });
    world.startPlaying();
    const drone = {
      id: 9999,
      baseX: 220,
      baseY: GROUND_Y - 80,
      x: 220,
      y: GROUND_Y - 80,
      w: 44,
      h: 34,
      patrolRange: 0,
      speed: 0,
      phase: 0,
      alive: true,
      passedByPlayer: false,
    };
    world.entities.drones.push(drone);

    world.player.x = 203;
    world.player.y = drone.y - drone.h * 0.5 - world.player.h + 4;
    world.player.onGround = false;
    world.player.vy = 260;

    stepFrames(world, 6, NO_INPUT);
    const events = world.consumeEvents();
    expect(drone.alive).toBe(false);
    expect(world.stats.stomps).toBe(1);
    expect(world.player.vy).toBeLessThan(-400);
    expect(events.some((e) => e.type === 'sound' && e.name === 'stomp')).toBe(true);
  });

  it('absorbs damage with active shield and transitions to gameover at 0 hearts', () => {
    const world = createWorld({ rng: () => 0.2 });
    world.startPlaying();
    world.player.shieldActive = true;
    world.entities.barriers.push({
      id: 1001,
      x: world.player.x + 4,
      y: GROUND_Y - 58,
      w: 22,
      h: 58,
      kind: 'ground',
      phase: 0,
      passedByPlayer: false,
    });

    // Shield absorbs first hit
    world.step(NO_INPUT, FIXED_DT);
    expect(world.player.shieldActive).toBe(false);
    expect(world.player.hearts).toBe(3);

    // Clear hit-stop frames between damage events -> gameover at 0 hearts
    stepFrames(world, 10, NO_INPUT);
    world.player.invulnTimer = 0;
    world.player.y = 999;
    world.step(NO_INPUT, FIXED_DT);
    expect(world.player.hearts).toBe(2);

    stepFrames(world, 10, NO_INPUT);
    world.player.y = 999;
    world.step(NO_INPUT, FIXED_DT);
    expect(world.player.hearts).toBe(1);

    stepFrames(world, 10, NO_INPUT);
    world.player.y = 999;
    world.step(NO_INPUT, FIXED_DT);
    expect(world.player.hearts).toBe(0);
    expect(world.state).toBe('gameover');
  });
});
