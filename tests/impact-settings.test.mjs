import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Camera } from '../src/engine/camera.js';
import { Particles } from '../src/engine/particles.js';
import { World } from '../src/game/world.js';
import { REACTIONS } from '../src/game/elements.js';
import { migrateSaveData, Store } from '../src/engine/storage.js';

test('hit-stop is bounded, throttled in real time, and respects reduced flash', () => {
  const settings = { reducedFlash: false };
  const world = new World({ viewW: 800, viewH: 600, store: { getSettings: () => settings } });
  world.step = () => {};
  assert.equal(world.hitStopFor(0.5), true);
  assert.equal(world.hitStop, 0.045);
  assert.equal(world.hitStopFor(0.03), false);
  for (let i = 0; i < 5; i++) world.update(0.05, {});
  assert.equal(world.hitStopFor(0.001), true);
  assert.equal(world.hitStop, 0.02);
  for (let i = 0; i < 6; i++) world.update(0.05, {});
  settings.reducedFlash = true;
  assert.equal(world.hitStopFor(0.04), false);
});

test('dash trail interpolates six silhouettes independent of update cadence', () => {
  const world = new World({ viewW: 800, viewH: 600 });
  world.player.dashOriginX = 10;
  world.player.dashOriginY = 20;
  world.player.aimAngle = 0.4;
  world.spawnDashTrail(70, 50);
  assert.equal(world.afterimages.length, 6);
  assert.equal(world.afterimages[0].x, 70);
  assert.equal(world.afterimages[5].x, 20);
  assert.ok(world.afterimages.every((ghost) => ghost.angle === 0.4 && ghost.life > 0));
});

test('camera impulse decays as a frame-independent spring and off disables it', () => {
  const a = new Camera(800, 600), b = new Camera(800, 600);
  a.impulse(1, 0, 100); b.impulse(1, 0, 100);
  a.follow(a.x, a.y, 0.1);
  for (let i = 0; i < 10; i++) b.follow(b.x, b.y, 0.01);
  assert.ok(a.impulseX > 0);
  assert.ok(Math.abs(a.impulseX - b.impulseX) < 1e-10);
  a.follow(a.x, a.y, 2);
  assert.ok(Math.abs(a.impulseX) < 1e-6);
  a.shakeScale = 0;
  a.impulse(1, 1, 100);
  a.follow(a.x, a.y, 0.01);
  assert.equal(a.shakeX, 0);
});

test('elite kills, singularity implosions and strong resonance request hit-stop', () => {
  const world = new World({ viewW: 800, viewH: 600, store: { getSettings: () => ({}) }, rng: () => 0.9 });
  const enemy = world.spawnEnemy('drone', world.player.x + 50, world.player.y);
  assert.ok(enemy);
  world.makeElite(enemy);
  world.killEnemy(enemy);
  assert.equal(world.hitStop, 0.03);
  world.hitStopCooldown = 0;
  world.implode({ x: world.player.x + 80, y: world.player.y, implosionRadius: 100, implosionDamage: 10 });
  assert.equal(world.hitStop, 0.04);
  assert.equal(world.shockwaves.length, 1);
  world.hitStopCooldown = 0;
  world.applyReaction(REACTIONS['fire|shock'], world.player.x + 80, world.player.y, null);
  assert.equal(world.hitStop, 0.025);
});

test('settings migrate from legacy saves and persist', () => {
  const defaults = migrateSaveData({}).settings;
  assert.equal(defaults.shakeLevel, 'full');
  assert.equal(defaults.reducedFlash, false);
  assert.equal(defaults.damageNumbers, true);
  assert.equal(defaults.projectileOpacity, 'normal');
  assert.equal(migrateSaveData({ settings: { shake: false } }).settings.shakeLevel, 'off');
  const values = new Map();
  globalThis.localStorage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
  Store.reload();
  Store.setSetting('shakeLevel', 'low');
  Store.setSetting('reducedFlash', true);
  Store.setSetting('damageNumbers', false);
  Store.setSetting('projectileOpacity', 'subtle');
  const loaded = Store.reload().settings;
  assert.deepEqual([loaded.shakeLevel, loaded.reducedFlash, loaded.damageNumbers, loaded.projectileOpacity], ['low', true, false, 'subtle']);
});

test('particle budget remains bounded and recycles important bursts', () => {
  const particles = new Particles(2);
  particles.spawn(0, 0, '#fff');
  particles.spawn(1, 0, '#fff');
  assert.equal(particles.spawn(2, 0, '#fff', { budget: 0 }), null);
  particles.spawn(3, 0, '#fff');
  assert.equal(particles.count, 2);
  assert.equal(particles.active[1].x, 3);
  particles.clear();
  assert.equal(particles.pool.length, 2);
  assert.equal(new Particles(3000).max, 2200);
});

test('renderer and background never use live context shadow blur', () => {
  for (const file of ['src/game/renderer.js', 'src/game/background.js']) {
    assert.doesNotMatch(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), /ctx\s*\.\s*shadowBlur/);
  }
});
