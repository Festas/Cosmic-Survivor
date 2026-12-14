import test from 'node:test';
import assert from 'node:assert/strict';

const key = 'cosmic-survivor:v1';
const values = new Map();
globalThis.localStorage = {
  getItem: (id) => values.get(id) ?? null,
  setItem: (id, value) => values.set(id, value),
};
const { Store, migrateSaveData } = await import('../src/engine/storage.js');

test('migration upgrades the schema while preserving unknown and legacy data', () => {
  const data = migrateSaveData({
    schemaVersion: 1,
    customLegacyField: { retained: true },
    stardust: 42,
  });
  assert.equal(data.schemaVersion, 4);
  assert.equal(data.stardust, 42);
  assert.deepEqual(data.customLegacyField, { retained: true });
  assert.equal(data.astralShards, 0);
  assert.deepEqual(data.ownedEntitlements, []);
  assert.deepEqual(data.equippedCosmetics, { skin: null, trail: null });
  assert.deepEqual(data.processedTransactionIds, []);
});

test('legacy saves migrate without losing existing progress or settings', () => {
  values.set(key, JSON.stringify({
    stardust: 250, highScore: 123, ships: ['vanguard', 'scout'],
    meta: { damage: 2 }, settings: { muted: true }, idle: { nebula: 10, lifetimeNebula: 20 },
    preservedExtension: { flag: true, source: 'old-save' },
  }));
  const data = Store.reload();
  assert.equal(data.schemaVersion, 4);
  assert.equal(data.highScore, 123);
  assert.equal(data.meta.damage, 2);
  assert.deepEqual(data.ships, ['vanguard', 'scout']);
  assert.equal(data.settings.muted, true);
  assert.equal(data.settings.music, true);
  assert.equal(data.idle.nebula, 10);
  assert.equal(data.shop.purchases['nebula-cache'], 0);
  assert.equal(JSON.parse(values.get(key)).schemaVersion, 4);
  assert.equal(data.astralShards, 0);
  assert.equal(data.astralShards, 0);
  assert.deepEqual(data.ownedEntitlements, []);
  assert.deepEqual(data.equippedCosmetics, { skin: null, trail: null });
  assert.deepEqual(data.processedTransactionIds, []);
  assert.deepEqual(data.preservedExtension, { flag: true, source: 'old-save' });
});

test('store debits and credits together, persists and reloads, rejects invalid orders', () => {
  assert.equal(Store.buyShopItem('missing').ok, false);
  assert.equal(Store.stardust, 250);
  assert.equal(Store.buyShopItem('nebula-cache').ok, true);
  assert.equal(Store.stardust, 150);
  assert.equal(Store.getIdle().nebula, 1010);
  assert.equal(Store.getIdle().lifetimeNebula, 1020);
  Store.reload();
  assert.equal(Store.get().shop.purchases['nebula-cache'], 1);
  assert.equal(Store.getIdle().nebula, 1010);
  assert.equal(Store.buyShopItem('nebula-cache').ok, true);
  const snapshot = JSON.stringify(Store.get());
  assert.equal(Store.buyShopItem('nebula-cache').ok, false);
  assert.equal(JSON.stringify(Store.get()), snapshot);
});

test('overflow rejects exchange without debiting', () => {
  Store.data.stardust = 100;
  Store.getIdle().nebula = Number.MAX_SAFE_INTEGER;
  const before = JSON.stringify(Store.get());
  assert.deepEqual(Store.buyShopItem('nebula-cache'), { ok: false, reason: 'limit' });
  assert.equal(JSON.stringify(Store.get()), before);
});

test('store buys cosmetics with Shards and records safe idempotent transactions', () => {
  Store.data.astralShards = 150;
  Store.data.astralShards = 150;
  const purchase = Store.buyWithShards('cosmetic-aurora');
  assert.equal(purchase.ok, true);
  assert.equal(Store.get().astralShards, 30);
  assert.equal(Store.get().astralShards, 30);
  assert.deepEqual(Store.get().ownedEntitlements, ['cosmetic:aurora']);
  assert.deepEqual(Store.get().equippedCosmetics, { skin: null, trail: 'aurora' });
  assert.equal(Store.buyWithShards('cosmetic-aurora').reason, 'already-owned');
  Store.reload();
  assert.equal(Store.get().astralShards, 30);
  assert.deepEqual(Store.get().equippedCosmetics, { skin: null, trail: 'aurora' });

  const first = Store.applyProductGrant('unlock-nova', 'non-consumable-1');
  assert.equal(first.ok, true);
  const duplicate = Store.processProductTransaction('unlock-nova', 'non-consumable-2');
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.alreadyOwned, true);
  assert.deepEqual(Store.get().ownedEntitlements, ['cosmetic:aurora', 'ship:nova']);
  assert.deepEqual(Store.get().processedTransactionIds, ['non-consumable-1', 'non-consumable-2']);

  const currencyGrant = Store.applyProductGrant('shard-pack-100', 'currency-transaction');
  assert.equal(currencyGrant.ok, true);
  assert.equal(Store.get().astralShards, 130);
  assert.equal(Store.get().astralShards, 130);
  const replay = Store.applyProductGrant('shard-pack-100', 'currency-transaction');
  assert.equal(replay.ok, true);
  assert.equal(replay.duplicate, true);
  assert.equal(Store.get().astralShards, 130);
});

