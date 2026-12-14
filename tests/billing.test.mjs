import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { NativeBillingProvider, WebBillingProvider } from '../src/engine/billing.js';
import { createPlatform, openExternalUrl } from '../src/engine/platform.js';
import { SHOP_PRODUCTS } from '../src/game/shop.js';

const product = SHOP_PRODUCTS.find((item) => item.billingProductId);
const internalId = product.id;
const storeId = product.billingProductId;

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test('native availability follows init; prices and purchases use store IDs', async () => {
  const calls = [];
  const bridge = {
    async init() { return { ok: true, available: true }; },
    async getProducts(ids) { calls.push(ids); return [{ id: storeId, displayPrice: '€1,99', currencyCode: 'EUR' }, { id: 'foreign', displayPrice: '$0' }]; },
    async purchase(id) { calls.push(id); return { ok: true, productId: id, verified: true, transactionId: 'tx-1' }; },
  };
  const billing = new NativeBillingProvider(bridge);
  assert.equal(billing.available, false);
  assert.deepEqual(await billing.purchase(internalId), { ok: false, reason: 'billing-unavailable' });
  await billing.init();
  assert.equal(billing.available, true);
  const products = await billing.getProducts();
  assert.equal(products.find((item) => item.id === internalId).displayPrice, '€1,99');
  assert.equal(products.find((item) => item.id === internalId).currencyCode, 'EUR');
  assert.ok(products.filter((item) => item.id !== internalId).every((item) =>
    item.displayPrice === null && item.currencyCode === null));
  assert.equal(products.some((item) => item.id === 'foreign'), false);
  assert.ok(calls[0].includes(storeId));
  assert.deepEqual(await billing.purchase(internalId), { ok: true, productId: internalId, verified: true, transactionId: 'tx-1' });
  assert.equal(calls[1], storeId);
  assert.deepEqual(await billing.purchase(storeId), { ok: false, reason: 'unknown-product' });
  bridge.init = async () => ({ ok: false, available: true });
  await billing.init();
  assert.equal(billing.available, false);
  bridge.init = async () => undefined;
  assert.deepEqual(await billing.init(), { ok: false, available: false, reason: 'billing-unavailable' });
  bridge.init = async () => { throw Error('offline'); };
  assert.deepEqual(await billing.init(), { ok: false, available: false, reason: 'billing-unavailable' });
});

test('web and unavailable native products have no fabricated store price or currency', async () => {
  for (const billing of [new WebBillingProvider(), new NativeBillingProvider()]) {
    const products = await billing.getProducts();
    assert.ok(products.length > 0);
    assert.ok(products.every((item) => item.displayPrice === null && item.currencyCode === null));
  }
});

test('native checkout serializes requests, releases lock and rejects unsuccessful statuses and exceptions', async () => {
  const pending = deferred();
  let purchase = () => pending.promise;
  const billing = new NativeBillingProvider({ init: async () => ({ ok: true, available: true }), purchase: (...args) => purchase(...args) });
  await billing.init();
  const first = billing.purchase(internalId);
  assert.deepEqual(await billing.purchase(internalId), { ok: false, reason: 'purchase-in-progress' });
  pending.resolve({ ok: true, status: 'pending' });
  assert.deepEqual(await first, { ok: false, reason: 'pending' });
  for (const [result, reason] of [
    [{ ok: true, status: 'cancelled' }, 'cancelled'],
    [{ ok: true, status: 'coming_soon' }, 'coming_soon'],
    [{ ok: true, status: 'failed' }, 'billing-unavailable'],
    [undefined, 'billing-unavailable'],
    [{ ok: true, productId: 'unrelated' }, 'billing-unavailable'],
    [{ ok: true, billingProductId: 'unrelated' }, 'billing-unavailable'],
  ]) {
    purchase = async () => result;
    assert.deepEqual(await billing.purchase(internalId), { ok: false, reason });
  }
  for (const [error, reason] of [[{ code: 'USER_CANCELED' }, 'cancelled'], [new Error('payment pending'), 'pending'], [new Error('offline'), 'billing-unavailable']]) {
    purchase = async () => { throw error; };
    assert.deepEqual(await billing.purchase(internalId), { ok: false, reason });
  }
  purchase = async () => ({ ok: true });
  assert.equal((await billing.purchase(internalId)).ok, true);
});

