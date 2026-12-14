// storage.js — safe localStorage wrapper for high scores and settings.

import {
  createIdleState, GENERATOR_BY_ID, generatorBulkCost,
  SPECIAL_BY_ID, specialCost, canBuySpecial,
  clickYield, clickUpgradeCost,
  PRESTIGE_BY_ID, prestigeUpgradeCost, canBuyPrestige,
  prestigeCoreGain, collapseSeedNebula,
} from '../game/idle.js';
import {
  applyProductGrant as grantProduct,
  createShopState, purchaseShopItem, purchaseWithShards,
  createEquippedCosmetics, cloneJson, equipCosmetic, unequipCosmetic, getEntitlementModifiers,
} from '../game/shop.js';
import { ACHIEVEMENT_BY_ID } from '../game/achievements.js';
import { SHIP_BY_ID, isShipUnlocked as shipUnlocked } from '../game/ships.js';

const KEY = 'cosmic-survivor:v1';
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SCHEMA_VERSION = 4;

const DEFAULT = {
  schemaVersion: SCHEMA_VERSION,
  highScore: 0,
  bestTime: 0,
  bestLevel: 0,
  runs: 0,
  totalKills: 0,
  bossKillsTotal: 0,    // lifetime bosses destroyed (for commendations)
  // ---- Meta-progression ("Ascension") -----------------------------------
  stardust: 0,          // current spendable currency
  lifetimeStardust: 0,  // total ever earned (for stats / prestige display)
  meta: {},             // { [upgradeId]: level }
  ships: ['vanguard'],  // unlocked ship ids (vanguard is always free)
  ship: 'vanguard',     // last-selected ship id
  achievements: [],     // unlocked commendation ids
  achievementShardsPaid: [], // ids whose one-time Shard bonus was settled (anti double-pay ledger)
  directives: [],       // active challenge-directive ids (carried across runs)
  // ---- Idle layer ("Orbital Station") -----------------------------------
  idle: createIdleState(), // Nebula/Cores economy; see game/idle.js
  shop: createShopState(),
  astralShards: 0,      // canonical premium balance (legacy `shards` is migrated away)
  ownedEntitlements: [],
  equippedCosmetics: { skin: null, trail: null },
  processedTransactionIds: [],
  settings: { muted: false, shake: true, shakeLevel: 'full', reducedFlash: false, damageNumbers: true, projectileOpacity: 'normal', music: true, lang: 'en' },
};

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return freshDefault();
    const saved = JSON.parse(raw);
    const migrated = migrateSaveData(saved);
    if (saved?.schemaVersion !== SCHEMA_VERSION) save(migrated);
    return migrated;
  } catch {
    return freshDefault();
  }
}

export function migrateSaveData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return freshDefault();
  const ownedEntitlements = normalizeStringList(data.ownedEntitlements);
  const migrated = {
    ...DEFAULT,
    ...data,
    schemaVersion: SCHEMA_VERSION,
    meta: data.meta && typeof data.meta === 'object' && !Array.isArray(data.meta) ? { ...data.meta } : {},
    ships: Array.isArray(data.ships) && data.ships.length ? data.ships : ['vanguard'],
    achievements: Array.isArray(data.achievements) ? [...data.achievements] : [],
    directives: Array.isArray(data.directives) ? [...data.directives] : [],
    idle: mergeIdle(data.idle),
    shop: createShopState(data.shop),
    astralShards: normalizeShards(data),
    ownedEntitlements,
    equippedCosmetics: createEquippedCosmetics(data.equippedCosmetics, ownedEntitlements),
    processedTransactionIds: normalizeStringList(data.processedTransactionIds),
    settings: {
      ...DEFAULT.settings,
      ...(data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings)
        ? data.settings
        : {}),
    },
  };
  delete migrated.shards; // legacy alias: folded into astralShards above
  if (!data.settings?.shakeLevel) migrated.settings.shakeLevel = data.settings?.shake === false ? 'off' : 'full';
  if (!['off', 'low', 'full'].includes(migrated.settings.shakeLevel)) migrated.settings.shakeLevel = 'full';
  if (!['normal', 'subtle'].includes(migrated.settings.projectileOpacity)) migrated.settings.projectileOpacity = 'normal';
  // Never silently discard legacy equipped values we could not map (e.g. no matching
  // entitlement, unknown id): keep them verbatim so nothing is lost and a later
  // verified restore can re-equip. Legitimate old saves always owned what they equipped.
  settleCommendationShards(data, migrated);
  const dropped = droppedEquipped(data.equippedCosmetics, migrated.equippedCosmetics);
  if (dropped.length) {
    migrated.legacyEquippedCosmetics = normalizeStringList([
      ...(Array.isArray(data.legacyEquippedCosmetics) ? data.legacyEquippedCosmetics : []), ...dropped,
    ]);
  }
  return migrated;
}

