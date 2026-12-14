import test from 'node:test';
import assert from 'node:assert/strict';
import { exportSaveCode, importSaveCode, migrateSaveData, fnv1a } from '../src/engine/storage.js';

test('fnv1a known vector', () => assert.equal(fnv1a('a'), 0xe40c292c));
test('fnv1a hashes UTF-8 bytes (unicode vectors)', () => {
  assert.equal(fnv1a('ä'), 0x199de0e2);
  assert.equal(fnv1a('€😀'), 0xc8ef6bb2);
});
test('Store.importSaveCode keeps old state and reports failure when storage throws', async () => {
  const { Store } = await import('../src/engine/storage.js');
  const code = exportSaveCode(migrateSaveData({ astralShards: 77 }));
  const before = Store.data;
  const orig = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => null, setItem() { throw new Error('QuotaExceeded'); } };
  try {
    assert.deepEqual(Store.importSaveCode(code), { ok: false, reason: 'storage-failed' });
    assert.equal(Store.data, before);
  } finally { globalThis.localStorage = orig; }
});

test('roundtrip keeps data and unknown fields (unicode too)', () => {
  const d = { ...migrateSaveData({ highScore: 42, futureField: { x: 'ä✓' } }) };
  const r = importSaveCode(exportSaveCode(d));
  assert.ok(r.ok);
  assert.equal(r.data.highScore, 42);
  assert.deepEqual(r.data.futureField, { x: 'ä✓' });
});

test('old v1 save migrates losslessly', () => {
  const old = { schemaVersion: 1, highScore: 7, stardust: 5, mystery: 1 };
  const r = importSaveCode(exportSaveCode(old));
  assert.ok(r.ok);
  assert.equal(r.data.highScore, 7);
  assert.equal(r.data.stardust, 5);
  assert.equal(r.data.mystery, 1);
});

test('rejects garbage, tampering and newer schema', () => {
  assert.equal(importSaveCode('nope').reason, 'invalid-format');
  assert.equal(importSaveCode(null).reason, 'invalid-format');
  const code = exportSaveCode({ highScore: 1 });
  const [p, b, c] = code.split('.');
  assert.equal(importSaveCode(`${p}.${b}.00000000`).reason, 'checksum-mismatch');
  assert.equal(importSaveCode(`${p}.${b.slice(0, -4)}.${c}`).ok, false);
  const json = JSON.stringify({ schemaVersion: 999 });
  const b64 = Buffer.from(json).toString('base64url');
  const forged = `CSV1.${b64}.${fnv1a(json).toString(16).padStart(8, '0')}`;
  assert.equal(importSaveCode(forged).reason, 'unsupported-version');
});

test('backup restores the COMPLETE save incl. purchases on a fresh device', () => {
  const full = migrateSaveData({
    highScore: 10, astralShards: 77, ownedEntitlements: ['founder-pack', 'ship:nova', 'cosmetic:aurora'],
    equippedCosmetics: { skin: null, trail: 'aurora' },
    processedTransactionIds: ['tx-founder'], unknownKey: [1, 2],
  });
  const r = importSaveCode(exportSaveCode(full));
  assert.ok(r.ok);
  assert.deepEqual(r.data, full);
  assert.equal(r.data.astralShards, 77);
  assert.deepEqual(r.data.processedTransactionIds, ['tx-founder']);
});
