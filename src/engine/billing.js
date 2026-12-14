// Client-side results are not proof of a verified store receipt.
import { SHOP_PRODUCTS } from '../game/shop.js';

const IS_DEV = typeof __DEV__ === 'undefined' ? true : __DEV__;
const COMING_SOON = 'coming_soon';
const unavailableResult = (reason = 'billing-unavailable') => ({ ok: false, reason });

function billableProducts() {
  return SHOP_PRODUCTS
    .filter((item) => typeof item.billingProductId === 'string' && item.billingProductId)
    .map((item) => ({ ...item, displayPrice: null, currencyCode: null }));
}

function byInternalId(id) {
  return billableProducts().find((item) => item.id === id);
}

function byStoreId(id) {
  return billableProducts().find((item) => item.billingProductId === id);
}

function failureReason(value) {
  const candidates = [value?.reason, value?.status, value?.code, value?.message, typeof value === 'string' ? value : ''];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const normalized = candidate.toLowerCase().replace(/[^a-z]/g, '');
    if (normalized.includes('cancel')) return 'cancelled';
    if (normalized.includes('pending')) return 'pending';
    if (normalized.includes('comingsoon')) return COMING_SOON;
  }
  return 'billing-unavailable';
}

function succeeded(result) {
  if (result?.ok !== true) return false;
  if (result.status == null) return true;
  return typeof result.status === 'string' &&
    ['success', 'purchased', 'completed', 'restored'].includes(result.status.toLowerCase());
}

function resultForTransaction(transaction) {
  if (!transaction || typeof transaction !== 'object') return null;
  if (transaction.status != null && !succeeded({ ok: true, status: transaction.status })) return null;
  const product = byStoreId(transaction.productId ?? transaction.billingProductId);
  if (transaction.billingProductId != null && transaction.billingProductId !== product?.billingProductId) return null;
  return product ? { ...transaction, productId: product.id } : null;
}

export class BillingProvider {
  constructor(platform = 'unavailable') {
    this.platform = platform;
    this.available = false;
  }
  async init() { return { ok: true, available: false, reason: 'billing-unavailable' }; }
  async getProducts() { return []; }
  async purchase() { return unavailableResult(); }
  async restorePurchases() { return unavailableResult(); }
  async restore() { return this.restorePurchases(); }
}

export class WebBillingProvider extends BillingProvider {
  constructor() { super('web'); }
  async init() { return { ok: true, available: false, reason: COMING_SOON }; }
  async getProducts() { return billableProducts(); }
  async purchase() { return unavailableResult(COMING_SOON); }
  async restorePurchases() { return unavailableResult(COMING_SOON); }
}

export class NativeBillingProvider extends BillingProvider {
  constructor(bridge = null) {
    super('native');
    this.bridge = bridge;
    this._purchasing = false;
  }

  async init() {
    this.available = false;
    if (!this.bridge?.init) return { ok: true, available: false, reason: 'billing-unavailable' };
    try {
      const result = await this.bridge.init();
      this.available = result?.ok === true && result.available === true;
      if (this.available) return result;
      return { ok: result?.ok === true, available: false, reason: failureReason(result) };
    } catch (error) {
      return { ok: false, available: false, reason: failureReason(error) };
    }
  }

  async getProducts() {
    const products = billableProducts();
    if (!this.available || !this.bridge?.getProducts) return products;
    try {
      const result = await this.bridge.getProducts(products.map((product) => product.billingProductId));
      const storeProducts = Array.isArray(result) ? result : result?.products;
      if (!Array.isArray(storeProducts)) return products;
      return products.map((product) => {
        const storeProduct = storeProducts.find((item) =>
          (item?.productId ?? item?.id ?? item?.billingProductId) === product.billingProductId);
        const price = storeProduct?.displayPrice ?? storeProduct?.price;
        const currencyCode = storeProduct?.currencyCode;
        return {
          ...product,
          displayPrice: typeof price === 'string' && price ? price : null,
          currencyCode: typeof currencyCode === 'string' && currencyCode ? currencyCode : null,
        };
      });
    } catch { return products; }
  }

  async purchase(productId) {
    const product = byInternalId(productId);
    if (!product) return unavailableResult('unknown-product');
    if (!this.available || !this.bridge?.purchase) return unavailableResult();
    if (this._purchasing) return unavailableResult('purchase-in-progress');
    this._purchasing = true;
    try {
      const result = await this.bridge.purchase(product.billingProductId);
      const reason = failureReason(result);
      if (reason !== 'billing-unavailable' || !succeeded(result)) return unavailableResult(reason);
      if (result.productId != null && result.productId !== product.billingProductId) return unavailableResult();
      if (result.billingProductId != null && result.billingProductId !== product.billingProductId) return unavailableResult();
      return { ...result, productId: product.id };
    } catch (error) {
      return unavailableResult(failureReason(error));
    } finally {
      this._purchasing = false;
    }
  }

  async restorePurchases() {
    if (!this.available || !this.bridge?.restorePurchases) return unavailableResult();
    try {
      const result = await this.bridge.restorePurchases();
      const reason = failureReason(result);
      if (reason !== 'billing-unavailable' || !succeeded(result) || !Array.isArray(result.transactions)) {
        return unavailableResult(reason);
      }
      return { ...result, transactions: result.transactions.map(resultForTransaction).filter(Boolean) };
    } catch (error) {
      return unavailableResult(failureReason(error));
    }
  }
}

export class NativeStoreBillingProvider extends NativeBillingProvider {}

// The direct __DEV__ checks let esbuild remove the mock (marker: dev-mock-)
// without relying on propagation of the IS_DEV const.
export const DevelopmentMockBillingProvider = IS_DEV && (typeof __DEV__ === 'undefined' || __DEV__) ? class extends BillingProvider {
  constructor() { super('development'); this.available = true; this._sequence = 0; }
  async init() { return { ok: true, available: true, mock: true }; }
  async getProducts() { return billableProducts(); }
  async purchase(productId) {
    if (!byInternalId(productId)) return unavailableResult('unknown-product');
    return { ok: true, mock: true, verified: false, productId, transactionId: `dev-mock-${++this._sequence}` };
  }
  async restorePurchases() { return { ok: true, mock: true, verified: false, transactions: [] }; }
} : undefined;

export const MockBillingProvider = IS_DEV && (typeof __DEV__ === 'undefined' || __DEV__)
  ? class extends DevelopmentMockBillingProvider {} : undefined;

export function createBillingProvider(options = {}) {
  if (IS_DEV && (typeof __DEV__ === 'undefined' || __DEV__) && options.devMock === true && options.development === true) {
    return new MockBillingProvider();
  }
  if (options.platform === 'native') return new NativeStoreBillingProvider(options.nativeBridge || null);
  return new WebBillingProvider();
}
