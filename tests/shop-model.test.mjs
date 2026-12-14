import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STORE_PRODUCT_PREFIX, SHOP_PRODUCTS, applyProductGrant, equipCosmetic, unequipCosmetic,
  getEntitlementModifiers, createEquippedCosmetics, shopSectionOf, purchaseWithShards,
} from '../src/game/shop.js';
import { migrateSaveData } from '../src/engine/storage.js';
import { SHIP_BY_ID, SHIPS, isShipUnlocked, EARNABLE_SHIPS } from '../src/game/ships.js';
import { createStats } from '../src/game/player.js';
import { ACHIEVEMENTS, totalAchievementShards } from '../src/game/achievements.js';

test('store ids derive from one prefix and the shardcache typo is fixed', () => {
  assert.equal(STORE_PRODUCT_PREFIX, 'com.festasbuilds.cosmicsurvivor');
  for (const p of SHOP_PRODUCTS.filter((x) => x.billingProductId)) {
    assert.ok(p.billingProductId.startsWith(`${STORE_PRODUCT_PREFIX}.`));
  }
  assert.equal(SHOP_PRODUCTS.find((p) => p.id === 'shard-pack-100').billingProductId,
    `${STORE_PRODUCT_PREFIX}.shardcache100`);
});

test('legacy cosmetic arrays migrate to slot maps and keep unknown fields', () => {
  const d = migrateSaveData({
    shards: 9, ownedEntitlements: ['cosmetic:aurora', 'cosmetic:solarflare-skin'],
    equippedCosmetics: ['aurora', 'solarflare-skin', 'bogus'], extra: { a: 1 },
  });
  assert.deepEqual(d.equippedCosmetics, { skin: 'solarflare-skin', trail: 'aurora' });
  assert.equal(d.astralShards, 9);
  assert.equal('shards' in d, false);
  assert.deepEqual(d.extra, { a: 1 });
  assert.deepEqual(createEquippedCosmetics(undefined), { skin: null, trail: null });
  // unowned cosmetics cannot stay equipped
  assert.deepEqual(migrateSaveData({ equippedCosmetics: ['aurora'] }).equippedCosmetics, { skin: null, trail: null });
});

test('equip/unequip require ownership and are pure', () => {
  const state = { astralShards: 0, ownedEntitlements: ['cosmetic:aurora'] };
  assert.equal(equipCosmetic(state, 'solarflare-skin').reason, 'not-owned');
  assert.equal(equipCosmetic(state, 'nope').reason, 'unknown-cosmetic');
  const eq = equipCosmetic(state, 'aurora');
  assert.deepEqual(eq.equippedCosmetics, { skin: null, trail: 'aurora' });
  assert.equal(state.equippedCosmetics, undefined);
  assert.deepEqual(unequipCosmetic(eq.state, 'trail').equippedCosmetics, { skin: null, trail: null });
  assert.deepEqual(unequipCosmetic(eq.state, 'aurora').equippedCosmetics, { skin: null, trail: null });
});

test('entitlement modifiers', () => {
  assert.deepEqual(getEntitlementModifiers([]), {
    stardustMultiplier: 1, hasFounderBadge: false, hasSupporterBadge: false, unlockedShipIds: [],
  });
  const m = getEntitlementModifiers(['stardust-booster-2x', 'founder-pack', 'supporter-badge', 'ship:nova']);
  assert.equal(m.stardustMultiplier, 2);
  assert.ok(m.hasFounderBadge && m.hasSupporterBadge);
  assert.deepEqual(m.unlockedShipIds, ['nova']);
});

test('founder pack grants entitlement + 250 shards exactly once; restore never pays', () => {
  const first = applyProductGrant('founder-pack', {}, 'tx-1');
  assert.equal(first.astralShards, 250);
  assert.ok(first.ownedEntitlements.includes('founder-pack'));
  const again = applyProductGrant('founder-pack', first.state, 'tx-2');
  assert.equal(again.astralShards, 250);
  assert.equal(applyProductGrant('founder-pack', first.state, 'tx-1').astralShards, 250);
  const restored = applyProductGrant('founder-pack', {}, 'tx-3', { restore: true });
  assert.equal(restored.astralShards, 0);
  assert.ok(restored.ownedEntitlements.includes('founder-pack'));
  assert.equal('shards' in first, false);
});

test('shop sections and shard purchases of cosmetics fill the right slot', () => {
  const by = Object.fromEntries(SHOP_PRODUCTS.map((p) => [p.id, shopSectionOf(p)]));
  assert.equal(by['shard-pack-100'], 'bundles');
  assert.equal(by['founder-pack'], 'bundles');
  assert.equal(by['stardust-booster'], 'boosts');
  assert.equal(by['unlock-nova'], 'ships');
  assert.equal(by['cosmetic-solarflare-skin'], 'cosmetics');
  const r = purchaseWithShards('cosmetic-solarflare-skin', { astralShards: 200 });
  assert.deepEqual(r.equippedCosmetics, { skin: 'solarflare-skin', trail: null });
});

test('Nova is an entitlement-only, balanced 11th ship', () => {
  assert.equal(SHIPS.length, 11);
  const nova = SHIP_BY_ID.nova;
  assert.equal(nova.entitlement, 'ship:nova');
  assert.equal(isShipUnlocked(nova, ['nova'], []), false);
  assert.equal(isShipUnlocked(nova, [], ['ship:nova']), true);
  assert.equal(EARNABLE_SHIPS.length, 10);
  const base = createStats(); const s = createStats(); nova.apply(s);
  assert.ok(s.maxHp > base.maxHp && s.moveSpeed > base.moveSpeed);
  assert.ok(s.moveSpeed / base.moveSpeed < 1.1 && s.weaponDamageMul / base.weaponDamageMul < 1.1, 'balanced');
});

test('boss commendations carry small one-time shard bonuses', () => {
  const withShards = ACHIEVEMENTS.filter((a) => a.shards > 0);
  assert.ok(withShards.length >= 3);
  for (const a of withShards) assert.ok(a.shards <= 40 && /boss/i.test(a.desc));
  assert.ok(totalAchievementShards(withShards) > 0);
});

test('legacy equipped arrays: legit saves keep everything, orphaned values are preserved not dropped', () => {
  // Old purchase flow always granted entitlement + equip together.
  const legit = migrateSaveData({ ownedEntitlements: ['cosmetic:aurora'], equippedCosmetics: ['aurora'] });
  assert.deepEqual(legit.equippedCosmetics, { skin: null, trail: 'aurora' });
  assert.equal('legacyEquippedCosmetics' in legit, false);
  // Orphan (no entitlement): not equipped (no free cosmetics) but kept verbatim.
  const orphan = migrateSaveData({ equippedCosmetics: ['aurora', 'mystery'] });
  assert.deepEqual(orphan.equippedCosmetics, { skin: null, trail: null });
  assert.deepEqual(orphan.legacyEquippedCosmetics, ['aurora', 'mystery']);
  // Idempotent: re-migrating does not lose or duplicate it.
  assert.deepEqual(migrateSaveData(orphan).legacyEquippedCosmetics, ['aurora', 'mystery']);
  // Once the entitlement is restored, the preserved value is still available.
  assert.deepEqual(migrateSaveData({ ...orphan, ownedEntitlements: ['cosmetic:aurora'] }).legacyEquippedCosmetics,
    ['aurora', 'mystery']);
});
