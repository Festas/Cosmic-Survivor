// Shop data and grant helpers are deliberately pure. Platform billing is not
// implemented here; transaction grants are limited to this fixed catalogue.
// Single source of truth for store product identifiers (App Store / Play).
export const STORE_PRODUCT_PREFIX = 'com.festasbuilds.cosmicsurvivor';

export const SHOP_CATEGORIES = Object.freeze([
  'currency_packs',
  'permanent_unlocks',
  'cosmetics',
]);

export const SHOP_ITEMS = Object.freeze([
  Object.freeze({
    id: 'nebula-cache',
    name: 'Nebula Cache',
    description: '1,000 Nebula for your station',
    nameKey: 'shop.nebulaCache',
    descriptionKey: 'shop.nebulaCacheDesc',
    cost: 100,
    reward: 1000,
  }),
]);

// Currency packs are grant-only products for a future verified platform
// transaction. Permanent unlocks and cosmetics can also be bought with earned
// Shards. Grants are defined by the catalogue, never by caller-supplied data.
export const SHOP_PRODUCTS = Object.freeze([
  Object.freeze({
    id: 'shard-pack-100',
    category: 'currency_packs',
    name: 'Shard Cache',
    description: '100 Astral Shards',
    billingProductId: `${STORE_PRODUCT_PREFIX}.shardcache100`,
    shardCost: null,
    grant: Object.freeze({ astralShards: 100 }),
  }),
  Object.freeze({
    id: 'unlock-nova',
    category: 'permanent_unlocks',
    name: 'Nova Frame',
    description: 'A permanent addition to your collection.',
    shardCost: 250,
    entitlement: 'ship:nova',
  }),
  Object.freeze({
    id: 'founder-pack',
    category: 'permanent_unlocks',
    name: 'Founder Pack',
    description: 'A permanent founder badge plus a one-time 250 Astral Shard bonus.',
    billingProductId: `${STORE_PRODUCT_PREFIX}.founderpack`,
    shardCost: null,
    entitlement: 'founder-pack',
    grant: Object.freeze({ astralShards: 250 }), // one-time, only on first grant
  }),
  Object.freeze({
    id: 'stardust-booster',
    category: 'permanent_unlocks',
    name: '2x Stardust Booster',
    description: 'A permanent Stardust bonus entitlement.',
    billingProductId: `${STORE_PRODUCT_PREFIX}.stardustbooster`,
    shardCost: null,
    entitlement: 'stardust-booster-2x',
  }),
  Object.freeze({
    id: 'supporter-badge',
    category: 'permanent_unlocks',
    name: 'Ad-Free / Supporter Badge',
    description: 'A permanent supporter entitlement.',
    billingProductId: `${STORE_PRODUCT_PREFIX}.supporter`,
    shardCost: null,
    entitlement: 'supporter-badge',
  }),
  Object.freeze({
    id: 'cosmetic-aurora',
    category: 'cosmetics',
    name: 'Aurora Trail',
    description: 'A new visual trail for your starfighter.',
    shardCost: 120,
    entitlement: 'cosmetic:aurora',
    cosmetic: 'aurora',
    slot: 'trail',
  }),
  Object.freeze({
    id: 'cosmetic-solarflare-skin',
    category: 'cosmetics',
    name: 'Solarflare Ship Skin',
    description: 'A cosmetic skin for your starfighter.',
    shardCost: 180,
    entitlement: 'cosmetic:solarflare-skin',
    cosmetic: 'solarflare-skin',
    slot: 'skin',
  }),
]);

const PRODUCT_BY_ID = Object.create(null);
for (const product of SHOP_PRODUCTS) PRODUCT_BY_ID[product.id] = product;

// UI sections: Bundles (Shard packs + Founder Pack), Boosts, Ships, Cosmetics.
export const SHOP_SECTIONS = Object.freeze(['bundles', 'boosts', 'ships', 'cosmetics']);
export function shopSectionOf(product) {
  if (!product) return null;
  if (product.category === 'currency_packs' || product.id === 'founder-pack') return 'bundles';
  if (product.category === 'cosmetics') return 'cosmetics';
  if (product.entitlement?.startsWith('ship:')) return 'ships';
  return 'boosts';
}

