import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SHOP_CATEGORIES, SHOP_ITEMS, SHOP_PRODUCTS, applyProductGrant,
  canPurchaseWithShards, createShopState, purchaseShopItem, purchaseWithShards,
} from '../src/game/shop.js';
import {
  BillingProvider, createBillingProvider, DevelopmentMockBillingProvider, NativeBillingProvider,
} from '../src/engine/billing.js';
import { createPlatform, createHaptics, getPlatformInfo, haptics } from '../src/engine/platform.js';
import { AudioEngine } from '../src/engine/audio.js';

test('catalogue is unique, fixed and uses positive integer prices and rewards', () => {
  assert.equal(new Set(SHOP_ITEMS.map((item) => item.id)).size, SHOP_ITEMS.length);
  for (const item of SHOP_ITEMS) {
    assert.ok(Object.isFrozen(item));
    assert.ok(Number.isSafeInteger(item.cost) && item.cost > 0);
    assert.ok(Number.isSafeInteger(item.reward) && item.reward > 0);
  }
});

test('purchase is pure and can be repeated at the exact price', () => {
  const state = createShopState();
  const first = purchaseShopItem('nebula-cache', 200, state);
  assert.deepEqual(first, { ok: true, stardust: 100, nebula: 1000, shop: { purchases: { 'nebula-cache': 1 } } });
  assert.equal(state.purchases['nebula-cache'], 0);
  const second = purchaseShopItem('nebula-cache', first.stardust, first.shop);
  assert.equal(second.stardust, 0);
  assert.equal(second.shop.purchases['nebula-cache'], 2);
  assert.equal(first.shop.purchases['nebula-cache'], 1);
});

