// ships.js — playable starfighters. Each ship is a build identity: a starting
// weapon, a set of stat modifiers applied on top of the base loadout, an accent
// colour and an unlock cost in Stardust. Pure data (no DOM), unit-tested.
//
// World.reset picks the ship, swaps in its starting weapon and runs `apply` on a
// fresh stats object (before the meta bonus is layered on). Keeping this pure and
// data-driven means new ships are a single entry here — no engine changes.

import { COLORS } from './config.js';

function S(def) {
  return {
    unlockCost: 0,
    color: COLORS.player,
    apply: () => {},
    ...def,
  };
}

export const SHIPS = [
  S({
    id: 'vanguard', name: 'Vanguard', icon: '🛸',
    tag: 'Balanced · reliable all-rounder',
    desc: 'A dependable starfighter with no weaknesses. Auto-aiming Ion Blaster.',
    weapon: 'ion', color: COLORS.player, unlockCost: 0,
    apply() { /* baseline — no modifiers */ },
  }),
  S({
    id: 'striker', name: 'Striker', icon: '🗡️',
    tag: 'Glass cannon · crit & burst',
    desc: 'Hits like a railgun but folds under fire. Starts with the Scatter Array.',
    weapon: 'spread', color: COLORS.danger, unlockCost: 220,
    apply(s) {
      s.weaponDamageMul *= 1.25;
      s.critChance += 0.1;
      s.critMult += 0.3;
      s.moveSpeed *= 1.05;
      s.maxHp -= 25;
    },
  }),
  S({
    id: 'juggernaut', name: 'Juggernaut', icon: '🛡️',
    tag: 'Fortress · soak & shove',
    desc: 'A heavy bruiser that tanks swarms and knocks them flying. Pulse Nova core.',
    weapon: 'pulse', color: COLORS.gold, unlockCost: 300,
    apply(s) {
      s.maxHp += 70;
      s.armor += 4;
      s.regen += 0.6;
      s.knockback *= 1.4;
      s.moveSpeed *= 0.88;
    },
  }),
  S({
    id: 'tempest', name: 'Tempest', icon: '⚡',
    tag: 'Blitz · haste & mobility',
    desc: 'Lightning-fast hull built for dodging. Chains Arc Coil lightning.',
    weapon: 'arc', color: COLORS.shock, unlockCost: 360,
    apply(s) {
      s.moveSpeed *= 1.2;
      s.cooldownMul *= 0.88;
      s.dashCooldownMul *= 0.8;
      s.maxHp -= 15;
    },
  }),
  S({
    id: 'pyre', name: 'Pyre', icon: '🔥',
    tag: 'Pyromancer · burn & blast',
    desc: 'Ignites everything and detonates on death. Starts with the Missile Pod.',
    weapon: 'missile', color: COLORS.fire, unlockCost: 460,
    apply(s) {
      s.imbue.fire = Math.min(1, s.imbue.fire + 0.6);
      s.elementMul *= 1.3;
      s.explosiveChance = Math.min(0.6, s.explosiveChance + 0.15);
      s.explosiveDamage += 18;
      s.areaMul *= 1.1;
    },
  }),
  S({
    id: 'oracle', name: 'Oracle', icon: '🌀',
    tag: 'Voidcaller · gravity & reactions',
    desc: 'Bends spacetime. Void-imbued shots and a supercharged Singularity. Graviton Mortar.',
    weapon: 'mortar', color: COLORS.void, unlockCost: 560,
    apply(s) {
      s.imbue.void = Math.min(1, s.imbue.void + 0.6);
      s.singularityChargeMul *= 1.4;
      s.singularityRadiusMul *= 1.15;
      s.singularityDamageMul *= 1.2;
      s.areaMul *= 1.15;
      s.maxHp -= 10;
    },
  }),
  S({
    id: 'frostbite', name: 'Frostbite', icon: '❄️',
    tag: 'Cryomancer · chill & control',
    desc: 'A frost bruiser that freezes the swarm solid. Opens with the Hailstorm.',
    weapon: 'hail', color: COLORS.cryo, unlockCost: 520,
    apply(s) {
      s.imbue.cryo = Math.min(1, s.imbue.cryo + 0.6);
      s.elementMul *= 1.25;
      s.areaMul *= 1.12;
      s.maxHp += 35;
      s.knockback *= 1.2;
      s.moveSpeed *= 0.94;
    },
  }),
  S({
    id: 'basilisk', name: 'Basilisk', icon: '🐍',
    tag: 'Plaguebringer · acid & decay',
    desc: 'Dissolves the swarm with corrosive venom. Starts with the Venom Spitter.',
    weapon: 'venom', color: COLORS.toxin, unlockCost: 600,
    apply(s) {
      s.imbue.toxin = Math.min(1, s.imbue.toxin + 0.6);
      s.elementMul *= 1.3;
      s.cooldownMul *= 0.92;
      s.areaMul *= 1.1;
      s.maxHp -= 5;
    },
  }),
  S({
    id: 'demolisher', name: 'Demolisher', icon: '💣',
    tag: 'Sapper · mines & blasts',
    desc: 'Carpets the arena with explosives and soaks the counterattack. Lays Seeker Mines.',
    weapon: 'mines', color: COLORS.danger, unlockCost: 640,
    apply(s) {
      s.areaMul *= 1.25;
      s.explosiveChance = Math.min(0.6, s.explosiveChance + 0.15);
      s.explosiveDamage += 22;
      s.knockback *= 1.2;
      s.maxHp += 25;
      s.moveSpeed *= 0.95;
    },
  }),
  S({
    id: 'spectre', name: 'Spectre', icon: '👁️',
    tag: 'Lightbringer · pierce & range',
    desc: 'Rakes piercing light through entire columns of foes. Opens with the Prism Beam.',
    weapon: 'prism', color: COLORS.shield, unlockCost: 680,
    apply(s) {
      s.pierce += 2;
      s.projectileSpeedMul *= 1.15;
      s.range *= 1.15;
      s.critChance += 0.06;
      s.maxHp -= 10;
    },
  }),
  // 11th ship — unlocked by the permanent `ship:nova` entitlement (Shop), never
  // by Stardust. Deliberately balanced: small gains across the board, no weakness.
  S({
    id: 'nova', name: 'Nova', icon: '🌟',
    tag: 'Radiant · balanced halo & haste',
    desc: 'A radiant all-rounder: slightly faster, sturdier and wider-reaching. Opens with the Halo Launcher.',
    weapon: 'halo', color: '#ffd36b', unlockCost: 0, entitlement: 'ship:nova',
    apply(s) {
      s.maxHp += 15;
      s.moveSpeed *= 1.05;
      s.areaMul *= 1.1;
      s.cooldownMul *= 0.95;
      s.weaponDamageMul *= 1.05;
    },
  }),
];

export const SHIP_BY_ID = Object.create(null);
for (const sh of SHIPS) SHIP_BY_ID[sh.id] = sh;

export const DEFAULT_SHIP_ID = 'vanguard';

export function shipById(id) {
  return SHIP_BY_ID[id] || SHIP_BY_ID[DEFAULT_SHIP_ID];
}

// A ship is unlocked if it's free, already owned, or affordable is decided by the
// caller; this just answers "is it owned / free?".
// Entitlement ships (e.g. Nova) are owned only with their entitlement.
export function isShipUnlocked(ship, unlockedIds = [], ownedEntitlements = []) {
  if (ship.entitlement) return ownedEntitlements.includes(ship.entitlement);
  return ship.unlockCost === 0 || unlockedIds.includes(ship.id);
}

// Ships that count toward "unlock every starfighter" (excludes paid-only ships).
export const EARNABLE_SHIPS = SHIPS.filter((s) => !s.entitlement);
