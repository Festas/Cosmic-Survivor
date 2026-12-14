// Browser-safe platform boundary. Native hosts can provide Capacitor-style
// capabilities without making the game depend on a particular wrapper.
import { createBillingProvider } from './billing.js';

function safeCall(fn, fallback) {
  try { return fn(); } catch { return fallback; }
}

export function getPlatformInfo(env = globalThis) {
  const nav = env.navigator || {};
  const capacitor = env.Capacitor || env.capacitor;
  const nativeFlag = safeCall(() => capacitor?.isNativePlatform?.(), false) ||
    !!env.cordova || !!env.Capacitor?.isNative;
  const rawPlatform = safeCall(() => capacitor?.getPlatform?.(), '') ||
    (nativeFlag ? 'native' : 'web');
  const platform = String(rawPlatform || 'web').toLowerCase();
  const version = env.__APP_VERSION__ || env.APP_VERSION ||
    safeCall(() => env.document?.querySelector?.('meta[name="app-version"]')?.content, '') || '';
  return {
    platform,
    isNative: !!nativeFlag,
    isTouch: Number(nav.maxTouchPoints) > 0 || 'ontouchstart' in env,
    appVersion: String(version),
  };
}

export function createHaptics(env = globalThis) {
  const capacitorHaptics = env.Capacitor?.Plugins?.Haptics || env.Capacitor?.Haptics;
  const trigger = (style, duration) => {
    if (capacitorHaptics?.impact) {
      try {
        const result = capacitorHaptics.impact({ style });
        if (result?.catch) result.catch(() => {});
        return true;
      } catch { /* fall back to the browser vibration API */ }
    }
    try { return !!env.navigator?.vibrate?.(duration); } catch { return false; }
  };
  return Object.freeze({
    light: () => trigger('LIGHT', 8),
    medium: () => trigger('MEDIUM', 18),
    heavy: () => trigger('HEAVY', 32),
  });
}

export const haptics = createHaptics();

export function createPlatform(env = globalThis) {
  const info = getPlatformInfo(env);
  const platformHaptics = createHaptics(env);
  const appPlugin = env.Capacitor?.Plugins?.App || env.Capacitor?.App;
  const billing = createBillingProvider({
    platform: info.isNative ? 'native' : 'web',
    nativeBridge: env.__billingBridge || null,
  });

  function onBackground(callback) {
    if (typeof callback !== 'function') return () => {};
    const doc = env.document;
    const win = env;
    const listeners = [];
    const add = (target, type, fn) => {
      if (!target?.addEventListener) return;
      target.addEventListener(type, fn);
      listeners.push(() => target.removeEventListener?.(type, fn));
    };
    const onHidden = () => { if (doc?.hidden) callback('visibilitychange'); };
    add(doc, 'visibilitychange', onHidden);
    add(win, 'pagehide', () => callback('pagehide'));
    if (appPlugin?.addListener) {
      try {
        const handle = appPlugin.addListener('appStateChange', (state) => {
          if (state?.isActive === false) callback('app-background');
        });
        if (handle?.then) handle.then((listener) => listeners.push(() => listener.remove?.())).catch(() => {});
        else listeners.push(() => handle?.remove?.());
      } catch { /* optional native lifecycle hook */ }
    }
    return () => { for (const remove of listeners.splice(0)) remove(); };
  }

  function onForeground(callback) {
    if (typeof callback !== 'function') return () => {};
    const doc = env.document;
    const listeners = [];
    const add = (target, type, fn) => {
      if (!target?.addEventListener) return;
      target.addEventListener(type, fn);
      listeners.push(() => target.removeEventListener?.(type, fn));
    };
    add(doc, 'visibilitychange', () => { if (!doc?.hidden) callback('visibilitychange'); });
    add(env, 'pageshow', () => callback('pageshow'));
    if (appPlugin?.addListener) {
      try {
        const handle = appPlugin.addListener('appStateChange', (state) => {
          if (state?.isActive === true) callback('app-foreground');
        });
        if (handle?.then) handle.then((listener) => listeners.push(() => listener.remove?.())).catch(() => {});
        else listeners.push(() => handle?.remove?.());
      } catch { /* optional native lifecycle hook */ }
    }
    return () => { for (const remove of listeners.splice(0)) remove(); };
  }

  return {
    ...info,
    kind: info.isNative ? 'native' : 'web',
    billing,
    haptics: platformHaptics,
    haptic,
    onBackground,
    onForeground,
  };

  function haptic(level = 'light') {
    if (typeof level === 'number') {
      try { return !!env.navigator?.vibrate?.(Math.max(0, Math.min(60, level))); }
      catch { return false; }
    }
    return platformHaptics[level] ? platformHaptics[level]() : platformHaptics.light();
  }
}
