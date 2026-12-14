import test from 'node:test';
import assert from 'node:assert/strict';
import { smoothBank } from '../src/game/player.js';
import { telegraphProgress } from '../src/game/enemies.js';
import { SHIP_BLUEPRINTS, resolveShipPalette } from '../src/game/shipArt.js';
import { SHIPS } from '../src/game/ships.js';

test('bank damping is bounded and frame-rate independent', () => {
  const whole = smoothBank(0, 0.3, 1);
  let step = 0;
  for (let i = 0; i < 60; i++) step = smoothBank(step, 0.3, 1 / 60);
  assert.ok(Math.abs(whole - step) < 1e-12);
  assert.ok(whole < 1 && whole > 0);
  assert.equal(smoothBank(0.1, 0, 0), 0.1);
  assert.ok(smoothBank(0, 10, 1) <= 1);
  assert.ok(smoothBank(0, -10, 1) >= -1);
});

test('telegraph progress clamps and handles missing timers', () => {
  assert.equal(telegraphProgress(null), 0);
  assert.equal(telegraphProgress({ t: 1, dur: 0 }), 0);
  assert.equal(telegraphProgress({ t: 2, dur: 1 }), 0);
  assert.equal(telegraphProgress({ t: 0.5, dur: 1 }), 0.5);
  assert.equal(telegraphProgress({ t: -1, dur: 1 }), 1);
});

test('every ship has a distinct blueprint and reusable cosmetic palette', () => {
  assert.deepEqual(Object.keys(SHIP_BLUEPRINTS).sort(), SHIPS.map((s) => s.id).sort());
  assert.equal(new Set(Object.values(SHIP_BLUEPRINTS).map(JSON.stringify)).size, SHIPS.length);
  for (const ship of SHIPS) {
    assert.equal(resolveShipPalette(ship.color, null).hull, ship.color);
    const solar = resolveShipPalette(ship.color, 'solarflare-skin');
    assert.equal(solar.hull, '#ff9a3c');
    assert.ok(solar.accent && solar.highlight && solar.halo);
  }
});
