import test from 'node:test';
import assert from 'node:assert/strict';

const values = new Map();
globalThis.localStorage = {
  getItem: (k) => (values.has(k) ? values.get(k) : null),
  setItem: (k, v) => values.set(k, v),
};
const KEY = 'cosmic-survivor:v1';
const { Store, migrateSaveData, exportSaveCode, importSaveCode } = await import('../src/engine/storage.js');
const {
  purchaseGrantFrom, restoreGrantsFrom, resolveLegalUrls, LEGAL_URL_DEFAULTS, SHOP_PRODUCTS, purchaseWithShards,
} = await import('../src/game/shop.js');
const { ACHIEVEMENTS } = await import('../src/game/achievements.js');
const { World, AURORA_COLORS } = await import('../src/game/world.js');

const ok = (over) => ({ ok: true, verified: true, productId: 'founder-pack', transactionId: 'tx-1', ...over });

test('only explicit verified===true results grant; mock/unverified never do', () => {
  assert.deepEqual(purchaseGrantFrom(ok()), { productId: 'founder-pack', transactionId: 'tx-1' });
  for (const bad of [
    ok({ verified: undefined }), ok({ verified: false }), ok({ verified: 'true' }), ok({ mock: true }),
    ok({ verified: false, mock: true }), ok({ ok: false }), ok({ transactionId: '' }),
    ok({ transactionId: 5 }), ok({ productId: 'unknown' }), null, undefined,
  ]) assert.equal(purchaseGrantFrom(bad), null, JSON.stringify(bad));
});

test('restore skips unverified, mock, duplicate and consumable transactions', () => {
  const grants = restoreGrantsFrom({
    ok: true,
    transactions: [
      { productId: 'founder-pack', transactionId: 'a', verified: true },
      { productId: 'founder-pack', transactionId: 'a', verified: true },
      { productId: 'supporter-badge', transactionId: 'b' },
      { productId: 'stardust-booster', transactionId: 'c', verified: true, mock: true },
      { productId: 'shard-pack-100', transactionId: 'd', verified: true },
      { productId: 'stardust-booster', transactionId: 'e', verified: true },
    ],
  });
  assert.deepEqual(grants, [
    { productId: 'founder-pack', transactionId: 'a' },
    { productId: 'stardust-booster', transactionId: 'e' },
  ]);
  assert.deepEqual(restoreGrantsFrom({ ok: false, transactions: [] }), []);
});

