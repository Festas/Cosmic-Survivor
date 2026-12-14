// Shop data and grant helpers are deliberately pure. Platform billing is not
// implemented here; transaction grants are limited to this fixed catalogue.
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
    billingProductId: 'com.festas.cosmic.shipecache100',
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
    description: 'A permanent founder entitlement.',
    billingProductId: 'com.festas.cosmic.founderpack',
    shardCost: null,
    entitlement: 'founder-pack',
  }),
  Object.freeze({
    id: 'stardust-booster',
    category: 'permanent_unlocks',
    name: '2x Stardust Booster',
    description: 'A permanent Stardust bonus entitlement.',
    billingProductId: 'com.festas.cosmic.stardustbooster',
    shardCost: null,
    entitlement: 'stardust-booster-2x',
  }),
  Object.freeze({
    id: 'supporter-badge',
    category: 'permanent_unlocks',
    name: 'Ad-Free / Supporter Badge',
    description: 'A permanent supporter entitlement.',
    billingProductId: 'com.festas.cosmic.supporter',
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
  }),
  Object.freeze({
    id: 'cosmetic-solarflare-skin',
    category: 'cosmetics',
    name: 'Solarflare Ship Skin',
    description: 'A cosmetic skin for your starfighter.',
    shardCost: 180,
    entitlement: 'cosmetic:solarflare-skin',
    cosmetic: 'solarflare-skin',
  }),
]);

const PRODUCT_BY_ID = Object.create(null);
for (const product of SHOP_PRODUCTS) PRODUCT_BY_ID[product.id] = product;

export function createShopState(saved) {
  const count = saved?.purchases?.['nebula-cache'];
  return {
    purchases: {
      'nebula-cache': Number.isSafeInteger(count) && count >= 0 ? count : 0,
    },
  };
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

function createGrantState(saved = {}) {
  const source = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  const savedBalance = Number.isSafeInteger(source.astralShards) ? source.astralShards : source.shards;
  const shards = Number.isSafeInteger(savedBalance) && savedBalance >= 0 ? savedBalance : 0;
  return {
    shards,
    astralShards: shards,
    ownedEntitlements: uniqueStrings(source.ownedEntitlements),
    equippedCosmetics: uniqueStrings(source.equippedCosmetics),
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
      balance: Number.isSafeInteger(balanceOrState.astralShards)
        ? balanceOrState.astralShards
        : balanceOrState.shards,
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
    shards: balance - product.shardCost,
    astralShards: balance - product.shardCost,
    ownedEntitlements: [...state.ownedEntitlements, product.entitlement],
    equippedCosmetics: product.cosmetic
      ? [...state.equippedCosmetics, product.cosmetic]
      : state.equippedCosmetics,
  };
  return { ok: true, ...next, state: next, productId: product.id, spent: product.shardCost };
}

// Apply a fixed-catalogue grant once per transaction ID. Callers must only pass
// IDs from a trusted/verified platform result; this helper does not verify
// receipts and is not a billing implementation.
export function applyProductGrant(productOrId, savedState, transactionId) {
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
    const amount = product.grant?.astralShards ?? product.grant?.shards;
    if (!Number.isSafeInteger(amount) || amount <= 0 ||
        !Number.isSafeInteger(state.shards + amount)) {
      return { ok: false, reason: 'limit' };
    }
    next.shards += amount;
    next.astralShards = next.shards;
    granted = { astralShards: amount, shards: amount };
  } else if (product.entitlement) {
    if (state.ownedEntitlements.includes(product.entitlement)) {
      return { ok: true, duplicate: true, alreadyOwned: true, ...next, state: next };
    }
    next.ownedEntitlements = [...state.ownedEntitlements, product.entitlement];
    if (product.cosmetic && !state.equippedCosmetics.includes(product.cosmetic)) {
      next.equippedCosmetics = [...state.equippedCosmetics, product.cosmetic];
    }
    granted = { entitlement: product.entitlement };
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
