import {
  COMBO_DURATION,
  DISTRICT_LENGTH,
  GROUND_Y,
  LOGICAL_WIDTH,
  MAX_COMBO,
  PHYSICS,
  PIT_DEATH_Y,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  POWERUP_DURATIONS,
  getDistrictForIndex,
} from './constants.js';

function rectsOverlap(a, b) {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function moveToward(current, target, maxDelta) {
  if (Math.abs(target - current) <= maxDelta) return target;
  return current + Math.sign(target - current) * maxDelta;
}

function defaultRng() {
  return Math.random();
}

export function createWorld({ rng: initialRng = defaultRng } = {}) {
  let rng = initialRng;
  let state = 'ready'; // 'ready' | 'playing' | 'paused' | 'gameover'
  let nextChunkX = 0;
  let lastChunkType = '';
  let chunkCount = 0;
  let nextEntityId = 1;
  let currentDistrictIndex = 0;
  let runTime = 0;
  let hitStopTimer = 0;
  let shakeTime = 0;
  let shakeIntensity = 0;
  let zoneBannerTimer = 0;
  let zoneBannerDistrict = getDistrictForIndex(0);
  let lastStepAt = 0;
  let afterimageTimer = 0;
  let events = [];

  const camera = {
    x: 0,
    maxX: 0,
    lead: 0,
    shakeX: 0,
    shakeY: 0,
  };

  const stats = {
    score: 0,
    distance: 0,
    maxWorldX: 0,
    shards: 0,
    stomps: 0,
    styleBonuses: 0,
    combo: 1,
    bestCombo: 1,
    comboTimer: 0,
    district: 1,
    stompChain: 0,
  };

  const player = {
    x: 150,
    y: GROUND_Y - PLAYER_HEIGHT,
    w: PLAYER_WIDTH,
    h: PLAYER_HEIGHT,
    vx: 0,
    vy: 0,
    facing: 1,
    onGround: true,
    groundSurfaceY: GROUND_Y,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    doubleJumpAvailable: true,
    dashTimer: 0,
    dashCooldownTimer: 0,
    dashDir: 1,
    fastFalling: false,
    hurtTimer: 0,
    invulnTimer: 0,
    hearts: PHYSICS.maxHearts,
    shieldActive: false,
    magnetTimer: 0,
    turboTimer: 0,
    scaleX: 1,
    scaleY: 1,
    animName: 'idle',
    animFrame: 0,
    animTimer: 0,
    jumpFrameLocked: false,
    afterimages: [],
  };

  let gaps = [];
  let platforms = [];
  let crates = [];
  let barriers = [];
  let drones = [];
  let vents = [];
  let shards = [];
  let powerups = [];
  let gates = [];

  function emit(event) {
    events.push(event);
  }

  function addShake(intensity, duration = 0.16) {
    shakeIntensity = Math.max(shakeIntensity, intensity);
    shakeTime = Math.max(shakeTime, duration);
  }

  function addScore(basePoints, x, y, label = null, color = '#5be9ff') {
    const turboMult = player.turboTimer > 0 ? 2 : 1;
    const total = Math.round(basePoints * stats.combo * turboMult);
    stats.score += total;
    emit({
      type: 'popup',
      x,
      y,
      text: label ? `${label} +${total}` : `+${total}`,
      color,
    });
    return total;
  }

  function boostCombo(amount = 1) {
    stats.combo = Math.min(MAX_COMBO, stats.combo + amount);
    stats.bestCombo = Math.max(stats.bestCombo, stats.combo);
    stats.comboTimer = COMBO_DURATION;
  }

  function spawnShardArc(startX, endX, baseY, peakOffset, count) {
    for (let i = 0; i < count; i += 1) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const x = startX + (endX - startX) * t;
      const parabola = 4 * t * (1 - t);
      const y = baseY - parabola * peakOffset;
      shards.push({
        id: nextEntityId++,
        x,
        y,
        r: 12,
        collected: false,
        phase: i * 0.45,
        value: 10,
      });
    }
  }

  function spawnShardLine(startX, y, count, spacing = 42) {
    for (let i = 0; i < count; i += 1) {
      shards.push({
        id: nextEntityId++,
        x: startX + i * spacing,
        y,
        r: 12,
        collected: false,
        phase: i * 0.35,
        value: 10,
      });
    }
  }

  function spawnPowerup(x, y, forcedKind = null) {
    let kind = forcedKind;
    if (!kind) {
      const roll = rng();
      if (roll < 0.36) kind = 'shield';
      else if (roll < 0.72) kind = 'magnet';
      else kind = 'turbo';
    }
    powerups.push({
      id: nextEntityId++,
      x,
      y,
      r: 17,
      kind,
      collected: false,
      phase: rng() * Math.PI * 2,
    });
  }

  function spawnDrone(x, y, patrolRange = 90, speed = 1.8) {
    drones.push({
      id: nextEntityId++,
      baseX: x,
      baseY: y,
      x,
      y,
      w: 44,
      h: 34,
      patrolRange,
      speed,
      phase: rng() * Math.PI * 2,
      alive: true,
      passedByPlayer: false,
    });
  }

  function spawnCrate(x, w, h) {
    crates.push({
      id: nextEntityId++,
      x,
      y: GROUND_Y - h,
      w,
      h,
    });
  }

  function spawnPlatform(x, y, w) {
    platforms.push({
      id: nextEntityId++,
      x,
      y,
      w,
      h: 18,
    });
  }

  function spawnBarrier(x, kind = 'ground') {
    if (kind === 'ground') {
      barriers.push({
        id: nextEntityId++,
        x,
        y: GROUND_Y - 58,
        w: 22,
        h: 58,
        kind: 'ground',
        phase: rng() * Math.PI * 2,
        passedByPlayer: false,
      });
    } else {
      // High floating laser beam: run cleanly underneath or dash straight through for style bonus
      barriers.push({
        id: nextEntityId++,
        x,
        y: GROUND_Y - 142,
        w: 26,
        h: 58,
        kind: 'high',
        phase: rng() * Math.PI * 2,
        passedByPlayer: false,
      });
    }
  }

  function spawnVent(x) {
    vents.push({
      id: nextEntityId++,
      x,
      y: GROUND_Y - 18,
      w: 58,
      h: 18,
      pulse: 0,
    });
  }

  function ensureDistrictGates(upToX) {
    const startGateIndex = Math.max(
      1,
      Math.floor(Math.max(0, camera.x - 200) / DISTRICT_LENGTH) + 1,
    );
    const maxGateX = Math.max(upToX + 400, player.x + 400);
    for (
      let idx = startGateIndex;
      idx * DISTRICT_LENGTH <= maxGateX;
      idx += 1
    ) {
      const gx = idx * DISTRICT_LENGTH;
      if (!gates.some((g) => Math.abs(g.x - gx) < 80)) {
        gates.push({
          id: nextEntityId++,
          x: gx,
          districtIndex: idx,
          district: getDistrictForIndex(idx),
          triggered: false,
        });
      }
    }
  }

  function generateOpeningRunway() {
    spawnShardLine(320, GROUND_Y - 46, 5, 48);
    spawnCrate(610, 56, 52);
    spawnShardArc(555, 725, GROUND_Y - 72, 68, 5);
    spawnPlatform(760, GROUND_Y - 112, 160);
    spawnShardLine(790, GROUND_Y - 150, 3, 46);
    nextChunkX = 1040;
  }

  function pickChunkType(difficulty) {
    const pool = ['crateStair', 'scaffoldRun', 'trenchHop', 'ventSkyline'];
    if (difficulty >= 1) {
      pool.push('droneAlley', 'laserGauntlet');
    }
    if (difficulty >= 2) {
      pool.push('doubleTrench', 'scaffoldRun', 'droneAlley');
    }
    if (chunkCount > 0 && chunkCount % 5 === 0) {
      return 'powerupPlaza';
    }
    const filtered = pool.filter((item) => item !== lastChunkType);
    const chosen = filtered[Math.floor(rng() * filtered.length)] ?? pool[0];
    lastChunkType = chosen;
    return chosen;
  }

  function isNearDistrictGate(x, pad = 120) {
    const mod = x % DISTRICT_LENGTH;
    return mod < pad || mod > DISTRICT_LENGTH - pad;
  }

  function generateChunk() {
    const startX = nextChunkX;
    const difficulty = Math.floor(startX / DISTRICT_LENGTH);

    // Keep district gate intersections clean and dramatic
    if (isNearDistrictGate(startX, 130)) {
      spawnShardLine(startX + 40, GROUND_Y - 48, 3, 52);
      nextChunkX = startX + 260;
      return;
    }

    const type = pickChunkType(difficulty);
    chunkCount += 1;

    switch (type) {
      case 'crateStair': {
        spawnCrate(startX + 60, 54, 48);
        spawnCrate(startX + 180, 62, 86);
        spawnShardArc(startX + 20, startX + 320, GROUND_Y - 80, 95, 6);
        if (difficulty >= 1 && rng() < 0.7) {
          spawnDrone(startX + 370, GROUND_Y - 120, 65, 1.9 + difficulty * 0.15);
        }
        nextChunkX = startX + 510;
        break;
      }

      case 'scaffoldRun': {
        const p1x = startX + 60;
        const p2x = startX + 290;
        spawnPlatform(p1x, GROUND_Y - 110, 175);
        spawnShardLine(p1x + 28, GROUND_Y - 150, 3, 50);

        spawnPlatform(p2x, GROUND_Y - 200, 195);
        spawnShardLine(p2x + 30, GROUND_Y - 240, 3, 50);
        if (rng() < 0.55) {
          spawnPowerup(p2x + 150, GROUND_Y - 252);
        }

        // Ground-level risk/reward below the scaffolds
        if (rng() < 0.75) {
          spawnDrone(startX + 220, GROUND_Y - 78, 85, 1.7 + difficulty * 0.2);
        } else {
          spawnBarrier(startX + 250, 'ground');
        }
        spawnShardLine(startX + 110, GROUND_Y - 40, 4, 58);

        nextChunkX = startX + 560;
        break;
      }

      case 'trenchHop': {
        const gapWidth = clamp(122 + difficulty * 14 + rng() * 24, 122, 195);
        const gapStart = startX + 120;
        gaps.push({
          id: nextEntityId++,
          x: gapStart,
          w: gapWidth,
        });
        spawnShardArc(
          gapStart - 36,
          gapStart + gapWidth + 36,
          GROUND_Y - 62,
          96,
          5,
        );
        if (difficulty >= 1 && rng() < 0.5) {
          spawnCrate(gapStart + gapWidth + 70, 56, 54);
        }
        nextChunkX = gapStart + gapWidth + 230;
        break;
      }

      case 'doubleTrench': {
        const w1 = clamp(120 + difficulty * 10, 120, 170);
        const w2 = clamp(128 + difficulty * 12, 128, 178);
        const g1 = startX + 90;
        const islandX = g1 + w1 + 10;
        const g2 = islandX + 165;
        gaps.push({ id: nextEntityId++, x: g1, w: w1 });
        gaps.push({ id: nextEntityId++, x: g2, w: w2 });
        spawnShardArc(g1 - 24, g1 + w1 + 24, GROUND_Y - 60, 88, 4);
        spawnCrate(islandX + 56, 52, 46);
        spawnShardArc(g2 - 24, g2 + w2 + 24, GROUND_Y - 66, 98, 4);
        spawnPlatform(islandX + 20, GROUND_Y - 148, 130);
        if (rng() < 0.45) {
          spawnPowerup(islandX + 85, GROUND_Y - 196);
        }
        nextChunkX = g2 + w2 + 210;
        break;
      }

      case 'ventSkyline': {
        const ventX = startX + 90;
        spawnVent(ventX);
        spawnShardArc(ventX + 26, ventX + 340, GROUND_Y - 96, 178, 7);
        spawnPlatform(ventX + 235, GROUND_Y - 214, 185);
        if (rng() < 0.65) {
          spawnPowerup(ventX + 325, GROUND_Y - 262);
        }
        spawnDrone(ventX + 220, GROUND_Y - 82, 55, 1.5 + difficulty * 0.12);
        nextChunkX = startX + 590;
        break;
      }

      case 'laserGauntlet': {
        spawnBarrier(startX + 105, 'ground');
        spawnShardArc(startX + 55, startX + 175, GROUND_Y - 76, 62, 3);
        if (rng() < 0.6) {
          spawnBarrier(startX + 305, 'ground');
          spawnShardArc(startX + 255, startX + 375, GROUND_Y - 76, 62, 3);
        } else {
          spawnBarrier(startX + 290, 'high');
          spawnShardLine(startX + 235, GROUND_Y - 38, 3, 44);
        }
        spawnDrone(startX + 440, GROUND_Y - 115, 55, 1.85 + difficulty * 0.15);
        nextChunkX = startX + 580;
        break;
      }

      case 'droneAlley': {
        const count = difficulty >= 2 ? 3 : 2;
        for (let i = 0; i < count; i += 1) {
          const dx = startX + 125 + i * 165;
          const dy = GROUND_Y - (i % 2 === 0 ? 86 : 124);
          spawnDrone(dx, dy, 52, 1.8 + i * 0.25 + difficulty * 0.15);
          spawnShardLine(dx - 24, dy - 64, 2, 48);
        }
        nextChunkX = startX + 165 * count + 170;
        break;
      }

      case 'powerupPlaza':
      default: {
        spawnVent(startX + 85);
        spawnPlatform(startX + 210, GROUND_Y - 196, 200);
        const kind = ['shield', 'magnet', 'turbo'][chunkCount % 3];
        spawnPowerup(startX + 310, GROUND_Y - 248, kind);
        spawnShardLine(startX + 235, GROUND_Y - 236, 3, 72);
        spawnShardLine(startX + 180, GROUND_Y - 46, 4, 56);
        nextChunkX = startX + 540;
        break;
      }
    }
  }

  function ensureWorldAhead() {
    const horizon = camera.x + LOGICAL_WIDTH + 900;
    ensureDistrictGates(horizon);
    while (nextChunkX < horizon) {
      generateChunk();
    }
  }

  function pruneBehindCamera() {
    const cutoff = camera.x - 420;
    gaps = gaps.filter((g) => g.x + g.w > cutoff);
    platforms = platforms.filter((p) => p.x + p.w > cutoff);
    crates = crates.filter((c) => c.x + c.w > cutoff);
    barriers = barriers.filter((b) => b.x + b.w > cutoff);
    drones = drones.filter((d) => d.alive && d.baseX + d.patrolRange > cutoff);
    vents = vents.filter((v) => v.x + v.w > cutoff);
    shards = shards.filter((s) => !s.collected && s.x > cutoff);
    powerups = powerups.filter((p) => !p.collected && p.x > cutoff);
    gates = gates.filter((g) => g.x > cutoff - 200);
  }

  function isOverGap(centerX, halfWidth = 10) {
    return gaps.some(
      (g) => centerX + halfWidth > g.x && centerX - halfWidth < g.x + g.w,
    );
  }

  function getNearestSurfaceBelow(x, footY, width) {
    let surfaceY = isOverGap(x + width * 0.5, width * 0.28)
      ? PIT_DEATH_Y + 200
      : GROUND_Y;

    for (const c of crates) {
      if (x + width > c.x + 2 && x < c.x + c.w - 2 && c.y >= footY - 8) {
        if (c.y < surfaceY) surfaceY = c.y;
      }
    }

    for (const p of platforms) {
      if (x + width > p.x + 2 && x < p.x + p.w - 2 && p.y >= footY - 8) {
        if (p.y < surfaceY) surfaceY = p.y;
      }
    }

    return surfaceY;
  }

  function reset({ startImmediately = false, rng: nextRng } = {}) {
    if (typeof nextRng === 'function') {
      rng = nextRng;
    }
    state = startImmediately ? 'playing' : 'ready';
    nextChunkX = 0;
    lastChunkType = '';
    chunkCount = 0;
    nextEntityId = 1;
    currentDistrictIndex = 0;
    runTime = 0;
    hitStopTimer = 0;
    shakeTime = 0;
    shakeIntensity = 0;
    zoneBannerTimer = 0;
    zoneBannerDistrict = getDistrictForIndex(0);
    lastStepAt = 0;
    afterimageTimer = 0;
    events = [];

    camera.x = 0;
    camera.maxX = 0;
    camera.lead = 0;
    camera.shakeX = 0;
    camera.shakeY = 0;

    stats.score = 0;
    stats.distance = 0;
    stats.maxWorldX = 150;
    stats.shards = 0;
    stats.stomps = 0;
    stats.styleBonuses = 0;
    stats.combo = 1;
    stats.bestCombo = 1;
    stats.comboTimer = 0;
    stats.district = 1;
    stats.stompChain = 0;

    Object.assign(player, {
      x: 150,
      y: GROUND_Y - PLAYER_HEIGHT,
      w: PLAYER_WIDTH,
      h: PLAYER_HEIGHT,
      vx: 0,
      vy: 0,
      facing: 1,
      onGround: true,
      groundSurfaceY: GROUND_Y,
      coyoteTimer: PHYSICS.coyoteTime,
      jumpBufferTimer: 0,
      doubleJumpAvailable: true,
      dashTimer: 0,
      dashCooldownTimer: 0,
      dashDir: 1,
      fastFalling: false,
      hurtTimer: 0,
      invulnTimer: 0,
      hearts: PHYSICS.maxHearts,
      shieldActive: false,
      magnetTimer: 0,
      turboTimer: 0,
      scaleX: 1,
      scaleY: 1,
      animName: 'idle',
      animFrame: 0,
      animTimer: 0,
      afterimages: [],
    });

    gaps = [];
    platforms = [];
    crates = [];
    barriers = [];
    drones = [];
    vents = [];
    shards = [];
    powerups = [];
    gates = [];

    generateOpeningRunway();
    ensureWorldAhead();
  }

  function startPlaying() {
    if (state === 'ready') {
      state = 'playing';
      zoneBannerDistrict = getDistrictForIndex(0);
      zoneBannerTimer = 2.0;
      emit({ type: 'start' });
    } else if (state === 'paused') {
      state = 'playing';
      emit({ type: 'resume' });
    } else if (state === 'gameover') {
      reset({ startImmediately: true });
      emit({ type: 'start' });
    }
  }

  function togglePause() {
    if (state === 'playing') {
      state = 'paused';
      emit({ type: 'pause' });
      return state;
    }
    if (state === 'paused') {
      state = 'playing';
      emit({ type: 'resume' });
      return state;
    }
    return state;
  }

  function applyDamage(sourceX, fromPit = false) {
    if (state !== 'playing') return;
    if (player.invulnTimer > 0 && !fromPit) return;

    if (player.shieldActive) {
      player.shieldActive = false;
      player.invulnTimer = 1.25;
      stats.comboTimer = Math.max(stats.comboTimer, 1.5);
      addShake(9, 0.24);
      hitStopTimer = 0.055;
      emit({ type: 'sound', name: 'shieldBreak' });
      emit({
        type: 'burst',
        x: player.x + player.w * 0.5,
        y: player.y + player.h * 0.5,
        color: '#5be9ff',
        count: 20,
        speed: 260,
      });
      emit({
        type: 'popup',
        x: player.x + player.w * 0.5,
        y: player.y - 12,
        text: 'SHIELD!',
        color: '#5be9ff',
      });
      if (fromPit) {
        player.vy = -820;
        player.doubleJumpAvailable = true;
        player.dashCooldownTimer = 0;
      } else {
        player.vy = -340;
      }
      return;
    }

    player.hearts = Math.max(0, player.hearts - 1);
    stats.combo = 1;
    stats.comboTimer = 0;
    stats.stompChain = 0;
    addShake(11, 0.3);
    hitStopTimer = 0.065;
    emit({ type: 'sound', name: 'hit' });
    emit({
      type: 'burst',
      x: player.x + player.w * 0.5,
      y: player.y + player.h * 0.5,
      color: '#ff7488',
      count: 22,
      speed: 280,
    });

    if (player.hearts <= 0) {
      state = 'gameover';
      player.vy = -420;
      emit({ type: 'sound', name: 'gameover' });
      emit({ type: 'gameover', summary: getSummary() });
      return;
    }

    player.hurtTimer = 0.25;
    player.invulnTimer = PHYSICS.hurtInvulnTime;
    player.dashTimer = 0;
    player.doubleJumpAvailable = true;
    player.scaleX = 1.28;
    player.scaleY = 0.72;

    if (fromPit) {
      player.vy = -880;
      // Nudge player toward the safer side if right inside a trench
      const nearestGap = gaps.find(
        (g) => player.x + player.w * 0.5 >= g.x - 10 && player.x <= g.x + g.w + 10,
      );
      if (nearestGap) {
        player.x = nearestGap.x + nearestGap.w + 26;
      }
      player.y = GROUND_Y - player.h - 20;
      emit({
        type: 'popup',
        x: player.x + player.w * 0.5,
        y: player.y - 16,
        text: 'SAVED!',
        color: '#ffd37a',
      });
    } else {
      const knockDir = sourceX >= player.x + player.w * 0.5 ? -1 : 1;
      player.vx = knockDir * Math.abs(PHYSICS.hurtKnockbackX);
      player.vy = PHYSICS.hurtKnockbackY;
      player.onGround = false;
    }
  }

  function updateAnimation(dt) {
    let nextAnim = 'idle';
    if (!player.onGround) {
      nextAnim = 'jump';
    } else if (Math.abs(player.vx) > 20) {
      nextAnim = Math.abs(player.vx) > PHYSICS.walkSpeedThreshold ? 'run' : 'walk';
    }

    if (nextAnim !== player.animName) {
      player.animName = nextAnim;
      player.animFrame = 0;
      player.animTimer = 0;
    }

    if (player.animName === 'jump') {
      // Map vertical velocity cleanly across Jump.png's 11 frames (takeoff -> apex -> descent)
      const vy = player.vy;
      if (vy < -420) player.animFrame = 2;
      else if (vy < -180) player.animFrame = 4;
      else if (vy < 120) player.animFrame = 5;
      else if (vy < 360) player.animFrame = 7;
      else player.animFrame = 8;
      return;
    }

    const config =
      player.animName === 'run'
        ? { count: 8, fps: 14 }
        : player.animName === 'walk'
          ? { count: 7, fps: 10 }
          : { count: 6, fps: 7 };

    player.animTimer += dt;
    const frameDur = 1 / config.fps;
    while (player.animTimer >= frameDur) {
      player.animTimer -= frameDur;
      player.animFrame = (player.animFrame + 1) % config.count;
    }
  }

  function step(input, dt) {
    // Always advance ambient phases & squash-stretch smoothly
    if (zoneBannerTimer > 0) {
      zoneBannerTimer = Math.max(0, zoneBannerTimer - dt);
    }

    if (shakeTime > 0) {
      shakeTime = Math.max(0, shakeTime - dt);
      const decay = shakeTime > 0 ? shakeIntensity * (shakeTime / 0.25) : 0;
      camera.shakeX = (rng() * 2 - 1) * Math.min(shakeIntensity, decay + shakeIntensity * 0.35);
      camera.shakeY = (rng() * 2 - 1) * Math.min(shakeIntensity, decay + shakeIntensity * 0.35);
      if (shakeTime <= 0) {
        shakeIntensity = 0;
        camera.shakeX = 0;
        camera.shakeY = 0;
      }
    } else {
      camera.shakeX = 0;
      camera.shakeY = 0;
    }

    player.scaleX = moveToward(player.scaleX, 1, dt * 3.8);
    player.scaleY = moveToward(player.scaleY, 1, dt * 3.8);

    // Decay ghost afterimages
    player.afterimages = player.afterimages
      .map((img) => ({ ...img, life: img.life - dt }))
      .filter((img) => img.life > 0);

    // Animate ready idle breathing & floating shards
    if (state === 'ready') {
      runTime += dt;
      updateAnimation(dt);
      return;
    }

    if (state === 'paused' || state === 'gameover') {
      return;
    }

    if (hitStopTimer > 0) {
      hitStopTimer = Math.max(0, hitStopTimer - dt);
      return;
    }

    runTime += dt;
    const district = getDistrictForIndex(currentDistrictIndex);
    const speedBoost = (player.turboTimer > 0 ? 1.28 : 1) * district.speedMult;

    // Cooldowns & timers
    if (player.invulnTimer > 0) player.invulnTimer = Math.max(0, player.invulnTimer - dt);
    if (player.hurtTimer > 0) player.hurtTimer = Math.max(0, player.hurtTimer - dt);
    if (player.dashCooldownTimer > 0) {
      player.dashCooldownTimer = Math.max(0, player.dashCooldownTimer - dt);
    }
    if (player.magnetTimer > 0) player.magnetTimer = Math.max(0, player.magnetTimer - dt);
    if (player.turboTimer > 0) player.turboTimer = Math.max(0, player.turboTimer - dt);

    if (stats.combo > 1) {
      stats.comboTimer -= dt;
      if (stats.comboTimer <= 0) {
        stats.combo = 1;
        stats.comboTimer = 0;
      }
    }

    // Jump buffer & coyote timers
    if (input.jumpPressed) {
      player.jumpBufferTimer = PHYSICS.jumpBufferTime;
    } else if (player.jumpBufferTimer > 0) {
      player.jumpBufferTimer = Math.max(0, player.jumpBufferTimer - dt);
    }

    if (player.onGround) {
      player.coyoteTimer = PHYSICS.coyoteTime;
    } else if (player.coyoteTimer > 0) {
      player.coyoteTimer = Math.max(0, player.coyoteTimer - dt);
    }

    // Horizontal input
    const moveDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    if (moveDir !== 0 && player.dashTimer <= 0) {
      player.facing = moveDir;
    }

    // Dash trigger
    if (
      input.dashPressed &&
      player.dashCooldownTimer <= 0 &&
      player.dashTimer <= 0 &&
      player.hurtTimer <= 0
    ) {
      player.dashDir = moveDir !== 0 ? moveDir : player.facing;
      player.facing = player.dashDir;
      player.dashTimer = PHYSICS.dashDuration;
      player.dashCooldownTimer =
        player.turboTimer > 0 ? PHYSICS.dashCooldown * 0.55 : PHYSICS.dashCooldown;
      player.vy = 0;
      player.fastFalling = false;
      player.scaleX = 1.32;
      player.scaleY = 0.74;
      addShake(4, 0.12);
      emit({ type: 'sound', name: 'dash' });
      emit({
        type: 'burst',
        x: player.x + player.w * 0.5,
        y: player.y + player.h * 0.5,
        color: '#5be9ff',
        count: 10,
        speed: 190,
      });
    }

    // Horizontal velocity update
    const maxSpeed = PHYSICS.maxRunSpeed * speedBoost;
    if (player.dashTimer > 0) {
      player.dashTimer = Math.max(0, player.dashTimer - dt);
      player.vx = player.dashDir * PHYSICS.dashSpeed * Math.min(1.2, district.speedMult);
      player.vy = 0;
      afterimageTimer -= dt;
      if (afterimageTimer <= 0) {
        afterimageTimer = 0.028;
        player.afterimages.push({
          x: player.x,
          y: player.y,
          facing: player.facing,
          animName: player.animName,
          animFrame: player.animFrame,
          life: 0.22,
          maxLife: 0.22,
          color: player.turboTimer > 0 ? '#ffd37a' : '#5be9ff',
        });
      }
    } else if (player.turboTimer > 0) {
      // Subtle afterimages while in Turbo Overcharge
      afterimageTimer -= dt;
      if (afterimageTimer <= 0 && Math.abs(player.vx) > 220) {
        afterimageTimer = 0.065;
        player.afterimages.push({
          x: player.x,
          y: player.y,
          facing: player.facing,
          animName: player.animName,
          animFrame: player.animFrame,
          life: 0.18,
          maxLife: 0.18,
          color: '#ffd37a',
        });
      }
      if (player.hurtTimer <= 0) {
        const targetVx = moveDir * maxSpeed;
        const accel = player.onGround
          ? moveDir !== 0
            ? Math.sign(moveDir) !== Math.sign(player.vx) && player.vx !== 0
              ? PHYSICS.turnDecel
              : PHYSICS.groundAccel
            : PHYSICS.groundDecel
          : moveDir !== 0
            ? PHYSICS.airAccel
            : PHYSICS.airDecel;
        player.vx = moveToward(player.vx, targetVx, accel * dt);
      }
    } else if (player.hurtTimer <= 0) {
      const targetVx = moveDir * maxSpeed;
      const accel = player.onGround
        ? moveDir !== 0
          ? Math.sign(moveDir) !== Math.sign(player.vx) && player.vx !== 0
            ? PHYSICS.turnDecel
            : PHYSICS.groundAccel
          : PHYSICS.groundDecel
        : moveDir !== 0
          ? PHYSICS.airAccel
          : PHYSICS.airDecel;
      player.vx = moveToward(player.vx, targetVx, accel * dt);
    }

    // Jump execution (coyote / buffered first jump, or double jump)
    if (player.jumpBufferTimer > 0 && player.hurtTimer <= 0) {
      if (player.coyoteTimer > 0) {
        player.vy = PHYSICS.jumpVelocity;
        player.onGround = false;
        player.coyoteTimer = 0;
        player.jumpBufferTimer = 0;
        player.dashTimer = 0;
        player.fastFalling = false;
        player.scaleX = 0.78;
        player.scaleY = 1.24;
        emit({ type: 'sound', name: 'jump', isDouble: false });
        emit({
          type: 'dust',
          x: player.x + player.w * 0.5,
          y: player.y + player.h,
          count: 7,
          color: '#d8d2f0',
        });
      } else if (player.doubleJumpAvailable) {
        player.vy = PHYSICS.doubleJumpVelocity;
        player.doubleJumpAvailable = false;
        player.jumpBufferTimer = 0;
        player.dashTimer = 0;
        player.fastFalling = false;
        player.scaleX = 0.74;
        player.scaleY = 1.28;
        emit({ type: 'sound', name: 'jump', isDouble: true });
        emit({
          type: 'ring',
          x: player.x + player.w * 0.5,
          y: player.y + player.h - 6,
          color: '#c4ff72',
          maxRadius: 34,
        });
      }
    }

    // Variable jump height cut when jump button is released early
    if (input.jumpReleased && player.vy < -180 && player.dashTimer <= 0) {
      player.vy *= PHYSICS.jumpCutMult;
    }

    // Gravity & fast fall
    if (player.dashTimer <= 0) {
      let g = PHYSICS.gravity;
      if (Math.abs(player.vy) < PHYSICS.apexThreshold && !player.onGround) {
        g *= PHYSICS.apexGravityMult;
      } else if (player.vy > 0) {
        g *= PHYSICS.fallGravityMult;
      }

      if (input.down && !player.onGround) {
        player.fastFalling = true;
        player.vy = Math.max(player.vy + g * 1.45 * dt, PHYSICS.fastFallSpeed * 0.72);
        player.vy = Math.min(player.vy, PHYSICS.fastFallSpeed);
      } else {
        player.fastFalling = false;
        player.vy = Math.min(player.vy + g * dt, PHYSICS.maxFallSpeed);
      }
    }

    // Horizontal move + crate side collision with forgiving top step-up
    const prevY = player.y;
    const prevBottom = prevY + player.h;
    const wasOnGround = player.onGround;
    const impactVy = player.vy;

    player.x += player.vx * dt;

    // Prevent leaving camera backtrack wall
    const minPlayerX = Math.max(0, camera.maxX - PHYSICS.maxBacktrack);
    if (player.x < minPlayerX) {
      player.x = minPlayerX;
      if (player.vx < 0) player.vx = 0;
    }

    for (const c of crates) {
      if (rectsOverlap(player, c)) {
        // Forgiving corner bevel: if feet are within 16px of crate top, pop smoothly up
        if (prevBottom <= c.y + 16 && player.vy >= -80) {
          player.y = c.y - player.h;
          player.vy = 0;
          player.onGround = true;
        } else if (player.vx > 0) {
          player.x = c.x - player.w;
          player.vx = 0;
        } else if (player.vx < 0) {
          player.x = c.x + c.w;
          player.vx = 0;
        }
      }
    }

    // Vertical move
    player.y += player.vy * dt;
    let landed = false;
    let landSurfaceY = GROUND_Y;

    // Ground collision (unless over a trench gap)
    const footCenter = player.x + player.w * 0.5;
    const overGap = isOverGap(footCenter, player.w * 0.25);
    if (!overGap && player.y + player.h >= GROUND_Y && prevBottom <= GROUND_Y + 34) {
      player.y = GROUND_Y - player.h;
      player.vy = 0;
      landed = true;
      landSurfaceY = GROUND_Y;
    }

    // Solid crate tops
    for (const c of crates) {
      const horizOverlap = player.x + player.w > c.x + 2 && player.x < c.x + c.w - 2;
      if (
        horizOverlap &&
        player.vy >= 0 &&
        prevBottom <= c.y + 16 &&
        player.y + player.h >= c.y
      ) {
        player.y = c.y - player.h;
        player.vy = 0;
        landed = true;
        landSurfaceY = c.y;
      }
    }

    // One-way scaffolding platforms (land only when descending from above)
    for (const p of platforms) {
      const horizOverlap = player.x + player.w > p.x + 2 && player.x < p.x + p.w - 2;
      if (
        horizOverlap &&
        player.vy >= 0 &&
        prevBottom <= p.y + 14 &&
        player.y + player.h >= p.y
      ) {
        player.y = p.y - player.h;
        player.vy = 0;
        landed = true;
        landSurfaceY = p.y;
      }
    }

    player.onGround = landed;
    if (landed) {
      player.groundSurfaceY = landSurfaceY;
      player.doubleJumpAvailable = true;
      stats.stompChain = 0;

      if (!wasOnGround && impactVy > 180) {
        const heavy = player.fastFalling || impactVy > 720;
        const intensity = clamp(impactVy / 820, 0.2, 1);
        player.scaleX = 1.18 + intensity * 0.14;
        player.scaleY = 0.82 - intensity * 0.12;
        emit({ type: 'sound', name: 'land', intensity });
        emit({
          type: 'dust',
          x: player.x + player.w * 0.5,
          y: player.y + player.h,
          count: heavy ? 14 : 6,
          color: heavy ? '#5be9ff' : '#d8d2f0',
        });
        if (heavy) {
          addShake(6, 0.15);
          emit({
            type: 'ring',
            x: player.x + player.w * 0.5,
            y: player.y + player.h,
            color: '#5be9ff',
            maxRadius: 46,
          });
        }
      }
      player.fastFalling = false;

      // Subtle running footsteps
      if (Math.abs(player.vx) > 150 && runTime - lastStepAt > (Math.abs(player.vx) > 300 ? 0.21 : 0.3)) {
        lastStepAt = runTime;
        emit({ type: 'sound', name: 'step' });
        if (Math.abs(player.vx) > 250) {
          emit({
            type: 'dust',
            x: player.x + player.w * 0.5 - player.facing * 10,
            y: player.y + player.h,
            count: 1,
            color: '#c8c1df',
          });
        }
      }
    }

    // Pitfall check
    if (player.y > PIT_DEATH_Y) {
      applyDamage(player.x, true);
    }

    // Pneumatic bounce vents
    for (const v of vents) {
      if (v.pulse > 0) v.pulse = Math.max(0, v.pulse - dt * 3);
      if (
        player.vy >= -40 &&
        rectsOverlap(player, { x: v.x + 2, y: v.y - 6, w: v.w - 4, h: v.h + 8 })
      ) {
        player.vy = PHYSICS.ventBounceVelocity;
        player.onGround = false;
        player.doubleJumpAvailable = true;
        player.dashCooldownTimer = 0;
        player.scaleX = 0.7;
        player.scaleY = 1.35;
        v.pulse = 1;
        addShake(5, 0.14);
        emit({ type: 'sound', name: 'bounce' });
        emit({
          type: 'burst',
          x: v.x + v.w * 0.5,
          y: v.y,
          color: '#c4ff72',
          count: 14,
          speed: 240,
        });
        emit({
          type: 'ring',
          x: v.x + v.w * 0.5,
          y: v.y,
          color: '#c4ff72',
          maxRadius: 48,
        });
      }
    }

    // Drones (patrol + stomp bounce + dash smash + hazard)
    for (const d of drones) {
      if (!d.alive) continue;
      d.phase += dt * d.speed;
      d.x = d.baseX + Math.sin(d.phase) * d.patrolRange;
      d.y = d.baseY + Math.cos(d.phase * 1.9) * 14;

      const hitBox = {
        x: d.x - d.w * 0.5 + 5,
        y: d.y - d.h * 0.5 + 4,
        w: d.w - 10,
        h: d.h - 8,
      };

      if (rectsOverlap(player, hitBox)) {
        const playerCenterY = player.y + player.h * 0.5;
        const isStomp =
          player.vy > 0 &&
          (prevBottom <= hitBox.y + 20 || playerCenterY < d.y - 2);
        const isSmash = player.dashTimer > 0 || player.turboTimer > 0;

        if (isStomp || isSmash) {
          d.alive = false;
          stats.stomps += 1;
          stats.stompChain += 1;
          boostCombo(1);
          const bonusLabel = isSmash
            ? 'SMASH!'
            : stats.stompChain > 1
              ? `STOMP ×${stats.stompChain}`
              : 'STOMP!';
          addScore(100, d.x, d.y - 20, bonusLabel, '#c4ff72');
          player.doubleJumpAvailable = true;
          player.dashCooldownTimer = 0;
          if (isStomp) {
            player.vy = PHYSICS.stompBounceVelocity;
            player.onGround = false;
            player.scaleX = 0.76;
            player.scaleY = 1.26;
          }
          addShake(7, 0.16);
          hitStopTimer = 0.045;
          emit({ type: 'sound', name: 'stomp' });
          emit({
            type: 'burst',
            x: d.x,
            y: d.y,
            color: '#ff5cc0',
            count: 20,
            speed: 280,
          });
          emit({
            type: 'ring',
            x: d.x,
            y: d.y,
            color: '#ffd37a',
            maxRadius: 52,
          });
        } else {
          applyDamage(d.x, false);
        }
      }
    }

    // Electric laser barriers (dash phases through for style bonus!)
    for (const b of barriers) {
      b.phase += dt * 6;
      const hitBox = {
        x: b.x + 4,
        y: b.y + 4,
        w: b.w - 8,
        h: b.h - 8,
      };
      if (rectsOverlap(player, hitBox)) {
        if (player.dashTimer > 0 || player.turboTimer > 0) {
          if (!b.passedByPlayer) {
            b.passedByPlayer = true;
            stats.styleBonuses += 1;
            boostCombo(1);
            addScore(40, b.x + b.w * 0.5, b.y - 10, 'PHASE!', '#5be9ff');
            emit({ type: 'sound', name: 'styleBonus' });
            emit({
              type: 'burst',
              x: player.x + player.w * 0.5,
              y: player.y + player.h * 0.5,
              color: '#5be9ff',
              count: 10,
              speed: 190,
            });
          }
        } else {
          applyDamage(b.x + b.w * 0.5, false);
        }
      }
    }

    // Collectible energy shards (+ magnet pull!)
    const px = player.x + player.w * 0.5;
    const py = player.y + player.h * 0.5;
    for (const s of shards) {
      if (s.collected) continue;
      s.phase += dt * 4;

      if (player.magnetTimer > 0) {
        const dx = px - s.x;
        const dy = py - s.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 225 && dist > 1) {
          const pull = 560 * dt;
          s.x += (dx / dist) * pull;
          s.y += (dy / dist) * pull;
        }
      }

      const pickupDist = Math.hypot(px - s.x, py - s.y);
      if (pickupDist < s.r + 28) {
        s.collected = true;
        stats.shards += 1;
        boostCombo(1);
        addScore(s.value, s.x, s.y - 8, null, district.accent);
        emit({ type: 'sound', name: 'shard', combo: stats.combo });
        emit({
          type: 'burst',
          x: s.x,
          y: s.y,
          color: district.accent,
          count: 8,
          speed: 150,
        });
      }
    }

    // Power-up orbs
    for (const p of powerups) {
      if (p.collected) continue;
      p.phase += dt * 3.4;
      const dist = Math.hypot(px - p.x, py - p.y);
      if (dist < p.r + 28) {
        p.collected = true;
        boostCombo(1);
        emit({ type: 'sound', name: 'powerup' });
        let color = '#5be9ff';
        let label = 'POWER!';
        if (p.kind === 'shield') {
          player.shieldActive = true;
          color = '#5be9ff';
          label = 'SHIELD!';
        } else if (p.kind === 'magnet') {
          player.magnetTimer = POWERUP_DURATIONS.magnet;
          color = '#ff5cc0';
          label = 'MAGNET!';
        } else if (p.kind === 'turbo') {
          player.turboTimer = POWERUP_DURATIONS.turbo;
          player.dashCooldownTimer = 0;
          color = '#ffd37a';
          label = 'TURBO 2×!';
        }
        addScore(50, p.x, p.y - 16, label, color);
        emit({
          type: 'burst',
          x: p.x,
          y: p.y,
          color,
          count: 16,
          speed: 220,
        });
        emit({
          type: 'ring',
          x: p.x,
          y: p.y,
          color,
          maxRadius: 50,
        });
      }
    }

    // District gate transitions
    for (const g of gates) {
      if (!g.triggered && player.x >= g.x) {
        g.triggered = true;
        currentDistrictIndex = Math.max(currentDistrictIndex, g.districtIndex);
        stats.district = currentDistrictIndex + 1;
        zoneBannerDistrict = g.district;
        zoneBannerTimer = 2.6;
        // Restore 1 heart on reaching a new district if damaged!
        if (player.hearts < PHYSICS.maxHearts) {
          player.hearts += 1;
          emit({
            type: 'popup',
            x: px,
            y: player.y - 26,
            text: '+1 ♥',
            color: '#c4ff72',
          });
        }
        addScore(150, px, player.y - 8, g.district.name.toUpperCase(), g.district.accent);
        emit({ type: 'sound', name: 'zoneUp' });
        emit({
          type: 'zoneChange',
          district: g.district,
        });
        emit({
          type: 'burst',
          x: g.x,
          y: GROUND_Y - 120,
          color: g.district.accent,
          count: 24,
          speed: 310,
        });
      }
    }

    // Update forward-only distance progress score (going left never deducts!)
    if (player.x > stats.maxWorldX) {
      const gained = player.x - stats.maxWorldX;
      stats.maxWorldX = player.x;
      const nextDist = Math.floor((stats.maxWorldX - 150) / 10);
      if (nextDist > stats.distance) {
        stats.score += (nextDist - stats.distance) * (player.turboTimer > 0 ? 2 : 1);
        stats.distance = nextDist;
      }
      void gained;
    }

    // Camera follow with smooth look-ahead
    const desiredLead = player.facing * 26;
    camera.lead = moveToward(camera.lead, desiredLead, dt * 130);
    const targetCamX = Math.max(
      camera.maxX - 95,
      player.x - PHYSICS.cameraAnchorX + camera.lead,
    );
    camera.x = camera.x + (Math.max(0, targetCamX) - camera.x) * Math.min(1, dt * 8.5);
    camera.maxX = Math.max(camera.maxX, camera.x);

    ensureWorldAhead();
    pruneBehindCamera();
    updateAnimation(dt);
  }

  function consumeEvents() {
    if (events.length === 0) return [];
    const out = events;
    events = [];
    return out;
  }

  function getSummary() {
    return {
      score: Math.floor(stats.score),
      distance: stats.distance,
      shards: stats.shards,
      stomps: stats.stomps,
      styleBonuses: stats.styleBonuses,
      bestCombo: stats.bestCombo,
      district: stats.district,
      timeSeconds: Math.floor(runTime),
    };
  }

  reset({ startImmediately: false });

  return {
    get state() {
      return state;
    },
    get district() {
      return getDistrictForIndex(currentDistrictIndex);
    },
    get runTime() {
      return runTime;
    },
    get zoneBannerTimer() {
      return zoneBannerTimer;
    },
    get zoneBannerDistrict() {
      return zoneBannerDistrict;
    },
    get hitStopActive() {
      return hitStopTimer > 0;
    },
    player,
    camera,
    stats,
    get entities() {
      return {
        gaps,
        platforms,
        crates,
        barriers,
        drones,
        vents,
        shards,
        powerups,
        gates,
      };
    },
    reset,
    startPlaying,
    togglePause,
    step,
    consumeEvents,
    getNearestSurfaceBelow,
    getSummary,
  };
}
