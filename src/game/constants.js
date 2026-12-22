export const LOGICAL_WIDTH = 1024;
export const LOGICAL_HEIGHT = 576;
export const GROUND_Y = 474;
export const PIT_DEATH_Y = LOGICAL_HEIGHT + 90;

export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DT = 0.05;

export const PLAYER_WIDTH = 34;
export const PLAYER_HEIGHT = 76;
export const SPRITE_SCALE = 1.35;
export const SPRITE_FRAME_SIZE = 128;

export const PHYSICS = Object.freeze({
  gravity: 1850,
  apexGravityMult: 0.58,
  apexThreshold: 120,
  fallGravityMult: 1.55,
  maxFallSpeed: 840,
  fastFallSpeed: 880,

  maxRunSpeed: 365,
  walkSpeedThreshold: 215,
  groundAccel: 2650,
  groundDecel: 2450,
  turnDecel: 4300,
  airAccel: 1950,
  airDecel: 460,

  jumpVelocity: -690,
  doubleJumpVelocity: -620,
  jumpCutMult: 0.48,
  stompBounceVelocity: -660,
  ventBounceVelocity: -935,
  coyoteTime: 0.115,
  jumpBufferTime: 0.135,

  dashSpeed: 790,
  dashDuration: 0.17,
  dashCooldown: 0.85,

  hurtInvulnTime: 1.35,
  hurtKnockbackX: -240,
  hurtKnockbackY: -410,
  maxHearts: 3,

  cameraAnchorX: 270,
  cameraLeadMax: 52,
  maxBacktrack: 170,
});

export const COMBO_DURATION = 3.2;
export const MAX_COMBO = 8;
export const DISTRICT_LENGTH = 2400; // px (~240m) per zone transition

export const POWERUP_DURATIONS = Object.freeze({
  magnet: 8.5,
  turbo: 5.5,
});

export const DISTRICTS = Object.freeze([
  {
    id: 'dusk-alley',
    name: 'Dusk Alley',
    bgKey: 'city1',
    accent: '#ffd37a',
    secondary: '#ff8a5b',
    skyTop: 'rgba(26, 16, 44, 0.25)',
    skyBottom: 'rgba(255, 165, 92, 0.12)',
    tint: 'rgba(255, 175, 95, 0.04)',
    roadLine: 'rgba(255, 211, 122, 0.52)',
    neonEdge: '#ffd37a',
    moteColor: '#ffe1a1',
    speedMult: 1.0,
    ambientType: 'embers',
  },
  {
    id: 'neon-strip',
    name: 'Neon Strip',
    bgKey: 'city3',
    accent: '#5be9ff',
    secondary: '#ff5cc0',
    skyTop: 'rgba(12, 8, 34, 0.28)',
    skyBottom: 'rgba(91, 233, 255, 0.1)',
    tint: 'rgba(255, 92, 192, 0.06)',
    roadLine: 'rgba(91, 233, 255, 0.55)',
    neonEdge: '#5be9ff',
    moteColor: '#7af0ff',
    speedMult: 1.1,
    ambientType: 'rain',
  },
  {
    id: 'overdrive-alley',
    name: 'Overdrive Alley',
    bgKey: 'city1',
    accent: '#ff5cc0',
    secondary: '#c4ff72',
    skyTop: 'rgba(42, 10, 48, 0.36)',
    skyBottom: 'rgba(255, 92, 192, 0.14)',
    tint: 'rgba(255, 76, 168, 0.1)',
    roadLine: 'rgba(255, 92, 192, 0.58)',
    neonEdge: '#ff5cc0',
    moteColor: '#ff90d6',
    speedMult: 1.18,
    ambientType: 'embers',
  },
  {
    id: 'midnight-sector',
    name: 'Midnight Sector',
    bgKey: 'city3',
    accent: '#c4ff72',
    secondary: '#5be9ff',
    skyTop: 'rgba(6, 18, 28, 0.38)',
    skyBottom: 'rgba(196, 255, 114, 0.12)',
    tint: 'rgba(120, 255, 160, 0.08)',
    roadLine: 'rgba(196, 255, 114, 0.55)',
    neonEdge: '#c4ff72',
    moteColor: '#d0ff8d',
    speedMult: 1.26,
    ambientType: 'rain',
  },
]);

export function getDistrictForIndex(index) {
  const safeIndex = Math.max(0, index);
  const template = DISTRICTS[safeIndex % DISTRICTS.length];
  const loop = Math.floor(safeIndex / DISTRICTS.length);
  const speedMult = Math.min(1.42, template.speedMult + loop * 0.08);
  const label = loop > 0 ? `${template.name} ${loop + 1}` : template.name;
  return {
    ...template,
    number: safeIndex + 1,
    name: label,
    speedMult,
  };
}