test('legal URLs default to festas-builds.com and accept https overrides only', () => {
  assert.deepEqual(resolveLegalUrls(), LEGAL_URL_DEFAULTS);
  for (const u of Object.values(LEGAL_URL_DEFAULTS)) assert.match(u, /^https:\/\/festas-builds\.com\//);
  const r = resolveLegalUrls({ imprint: 'https://example.org/i', privacy: 'javascript:alert(1)', terms: 5 });
  assert.equal(r.imprint, 'https://example.org/i');
  assert.equal(r.privacy, LEGAL_URL_DEFAULTS.privacy);
  assert.equal(r.terms, LEGAL_URL_DEFAULTS.terms);
});

test('a cosmetic is actually earnable for free via boss commendations', () => {
  values.set(KEY, '{}');
  Store.reload();
  const cheapest = Math.min(...SHOP_PRODUCTS.filter((p) => p.category === 'cosmetics').map((p) => p.shardCost));
  for (const a of ACHIEVEMENTS.filter((x) => x.shards > 0)) Store.unlockAchievement(a.id, a.shards);
  assert.ok(Store.astralShards >= cheapest, `${Store.astralShards} < ${cheapest}`);
  assert.equal(Store.buyWithShards('cosmetic-aurora').ok, true);
  assert.equal(Store.getEquippedCosmetics().trail, 'aurora');
});

test('pre-update saves are back-paid exactly once and persisted (schema 3 -> 4)', () => {
  values.set(KEY, JSON.stringify({
    schemaVersion: 3, astralShards: 10, achievements: ['first_launch', 'first_boss', 'boss_hunter'],
  }));
  const d = Store.reload();
  const bonus = ['first_boss', 'boss_hunter'].reduce((n, id) => n + ACHIEVEMENTS.find((a) => a.id === id).shards, 0);
  assert.equal(d.astralShards, 10 + bonus);
  assert.equal(JSON.parse(values.get(KEY)).schemaVersion, 4, 'migration persisted');
  Store.reload();
  assert.equal(Store.astralShards, 10 + bonus, 'second load does not pay again');
  // replaying an already-ledgered unlock does not pay either
  assert.equal(Store.unlockAchievement('first_boss', 40), false);
  assert.equal(Store.astralShards, 10 + bonus);
  // new unlock: credit + ledger in the same persisted write
  assert.equal(Store.unlockAchievement('triple_threat', 40), true);
  const stored = JSON.parse(values.get(KEY));
  assert.equal(stored.astralShards, 10 + bonus + 40);
  assert.ok(stored.achievementShardsPaid.includes('triple_threat'));
  Store.reload();
  assert.equal(Store.astralShards, 10 + bonus + 40);
  // old backup imports are settled once as well
  const old = exportSaveCode({ schemaVersion: 3, achievements: ['first_boss'] });
  assert.equal(importSaveCode(old).data.astralShards, 40);
});

test('nested unknown idle/shop data survives migration and backup roundtrip', () => {
  const raw = {
    schemaVersion: 3,
    idle: {
      nebula: 5, futureIdleField: { deep: [1, 2, { x: 'ä' }] },
      generators: { drone: 2, futureGen: 7 }, special: { futureSpecial: 3 }, prestige: { futurePerk: 1 },
    },
    shop: { purchases: { 'nebula-cache': 2, 'future-item': 4 }, futureShopField: 'keep' },
  };
  const m = migrateSaveData(raw);
  assert.deepEqual(m.idle.futureIdleField, { deep: [1, 2, { x: 'ä' }] });
  assert.equal(m.idle.generators.futureGen, 7);
  assert.equal(m.idle.special.futureSpecial, 3);
  assert.equal(m.idle.prestige.futurePerk, 1);
  assert.equal(m.shop.purchases['future-item'], 4);
  assert.equal(m.shop.futureShopField, 'keep');
  assert.equal(m.shop.purchases['nebula-cache'], 2);
  const back = importSaveCode(exportSaveCode(m));
  assert.ok(back.ok);
  assert.deepEqual(JSON.parse(JSON.stringify(back.data)), JSON.parse(JSON.stringify(m)));
  assert.equal(raw.idle.generators.futureGen, 7, 'input not mutated');
});

function makeWorld(cosmetics) {
  const w = new World({ viewW: 800, viewH: 600, audio: null, store: null });
  w.reset({ cosmetics });
  w.enemies.length = 0;
  w.director && (w.director = w.director);
  return w;
}
const auroraCount = (w) => w.particles.active.filter((p) => AURORA_COLORS.includes(p.color)).length;
const still = { moveX: 0, moveY: 0, dash: false, aimX: 0, aimY: 0 };

test('Aurora trail: particles while moving and dashing, none when idle or without cosmetic', () => {
  const run = (cosmetics, cmdFor, frames = 12) => {
    const w = makeWorld(cosmetics);
    for (let i = 0; i < frames; i++) w.step(1 / 60, cmdFor(i));
    return auroraCount(w);
  };
  const move = () => ({ ...still, moveX: 1 });
  const dash = (i) => ({ ...still, moveX: 1, dash: i === 0 });
  assert.ok(run({ trail: 'aurora' }, move) > 0, 'moving');
  assert.ok(run({ trail: 'aurora' }, dash, 20) > 0, 'dashing');
  assert.equal(run({ trail: 'aurora' }, () => still), 0, 'standing still');
  assert.equal(run({ trail: null }, move), 0, 'no cosmetic');
});

test('Solarflare skin recolours the hull only when equipped', () => {
  assert.notEqual(makeWorld({ skin: 'solarflare-skin' }).player.shipColor, makeWorld({}).player.shipColor);
});

test('booster doubles the end-of-run Stardust payout', () => {
  const run = (boost) => {
    const store = { recordRun: () => ({ newBest: false }), get: () => ({ highScore: 0, stardust: 0 }), addStardust() {} };
    const w = new World({ viewW: 800, viewH: 600, audio: null, store });
    w.reset({ stardustBoost: boost });
    w.score = 100000; w.elapsed = 600; w.kills = 500;
    let out; w.onGameOver = (sm) => { out = sm; };
    w.endRun();
    return out;
  };
  const a = run(1), b = run(2);
  assert.ok(a.stardust > 0);
  assert.equal(b.stardust, a.stardust * 2);
  assert.equal(b.stardustBase, a.stardust);
});