test('invalid purchases never grant a reward', () => {
  assert.deepEqual(purchaseShopItem('missing', 1000), { ok: false, reason: 'unknown-item' });
  for (const balance of [0, 99, -1, NaN, Infinity, '100', 100.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(purchaseShopItem('nebula-cache', balance), { ok: false, reason: 'insufficient-funds' });
  }
  assert.deepEqual(purchaseShopItem('nebula-cache', 100, { purchases: { 'nebula-cache': Number.MAX_SAFE_INTEGER } }), { ok: false, reason: 'limit' });
});

test('shop migration sanitizes corrupt values and owns fresh nested state', () => {
  for (const value of [-1, 0.1, Infinity, '3', null]) {
    assert.equal(createShopState({ purchases: { 'nebula-cache': value } }).purchases['nebula-cache'], 0);
  }
  const saved = { purchases: { 'nebula-cache': 3, unknown: 9 } };
  const migrated = createShopState(saved);
  // unknown (valid) purchase ids are preserved, never dropped
  assert.deepEqual(migrated, { purchases: { 'nebula-cache': 3, unknown: 9 } });
  migrated.purchases['nebula-cache'] = 5;
  assert.equal(saved.purchases['nebula-cache'], 3);
});

test('shard catalogue categories and cosmetic purchases are fixed and atomic', () => {
  assert.deepEqual(SHOP_CATEGORIES, ['currency_packs', 'permanent_unlocks', 'cosmetics']);
  assert.deepEqual(new Set(SHOP_PRODUCTS.map((product) => product.category)), new Set(SHOP_CATEGORIES));
  const saved = {
    astralShards: 150,
    ownedEntitlements: [],
    equippedCosmetics: [],
    processedTransactionIds: [],
  };
  assert.equal(canPurchaseWithShards('cosmetic-aurora', 119, saved), false);
  assert.equal(canPurchaseWithShards('cosmetic-aurora', 150, saved), true);
  assert.equal(canPurchaseWithShards('cosmetic-aurora', {
    astralShards: 150,
    ownedEntitlements: [],
  }), true);

  const purchase = purchaseWithShards('cosmetic-aurora', 150, saved);
  assert.equal(purchase.ok, true);
  assert.equal(purchase.astralShards, 30);
  assert.equal(purchase.astralShards, 30);
  assert.deepEqual(purchase.ownedEntitlements, ['cosmetic:aurora']);
  assert.deepEqual(purchase.equippedCosmetics, { skin: null, trail: 'aurora' });
  assert.equal(saved.astralShards, 150);
  assert.deepEqual(saved.ownedEntitlements, []);
  assert.equal(canPurchaseWithShards('cosmetic-aurora', purchase.astralShards, purchase.state), false);
  assert.deepEqual(purchaseWithShards('cosmetic-aurora', purchase.astralShards, purchase.state), {
    ok: false,
    reason: 'already-owned',
  });
});

test('product grants are catalogue-bound and idempotent by transaction id', () => {
  const initial = {
    astralShards: 0,
    ownedEntitlements: [],
    equippedCosmetics: [],
    processedTransactionIds: [],
  };
  const currencyGrant = applyProductGrant('shard-pack-100', initial, 'tx-currency-1');
  assert.equal(currencyGrant.ok, true);
  assert.equal(currencyGrant.astralShards, 100);
  assert.equal(currencyGrant.astralShards, 100);
  assert.deepEqual(currencyGrant.processedTransactionIds, ['tx-currency-1']);

  const replay = applyProductGrant('shard-pack-100', currencyGrant.state, 'tx-currency-1');
  assert.equal(replay.ok, true);
  assert.equal(replay.duplicate, true);
  assert.equal(replay.astralShards, 100);

  const unlock = applyProductGrant('unlock-nova', currencyGrant.state, 'tx-unlock-1');
  assert.equal(unlock.ok, true);
  assert.deepEqual(unlock.ownedEntitlements, ['ship:nova']);
  const duplicateNonConsumable = applyProductGrant('unlock-nova', unlock.state, 'tx-unlock-2');
  assert.equal(duplicateNonConsumable.ok, true);
  assert.equal(duplicateNonConsumable.alreadyOwned, true);
  assert.deepEqual(duplicateNonConsumable.ownedEntitlements, ['ship:nova']);
  assert.deepEqual(duplicateNonConsumable.processedTransactionIds, [
    'tx-currency-1', 'tx-unlock-1', 'tx-unlock-2',
  ]);
  assert.deepEqual(initial, {
    astralShards: 0,
    ownedEntitlements: [],
    equippedCosmetics: [],
    processedTransactionIds: [],
  });
  assert.deepEqual(applyProductGrant('not-in-catalogue', initial, 'tx-invalid'), {
    ok: false,
    reason: 'unknown-product',
  });
  assert.deepEqual(applyProductGrant('shard-pack-100', initial, ''), {
    ok: false,
    reason: 'invalid-transaction-id',
  });
});

test('billing is explicitly unavailable and never grants entitlements', async () => {
  const billing = createBillingProvider();
  assert.ok(billing instanceof BillingProvider);
  assert.equal(billing.available, false);
  assert.deepEqual(await billing.init(), { ok: true, available: false, reason: 'coming_soon' });
  assert.equal((await billing.getProducts()).length, 4);
  assert.deepEqual(await billing.purchase('shard-pack-100'), { ok: false, reason: 'coming_soon' });
  assert.deepEqual(await billing.restorePurchases(), { ok: false, reason: 'coming_soon' });
  assert.deepEqual(await billing.restore(), { ok: false, reason: 'coming_soon' });

  const nativeStub = new NativeBillingProvider();
  assert.deepEqual(await nativeStub.purchase('shard-pack-100'), {
    ok: false, reason: 'billing-unavailable',
  });
  assert.deepEqual(await nativeStub.restorePurchases(), {
    ok: false, reason: 'billing-unavailable',
  });
});

test('native billing adapter delegates safely and development mocks stay unverified', async () => {
  const calls = [];
  const native = createBillingProvider({
    platform: 'native',
    nativeBridge: {
      async init() { calls.push('init'); return { ok: true, available: true }; },
      async getProducts() { calls.push('products'); return [{ id: 'com.festasbuilds.cosmicsurvivor.shardcache100', displayPrice: '$0.99' }]; },
      async purchase(id) { calls.push(`purchase:${id}`); return { ok: true, verified: false }; },
      async restorePurchases() { calls.push('restore'); return { ok: true, transactions: [] }; },
    },
  });
  assert.deepEqual(await native.init(), { ok: true, available: true });
  assert.equal((await native.getProducts()).find((p) => p.id === 'shard-pack-100').displayPrice, '$0.99');
  assert.deepEqual(await native.purchase('shard-pack-100'), { ok: true, verified: false, productId: 'shard-pack-100' });
  assert.deepEqual(await native.restorePurchases(), { ok: true, transactions: [] });
  assert.deepEqual(calls, ['init', 'products', 'purchase:com.festasbuilds.cosmicsurvivor.shardcache100', 'restore']);

  assert.ok(!(createBillingProvider({ devMock: true }) instanceof DevelopmentMockBillingProvider));
  const mock = createBillingProvider({ devMock: true, development: true });
  assert.ok(mock instanceof DevelopmentMockBillingProvider);
  const mockPurchase = await mock.purchase('shard-pack-100');
  assert.equal(mockPurchase.ok, true);
  assert.equal(mockPurchase.mock, true);
  assert.equal(mockPurchase.verified, false);
  assert.equal(mockPurchase.transactionId, 'dev-mock-1');
  assert.deepEqual(await mock.purchase('not-a-product'), {
    ok: false, reason: 'unknown-product',
  });
});

test('platform info reports web/native environment and version fields', () => {
  assert.deepEqual(getPlatformInfo({
    navigator: { maxTouchPoints: 2 },
    __APP_VERSION__: '1.2.3',
  }), {
    platform: 'web', isNative: false, isTouch: true, appVersion: '1.2.3',
  });
  const native = getPlatformInfo({
    Capacitor: {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
    },
    navigator: { maxTouchPoints: 0 },
  });
  assert.deepEqual(native, {
    platform: 'ios', isNative: true, isTouch: false, appVersion: '',
  });
});

test('platform named haptics and lifecycle events fail gracefully', async () => {
  const vibrations = [];
  const platformWithVibration = createPlatform({
    navigator: { vibrate(duration) { vibrations.push(duration); return true; } },
  });
  assert.equal(platformWithVibration.haptic('light'), true);
  assert.equal(platformWithVibration.haptic('medium'), true);
  assert.equal(platformWithVibration.haptic('heavy'), true);
  assert.deepEqual(vibrations, [8, 18, 32]);
  assert.deepEqual(Object.keys(platformWithVibration.haptics), ['light', 'medium', 'heavy']);
  const explicitHaptics = createHaptics({
    navigator: { vibrate(duration) { vibrations.push(duration); return true; } },
  });
  assert.equal(explicitHaptics.light(), true);
  assert.equal(explicitHaptics.medium(), true);
  assert.equal(explicitHaptics.heavy(), true);
  assert.equal(typeof haptics.light, 'function');
  assert.equal(createPlatform({}).haptic(), false);
  assert.equal(createPlatform({ navigator: { vibrate() { throw Error('denied'); } } }).haptic(), false);

  const callbacks = new Map();
  const fire = (key) => { for (const fn of callbacks.get(key) || []) fn(); };
  const doc = {
    hidden: false,
    addEventListener(type, fn) {
      const key = `doc:${type}`;
      if (!callbacks.has(key)) callbacks.set(key, []);
      callbacks.get(key).push(fn);
    },
    removeEventListener(type, fn) {
      const list = callbacks.get(`doc:${type}`) || [];
      callbacks.set(`doc:${type}`, list.filter((listener) => listener !== fn));
    },
  };
  const env = {
    document: doc,
    addEventListener(type, fn) {
      const key = `win:${type}`;
      if (!callbacks.has(key)) callbacks.set(key, []);
      callbacks.get(key).push(fn);
    },
    removeEventListener(type, fn) {
      const list = callbacks.get(`win:${type}`) || [];
      callbacks.set(`win:${type}`, list.filter((listener) => listener !== fn));
    },
  };
  let background = 0;
  let foreground = 0;
  const platform = createPlatform(env);
  const offBackground = platform.onBackground(() => background++);
  const offForeground = platform.onForeground(() => foreground++);
  // Lifecycle starts in the foreground: an initial visible state is not an event.
  fire('doc:visibilitychange'); assert.equal(background, 0);
  assert.equal(foreground, 0);
  doc.hidden = true;
  fire('doc:visibilitychange'); assert.equal(background, 1);
  fire('win:pagehide'); assert.equal(background, 1);
  fire('win:pageshow'); assert.equal(foreground, 1);
  doc.hidden = false;
  fire('doc:visibilitychange'); assert.equal(foreground, 1);
  offBackground();
  offForeground();
  assert.ok([...callbacks.values()].every((listeners) => listeners.length === 0));
});

test('native haptics and app lifecycle hooks are optional', async () => {
  const events = new Map();
  const appListeners = [];
  const removed = [];
  const platform = createPlatform({
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        Haptics: { impact: async ({ style }) => { events.set('haptic', style); } },
        App: {
          addListener(type, fn) {
            appListeners.push(fn);
            return Promise.resolve({ remove() { removed.push(type); } });
          },
        },
      },
    },
  });
  assert.equal(platform.haptic('heavy'), true);
  assert.equal(events.get('haptic'), 'HEAVY');
  let background = 0;
  let foreground = 0;
  const stopBackground = platform.onBackground(() => background++);
  const stopForeground = platform.onForeground(() => foreground++);
  for (const listener of appListeners) listener({ isActive: false });
  for (const listener of appListeners) listener({ isActive: true });
  await Promise.resolve();
  assert.equal(background, 1);
  assert.equal(foreground, 1);
  stopBackground();
  stopForeground();
  await Promise.resolve();
  assert.equal(removed.length, 1);
});

test('audio safely suspends on background and resumes after foreground', async () => {
  const audio = new AudioEngine();
  let state = 'running';
  let stopped = 0;
  let started = 0;
  audio.ctx = {
    get state() { return state; },
    suspend() { state = 'suspended'; return Promise.resolve(); },
    resume() { state = 'running'; return Promise.resolve(); },
  };
  audio.stopMusic = () => { stopped++; };
  audio.startMusic = () => { started++; };

  audio.suspend();
  assert.equal(state, 'suspended');
  assert.equal(stopped, 1);
  audio.resume();
  await Promise.resolve();
  assert.equal(state, 'running');
  assert.equal(started, 1);
});