test('restore maps known store IDs and never exposes unknown or pending transactions as grants', async () => {
  let response = { ok: true, transactions: [
    { productId: storeId, verified: true, transactionId: 'valid' },
    { productId: 'unknown-store-id', verified: true, transactionId: 'unknown' },
    { productId: internalId, verified: true, transactionId: 'internal-id-is-not-store-id' },
    { productId: storeId, billingProductId: 'unrelated', verified: true, transactionId: 'conflict' },
    { productId: storeId, status: 'pending', verified: true, transactionId: 'pending' },
  ] };
  const billing = new NativeBillingProvider({ init: async () => ({ ok: true, available: true }), restorePurchases: async () => response });
  await billing.init();
  assert.deepEqual(await billing.restorePurchases(), { ok: true, transactions: [{ productId: internalId, verified: true, transactionId: 'valid' }] });
  response = { ok: true, status: 'cancelled', transactions: [] };
  assert.deepEqual(await billing.restore(), { ok: false, reason: 'cancelled' });
  response = { ok: true };
  assert.deepEqual(await billing.restore(), { ok: false, reason: 'billing-unavailable' });
  billing.bridge.restorePurchases = async () => { throw { code: 'USER_CANCELED' }; };
  assert.deepEqual(await billing.restore(), { ok: false, reason: 'cancelled' });
});

test('__DEV__=false removes mock code in esbuild, while __DEV__=true retains it', async () => {
  const bundle = async (value) => (await build({ entryPoints: ['src/engine/billing.js'], bundle: true, write: false, format: 'esm', minify: true, define: { __DEV__: value }, logLevel: 'silent' })).outputFiles[0].text;
  assert.doesNotMatch(await bundle('false'), /dev-mock-/);
  assert.match(await bundle('true'), /dev-mock-/);
});

test('lifecycle deduplicates sources and disposes async native handles even after unsubscribe', async () => {
  const events = new Map();
  const handle = deferred();
  let native;
  let removed = 0;
  const doc = { hidden: false, addEventListener: (type, fn) => events.set(type, fn), removeEventListener: (type) => events.delete(type) };
  const env = { document: doc, Capacitor: { App: { addListener(type, fn) { native = fn; return handle.promise; } } }, addEventListener: (type, fn) => events.set(type, fn), removeEventListener: (type) => events.delete(type) };
  const platform = createPlatform(env);
  const seen = [];
  const offBackground = platform.onBackground((reason) => seen.push(reason));
  const offForeground = platform.onForeground((reason) => seen.push(reason));
  events.get('pageshow')();
  events.get('visibilitychange')();
  native({ isActive: true });
  assert.deepEqual(seen, []);
  doc.hidden = true;
  events.get('visibilitychange')();
  events.get('pagehide')();
  native({ isActive: false });
  native({ isActive: true });
  events.get('pageshow')();
  assert.deepEqual(seen, ['visibilitychange', 'app-foreground']);
  offBackground(); offForeground(); offForeground();
  native({ isActive: false });
  handle.resolve({ remove() { removed++; } });
  await Promise.resolve();
  assert.equal(removed, 1);
  assert.equal(events.size, 0);
  assert.deepEqual(seen, ['visibilitychange', 'app-foreground']);
});

test('external links require absolute HTTP(S), are isolated and fail closed', async () => {
  const calls = [];
  const opened = { opener: {} };
  const env = { open(...args) { calls.push(args); return opened; } };
  for (const url of ['javascript:alert(1)', 'data:text/html,test', '/relative', 'https://user:pass@example.com', 'not a url']) {
    assert.equal(await openExternalUrl(url, env), false);
  }
  assert.equal(calls.length, 0);
  assert.equal(await createPlatform(env).openExternalUrl('https://example.com/a'), true);
  assert.deepEqual(calls[0], ['https://example.com/a', '_blank', 'noopener,noreferrer']);
  assert.equal(opened.opener, null);
  assert.equal(await openExternalUrl('https://example.com', { open() { return null; } }), true);
  assert.equal(await openExternalUrl('https://example.com', { open() { throw Error('blocked'); } }), false);
  let nativeUrl;
  assert.equal(await openExternalUrl('https://example.com', { Capacitor: { Browser: { async open({ url }) { nativeUrl = url; } } } }), true);
  assert.equal(nativeUrl, 'https://example.com/');
});
