// Billing boundary only. The web adapter never initiates a payment, and no
// client-side result is treated as a verified receipt by this module.
import { SHOP_PRODUCTS } from '../game/shop.js';

const COMING_SOON = 'coming_soon';

function unavailableResult(reason = COMING_SOON) {
  return { ok: false, reason };
}

function billableProducts() {
  return SHOP_PRODUCTS.filter((item) =>
    item.category === 'currency_packs' ||
    (item.category === 'permanent_unlocks' && !!item.billingProductId));
}

export class BillingProvider {
  constructor(platform = 'unavailable') {
    this.platform = platform;
    this.available = false;
  }

  async init() { return { ok: true, available: false, reason: 'billing-unavailable' }; }
  async getProducts() { return []; }
  async purchase() { return unavailableResult('billing-unavailable'); }
  async restorePurchases() { return unavailableResult('billing-unavailable'); }
  async restore() { return this.restorePurchases(); }
}

export class WebBillingProvider extends BillingProvider {
  constructor() {
    super('web');
  }

  async init() { return { ok: true, available: false, reason: COMING_SOON }; }
  async getProducts() { return billableProducts(); }
  async purchase() { return unavailableResult(); }
  async restorePurchases() { return unavailableResult(); }

  // Backward compatibility with the earlier interface.
  async restore() { return this.restorePurchases(); }
}

// Native host integration is an adapter seam, not a pretend checkout. Until a
// real store bridge is injected every payment/restore operation fails closed.
export class NativeBillingProvider extends BillingProvider {
  constructor(bridge = null) {
    super('native');
    this.bridge = bridge;
    this.available = !!bridge;
  }

  async init() {
    if (!this.bridge?.init) return { ok: true, available: false, reason: 'billing-unavailable' };
    try { return await this.bridge.init(); }
    catch { return unavailableResult('billing-unavailable'); }
  }

  async getProducts() {
    if (!this.bridge?.getProducts) return billableProducts();
    try { return await this.bridge.getProducts(); }
    catch { return []; }
  }

  async purchase(productId) {
    if (!this.bridge?.purchase) return unavailableResult('billing-unavailable');
    try { return await this.bridge.purchase(productId); }
    catch { return unavailableResult('billing-unavailable'); }
  }

  async restorePurchases() {
    if (!this.bridge?.restorePurchases) return unavailableResult('billing-unavailable');
    try { return await this.bridge.restorePurchases(); }
    catch { return unavailableResult('billing-unavailable'); }
  }

  async restore() { return this.restorePurchases(); }
}

export class NativeStoreBillingProvider extends NativeBillingProvider {}

// Explicitly sandbox-only mock for development/testing. Its simulated
// transactions are marked unverified and must never be granted by production
// UI or used as proof of a real-money purchase.
export class DevelopmentMockBillingProvider extends BillingProvider {
  constructor() {
    super('development');
    this.available = true;
    this._sequence = 0;
  }

  async init() { return { ok: true, available: true, mock: true }; }
  async getProducts() { return billableProducts(); }

  async purchase(productId) {
    if (!billableProducts().some((item) => item.id === productId)) {
      return unavailableResult('unknown-product');
    }
    this._sequence++;
    return {
      ok: true,
      mock: true,
      verified: false,
      productId,
      transactionId: `dev-mock-${this._sequence}`,
    };
  }

  async restorePurchases() { return { ok: true, mock: true, verified: false, transactions: [] }; }
  async restore() { return this.restorePurchases(); }
}

export class MockBillingProvider extends DevelopmentMockBillingProvider {}

export function createBillingProvider(options = {}) {
  if (options.devMock === true && options.development === true) {
    return new MockBillingProvider();
  }
  if (options.platform === 'native') return new NativeStoreBillingProvider(options.nativeBridge || null);
  return new WebBillingProvider();
}
