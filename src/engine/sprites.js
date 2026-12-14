// Procedural sprite bakery. Dimensions and drawing coordinates are logical pixels.
const cache = new Map();
const MAX_SPRITES = 1024;
let revision = 0;

export function spriteDpr(dpr = globalThis.devicePixelRatio || 1) {
  return Number.isFinite(dpr) && dpr > 0 ? Math.min(2, dpr) : 1;
}

// A key identifies the drawing; dimensions and DPR are automatically included.
// The draw function receives a context with its origin at the top-left.
export function bakeSprite(key, width, height, dpr, drawFn) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new RangeError('Sprite dimensions must be finite and positive');
  }
  const scale = spriteDpr(dpr);
  const cacheKey = JSON.stringify([key, width, height, scale]);
  const existing = cache.get(cacheKey);
  if (existing) return existing;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);
  drawFn(ctx, width, height);
  const sprite = { canvas, width, height, dpr: scale };
  if (cache.size >= MAX_SPRITES) cache.clear();
  cache.set(cacheKey, sprite);
  return sprite;
}

// A soft transparent radial bloom intended for a 'lighter' composite pass.
export function bakeGlowSprite(color, radius, dpr) {
  return bakeSprite(['radial-glow', color, radius], radius * 2, radius * 2, dpr, (ctx) => {
    const gradient = ctx.createRadialGradient(radius, radius, 0, radius, radius, radius);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(radius, radius, radius, 0, Math.PI * 2);
    ctx.fill();
  });
}

// Compatibility helper for centred artwork, with padding for a baked shadow.
// Legacy consumers default to 1x; the renderer explicitly supplies its DPR.
export function glowSprite(key, radius, blur, paint, dpr = 1) {
  const half = Math.max(1, Math.ceil(radius + blur + 3));
  const spr = bakeSprite(['centered', key], half * 2, half * 2, dpr, (ctx) => {
    ctx.translate(half, half);
    paint(ctx);
  });
  if (spr) spr.off = half;
  return spr;
}

export function clearSpriteCache() { cache.clear(); revision++; }
export function spriteCacheRevision() { return revision; }
