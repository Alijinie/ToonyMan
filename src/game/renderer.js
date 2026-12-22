import {
  GROUND_Y,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  PHYSICS,
  POWERUP_DURATIONS,
  SPRITE_FRAME_SIZE,
  SPRITE_SCALE,
} from './constants.js';

const ANIM_META = {
  idle: { imageKey: 'idle', anchorX: 64.5 },
  walk: { imageKey: 'walk', anchorX: 56 },
  run: { imageKey: 'run', anchorX: 63 },
  jump: { imageKey: 'jump', anchorX: 58 },
};

export function createRenderer(canvas, images) {
  const ctx = canvas.getContext('2d');
  const particles = [];
  const rings = [];
  const popups = [];
  const motes = [];
  let prevBgKey = 'city1';
  let bgFade = 1;
  let globalTime = 0;

  // Offscreen tint canvas for crisp colored dash/turbo afterimages
  const ghostCanvas = document.createElement('canvas');
  ghostCanvas.width = SPRITE_FRAME_SIZE;
  ghostCanvas.height = SPRITE_FRAME_SIZE;
  const ghostCtx = ghostCanvas.getContext('2d');

  // Pre-seed ambient motes (rain / dusk embers)
  for (let i = 0; i < 42; i += 1) {
    motes.push({
      x: Math.random() * LOGICAL_WIDTH,
      y: Math.random() * (GROUND_Y + 40),
      size: 1.5 + Math.random() * 2.5,
      speedX: -30 - Math.random() * 60,
      speedY: 40 + Math.random() * 140,
      alpha: 0.25 + Math.random() * 0.55,
      drift: Math.random() * Math.PI * 2,
    });
  }

  function resetEffects() {
    particles.length = 0;
    rings.length = 0;
    popups.length = 0;
    prevBgKey = 'city1';
    bgFade = 1;
  }

  function handleWorldEvents(events) {
    for (const ev of events) {
      if (ev.type === 'dust') {
        for (let i = 0; i < ev.count; i += 1) {
          const angle = Math.PI + (Math.random() - 0.5) * Math.PI;
          const speed = 35 + Math.random() * 95;
          particles.push({
            x: ev.x + (Math.random() - 0.5) * 16,
            y: ev.y - 2 - Math.random() * 4,
            vx: Math.cos(angle) * speed * (Math.random() < 0.5 ? 1 : -1),
            vy: -18 - Math.random() * 62,
            size: 3 + Math.random() * 5,
            color: ev.color || '#d8d2f0',
            life: 0.26 + Math.random() * 0.24,
            maxLife: 0.5,
            gravity: 40,
          });
        }
      } else if (ev.type === 'burst') {
        for (let i = 0; i < ev.count; i += 1) {
          const angle = Math.random() * Math.PI * 2;
          const speed = (ev.speed || 200) * (0.35 + Math.random() * 0.75);
          particles.push({
            x: ev.x,
            y: ev.y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 40,
            size: 2.5 + Math.random() * 4.5,
            color: ev.color || '#5be9ff',
            life: 0.25 + Math.random() * 0.3,
            maxLife: 0.55,
            gravity: 260,
          });
        }
      } else if (ev.type === 'ring') {
        rings.push({
          x: ev.x,
          y: ev.y,
          radius: 8,
          maxRadius: ev.maxRadius || 42,
          color: ev.color || '#c4ff72',
          life: 0.28,
          maxLife: 0.28,
        });
      } else if (ev.type === 'popup') {
        popups.push({
          x: ev.x,
          y: ev.y,
          text: ev.text,
          color: ev.color || '#ffffff',
          life: 0.85,
          maxLife: 0.85,
          vy: -68,
        });
      } else if (ev.type === 'zoneChange') {
        if (ev.district.bgKey !== prevBgKey && bgFade >= 1) {
          bgFade = 0;
        }
      }
    }
  }

  function updateEffects(dt, district, cameraVelX) {
    globalTime += dt;
    if (bgFade < 1) {
      bgFade = Math.min(1, bgFade + dt * 1.15);
      if (bgFade >= 1) {
        prevBgKey = district.bgKey;
      }
    } else {
      prevBgKey = district.bgKey;
    }

    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    for (let i = rings.length - 1; i >= 0; i -= 1) {
      const r = rings[i];
      r.life -= dt;
      if (r.life <= 0) {
        rings.splice(i, 1);
        continue;
      }
      const progress = 1 - r.life / r.maxLife;
      r.radius = 8 + (r.maxRadius - 8) * (1 - (1 - progress) ** 3);
    }

    for (let i = popups.length - 1; i >= 0; i -= 1) {
      const pop = popups[i];
      pop.life -= dt;
      if (pop.life <= 0) {
        popups.splice(i, 1);
        continue;
      }
      pop.y += pop.vy * dt;
      pop.vy *= 0.94;
    }

    const isRain = district.ambientType === 'rain';
    for (const m of motes) {
      m.drift += dt * 1.8;
      if (isRain) {
        m.x += (-120 - cameraVelX * 0.25) * dt;
        m.y += (360 + m.speedY * 0.7) * dt;
        if (m.y > GROUND_Y + 20 || m.x < -30) {
          m.x = Math.random() * (LOGICAL_WIDTH + 180);
          m.y = -20 - Math.random() * 60;
        }
      } else {
        m.x += (Math.sin(m.drift) * 24 - cameraVelX * 0.14 - 16) * dt;
        m.y -= (18 + m.speedY * 0.16) * dt;
        if (m.y < -15 || m.x < -20) {
          m.x = Math.random() * (LOGICAL_WIDTH + 80);
          m.y = GROUND_Y + Math.random() * 20;
        }
      }
    }
  }

  function drawTiledBackground(image, camX, alpha = 1) {
    if (!image || alpha <= 0.01) return;
    const parallax = camX * 0.62;
    const tileW = LOGICAL_WIDTH;
    const startIdx = Math.max(0, Math.floor(parallax / tileW));

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = false;
    for (let i = startIdx; i <= startIdx + 2; i += 1) {
      const drawX = Math.floor(i * tileW - parallax);
      ctx.drawImage(image, drawX, 0, tileW + 1, LOGICAL_HEIGHT);
    }
    ctx.restore();
  }

  function drawBackground(camX, district) {
    const activeBg = images[district.bgKey];
    if (bgFade < 1 && prevBgKey !== district.bgKey) {
      drawTiledBackground(images[prevBgKey], camX, 1);
      drawTiledBackground(activeBg, camX, bgFade);
    } else {
      drawTiledBackground(activeBg, camX, 1);
    }

    // Subtle atmospheric scrim + color grade for crisp foreground figure-ground pop
    ctx.fillStyle = 'rgba(8, 5, 18, 0.34)';
    ctx.fillRect(0, 0, LOGICAL_WIDTH, GROUND_Y);

    const grad = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
    grad.addColorStop(0, district.skyTop);
    grad.addColorStop(1, district.skyBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, GROUND_Y);

    ctx.fillStyle = district.tint;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
  }

  function drawAmbientMotes(district) {
    const isRain = district.ambientType === 'rain';
    ctx.save();
    if (isRain) {
      ctx.strokeStyle = district.moteColor;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      for (const m of motes) {
        ctx.globalAlpha = m.alpha * 0.35;
        ctx.moveTo(m.x, m.y);
        ctx.lineTo(m.x - 5, m.y + 16);
      }
      ctx.stroke();
    } else {
      ctx.fillStyle = district.moteColor;
      for (const m of motes) {
        ctx.globalAlpha = m.alpha * 0.55;
        ctx.fillRect(Math.floor(m.x), Math.floor(m.y), m.size, m.size);
      }
    }
    ctx.restore();
  }

  function drawGroundAndGaps(camX, gaps, district) {
    const roadH = LOGICAL_HEIGHT - GROUND_Y;
    // Base asphalt road covering full bottom strip
    const roadGrad = ctx.createLinearGradient(0, GROUND_Y, 0, LOGICAL_HEIGHT);
    roadGrad.addColorStop(0, '#171422');
    roadGrad.addColorStop(0.28, '#100d1a');
    roadGrad.addColorStop(1, '#080610');
    ctx.fillStyle = roadGrad;
    ctx.fillRect(0, GROUND_Y, LOGICAL_WIDTH, roadH);

    // Crisp neon curb edge strip
    ctx.fillStyle = district.neonEdge;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(0, GROUND_Y, LOGICAL_WIDTH, 3);
    ctx.globalAlpha = 1;

    // Subtle secondary curb glow
    const glowGrad = ctx.createLinearGradient(0, GROUND_Y, 0, GROUND_Y + 20);
    glowGrad.addColorStop(0, `${district.neonEdge}40`);
    glowGrad.addColorStop(1, 'transparent');
    ctx.fillStyle = glowGrad;
    ctx.fillRect(0, GROUND_Y + 3, LOGICAL_WIDTH, 18);

    // Scrolling dashed road lane stripes for strong velocity perception
    const dashW = 46;
    const dashGap = 62;
    const stride = dashW + dashGap;
    const offset = -(camX % stride);
    ctx.fillStyle = district.roadLine;
    for (let x = offset - stride; x < LOGICAL_WIDTH + stride; x += stride) {
      ctx.fillRect(Math.floor(x), GROUND_Y + 42, dashW, 4);
    }

    // Carve out sewer trench gaps slicing visibly through the curb line with glowing hazard posts
    for (const g of gaps) {
      const sx = g.x - camX;
      if (sx + g.w < -40 || sx > LOGICAL_WIDTH + 40) continue;

      const pitGrad = ctx.createLinearGradient(0, GROUND_Y - 10, 0, LOGICAL_HEIGHT);
      pitGrad.addColorStop(0, '#04010a');
      pitGrad.addColorStop(0.55, '#0b0315');
      pitGrad.addColorStop(1, '#260830');
      ctx.fillStyle = pitGrad;
      ctx.fillRect(sx, GROUND_Y - 8, g.w, roadH + 8);

      // Rising neon steam glow inside trench
      const steamGrad = ctx.createLinearGradient(0, LOGICAL_HEIGHT, 0, GROUND_Y - 22);
      steamGrad.addColorStop(0, 'rgba(255, 92, 192, 0.5)');
      steamGrad.addColorStop(0.65, 'rgba(255, 92, 192, 0.14)');
      steamGrad.addColorStop(1, 'transparent');
      ctx.fillStyle = steamGrad;
      ctx.fillRect(sx + 4, GROUND_Y - 22, Math.max(0, g.w - 8), roadH + 22);

      // Dark trench side walls
      ctx.fillStyle = '#2a213d';
      ctx.fillRect(sx - 6, GROUND_Y - 8, 6, roadH + 8);
      ctx.fillRect(sx + g.w, GROUND_Y - 8, 6, roadH + 8);

      // Hazard warning chevrons on left & right curb lips
      ctx.fillStyle = '#ffd37a';
      ctx.fillRect(sx - 14, GROUND_Y - 8, 14, 12);
      ctx.fillRect(sx + g.w, GROUND_Y - 8, 14, 12);
      ctx.fillStyle = '#151020';
      ctx.fillRect(sx - 10, GROUND_Y - 8, 4, 12);
      ctx.fillRect(sx + g.w + 4, GROUND_Y - 8, 4, 12);

      // Glowing amber edge beacons so gaps read instantaneously at speed
      const pulse = 0.65 + Math.sin(globalTime * 8) * 0.35;
      ctx.fillStyle = '#261f38';
      ctx.fillRect(sx - 10, GROUND_Y - 28, 4, 20);
      ctx.fillRect(sx + g.w + 6, GROUND_Y - 28, 4, 20);
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = '#ff7488';
      ctx.fillRect(sx - 12, GROUND_Y - 32, 8, 6);
      ctx.fillRect(sx + g.w + 4, GROUND_Y - 32, 8, 6);
      ctx.restore();
    }
  }

  function drawCrate(c, camX) {
    const x = Math.floor(c.x - camX);
    const y = Math.floor(c.y);
    if (x + c.w < -20 || x > LOGICAL_WIDTH + 20) return;

    // Ground drop shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
    ctx.fillRect(x + 4, GROUND_Y - 2, c.w, 6);

    // Dark pixel border + warm timber body matching City1 crates
    ctx.fillStyle = '#241812';
    ctx.fillRect(x, y, c.w, c.h);

    ctx.fillStyle = '#a8703a';
    ctx.fillRect(x + 3, y + 3, c.w - 6, c.h - 6);

    // Top highlight rim so landing surface reads immediately
    ctx.fillStyle = '#f2c16f';
    ctx.fillRect(x + 3, y + 3, c.w - 6, 5);

    // Cross-brace planks
    ctx.strokeStyle = '#6c4220';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x + 8, y + 10);
    ctx.lineTo(x + c.w - 8, y + c.h - 8);
    ctx.moveTo(x + c.w - 8, y + 10);
    ctx.lineTo(x + 8, y + c.h - 8);
    ctx.stroke();

    // Inner frame bevel
    ctx.strokeStyle = '#d39552';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 7, y + 7, c.w - 14, c.h - 14);
  }

  function drawPlatform(p, camX, district) {
    const x = Math.floor(p.x - camX);
    const y = Math.floor(p.y);
    if (x + p.w < -30 || x > LOGICAL_WIDTH + 30) return;

    // Steel support struts extending softly down
    ctx.fillStyle = 'rgba(12, 9, 24, 0.65)';
    ctx.fillRect(x + 12, y + p.h, 6, Math.max(0, GROUND_Y - (y + p.h)));
    ctx.fillRect(x + p.w - 18, y + p.h, 6, Math.max(0, GROUND_Y - (y + p.h)));

    // Deck shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
    ctx.fillRect(x + 4, y + 6, p.w, p.h);

    // Industrial steel deck body with crisp outline
    ctx.fillStyle = '#0d091c';
    ctx.fillRect(x - 1, y - 1, p.w + 2, p.h + 2);
    ctx.fillStyle = '#1f1936';
    ctx.fillRect(x, y, p.w, p.h);

    // Glowing readable landing strip along the top edge
    ctx.fillStyle = district.accent;
    ctx.fillRect(x + 2, y, p.w - 4, 5);

    // Truss diagonal pattern inside deck
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let tx = x + 6; tx < x + p.w - 10; tx += 18) {
      ctx.moveTo(tx, y + p.h - 2);
      ctx.lineTo(tx + 9, y + 6);
      ctx.lineTo(Math.min(x + p.w - 4, tx + 18), y + p.h - 2);
    }
    ctx.stroke();

    // End bumper caps
    ctx.fillStyle = district.secondary;
    ctx.fillRect(x, y, 5, p.h);
    ctx.fillRect(x + p.w - 5, y, 5, p.h);
  }

  function drawVent(v, camX) {
    const x = Math.floor(v.x - camX);
    const y = Math.floor(v.y);
    if (x + v.w < -20 || x > LOGICAL_WIDTH + 20) return;

    const bounceLift = v.pulse * 6;
    // Rising lime air stream chevrons
    ctx.save();
    ctx.strokeStyle = '#c4ff72';
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 3; i += 1) {
      const cycle = (globalTime * 2.4 + i * 0.33) % 1;
      const cy = y - 8 - cycle * 42;
      ctx.globalAlpha = (1 - cycle) * 0.72;
      ctx.beginPath();
      ctx.moveTo(x + 12, cy + 7);
      ctx.lineTo(x + v.w * 0.5, cy);
      ctx.lineTo(x + v.w - 12, cy + 7);
      ctx.stroke();
    }
    ctx.restore();

    // Metal vent base
    ctx.fillStyle = '#1b2618';
    ctx.fillRect(x, y + bounceLift, v.w, v.h - bounceLift);
    ctx.fillStyle = '#c4ff72';
    ctx.fillRect(x + 4, y + bounceLift, v.w - 8, 5);
    ctx.fillStyle = '#536b42';
    for (let sx = x + 8; sx < x + v.w - 8; sx += 10) {
      ctx.fillRect(sx, y + 7 + bounceLift, 5, 7);
    }
  }

  function drawBarrier(b, camX) {
    const x = Math.floor(b.x - camX);
    const y = Math.floor(b.y);
    if (x + b.w < -30 || x > LOGICAL_WIDTH + 30) return;

    const pulse = 0.65 + Math.sin(b.phase) * 0.35;
    const beamColor = b.kind === 'high' ? '#ff5cc0' : '#ff7488';

    // Outer neon beam glow
    ctx.save();
    ctx.globalAlpha = 0.32 * pulse;
    ctx.fillStyle = beamColor;
    ctx.fillRect(x - 6, y + 6, b.w + 12, b.h - 12);
    ctx.restore();

    // Core crackling energy beam
    ctx.fillStyle = beamColor;
    ctx.fillRect(x + b.w * 0.5 - 3, y + 6, 6, b.h - 12);
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 0.78 * pulse;
    ctx.fillRect(x + b.w * 0.5 - 1, y + 6, 2, b.h - 12);
    ctx.globalAlpha = 1;

    // Top & bottom emitter pylons
    ctx.fillStyle = '#1e1930';
    ctx.fillRect(x, y, b.w, 10);
    ctx.fillRect(x, y + b.h - 10, b.w, 10);
    ctx.fillStyle = '#ffd37a';
    ctx.fillRect(x + 4, y + 3, b.w - 8, 4);
    ctx.fillRect(x + 4, y + b.h - 7, b.w - 8, 4);

    if (b.kind === 'high') {
      // Faint hanging tether cable from top so floating emitter feels grounded
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fillRect(x + b.w * 0.5 - 1, 0, 2, y);
    }
  }

  function drawDrone(d, camX) {
    if (!d.alive) return;
    const x = Math.floor(d.x - camX);
    const y = Math.floor(d.y);
    if (x < -50 || x > LOGICAL_WIDTH + 50) return;

    // Scanner cone below drone
    ctx.save();
    const coneGrad = ctx.createLinearGradient(x, y + 10, x, y + 66);
    coneGrad.addColorStop(0, 'rgba(255, 92, 192, 0.25)');
    coneGrad.addColorStop(1, 'transparent');
    ctx.fillStyle = coneGrad;
    ctx.beginPath();
    ctx.moveTo(x - 6, y + 10);
    ctx.lineTo(x + 6, y + 10);
    ctx.lineTo(x + 26, y + 66);
    ctx.lineTo(x - 26, y + 66);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Spinning rotor blades
    const rotorW = 14 + Math.sin(globalTime * 42 + d.phase) * 6;
    ctx.fillStyle = '#5be9ff';
    ctx.fillRect(x - rotorW, y - 16, rotorW * 2, 3);
    ctx.fillStyle = '#2e2748';
    ctx.fillRect(x - 3, y - 14, 6, 6);

    // Drone pixel chassis
    ctx.fillStyle = '#181326';
    ctx.fillRect(x - 20, y - 10, 40, 22);
    ctx.fillStyle = '#3b3158';
    ctx.fillRect(x - 17, y - 7, 34, 16);

    // Lime stomp-indicator top cap so players instinctively know to bounce on it!
    ctx.fillStyle = '#c4ff72';
    ctx.fillRect(x - 12, y - 10, 24, 3);

    // Glowing eye
    ctx.fillStyle = '#ff5cc0';
    ctx.fillRect(x - 10, y - 2, 20, 6);
    ctx.fillStyle = '#ffffff';
    const eyeShift = Math.sin(d.phase) * 5;
    ctx.fillRect(x - 2 + eyeShift, y - 1, 5, 4);

    // Thruster flame
    ctx.fillStyle = '#ffd37a';
    ctx.fillRect(x - 5, y + 12, 10, 4 + (Math.sin(globalTime * 35) > 0 ? 3 : 0));
  }

  function drawShard(s, camX, district) {
    if (s.collected) return;
    const x = s.x - camX;
    const y = s.y + Math.sin(s.phase) * 5;
    if (x < -30 || x > LOGICAL_WIDTH + 30) return;

    ctx.save();
    ctx.translate(x, y);

    const shardColor = district.bgKey === 'city1' && district.accent === '#ffd37a'
      ? '#5be9ff'
      : district.accent;

    // Soft bloom halo
    const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 20);
    glow.addColorStop(0, `${shardColor}88`);
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, 20, 0, Math.PI * 2);
    ctx.fill();

    // Faceted rotating diamond with crisp outer contrast border
    const spin = 0.74 + Math.abs(Math.cos(s.phase * 0.8)) * 0.26;
    ctx.scale(spin, 1);
    ctx.beginPath();
    ctx.moveTo(0, -12);
    ctx.lineTo(9.5, 0);
    ctx.lineTo(0, 12);
    ctx.lineTo(-9.5, 0);
    ctx.closePath();
    ctx.fillStyle = shardColor;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#0c0818';
    ctx.stroke();

    // Inner bright sparkle core
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(4, 0);
    ctx.lineTo(0, 6);
    ctx.lineTo(-4, 0);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
  }

  function drawPowerup(p, camX) {
    if (p.collected) return;
    const x = p.x - camX;
    const y = p.y + Math.sin(p.phase) * 6;
    if (x < -40 || x > LOGICAL_WIDTH + 40) return;

    const palette =
      p.kind === 'shield'
        ? '#5be9ff'
        : p.kind === 'magnet'
          ? '#ff5cc0'
          : '#ffd37a';

    ctx.save();
    ctx.translate(x, y);

    // Outer orbiting halo
    const halo = ctx.createRadialGradient(0, 0, 6, 0, 0, 30);
    halo.addColorStop(0, `${palette}80`);
    halo.addColorStop(1, 'transparent');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, 30, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = palette;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(0, 0, 16, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#0e0920';
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fill();

    // Icon glyph
    ctx.fillStyle = palette;
    ctx.strokeStyle = palette;
    ctx.lineWidth = 2.5;
    if (p.kind === 'shield') {
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(7, -4);
      ctx.lineTo(6, 4);
      ctx.lineTo(0, 9);
      ctx.lineTo(-6, 4);
      ctx.lineTo(-7, -4);
      ctx.closePath();
      ctx.fill();
    } else if (p.kind === 'magnet') {
      ctx.beginPath();
      ctx.arc(0, -1, 6, Math.PI, 0, false);
      ctx.lineTo(6, 7);
      ctx.moveTo(-6, -1);
      ctx.lineTo(-6, 7);
      ctx.stroke();
    } else {
      // Lightning bolt for Turbo 2×
      ctx.beginPath();
      ctx.moveTo(2, -9);
      ctx.lineTo(-6, 1);
      ctx.lineTo(0, 1);
      ctx.lineTo(-2, 9);
      ctx.lineTo(6, -1);
      ctx.lineTo(0, -1);
      ctx.closePath();
      ctx.fill();
    }

    // Orbiting spark
    const ox = Math.cos(globalTime * 4 + p.phase) * 20;
    const oy = Math.sin(globalTime * 4 + p.phase) * 20;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ox, oy, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawDistrictGate(g, camX) {
    const x = Math.floor(g.x - camX);
    if (x < -80 || x > LOGICAL_WIDTH + 80) return;

    const accent = g.district.accent;
    // Tall translucent energy curtain
    ctx.save();
    const curtainGrad = ctx.createLinearGradient(x - 18, 0, x + 18, 0);
    curtainGrad.addColorStop(0, 'transparent');
    curtainGrad.addColorStop(0.5, g.triggered ? `${accent}18` : `${accent}48`);
    curtainGrad.addColorStop(1, 'transparent');
    ctx.fillStyle = curtainGrad;
    ctx.fillRect(x - 18, 92, 36, GROUND_Y - 92);

    // Side pillars & top neon sign
    ctx.fillStyle = '#181228';
    ctx.fillRect(x - 7, 88, 14, GROUND_Y - 88);
    ctx.fillStyle = accent;
    ctx.fillRect(x - 2, 92, 4, GROUND_Y - 92);

    // Signboard banner
    const signW = 148;
    const signH = 28;
    ctx.fillStyle = '#0d081d';
    ctx.fillRect(x - signW * 0.5, 62, signW, signH);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(x - signW * 0.5, 62, signW, signH);

    ctx.fillStyle = accent;
    ctx.font = '800 11px "SFMono-Regular", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`ZONE ${g.district.number}`, x, 76);
    ctx.restore();
  }

  function drawTintedSpriteFrame(animName, frame, drawW, drawH, color) {
    const meta = ANIM_META[animName] || ANIM_META.idle;
    const img = images[meta.imageKey];
    if (!img) return null;

    ghostCtx.clearRect(0, 0, SPRITE_FRAME_SIZE, SPRITE_FRAME_SIZE);
    ghostCtx.globalCompositeOperation = 'source-over';
    ghostCtx.drawImage(
      img,
      frame * SPRITE_FRAME_SIZE,
      0,
      SPRITE_FRAME_SIZE,
      SPRITE_FRAME_SIZE,
      0,
      0,
      SPRITE_FRAME_SIZE,
      SPRITE_FRAME_SIZE,
    );
    ghostCtx.globalCompositeOperation = 'source-in';
    ghostCtx.fillStyle = color;
    ghostCtx.fillRect(0, 0, SPRITE_FRAME_SIZE, SPRITE_FRAME_SIZE);
    ghostCtx.globalCompositeOperation = 'source-over';

    ctx.drawImage(ghostCanvas, -meta.anchorX * SPRITE_SCALE, -drawH, drawW, drawH);
  }

  function drawPlayer(world, camX) {
    const { player } = world;
    const drawSize = SPRITE_FRAME_SIZE * SPRITE_SCALE;
    const footCenterX = player.x + player.w * 0.5 - camX;
    const footY = player.y + player.h;

    // Grounded elliptical contact shadow on nearest surface below player
    const shadowY = world.getNearestSurfaceBelow(player.x, footY, player.w);
    if (shadowY < LOGICAL_HEIGHT) {
      const heightAbove = Math.max(0, shadowY - footY);
      const shrink = Math.max(0.28, 1 - heightAbove / 280);
      ctx.save();
      ctx.fillStyle = `rgba(0, 0, 0, ${0.42 * shrink})`;
      ctx.beginPath();
      ctx.ellipse(footCenterX, shadowY + 1, 24 * shrink, 6 * shrink, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Dash / Turbo afterimages
    for (const img of player.afterimages) {
      const alpha = (img.life / img.maxLife) * 0.45;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(img.x + player.w * 0.5 - camX, img.y + player.h);
      ctx.scale(img.facing, 1);
      drawTintedSpriteFrame(img.animName, img.animFrame, drawSize, drawSize, img.color);
      ctx.restore();
    }

    // Invulnerability blink after damage
    const blinking =
      player.invulnTimer > 0 && Math.floor(player.invulnTimer * 18) % 2 === 0;

    // Active Magnet field pulse ring
    if (player.magnetTimer > 0) {
      const pulse = (globalTime * 2) % 1;
      ctx.save();
      ctx.strokeStyle = '#ff5cc0';
      ctx.globalAlpha = (1 - pulse) * 0.45;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(footCenterX, footY - player.h * 0.5, 28 + pulse * 62, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Character sprite anchored at feet for clean squash-and-stretch
    if (!blinking) {
      const meta = ANIM_META[player.animName] || ANIM_META.idle;
      const sprite = images[meta.imageKey];
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.translate(Math.round(footCenterX), Math.round(footY));
      ctx.scale(player.facing * player.scaleX, player.scaleY);

      if (player.turboTimer > 0) {
        ctx.shadowColor = '#ffd37a';
        ctx.shadowBlur = 16;
      }

      ctx.drawImage(
        sprite,
        player.animFrame * SPRITE_FRAME_SIZE,
        0,
        SPRITE_FRAME_SIZE,
        SPRITE_FRAME_SIZE,
        -meta.anchorX * SPRITE_SCALE,
        -drawSize,
        drawSize,
        drawSize,
      );
      ctx.restore();
    }

    // Active Shield bubble ring
    if (player.shieldActive) {
      ctx.save();
      const pulse = 1 + Math.sin(globalTime * 6) * 0.06;
      ctx.strokeStyle = '#5be9ff';
      ctx.fillStyle = 'rgba(91, 233, 255, 0.1)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(footCenterX, footY - player.h * 0.52, 46 * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Diegetic dash-cooldown bar right under feet when recharging
    if (player.dashCooldownTimer > 0 && world.state === 'playing') {
      const pct = 1 - player.dashCooldownTimer / PHYSICS.dashCooldown;
      const barW = 34;
      ctx.save();
      ctx.fillStyle = 'rgba(10, 6, 24, 0.72)';
      ctx.fillRect(footCenterX - barW * 0.5, footY + 9, barW, 4);
      ctx.fillStyle = '#5be9ff';
      ctx.fillRect(footCenterX - barW * 0.5, footY + 9, barW * pct, 4);
      ctx.restore();
    }
  }

  function drawEffects(camX) {
    // Expanding shockwave rings
    for (const r of rings) {
      const alpha = r.life / r.maxLife;
      ctx.save();
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = alpha * 0.85;
      ctx.lineWidth = 3 * alpha + 1;
      ctx.beginPath();
      ctx.arc(r.x - camX, r.y, r.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Pixel dust & burst particles
    for (const p of particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      const s = p.size * (0.4 + alpha * 0.6);
      ctx.fillRect(Math.floor(p.x - camX - s * 0.5), Math.floor(p.y - s * 0.5), s, s);
      ctx.restore();
    }

    // Floating score/style popups
    ctx.save();
    ctx.font = '800 15px "Avenir Next", "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const pop of popups) {
      const alpha = Math.min(1, (pop.life / pop.maxLife) * 1.6);
      ctx.globalAlpha = alpha;
      const px = pop.x - camX;
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(8, 5, 18, 0.88)';
      ctx.strokeText(pop.text, px, pop.y);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, px, pop.y);
    }
    ctx.restore();
  }

  function drawScreenSpacePolish(world) {
    const { player, stats, district } = world;

    // Dramatic speed lines during Dash or Turbo
    if (player.dashTimer > 0 || player.turboTimer > 0) {
      ctx.save();
      ctx.strokeStyle = player.turboTimer > 0 ? '#ffd37a' : '#5be9ff';
      ctx.lineWidth = 2;
      for (let i = 0; i < 10; i += 1) {
        const y = ((i * 61 + globalTime * 190) % GROUND_Y) + 12;
        const side = i % 2 === 0 ? 0 : LOGICAL_WIDTH;
        const len = 40 + ((i * 37) % 70);
        ctx.globalAlpha = player.dashTimer > 0 ? 0.34 : 0.16;
        ctx.beginPath();
        ctx.moveTo(side, y);
        ctx.lineTo(side === 0 ? len : LOGICAL_WIDTH - len, y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Top-center live combo badge + decay bar
    if (stats.combo > 1 && world.state === 'playing') {
      const pct = Math.max(0, stats.comboTimer / 3.2);
      const cx = LOGICAL_WIDTH * 0.5;
      ctx.save();
      ctx.fillStyle = 'rgba(11, 7, 24, 0.78)';
      ctx.strokeStyle = district.accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(cx - 58, 16, 116, 36, 10);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = district.accent;
      ctx.font = '900 16px "SFMono-Regular", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`COMBO ×${stats.combo}`, cx, 33);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fillRect(cx - 46, 42, 92, 4);
      ctx.fillStyle = district.accent;
      ctx.fillRect(cx - 46, 42, 92 * pct, 4);
      ctx.restore();
    }

    // Active power-up status pills (top-left of canvas)
    const activePills = [];
    if (player.shieldActive) {
      activePills.push({ label: 'SHIELD', color: '#5be9ff', pct: 1 });
    }
    if (player.magnetTimer > 0) {
      activePills.push({
        label: 'MAGNET',
        color: '#ff5cc0',
        pct: player.magnetTimer / POWERUP_DURATIONS.magnet,
      });
    }
    if (player.turboTimer > 0) {
      activePills.push({
        label: 'TURBO 2×',
        color: '#ffd37a',
        pct: player.turboTimer / POWERUP_DURATIONS.turbo,
      });
    }

    activePills.forEach((pill, index) => {
      const px = 18;
      const py = 18 + index * 32;
      ctx.save();
      ctx.fillStyle = 'rgba(10, 6, 22, 0.78)';
      ctx.strokeStyle = pill.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(px, py, 104, 24, 999);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = pill.color;
      ctx.font = '800 10px "SFMono-Regular", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(pill.label, px + 10, py + 11);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fillRect(px + 66, py + 10, 28, 4);
      ctx.fillStyle = pill.color;
      ctx.fillRect(px + 66, py + 10, 28 * Math.min(1, pill.pct), 4);
      ctx.restore();
    });

    // District entry banner
    if (world.zoneBannerTimer > 0) {
      const b = world.zoneBannerDistrict;
      const alpha = Math.min(1, world.zoneBannerTimer * 2, (2.6 - world.zoneBannerTimer) * 4 + 0.2);
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.translate(LOGICAL_WIDTH * 0.5, 118);

      ctx.fillStyle = 'rgba(8, 4, 20, 0.8)';
      ctx.strokeStyle = b.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-165, -34, 330, 68, 16);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = b.accent;
      ctx.font = '800 11px "SFMono-Regular", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`DISTRICT ${b.number}`, 0, -10);

      ctx.fillStyle = '#ffffff';
      ctx.font = '900 24px "Avenir Next", "Segoe UI", system-ui, sans-serif';
      ctx.fillText(b.name.toUpperCase(), 0, 15);
      ctx.restore();
    }
  }

  function render(world, dt, cameraVelX = 0) {
    updateEffects(dt, world.district, cameraVelX);

    const camX = world.camera.x + world.camera.shakeX;
    ctx.save();
    ctx.clearRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    ctx.translate(0, world.camera.shakeY);

    drawBackground(camX, world.district);
    drawAmbientMotes(world.district);
    drawGroundAndGaps(camX, world.entities.gaps, world.district);

    for (const g of world.entities.gates) drawDistrictGate(g, camX);
    for (const p of world.entities.platforms) drawPlatform(p, camX, world.district);
    for (const c of world.entities.crates) drawCrate(c, camX);
    for (const v of world.entities.vents) drawVent(v, camX);
    for (const b of world.entities.barriers) drawBarrier(b, camX);
    for (const s of world.entities.shards) drawShard(s, camX, world.district);
    for (const pu of world.entities.powerups) drawPowerup(pu, camX);
    for (const d of world.entities.drones) drawDrone(d, camX);

    drawPlayer(world, camX);
    drawEffects(camX);
    ctx.restore();

    drawScreenSpacePolish(world);
  }

  return {
    render,
    handleWorldEvents,
    resetEffects,
  };
}