export const COSMETIC_SLOTS = Object.freeze(['skin', 'trail']);
export const COSMETICS = Object.freeze(Object.fromEntries(
  SHOP_PRODUCTS.filter((p) => p.cosmetic).map((p) => [p.cosmetic, Object.freeze({
    id: p.cosmetic, slot: p.slot, entitlement: p.entitlement, productId: p.id,
  })]),
));

export const ENTITLEMENT_BOOSTER = 'stardust-booster-2x';

// Pure: derive gameplay/UI modifiers from owned entitlements.
export function getEntitlementModifiers(ownedEntitlements) {
  const owned = uniqueStrings(ownedEntitlements);
  return {
    stardustMultiplier: owned.includes(ENTITLEMENT_BOOSTER) ? 2 : 1,
    hasFounderBadge: owned.includes('founder-pack'),
    hasSupporterBadge: owned.includes('supporter-badge'),
    unlockedShipIds: owned.filter((e) => e.startsWith('ship:') && e.length > 5).map((e) => e.slice(5)),
  };
}

export function createEquippedCosmetics(saved, ownedEntitlements = null) {
  const map = { skin: null, trail: null };
  const owns = (c) => ownedEntitlements === null || ownedEntitlements.includes(c.entitlement);
  const put = (id) => {
    const c = typeof id === 'string' ? COSMETICS[id] : null;
    if (c && owns(c)) map[c.slot] = c.id;
  };
  if (Array.isArray(saved)) saved.forEach(put); // legacy array of cosmetic ids
  else if (saved && typeof saved === 'object') {
    for (const slot of COSMETIC_SLOTS) {
      const c = COSMETICS[saved[slot]];
      if (c && c.slot === slot && owns(c)) map[slot] = c.id;
    }
  }
  return map;
}

// Equip an owned cosmetic into its slot. Pure; returns the next slot map.
export function equipCosmetic(state, cosmeticId) {
  const s = createGrantState(state);
  const c = typeof cosmeticId === 'string' ? COSMETICS[cosmeticId] : null;
  if (!c) return { ok: false, reason: 'unknown-cosmetic' };
  if (!s.ownedEntitlements.includes(c.entitlement)) return { ok: false, reason: 'not-owned' };
  const equippedCosmetics = { ...s.equippedCosmetics, [c.slot]: c.id };
  return { ok: true, equippedCosmetics, state: { ...s, equippedCosmetics } };
}