test('storage migration normalizes shop ledger fields and preserves unknown data', () => {
  const original = {
    shards: -8,
    ownedEntitlements: [' ship:nova ', 'ship:nova', 4, ''],
    equippedCosmetics: 'aurora',
    processedTransactionIds: [' tx-1 ', 'tx-1', null],
    unrelatedTopLevel: ['preserve', { x: 1 }],
  };
  values.set(key, JSON.stringify(original));
  const data = Store.reload();
  assert.equal(data.astralShards, 0);
  assert.deepEqual(data.ownedEntitlements, ['ship:nova']);
  assert.deepEqual(data.equippedCosmetics, { skin: null, trail: null });
  assert.deepEqual(data.processedTransactionIds, ['tx-1']);
  assert.deepEqual(data.unrelatedTopLevel, ['preserve', { x: 1 }]);

  values.set(key, JSON.stringify({
    shards: 42,
    ownedEntitlements: ['ship:nova', 'cosmetic:aurora'],
    equippedCosmetics: ['aurora'],
    processedTransactionIds: ['tx-valid'],
    priorProgress: { nested: { score: 9 } },
  }));
  const valid = Store.reload();
  assert.equal(Store.shards, 42);
  assert.deepEqual(valid.ownedEntitlements, ['ship:nova', 'cosmetic:aurora']);
  assert.deepEqual(valid.equippedCosmetics, { skin: null, trail: 'aurora' });
  assert.equal('shards' in valid, false, 'legacy shards alias is migrated away');
  assert.deepEqual(valid.processedTransactionIds, ['tx-valid']);
  assert.deepEqual(valid.priorProgress, { nested: { score: 9 } });
});

test('malformed saves load defaults', () => {
  for (const raw of ['{', 'null', '[]']) {
    values.set(key, raw);
    assert.equal(Store.reload().schemaVersion, 4);
    assert.equal(Store.stardust, 0);
    assert.equal(Store.get().shop.purchases['nebula-cache'], 0);
  }
});

test('commendation shard bonus is credited once, atomically with the unlock', () => {
  values.set(key, JSON.stringify({ astralShards: 3 }));
  Store.reload();
  assert.equal(Store.unlockAchievement('first_boss', 5), true);
  assert.equal(Store.astralShards, 8);
  assert.equal(Store.unlockAchievement('first_boss', 5), false);
  assert.equal(Store.astralShards, 8);
  Store.reload();
  assert.equal(Store.astralShards, 8);
});

test('Nova is selectable only with the entitlement; backup import restores everything', () => {
  values.set(key, JSON.stringify({ ship: 'nova' }));
  Store.reload();
  assert.equal(Store.getSelectedShip(), 'vanguard');
  assert.equal(Store.unlockShip('nova', 0), false);
  Store.data.ownedEntitlements = ['ship:nova', 'founder-pack'];
  Store.data.astralShards = 321;
  Store.data.processedTransactionIds = ['tx-f'];
  const code = Store.exportSaveCode();
  values.set(key, '{}');
  Store.reload();
  assert.equal(Store.astralShards, 0);
  assert.equal(Store.importSaveCode('garbage').ok, false);
  assert.equal(Store.astralShards, 0, 'failed import leaves data untouched');
  assert.equal(Store.importSaveCode(code).ok, true);
  assert.equal(Store.astralShards, 321);
  assert.deepEqual(Store.get().ownedEntitlements, ['ship:nova', 'founder-pack']);
  assert.equal(Store.isShipUnlocked('nova'), true);
  assert.equal(Store.applyProductGrant('founder-pack', 'tx-f').duplicate, true);
  assert.equal(Store.astralShards, 321, 'founder bonus not repeated');
});
