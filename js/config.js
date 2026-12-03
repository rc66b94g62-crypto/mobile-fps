// Tunable gameplay constants. Units: meters, seconds, radians.

export const PLAYER = {
  radius: 0.38,
  height: 1.75,
  eye: 1.62,
  stepHeight: 0.45,
  speed: 6.2,
  scopedSpeed: 3.6,
  accelGround: 60,
  accelAir: 14,
  friction: 14,
  gravity: 22,
  jumpSpeed: 7.4,
  maxHp: 100,
  regenDelay: 4.0,
  regenRate: 14,
  hFov: 96, // horizontal field of view target, converted per aspect ratio
};

export const WEAPONS = [
  {
    id: 'ar', name: 'VK-12', short: 'AR', label: 'アサルトライフル',
    auto: true, fireInterval: 0.095, mag: 30, reload: 1.55,
    damage: 22, headMul: 1.8, pellets: 1, range: 120,
    spread: 0.010, spreadMove: 0.022, spreadPerShot: 0.0045, spreadMax: 0.05, spreadRecover: 0.12,
    recoilPitch: 0.0105, recoilYaw: 0.0045, kick: 0.045, shake: 0.12,
    tracerChance: 0.6, sound: 'ar', impactScale: 1,
  },
  {
    id: 'sg', name: 'BRK-8', short: 'SG', label: 'ショットガン',
    auto: false, fireInterval: 0.82, mag: 6, reload: 2.1,
    damage: 15, headMul: 1.5, pellets: 9, range: 40, falloffStart: 8, falloffEnd: 26,
    spread: 0.065, spreadMove: 0.075, spreadPerShot: 0, spreadMax: 0.08, spreadRecover: 1,
    recoilPitch: 0.06, recoilYaw: 0.012, kick: 0.16, shake: 0.42,
    tracerChance: 0.5, sound: 'sg', impactScale: 0.8,
  },
  {
    id: 'sn', name: 'LNC-50', short: 'SN', label: 'スナイパー',
    auto: false, fireInterval: 1.15, mag: 5, reload: 2.3,
    damage: 115, headMul: 2.4, pellets: 1, range: 200,
    spread: 0.045, spreadScoped: 0.0004, spreadMove: 0.07, spreadPerShot: 0, spreadMax: 0.08, spreadRecover: 1,
    recoilPitch: 0.075, recoilYaw: 0.01, kick: 0.2, shake: 0.5,
    tracerChance: 1, sound: 'sn', impactScale: 1.6, scope: true, scopeFov: 22,
  },
];

export const ENEMY_TYPES = {
  scout: {
    hp: 55, speed: 7.2, hover: 1.55, radius: 0.42, headRadius: 0.2, score: 100,
    prefDist: [6, 13], viewRange: 34, fireRange: 28,
    burst: 3, burstInterval: 0.11, burstCooldown: [0.9, 1.6], telegraph: 0.32,
    damage: 6, accuracy: 0.34, usesCover: false, projectile: false,
    color: 0xd8a72c, eye: 0xffd040,
  },
  trooper: {
    hp: 100, speed: 4.6, hover: 1.45, radius: 0.55, headRadius: 0.24, score: 150,
    prefDist: [10, 20], viewRange: 40, fireRange: 36,
    burst: 4, burstInterval: 0.13, burstCooldown: [1.3, 2.2], telegraph: 0.42,
    damage: 8, accuracy: 0.32, usesCover: true, projectile: false,
    color: 0x8a96a8, eye: 0xff5530,
  },
  heavy: {
    hp: 280, speed: 2.7, hover: 1.35, radius: 0.85, headRadius: 0.3, score: 400,
    prefDist: [6, 14], viewRange: 42, fireRange: 34,
    burst: 3, burstInterval: 0.32, burstCooldown: [1.8, 2.6], telegraph: 0.6,
    damage: 18, accuracy: 1, usesCover: false, projectile: true, projectileSpeed: 19,
    color: 0x7a2d2a, eye: 0xff2a6a,
  },
};

// Wave composition. Returns counts and stat multipliers for wave n (1-based).
export function waveDef(n) {
  let trooper, scout, heavy;
  if (n === 1) { trooper = 3; scout = 0; heavy = 0; }
  else if (n === 2) { trooper = 3; scout = 2; heavy = 0; }
  else if (n === 3) { trooper = 4; scout = 3; heavy = 0; }
  else if (n === 4) { trooper = 4; scout = 2; heavy = 1; }
  else if (n === 5) { trooper = 5; scout = 4; heavy = 1; }
  else {
    trooper = 4 + Math.floor(n / 2);
    scout = 2 + Math.floor(n / 2);
    heavy = Math.floor((n - 2) / 2);
  }
  const maxAlive = Math.min(3 + Math.floor(n / 2), 7);
  return {
    trooper, scout, heavy, maxAlive,
    hpMul: 1 + 0.07 * (n - 1),
    accMul: Math.min(1 + 0.07 * (n - 1), 1.9),
    dmgMul: 1 + 0.04 * (n - 1),
    reactMul: Math.max(1 - 0.05 * (n - 1), 0.55),
  };
}

export const SCORE = {
  headshotBonus: 50,
  waveClear: 250,
};