// Unequip by slot name ('skin'|'trail') or by cosmetic id.
export function unequipCosmetic(state, slotOrId) {
  const s = createGrantState(state);
  const slot = COSMETIC_SLOTS.includes(slotOrId) ? slotOrId : COSMETICS[slotOrId]?.slot;
  if (!slot) return { ok: false, reason: 'unknown-cosmetic' };
  const equippedCosmetics = { ...s.equippedCosmetics, [slot]: null };
  return { ok: true, equippedCosmetics, state: { ...s, equippedCosmetics } };
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// Rebuilds the shop ledger: known counters are normalised, while unknown (e.g.
// future) purchase ids and unknown top-level fields are carried over untouched
// so a migration/backup never loses data.
export function createShopState(saved) {
  const src = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  const out = {};
  for (const [k, v] of Object.entries(src)) {
    if (k !== 'purchases' && !UNSAFE_KEYS.has(k)) out[k] = cloneJson(v);
  }
  const purchases = {};
  const rawPurchases = src.purchases && typeof src.purchases === 'object' && !Array.isArray(src.purchases)
    ? src.purchases : {};
  for (const [k, v] of Object.entries(rawPurchases)) {
    if (!UNSAFE_KEYS.has(k)) purchases[k] = cloneJson(v);
  }
  const count = rawPurchases['nebula-cache'];
  purchases['nebula-cache'] = Number.isSafeInteger(count) && count >= 0 ? count : 0;
  out.purchases = purchases;
  return out;
}

// Deep copy of plain JSON data (save data only ever contains JSON values).
export function cloneJson(value) {
  if (value === undefined) return undefined;
  try { return JSON.parse(JSON.stringify(value)); } catch { return null; }
}

function uniqueStrings(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  const seen = new Set();
  for (const entry of value) {
    if (typeof entry !== 'string' || !entry.trim()) continue;
    const normalized = entry.trim();
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

// Canonical state keeps only astralShards. The legacy `shards` alias is read in
// exactly one place: the storage migration (engine/storage.js normalizeShards).
function createGrantState(saved = {}) {
  const source = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  const astralShards = Number.isSafeInteger(source.astralShards) && source.astralShards >= 0
    ? source.astralShards : 0;
  const ownedEntitlements = uniqueStrings(source.ownedEntitlements);
  return {
    astralShards,
    ownedEntitlements,
    equippedCosmetics: createEquippedCosmetics(source.equippedCosmetics, ownedEntitlements),
    processedTransactionIds: uniqueStrings(source.processedTransactionIds),
  };
}

function resolveProduct(productOrId) {
  const id = typeof productOrId === 'string' ? productOrId : productOrId?.id;
  return typeof id === 'string' ? PRODUCT_BY_ID[id] : undefined;
}

function shardBalanceAndState(balanceOrState, maybeState) {
  if (balanceOrState && typeof balanceOrState === 'object' && !Array.isArray(balanceOrState)) {
    return {
      balance: balanceOrState.astralShards,
      state: balanceOrState,
    };
  }
  return { balance: balanceOrState, state: maybeState || {} };
}

function isAlreadyOwned(product, state) {
  return !!product.entitlement && state.ownedEntitlements.includes(product.entitlement);
}

// True only for catalogue unlocks/cosmetics with an affordable, valid balance.
// Accepts either (productId, shardBalance, state) or (productId, state).
export function canPurchaseWithShards(productOrId, balanceOrState, maybeState) {
  const product = resolveProduct(productOrId);
  if (!product || !['permanent_unlocks', 'cosmetics'].includes(product.category) ||
      !Number.isSafeInteger(product.shardCost) || product.shardCost < 0) return false;
  const { balance, state: savedState } = shardBalanceAndState(balanceOrState, maybeState);
  const state = createGrantState(savedState);
  return Number.isSafeInteger(balance) && balance >= product.shardCost &&
    !isAlreadyOwned(product, state);
}

// Spend Shards atomically and grant only the fixed entitlement in the catalogue.
// Cosmetic purchases equip the newly unlocked cosmetic immediately.
export function purchaseWithShards(productOrId, balanceOrState, maybeState) {
  const product = resolveProduct(productOrId);
  if (!product) return { ok: false, reason: 'unknown-product' };
  if (!['permanent_unlocks', 'cosmetics'].includes(product.category) ||
      !Number.isSafeInteger(product.shardCost) || product.shardCost < 0) {
    return { ok: false, reason: 'not-purchasable-with-shards' };
  }

  const { balance, state: savedState } = shardBalanceAndState(balanceOrState, maybeState);
  const state = createGrantState(savedState);
  if (!Number.isSafeInteger(balance) || balance < 0) {
    return { ok: false, reason: 'invalid-balance' };
  }
  if (isAlreadyOwned(product, state)) return { ok: false, reason: 'already-owned' };
  if (balance < product.shardCost) return { ok: false, reason: 'insufficient-shards' };
  const next = {
    ...state,
    astralShards: balance - product.shardCost,
    ownedEntitlements: [...state.ownedEntitlements, product.entitlement],
    equippedCosmetics: product.cosmetic
      ? { ...state.equippedCosmetics, [product.slot]: product.cosmetic }
      : state.equippedCosmetics,
  };
  return { ok: true, ...next, state: next, productId: product.id, spent: product.shardCost };
}

// Apply a fixed-catalogue grant once per transaction ID. Callers must only pass
// IDs from a trusted/verified platform result; this helper does not verify
// receipts and is not a billing implementation.
export function applyProductGrant(productOrId, savedState, transactionId, options = {}) {
  const product = resolveProduct(productOrId);
  if (!product) return { ok: false, reason: 'unknown-product' };
  if (typeof transactionId !== 'string' || !transactionId.trim() || transactionId.length > 256) {
    return { ok: false, reason: 'invalid-transaction-id' };
  }

  const state = createGrantState(savedState);
  const txId = transactionId.trim();
  if (state.processedTransactionIds.includes(txId)) {
    return { ok: true, duplicate: true, ...state, state };
  }

  const next = {
    ...state,
    processedTransactionIds: [...state.processedTransactionIds, txId],
  };
  let granted;

  if (product.category === 'currency_packs') {
    const amount = product.grant?.astralShards;
    if (!Number.isSafeInteger(amount) || amount <= 0 ||
        !Number.isSafeInteger(state.astralShards + amount)) {
      return { ok: false, reason: 'limit' };
    }
    next.astralShards += amount;
    granted = { astralShards: amount };
  } else if (product.entitlement) {
    if (state.ownedEntitlements.includes(product.entitlement)) {
      return { ok: true, duplicate: true, alreadyOwned: true, ...next, state: next };
    }
    next.ownedEntitlements = [...state.ownedEntitlements, product.entitlement];
    if (product.cosmetic) {
      next.equippedCosmetics = { ...state.equippedCosmetics, [product.slot]: product.cosmetic };
    }
    granted = { entitlement: product.entitlement };
    // One-time bonus (Founder Pack): only on the first grant of the entitlement,
    // never on a restore — restores re-establish ownership, they do not pay out.
    const bonus = product.grant?.astralShards;
    if (bonus && options.restore !== true) {
      if (!Number.isSafeInteger(bonus) || bonus <= 0 || !Number.isSafeInteger(state.astralShards + bonus)) {
        return { ok: false, reason: 'limit' };
      }
      next.astralShards = state.astralShards + bonus;
      granted.astralShards = bonus;
    }
  } else {
    return { ok: false, reason: 'invalid-product' };
  }

  return { ok: true, ...next, state: next, productId: product.id, transactionId: txId, granted };
}

// Returns a new result without mutating the caller's balances or shop state.
export function purchaseShopItem(id, stardust, shop) {
  const item = SHOP_ITEMS.find((entry) => entry.id === id);
  if (!item) return { ok: false, reason: 'unknown-item' };
  if (!Number.isSafeInteger(stardust) || stardust < item.cost) {
    return { ok: false, reason: 'insufficient-funds' };
  }
  const next = createShopState(shop);
  if (next.purchases[id] >= Number.MAX_SAFE_INTEGER) return { ok: false, reason: 'limit' };
  next.purchases[id]++;
  return { ok: true, stardust: stardust - item.cost, nebula: item.reward, shop: next };
}

// ---- Trust boundary for platform transactions --------------------------------
// Only an explicit `verified === true` result (never mock data, never undefined)
// may grant anything. These helpers are pure so the rule is unit-tested.
export function isVerifiedTransaction(tx) {
  return !!tx && typeof tx === 'object' && tx.verified === true && tx.mock !== true &&
    typeof tx.transactionId === 'string' && tx.transactionId.trim().length > 0 &&
    typeof tx.productId === 'string' && !!PRODUCT_BY_ID[tx.productId];
}

// A completed purchase result -> grant descriptor, or null if untrusted.
export function purchaseGrantFrom(result) {
  if (!result || result.ok !== true || !isVerifiedTransaction(result)) return null;
  return { productId: result.productId, transactionId: result.transactionId.trim() };
}

// Restore: verified, non-consumable transactions only. Consumables (Shard packs)
// are skipped so spent packs are never paid out again on a new device.
export function restoreGrantsFrom(result) {
  if (!result || result.ok !== true || !Array.isArray(result.transactions)) return [];
  const seen = new Set();
  const grants = [];
  for (const tx of result.transactions) {
    if (!isVerifiedTransaction(tx)) continue;
    if (PRODUCT_BY_ID[tx.productId].category === 'currency_packs') continue;
    const id = tx.transactionId.trim();
    if (seen.has(id)) continue;
    seen.add(id);
    grants.push({ productId: tx.productId, transactionId: id });
  }
  return grants;
}

// ---- Legal links ---------------------------------------------------------------
// Overridable placeholders (set globalThis.COSMIC_CONFIG.legalUrls). https only.
export const LEGAL_BASE_URL = 'https://festas-builds.com';
export const LEGAL_URL_DEFAULTS = Object.freeze({
  imprint: `${LEGAL_BASE_URL}/impressum`,
  privacy: `${LEGAL_BASE_URL}/datenschutz`,
  terms: `${LEGAL_BASE_URL}/agb`,
});

export function resolveLegalUrls(overrides) {
  const out = { ...LEGAL_URL_DEFAULTS };
  if (overrides && typeof overrides === 'object') {
    for (const key of Object.keys(LEGAL_URL_DEFAULTS)) {
      const v = overrides[key];
      if (typeof v === 'string' && /^https:\/\/[^\s]+$/.test(v.trim())) out[key] = v.trim();
    }
  }
  return out;
}
