import test from 'node:test';
import assert from 'node:assert/strict';
import { bakeSprite, bakeGlowSprite, clearSpriteCache, glowSprite, spriteCacheRevision } from '../src/engine/sprites.js';
import { Renderer } from '../src/game/renderer.js';

function mockDocument() {
  const canvases = [];
  return {
    canvases,
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const calls = [];
      const ctx = {
        calls,
        scale: (...args) => calls.push(['scale', ...args]),
        translate: (...args) => calls.push(['translate', ...args]),
        createRadialGradient: (...args) => {
          calls.push(['gradient', ...args]);
          return { addColorStop: (...stop) => calls.push(['stop', ...stop]) };
        },
        beginPath: () => calls.push(['beginPath']),
        arc: (...args) => calls.push(['arc', ...args]),
        fill: () => calls.push(['fill']),
      };
      const canvas = { getContext: () => ctx, ctx };
      canvases.push(canvas);
      return canvas;
    },
  };
}

test('HiDPI sprites cache by key, dimensions and capped DPR; reset rebakes', () => {
  const old = globalThis.document;
  const doc = mockDocument();
  globalThis.document = doc;
  clearSpriteCache();
  try {
    let paints = 0;
    const paint = () => paints++;
    const a = bakeSprite('ship', 10, 7, 3, paint);
    assert.equal(a.canvas.width, 20);
    assert.equal(a.canvas.height, 14);
    assert.deepEqual(a.canvas.ctx.calls[0], ['scale', 2, 2]);
    assert.equal(bakeSprite('ship', 10, 7, 2, paint), a);
    assert.notEqual(bakeSprite('ship', 11, 7, 2, paint), a);
    assert.notEqual(bakeSprite('ship', 10, 7, 1, paint), a);
    assert.equal(paints, 3);
    const revision = spriteCacheRevision();
    clearSpriteCache();
    assert.equal(spriteCacheRevision(), revision + 1);
    assert.notEqual(bakeSprite('ship', 10, 7, 2, paint), a);
    assert.equal(paints, 4);
  } finally {
    clearSpriteCache();
    if (old === undefined) delete globalThis.document;
    else globalThis.document = old;
  }
});

test('glow bakery uses a transparent radial gradient and centred helper uses logical offsets', () => {
  const old = globalThis.document;
  globalThis.document = mockDocument();
  clearSpriteCache();
  try {
    const glow = bakeGlowSprite('#ff0022', 12, 2);
    assert.equal(glow.width, 24);
    assert.equal(glow.canvas.width, 48);
    assert.ok(glow.canvas.ctx.calls.some((c) => c[0] === 'stop' && c[1] === 0 && c[2] === '#ff0022'));
    assert.ok(glow.canvas.ctx.calls.some((c) => c[0] === 'stop' && c[1] === 1 && c[2] === 'rgba(0,0,0,0)'));
    assert.equal(bakeGlowSprite('#ff0022', 12, 2), glow);
    const centered = glowSprite('dot', 4, 2, () => {}, 2);
    assert.equal(centered.off, 9);
    assert.equal(centered.width, 18);
    assert.equal(centered.canvas.width, 36);
    assert.deepEqual(centered.canvas.ctx.calls[1], ['translate', 9, 9]);
  } finally {
    clearSpriteCache();
    if (old === undefined) delete globalThis.document;
    else globalThis.document = old;
  }
});

test('no browser canvas returns null without poisoning cache; invalid sizes are rejected', () => {
  const old = globalThis.document;
  delete globalThis.document;
  clearSpriteCache();
  try {
    assert.equal(bakeSprite('late', 4, 4, 1, () => {}), null);
    assert.throws(() => bakeSprite('bad', 0, 4, 1, () => {}), RangeError);
    globalThis.document = mockDocument();
    assert.ok(bakeSprite('late', 4, 4, 1, () => {}));
  } finally {
    clearSpriteCache();
    if (old === undefined) delete globalThis.document;
    else globalThis.document = old;
  }
});

test('enemy projectiles rebake on DPR changes and blit at logical size', () => {
  const old = globalThis.document;
  const doc = mockDocument();
  globalThis.document = doc;
  clearSpriteCache();
  try {
    const bullet = { x: 20, y: 30, r: 5, color: '#ff1122' };
    const renderer = new Renderer({
      camera: { viewBounds: () => ({ minX: 0, minY: 0, maxX: 100, maxY: 100 }) },
      enemyBullets: [bullet],
    });
    const draws = [];
    const ctx = { drawImage: (...args) => draws.push(args) };
    renderer.drawEnemyBullets(ctx);
    renderer.drawEnemyBullets(ctx);
    assert.equal(doc.canvases.length, 1);
    const logicalWidth = draws[0][3];
    renderer.setDpr(3);
    renderer.drawEnemyBullets(ctx);
    assert.equal(doc.canvases.length, 2);
    assert.equal(draws[2][0].width, logicalWidth * 2);
    assert.equal(draws[2][3], logicalWidth);
    assert.equal(draws[2][4], logicalWidth);
  } finally {
    clearSpriteCache();
    if (old === undefined) delete globalThis.document;
    else globalThis.document = old;
  }
});