// ---- Save codes (backup / transfer) --------------------------------------
// A save code is a COMPLETE, lossless backup: progress, Shards, purchases,
// entitlements and the processed-transaction ledger all travel with it, so a
// device change restores everything (incl. one-time grants like the Founder
// bonus, which stay "already processed" and are never paid twice).
// SECURITY NOTE: FNV-1a is a non-cryptographic checksum. It detects typos and
// truncation only; anyone can edit a code and recompute it. It is NOT
// authentication. Real purchase verification must happen server/store side.
// Format: "CSV1.<base64url(JSON)>.<fnv1a-32 hex of the JSON>". Pure: no DOM,
// no storage access. The checksum detects corruption/typos only — it is NOT a
// security boundary (see the SECURITY NOTE above).
const SAVE_CODE_PREFIX = 'CSV1';

export function fnv1a(str) {
  let h = 0x811c9dc5;
  // Standard FNV-1a operates on bytes: hash the UTF-8 encoding of the string.
  const bytes = new TextEncoder().encode(str);
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function toB64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64Url(b64) {
  const std = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(std + '==='.slice((std.length + 3) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export function exportSaveCode(data) {
  const json = JSON.stringify(migrateSaveData(data));
  return `${SAVE_CODE_PREFIX}.${toB64Url(json)}.${fnv1a(json).toString(16).padStart(8, '0')}`;
}

// Validates and migrates a save code without touching any existing data.
// Returns { ok:true, data } or { ok:false, reason }. Unknown fields survive.
export function importSaveCode(code) {
  if (typeof code !== 'string') return { ok: false, reason: 'invalid-format' };
  const parts = code.trim().split('.');
  if (parts.length !== 3 || parts[0] !== SAVE_CODE_PREFIX || !/^[A-Za-z0-9_-]+$/.test(parts[1])) {
    return { ok: false, reason: 'invalid-format' };
  }
  let json;
  try { json = fromB64Url(parts[1]); } catch { return { ok: false, reason: 'invalid-format' }; }
  if (fnv1a(json).toString(16).padStart(8, '0') !== parts[2].toLowerCase()) {
    return { ok: false, reason: 'checksum-mismatch' };
  }
  let parsed;
  try { parsed = JSON.parse(json); } catch { return { ok: false, reason: 'invalid-json' }; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'invalid-schema' };
  }
  if (parsed.schemaVersion !== undefined &&
      (!Number.isInteger(parsed.schemaVersion) || parsed.schemaVersion < 0 ||
       parsed.schemaVersion > SCHEMA_VERSION)) {
    return { ok: false, reason: 'unsupported-version' };
  }
  return { ok: true, data: migrateSaveData(parsed) };
}

// Merge a persisted idle blob onto a pristine state so new fields (added in
// later versions) always exist and nested maps are fresh, non-shared objects.
function mergeIdle(saved) {
  const base = createIdleState();
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return base;
  // Carry over unknown (future/foreign) idle fields verbatim; known ones are
  // normalised below.
  for (const [k, v] of Object.entries(saved)) {
    if (!Object.hasOwn(base, k) && !UNSAFE_KEYS.has(k)) base[k] = cloneJson(v);
  }
  base.nebula = Math.max(0, +saved.nebula || 0);
  base.lifetimeNebula = Math.max(0, +saved.lifetimeNebula || 0);
  base.cores = Math.max(0, +saved.cores || 0);
  base.lifetimeCores = Math.max(0, +saved.lifetimeCores || 0);
  base.clickLevel = Math.max(0, Math.floor(+saved.clickLevel || 0));
  base.lastTick = Math.max(0, +saved.lastTick || 0);
  if (saved.generators && typeof saved.generators === 'object') {
    for (const id in GENERATOR_BY_ID) {
      const n = Math.max(0, Math.floor(+saved.generators[id] || 0));
      if (n > 0) base.generators[id] = n;
    }
    keepUnknownIds(base.generators, saved.generators, GENERATOR_BY_ID);
  }
  if (saved.special && typeof saved.special === 'object') {
    for (const id in SPECIAL_BY_ID) {
      const n = Math.max(0, Math.floor(+saved.special[id] || 0));
      if (n > 0) base.special[id] = Math.min(n, SPECIAL_BY_ID[id].max);
    }
    keepUnknownIds(base.special, saved.special, SPECIAL_BY_ID);
  }
  if (saved.prestige && typeof saved.prestige === 'object') {
    for (const id in PRESTIGE_BY_ID) {
      const n = Math.max(0, Math.floor(+saved.prestige[id] || 0));
      if (n > 0) base.prestige[id] = Math.min(n, PRESTIGE_BY_ID[id].max);
    }
    keepUnknownIds(base.prestige, saved.prestige, PRESTIGE_BY_ID);
  }
  return base;
}

// Preserve entries whose id this build does not know (e.g. written by a newer
// version) instead of dropping them.
function keepUnknownIds(target, source, known) {
  for (const [id, v] of Object.entries(source)) {
    if (!Object.hasOwn(known, id) && !UNSAFE_KEYS.has(id)) target[id] = cloneJson(v);
  }
}

// A pristine copy of DEFAULT with fresh (non-shared) object/array fields.
function freshDefault() {
  return {
    ...DEFAULT,
    meta: {},
    ships: ['vanguard'],
    achievements: [],
    achievementShardsPaid: [],
    directives: [],
    idle: createIdleState(),
    shop: createShopState(),
    astralShards: 0,
    ownedEntitlements: [],
    equippedCosmetics: { skin: null, trail: null },
    processedTransactionIds: [],
    settings: { ...DEFAULT.settings },
  };
}

// One-time back-payment of commendation Shard bonuses for saves written before the
// ledger existed (no `achievementShardsPaid` array). Runs inside the migration, so
// load() persists it together with the schema bump; afterwards every id is in the
// ledger and can never be paid again. New unlocks are ledgered atomically (see
// Store.unlockAchievement).
function settleCommendationShards(raw, migrated) {
  if (Array.isArray(raw.achievementShardsPaid)) {
    migrated.achievementShardsPaid = normalizeStringList(raw.achievementShardsPaid);
    return;
  }
  let bonus = 0;
  for (const id of migrated.achievements) bonus += ACHIEVEMENT_BY_ID[id]?.shards || 0;
  if (bonus > 0 && Number.isSafeInteger(migrated.astralShards + bonus)) migrated.astralShards += bonus;
  migrated.achievementShardsPaid = normalizeStringList(migrated.achievements);
}

function droppedEquipped(raw, kept) {
  const keptIds = new Set(Object.values(kept));
  const entries = Array.isArray(raw) ? raw
    : raw && typeof raw === 'object' ? Object.values(raw) : [];
  return entries.filter((e) => typeof e === 'string' && e.trim() && !keptIds.has(e));
}

function normalizeStringList(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const result = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !entry.trim()) continue;
    const normalized = entry.trim();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function normalizeShards(data) {
  const value = Number.isSafeInteger(data.astralShards) ? data.astralShards : data.shards;
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function grantState(data) {
  return {
    astralShards: data.astralShards,
    ownedEntitlements: data.ownedEntitlements,
    equippedCosmetics: data.equippedCosmetics,
    processedTransactionIds: data.processedTransactionIds,
  };
}

function applyGrantState(data, state) {
  data.astralShards = state.astralShards;
  delete data.shards;
  data.ownedEntitlements = state.ownedEntitlements;
  data.equippedCosmetics = state.equippedCosmetics;
  data.processedTransactionIds = state.processedTransactionIds;
}

function save(data) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* ignore quota / privacy-mode errors */
  }
}

export const Store = {
  data: load(),
  get() { return this.data; },
  save() { save(this.data); },
  reload() { this.data = load(); return this.data; },

  exportSaveCode() { return exportSaveCode(this.data); },
  // Replaces the whole save only after full validation; failure leaves data untouched.
  importSaveCode(code) {
    const result = importSaveCode(code);
    if (!result.ok) return result;
    // Persist first: a quota/privacy-mode failure must keep the old save intact
    // and be reported, instead of claiming success for an unsaved restore.
    try {
      localStorage.setItem(KEY, JSON.stringify(result.data));
    } catch {
      return { ok: false, reason: 'storage-failed' };
    }
    this.data = result.data;
    return { ok: true };
  },

  buyShopItem(id) {
    const result = purchaseShopItem(id, this.data.stardust, this.data.shop);
    if (!result.ok) return result;
    const idle = this.getIdle();
    if (!Number.isSafeInteger(idle.nebula) || !Number.isSafeInteger(idle.lifetimeNebula) ||
        !Number.isSafeInteger(idle.nebula + result.nebula) ||
        !Number.isSafeInteger(idle.lifetimeNebula + result.nebula)) {
      return { ok: false, reason: 'limit' };
    }
    this.data.stardust = result.stardust;
    this.data.shop = result.shop;
    idle.nebula += result.nebula;
    idle.lifetimeNebula += result.nebula;
    this.save();
    return result;
  },

  // Spend earned Shards on a permanent unlock or cosmetic. Balance and grant
  // are committed together only after the pure helper validates the purchase.
  buyWithShards(id) {
    const result = purchaseWithShards(id, this.data.astralShards, grantState(this.data));
    if (!result.ok) return result;
    applyGrantState(this.data, result.state);
    this.save();
    return result;
  },

  // Apply a fixed catalogue grant once for a trusted transaction identifier.
  // This method does not verify receipts or make platform purchases.
  applyProductGrant(id, transactionId, options) {
    const result = grantProduct(id, grantState(this.data), transactionId, options);
    if (!result.ok) return result;
    applyGrantState(this.data, result.state);
    this.save();
    return result;
  },

  processProductTransaction(id, transactionId, options) {
    return this.applyProductGrant(id, transactionId, options);
  },

  equipCosmetic(id) {
    const r = equipCosmetic(grantState(this.data), id);
    if (!r.ok) return r;
    this.data.equippedCosmetics = r.equippedCosmetics;
    this.save();
    return r;
  },
  unequipCosmetic(slotOrId) {
    const r = unequipCosmetic(grantState(this.data), slotOrId);
    if (!r.ok) return r;
    this.data.equippedCosmetics = r.equippedCosmetics;
    this.save();
    return r;
  },
  getEquippedCosmetics() {
    return createEquippedCosmetics(this.data.equippedCosmetics, this.data.ownedEntitlements);
  },
  getEntitlementModifiers() { return getEntitlementModifiers(this.data.ownedEntitlements); },

  getSettings() { return this.data.settings; },
  setSetting(key, value) {
    this.data.settings[key] = value;
    this.save();
  },

  // ---- Meta-progression --------------------------------------------------
  get stardust() { return this.data.stardust || 0; },
  get shards() { return this.data.astralShards || 0; },
  get astralShards() { return this.data.astralShards || 0; },
  getMeta() { return this.data.meta || (this.data.meta = {}); },
  getMetaLevel(id) { return this.getMeta()[id] || 0; },

  addStardust(amount) {
    const n = Math.max(0, Math.floor(amount || 0));
    this.data.stardust = (this.data.stardust || 0) + n;
    this.data.lifetimeStardust = (this.data.lifetimeStardust || 0) + n;
    this.save();
    return this.data.stardust;
  },

  addAstralShards(amount) {
    const n = Math.max(0, Math.floor(amount || 0));
    if (!Number.isSafeInteger(n) || !Number.isSafeInteger(this.data.astralShards + n)) return false;
    this.data.astralShards += n;
    this.save();
    return this.data.astralShards;
  },

  // Spend Stardust to raise a meta upgrade by one level. Returns true on success.
  buyMeta(id, cost, maxLevel) {
    const meta = this.getMeta();
    const cur = meta[id] || 0;
    if (cur >= maxLevel) return false;
    if ((this.data.stardust || 0) < cost) return false;
    this.data.stardust -= cost;
    meta[id] = cur + 1;
    this.save();
    return true;
  },

  // ---- Ships -------------------------------------------------------------
  isShipUnlocked(id) {
    const ship = SHIP_BY_ID[id];
    if (ship) return shipUnlocked(ship, this.data.ships || [], this.data.ownedEntitlements || []);
    return (this.data.ships || []).includes(id);
  },
  getSelectedShip() {
    const id = this.data.ship || 'vanguard';
    return !SHIP_BY_ID[id] || this.isShipUnlocked(id) ? id : 'vanguard';
  },
  selectShip(id) { this.data.ship = id; this.save(); },

  // Spend Stardust to permanently unlock a ship. Returns true on success.
  unlockShip(id, cost) {
    if (SHIP_BY_ID[id]?.entitlement) return this.isShipUnlocked(id); // never buyable with Stardust
    if (this.isShipUnlocked(id)) return true;
    if ((this.data.stardust || 0) < cost) return false;
    this.data.stardust -= cost;
    this.data.ships = [...(this.data.ships || []), id];
    this.save();
    return true;
  },

  // Record the result of a finished run. Returns { newBest }.
  recordRun({ score, time, level, kills, bossKills }) {
    const d = this.data;
    const newBest = score > d.highScore;
    d.runs += 1;
    d.totalKills += kills || 0;
    d.bossKillsTotal = (d.bossKillsTotal || 0) + (bossKills || 0);
    if (score > d.highScore) d.highScore = score;
    if (time > d.bestTime) d.bestTime = time;
    if (level > d.bestLevel) d.bestLevel = level;
    this.save();
    return { newBest };
  },

  // ---- Commendations (achievements) --------------------------------------
  getAchievements() {
    if (!Array.isArray(this.data.achievements)) this.data.achievements = [];
    return this.data.achievements;
  },
  isAchievementUnlocked(id) { return this.getAchievements().includes(id); },

  // Unlock a commendation (idempotent). Returns true only if it was newly added.
  // `shards` (optional) is a one-time Astral Shard bonus, credited in the same
  // save as the unlock so it can never be paid twice or without the unlock.
  unlockAchievement(id, shards = 0) {
    const list = this.getAchievements();
    if (list.includes(id)) return false;
    list.push(id);
    const bonus = Number.isSafeInteger(shards) && shards > 0 ? shards : 0;
    // Unlock, Shard credit and ledger entry are committed in ONE save.
    if (!Array.isArray(this.data.achievementShardsPaid)) this.data.achievementShardsPaid = [];
    if (!this.data.achievementShardsPaid.includes(id)) {
      this.data.achievementShardsPaid.push(id);
      if (bonus && Number.isSafeInteger((this.data.astralShards || 0) + bonus)) {
        this.data.astralShards = (this.data.astralShards || 0) + bonus;
      }
    }
    this.save();
    return true;
  },

  // ---- Directives (run modifiers) ----------------------------------------
  getDirectives() {
    if (!Array.isArray(this.data.directives)) this.data.directives = [];
    return this.data.directives;
  },
  isDirectiveActive(id) { return this.getDirectives().includes(id); },

  // Toggle a directive on/off for future runs. Returns the new active state.
  toggleDirective(id) {
    const list = this.getDirectives();
    const i = list.indexOf(id);
    if (i >= 0) { list.splice(i, 1); this.save(); return false; }
    list.push(id);
    this.save();
    return true;
  },
  clearDirectives() { this.data.directives = []; this.save(); },

  // ---- Idle layer ("Orbital Station") ------------------------------------
  getIdle() {
    if (!this.data.idle || typeof this.data.idle !== 'object') this.data.idle = createIdleState();
    // Lazily add fields introduced after this save was first written.
    if (!this.data.idle.prestige || typeof this.data.idle.prestige !== 'object') {
      this.data.idle.prestige = Object.create(null);
    }
    return this.data.idle;
  },

  // The run-profile that feeds the main → idle production boost.
  getRunProfile() {
    return {
      lifetimeStardust: this.data.lifetimeStardust || 0,
      bestLevel: this.data.bestLevel || 0,
      bossKillsTotal: this.data.bossKillsTotal || 0,
    };
  },

  // Credit produced Nebula (from a tick, offline catch-up, or a run burst).
  addNebula(amount) {
    const n = Math.max(0, Math.floor(amount || 0));
    if (n === 0) return this.getIdle().nebula;
    const idle = this.getIdle();
    idle.nebula += n;
    idle.lifetimeNebula += n;
    this.save();
    return idle.nebula;
  },

  // Manual tap on the Station's mining beam (the Cookie-Clicker "big cookie").
  // Mints a whole-Nebula amount from the live clickYield and returns how much was
  // granted, so the UI can show a floating "+N". Always mints at least 1 so a
  // pristine Station can always be bootstrapped by hand. `mult` lets a transient
  // Click-Frenzy Surge temporarily multiply the yield (kept in the controller).
  tapNebula(mult = 1) {
    const idle = this.getIdle();
    const m = Math.max(1, +mult || 1);
    const got = Math.max(1, Math.round(clickYield(idle, this.getRunProfile()) * m));
    idle.nebula += got;
    idle.lifetimeNebula += got;
    this.save();
    return got;
  },

  // Stamp the last production tick (epoch ms); used for offline catch-up.
  setIdleTick(ms) {
    this.getIdle().lastTick = Math.max(0, Math.floor(ms || 0));
    this.save();
  },

  // Spend Nebula to buy `qty` units of a generator. Returns units actually bought.
  buyGenerator(id, qty = 1) {
    const def = GENERATOR_BY_ID[id];
    if (!def) return 0;
    const idle = this.getIdle();
    const owned = Math.max(0, Math.floor(idle.generators[id] || 0));
    const n = Math.max(0, Math.floor(qty));
    if (n === 0) return 0;
    const cost = generatorBulkCost(def, owned, n);
    if (idle.nebula < cost) return 0;
    idle.nebula -= cost;
    idle.generators[id] = owned + n;
    this.save();
    return n;
  },

  // Spend Nebula to raise the Mining Laser (manual-tap power) by one level.
  // Returns true on success.
  buyClickUpgrade() {
    const idle = this.getIdle();
    const level = Math.max(0, Math.floor(idle.clickLevel || 0));
    const cost = clickUpgradeCost(level);
    if (idle.nebula < cost) return false;
    idle.nebula -= cost;
    idle.clickLevel = level + 1;
    this.save();
    return true;
  },

  // Collapse the station: mint Cores from this epoch's lifetime Nebula and reset
  // generators + Nebula. Cores, lifetime Cores, purchased Specials and — crucially
  // — the Singularity perk tree all SURVIVE (a Collapse is what they are built on).
  // The Dense Singularity perk boosts the Core yield; the Collapse Memory perk
  // seeds some Nebula back as a spending head start (not counted toward the next
  // Collapse, so it can't be farmed). Returns the number of Cores gained (0 if
  // below threshold).
  prestigeIdle() {
    const idle = this.getIdle();
    const gain = prestigeCoreGain(idle.lifetimeNebula, idle.prestige);
    if (gain <= 0) return 0;
    const seed = collapseSeedNebula(idle.lifetimeNebula, idle.prestige);
    idle.cores += gain;
    idle.lifetimeCores += gain;
    idle.lifetimeNebula = 0;
    idle.generators = Object.create(null);
    idle.clickLevel = 0; // the Mining Laser is a Nebula-era investment — reset with it
    idle.nebula = seed;  // head start: spendable Nebula only, not re-counted for Cores
    this.save();
    return gain;
  },

  // Spend Cores to raise a Singularity perk (the prestige tree) by one level.
  // Perks persist through a Collapse. Returns true on success.
  buyPrestige(id) {
    const def = PRESTIGE_BY_ID[id];
    if (!def) return false;
    const idle = this.getIdle();
    if (!canBuyPrestige(def, idle.prestige, idle.cores)) return false;
    const cur = Math.max(0, Math.floor(idle.prestige[id] || 0));
    idle.cores -= prestigeUpgradeCost(def, cur);
    idle.prestige[id] = cur + 1;
    this.save();
    return true;
  },

  // Spend Cores to raise a special (premium) run upgrade by one level.
  buySpecial(id) {
    const def = SPECIAL_BY_ID[id];
    if (!def) return false;
    const idle = this.getIdle();
    if (!canBuySpecial(def, idle.special, idle.cores)) return false;
    const cur = Math.max(0, Math.floor(idle.special[id] || 0));
    idle.cores -= specialCost(def, cur);
    idle.special[id] = cur + 1;
    this.save();
    return true;
  },
};
