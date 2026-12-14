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

  const subscribers = { background: new Set(), foreground: new Set() };
  let lifecycle = null;

  function startLifecycle() {
    const doc = env.document;
    const removers = [];
    let disposed = false;
    let lastState = 'foreground';
    const notify = (state, reason) => {
      if (disposed || state === lastState) return;
      lastState = state;
      for (const callback of [...subscribers[state]]) callback(reason);
    };
    const add = (target, type, fn) => {
      if (!target?.addEventListener) return;
      target.addEventListener(type, fn);
      removers.push(() => target.removeEventListener?.(type, fn));
    };
    add(doc, 'visibilitychange', () => notify(doc.hidden ? 'background' : 'foreground', 'visibilitychange'));
    add(env, 'pagehide', () => notify('background', 'pagehide'));
    add(env, 'pageshow', () => notify('foreground', 'pageshow'));
    if (appPlugin?.addListener) {
      try {
        const handle = appPlugin.addListener('appStateChange', (state) => {
          if (state?.isActive === false) notify('background', 'app-background');
          else if (state?.isActive === true) notify('foreground', 'app-foreground');
        });
        const removeHandle = (listener) => {
          try { Promise.resolve(listener?.remove?.()).catch(() => {}); } catch { /* optional hook */ }
        };
        if (handle?.then) {
          Promise.resolve(handle).then((listener) => {
            if (disposed) removeHandle(listener);
            else removers.push(() => removeHandle(listener));
          }).catch(() => {});
        } else removers.push(() => removeHandle(handle));
      } catch { /* optional native lifecycle hook */ }
    }
    return () => {
      if (disposed) return;
      disposed = true;
      for (const remove of removers.splice(0)) {
        try { remove(); } catch { /* continue removing other listeners */ }
      }
    };
  }

  function subscribe(state, callback) {
    if (typeof callback !== 'function') return () => {};
    // Each registration is independent, even when callbacks are identical.
    const listener = (reason) => callback(reason);
    subscribers[state].add(listener);
    if (!lifecycle) lifecycle = startLifecycle();
    return () => {
      subscribers[state].delete(listener);
      if (!subscribers.background.size && !subscribers.foreground.size && lifecycle) {
        lifecycle();
        lifecycle = null;
      }
    };
  }

  const onBackground = (callback) => subscribe('background', callback);
  const onForeground = (callback) => subscribe('foreground', callback);

  return {
    ...info,
    kind: info.isNative ? 'native' : 'web',
    billing,
    haptics: platformHaptics,
    haptic,
    onBackground,
    onForeground,
    openExternalUrl: (url) => openExternalUrl(url, env),
  };

  function haptic(level = 'light') {
    if (typeof level === 'number') {
      try { return !!env.navigator?.vibrate?.(Math.max(0, Math.min(60, level))); }
      catch { return false; }
    }
    return platformHaptics[level] ? platformHaptics[level]() : platformHaptics.light();
  }
}

// Only explicit HTTP(S) links may leave the app.
export async function openExternalUrl(url, env = globalThis) {
  if (typeof url !== 'string') return false;
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return false;
  const browser = env.Capacitor?.Plugins?.Browser || env.Capacitor?.Browser;
  try {
    if (typeof browser?.open === 'function') {
      await browser.open({ url: parsed.href });
      return true;
    }
    if (typeof env.open !== 'function') return false;
    const opened = env.open(parsed.href, '_blank', 'noopener,noreferrer');
    if (opened) {
      try { opened.opener = null; } catch { /* cross-origin window */ }
    }
    return true;
  } catch { return false; }
}
