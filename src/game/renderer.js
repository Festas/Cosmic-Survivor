// renderer.js — Canvas presentation of a World; simulation stays in world.js.
import { ARENA, COLORS, ELITE } from './config.js';
import { TAU, clamp, angleTo } from '../engine/utils.js';
import { glowSprite, bakeGlowSprite, spriteDpr, spriteCacheRevision } from '../engine/sprites.js';
import { paletteFor, drawEnemyBody, drawBossCore, isUpright, enemyPath, withAlpha } from './enemyArt.js';
import { drawShipHull, drawShipSkin, drawShipCockpit, drawShipHardpoints, drawDroneBody, resolveShipPalette } from './shipArt.js';
import { dominantElement } from './elements.js';
import { telegraphProgress } from './enemies.js';

export class Renderer {
  constructor(world) {
    this.world = world;
    this._eliteFrame = [];
    this.dpr = 1;
    this._bulletSprites = new WeakMap();
    this._spriteRevision = spriteCacheRevision();
  }

  setDpr(dpr) {
    const next = spriteDpr(dpr);
    if (next !== this.dpr) {
      this.dpr = next;
      this._bulletSprites = new WeakMap();
    }
  }

  sprite(key, radius, blur, paint) {
    return glowSprite(key, radius, blur, paint, this.dpr);
  }

  blit(ctx, sprite, x, y) {
    ctx.drawImage(sprite.canvas, x - sprite.off, y - sprite.off, sprite.width, sprite.height);
  }

  // ========================================================= RENDER
  render(ctx) {
    const revision = spriteCacheRevision();
    if (revision !== this._spriteRevision) {
      this._bulletSprites = new WeakMap();
      this._spriteRevision = revision;
    }
    const cam = this.world.camera;
    this.world.background.render(ctx, cam, this.world.viewW, this.world.viewH);

    cam.begin(ctx);
    this.drawArena(ctx);
    this.drawSingularities(ctx, 'under');
    this.drawOrbs(ctx);
    this.drawPickups(ctx);
    this.drawEnemies(ctx);
    this.drawEliteRings(ctx);
    this.world.particles.render(ctx, this.world.camera.viewBounds(40), 'under');
    this.drawPlayer(ctx);
    this.drawBullets(ctx);
    this.world.particles.render(ctx, this.world.camera.viewBounds(40), 'over');
    this.drawSingularities(ctx, 'over');
    this.drawShockwaves(ctx);
    this.drawEnemyBullets(ctx);
    this.drawTexts(ctx);
    cam.end(ctx);

    this.drawVignette(ctx);
  }

  drawArena(ctx) {
    const b = this.world.camera.viewBounds(40);
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    const step = 80;
    ctx.beginPath();
    for (let x = Math.floor(b.minX / step) * step; x < b.maxX; x += step) {
      if (x < 0 || x > ARENA.w) continue;
      ctx.moveTo(x, Math.max(0, b.minY)); ctx.lineTo(x, Math.min(ARENA.h, b.maxY));
    }
    for (let y = Math.floor(b.minY / step) * step; y < b.maxY; y += step) {
      if (y < 0 || y > ARENA.h) continue;
      ctx.moveTo(Math.max(0, b.minX), y); ctx.lineTo(Math.min(ARENA.w, b.maxX), y);
    }
    ctx.stroke();
    // arena border glow
    ctx.strokeStyle = 'rgba(80,233,255,0.25)';
    ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, ARENA.w, ARENA.h);
  }

  drawPlayer(ctx) {
    const p = this.world.player;
    const skin = this.world.cosmetics?.skin || null;
    const ghostPal = resolveShipPalette(p.shipColor || COLORS.player, skin);
    const ghostSprite = this.sprite('ghost|' + this.world.shipId + '|' + ghostPal.hull + '|' + p.radius, p.radius * 1.75, Math.ceil(p.radius * 0.9),
      (g) => drawShipHull(g, p.radius, { id: this.world.shipId, hull: ghostPal.hull, accent: ghostPal.accent, highlight: ghostPal.highlight, flash: false }));
    for (const ghost of this.world.afterimages || []) {
      ctx.save();
      ctx.translate(ghost.x, ghost.y);
      ctx.rotate(ghost.angle);
      ctx.globalAlpha = Math.max(0, ghost.life / 0.28) * 0.25;
      if (ghostSprite) this.blit(ctx, ghostSprite, 0, 0);
      else drawShipHull(ctx, p.radius, { id: this.world.shipId, hull: ghostPal.hull, accent: ghostPal.accent, highlight: ghostPal.highlight, flash: false });
      ctx.restore();
    }
    ctx.save();
    ctx.translate(p.x, p.y);
    // thrust flame (live, additive) — reads p.thrust / p.faceAngle, same feel.
    const overdrive = p.overdriveTime > 0;
    if (overdrive) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,195,70,0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, p.radius * (1.65 + 0.08 * Math.sin(performance.now() / 120)), 0, TAU); ctx.stroke();
      ctx.restore();
    }
    if (p.thrust > 0.1 || p.dashing || overdrive) {
      ctx.save();
      ctx.rotate(p.aimAngle);
      ctx.globalCompositeOperation = 'lighter';
      const power = p.dashing ? 1 : Math.max(p.thrust, overdrive ? 0.65 : 0);
      const flicker = 0.9 + 0.1 * Math.sin(performance.now() * 0.025);
      const plumeColor = overdrive ? COLORS.gold : skin === 'solarflare-skin' ? '#ff7b32' : COLORS.thrust;
      const plumeGlow = bakeGlowSprite(plumeColor, 18, this.dpr);
      if (plumeGlow) {
        for (const side of [-1, 1]) {
          ctx.save();
          ctx.translate(-p.radius * 1.3, side * p.radius * 0.26);
          ctx.scale(1.7 * power * flicker, 0.55 * power);
          ctx.globalAlpha = 0.45;
          ctx.drawImage(plumeGlow.canvas, -18, -18, 36, 36);
          ctx.restore();
        }
      }
      for (let layer = 0; layer < 3; layer++) {
        ctx.fillStyle = overdrive && layer === 1 ? COLORS.gold
          : skin === 'solarflare-skin' && layer === 1 ? '#ff7b32'
            : ['#245cff', COLORS.thrust, '#edffff'][layer];
        ctx.globalAlpha = power * (0.45 + layer * 0.2);
        for (const side of [-1, 1]) {
          const y = side * p.radius * 0.26, width = (3 - layer * 0.7);
          ctx.beginPath();
          ctx.moveTo(-p.radius * 1.15, y - width);
          ctx.lineTo(-p.radius * 1.15 - (22 - layer * 6) * power * flicker, y);
          ctx.lineTo(-p.radius * 1.15, y + width);
          ctx.fill();
        }
      }
      ctx.restore();
    }
    // invuln blink (skipped while dashing, which has its own look).
    ctx.globalAlpha = p.invuln > 0 && !p.dashing && !this.world.store?.getSettings().reducedFlash ? (Math.sin(performance.now() / 40) * 0.3 + 0.6) : 1;

    // Cached 3D hull sprite: the detailed, lit starfighter is baked once per ship
    // colour / radius / hit-flash state (its glow + volumetric shading cost nothing
    // per frame) and blitted rotated to the aim angle.
    const pal = resolveShipPalette(p.shipColor || COLORS.player, skin);
    const hull = pal.hull;
    const flash = p.hitFlash > 0 && !this.world.store?.getSettings().reducedFlash;
    const r = p.radius;
    const id = this.world.shipId;
    const spr = this.sprite(
      'ship|' + id + '|' + hull + '|' + (flash ? 1 : 0) + '|' + r,
      r * 1.75, Math.ceil(r * 0.9),
      (g) => drawShipHull(g, r, { id, hull, accent: pal.accent, highlight: pal.highlight, flash }),
    );
    const skinSprite = this.sprite(
      'ship-skin|' + id + '|' + skin + '|' + hull + '|' + (flash ? 1 : 0) + '|' + r,
      r * 1.75, Math.ceil(r * 0.9),
      (g) => drawShipSkin(g, r, { id, accent: pal.accent, highlight: pal.highlight, flash, skin }),
    );
    const cockpit = this.sprite('ship-cockpit|' + id + '|' + r, r * 1.75, Math.ceil(r * 0.9),
      (g) => drawShipCockpit(g, r, { id, flash }));
    const hardpoints = this.sprite('ship-hardpoints|' + r, r * 1.75, Math.ceil(r * 0.9),
      (g) => drawShipHardpoints(g, r));

    ctx.rotate(p.aimAngle);
    ctx.scale(1, Math.cos(p.bankAngle || 0));
    // Dash: an extra additive bloom for the "bigger glow" dash feel (live).
    if (p.dashing || skin === 'solarflare-skin') {
      const glow = pal.halo;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const bloom = bakeGlowSprite(glow, r * 2.4, this.dpr);
      if (bloom) {
        ctx.globalAlpha *= p.dashing ? 0.5 : 0.22;
        ctx.drawImage(bloom.canvas, -r * 2.4, -r * 2.4, bloom.width, bloom.height);
      }
      ctx.restore();
    }
    if (spr) this.blit(ctx, spr, 0, 0);
    else drawShipHull(ctx, r, { id, hull, accent: pal.accent, highlight: pal.highlight, flash });
    if (skinSprite) this.blit(ctx, skinSprite, 0, 0);
    else drawShipSkin(ctx, r, { id, accent: pal.accent, highlight: pal.highlight, flash, skin });
    if (cockpit) this.blit(ctx, cockpit, 0, 0);
    else drawShipCockpit(ctx, r, { id, flash });
    if (hardpoints) this.blit(ctx, hardpoints, 0, 0);
    else drawShipHardpoints(ctx, r);
    if (id === 'oracle') {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = withAlpha(pal.halo, 0.7);
      ctx.lineWidth = Math.max(1, r * 0.06);
      ctx.rotate(performance.now() / 1200);
      ctx.beginPath(); ctx.ellipse(-r * 0.1, 0, r * 1.55, r * 0.45, 0, 0.15, Math.PI * 1.8); ctx.stroke();
      ctx.rotate(-performance.now() / 600);
      ctx.beginPath(); ctx.ellipse(-r * 0.1, 0, r * 1.35, r * 0.58, 0, Math.PI, Math.PI * 2.8); ctx.stroke();
      ctx.restore();
    }

    // Crisp live cockpit glow over the baked canopy for extra sparkle.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = '#eafcff';
    ctx.beginPath();
    ctx.arc(r * (0.42 + (p.bankAngle || 0) * 0.05), -r * (p.bankAngle || 0) * 0.08, Math.max(2, r * 0.18), 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(0, 0, Math.max(1.2, r * 0.055), 0, TAU); ctx.fill();
    ctx.restore();
    ctx.restore();
    for (const flashFx of p.muzzleFlashes || []) {
      ctx.save();
      ctx.translate(flashFx.x, flashFx.y);
      ctx.rotate(flashFx.angle);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(1, flashFx.life / 0.09);
      ctx.fillStyle = '#fff6b8';
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(15, -3.2); ctx.lineTo(9, 0); ctx.lineTo(15, 3.2); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    if (p.shieldRipple > 0) {
      ctx.save();
      ctx.strokeStyle = withAlpha(COLORS.shield, p.shieldRipple);
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, r * (1.3 + (1 - p.shieldRipple)), 0, TAU); ctx.stroke();
      ctx.restore();
    }

    // drones — small cached 3D orb sprites (domed, lit from the upper-left).
    for (const d of p.drones) {
      if (d.x === undefined) continue;
      const dr = 5;
      const dspr = this.sprite(
        'drone|' + COLORS.cryo + '|' + dr,
        dr * 1.6, Math.ceil(dr * 0.9),
        (g) => drawDroneBody(g, dr, { hull: COLORS.cryo }),
      );
      ctx.save();
      ctx.translate(d.x, d.y);
      if (dspr) this.blit(ctx, dspr, 0, 0);
      else drawDroneBody(ctx, dr, { hull: COLORS.cryo });
      ctx.restore();
    }
  }

  drawEnemies(ctx) {
    // Cull to the visible viewport (plus a margin for the largest boss + glow)
    // so off-screen enemies cost nothing, and blit cached glow sprites instead
    // of paying per-enemy shadow costs every frame. The detailed, static hull
    // is baked once per shape/colour/radius (drawEnemyBody); only the boss energy
    // core is animated live below.
    const b = this.world.camera.viewBounds(160);
    const elites = this._eliteFrame;
    elites.length = 0;
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
    for (const e of this.world.enemies) {
      if (!e.alive) continue;
      if (e.x < b.minX || e.x > b.maxX || e.y < b.minY || e.y > b.maxY) continue;
      const dom = dominantElement(e.status);
      let fill = e.hitFlash > 0 && !this.world.store?.getSettings().reducedFlash ? '#ffffff' : e.color;
      if (e.status.freeze > 0) fill = COLORS.cryo;
      const glowColor = dom ? dom.color : e.color;
      const blur = dom ? 14 : (e.boss ? 24 : 6);
      const shape = e.type.shape;
      const r = e.radius;
      // Ascension tier drives the boss art escalation; 1 for everything non-boss
      // and for the first roster cycle. Baked into the sprite key so a tier-2 boss
      // never reuses the tier-1 cached sprite.
      const tier = e.bossTier || 1;
      // Plating/rim/eye palette derives from the enemy's own base colour (not the
      // possibly white/cryo `fill`), so it stays stable through hit-flash/freeze.
      const pal = paletteFor(e.color);
      const spr = this.sprite(
        'e|' + shape + '|' + r + '|' + fill + '|' + glowColor + '|' + blur + '|' + e.color + '|' + tier,
        r, blur,
        (g) => drawEnemyBody(g, shape, r, { fill, glow: glowColor, blur, accent: pal.accent, highlight: pal.highlight, eye: pal.eye, tier }),
      );
      ctx.save();
      ctx.translate(e.x, e.y);
      // Small archetype-specific articulated motion, driven by existing spin and
      // attack cues rather than changing the simulation or allocating rig objects.
      const pulse = Math.sin(now * (shape === 'blob' ? 5 : 3) + e.spin);
      const shootWindup = Number.isFinite(e.shootT) && e.shootT >= 0 && e.shootT < 0.3
        ? 1 - e.shootT / 0.3 : 0;
      const windup = e.state === 'windup' ? clamp(1 - e.timer / 0.38, 0, 1)
        : e.key === 'harbinger' && e.wallT > 0 && e.wallT < 0.6 ? 1 - e.wallT / 0.6
          : Math.max(telegraphProgress(e.tele), shootWindup);
      if (!e.boss) ctx.scale(1 + pulse * 0.025 - windup * 0.08, 1 - pulse * 0.025 + windup * 0.08);
      // Pixel invaders, saucers and bosses read as upright craft; faceted shapes
      // keep their per-spawn tilt (and bosses' slow spin) for variety.
      if (!isUpright(shape)) ctx.rotate(e.spin * (e.massive ? 0.3 : 1));
      if (spr) {
        this.blit(ctx, spr, 0, 0);
      } else {
        drawEnemyBody(ctx, shape, r, { fill, glow: glowColor, blur, accent: pal.accent, highlight: pal.highlight, eye: pal.eye, tier });
      }
      if (!e.boss) {
        ctx.strokeStyle = withAlpha(pal.highlight, 0.8);
        ctx.lineWidth = Math.max(1, r * 0.08);
        ctx.beginPath();
        if (shape === 'crab' || shape === 'squid' || shape === 'octopus') {
          const tentacles = shape === 'octopus' ? 4 : 3;
          for (let i = 0; i < tentacles; i++) {
            const side = i % 2 ? 1 : -1;
            const anchorX = side * r * (0.18 + Math.floor(i / 2) * 0.35);
            let x = anchorX, y = r * 0.25;
            ctx.moveTo(x, y);
            for (let segment = 1; segment <= 4; segment++) {
              const phase = now * 5 + e.spin + i * 1.7 + segment * 0.8;
              x = anchorX + Math.sin(phase) * r * 0.1 * segment;
              y = r * (0.25 + segment * 0.2);
              ctx.lineTo(x, y);
            }
          }
        } else if (shape === 'diamond' || shape === 'blob' || shape === 'ufo') {
          ctx.lineWidth = Math.max(1, r * 0.09);
          const tails = shape === 'blob' ? 4 : 3;
          for (let i = 0; i < tails; i++) {
            const anchorY = (i - (tails - 1) / 2) * r * 0.22;
            ctx.moveTo(-r * 0.35, anchorY);
            for (let segment = 1; segment <= 4; segment++) {
              const x = -r * (0.35 + segment * 0.22);
              const y = anchorY + Math.sin(now * 4 + e.spin + i + segment * 0.9) * r * 0.11 * segment;
              ctx.lineTo(x, y);
            }
          }
        } else if (shape === 'hex') {
          for (let i = 0; i < 3; i++) {
            const a = now * 0.45 + e.spin + i * TAU / 3;
            ctx.moveTo(Math.cos(a) * r * 0.85, Math.sin(a) * r * 0.85);
            ctx.lineTo(Math.cos(a) * r * 1.15, Math.sin(a) * r * 1.15);
          }
        } else {
          const spread = r * (0.5 + pulse * 0.08 + windup * 0.15);
          ctx.moveTo(-r * 0.3, -spread); ctx.lineTo(r * 0.2, -spread);
          ctx.moveTo(-r * 0.3, spread); ctx.lineTo(r * 0.2, spread);
        }
        ctx.stroke();
      }
      if (!e.boss && windup > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.4 + windup * 0.6;
        ctx.fillStyle = '#fff6d6';
        ctx.beginPath(); ctx.arc(0, 0, r * (0.12 + windup * 0.08), 0, TAU); ctx.fill();
        ctx.strokeStyle = withAlpha(COLORS.danger, windup);
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 0, r * (1.45 - windup * 0.18), 0, TAU); ctx.stroke();
        ctx.restore();
      }
      if (!e.boss && (shape === 'tri' || shape === 'arrow')) {
        const flap = Math.sin(now * 10 + e.spin) * r * 0.12;
        ctx.strokeStyle = withAlpha(pal.highlight, 0.75);
        ctx.lineWidth = Math.max(1, r * 0.07);
        ctx.beginPath();
        ctx.moveTo(-r * 0.15, -r * 0.15); ctx.lineTo(-r * 0.8, -r * (0.55 + flap / r));
        ctx.moveTo(-r * 0.15, r * 0.15); ctx.lineTo(-r * 0.8, r * (0.55 + flap / r));
        ctx.stroke();
      }
      // Live animated energy core makes the boss fight feel epic. Only a couple of
      // bosses are ever on screen, so this per-frame glow is negligible.
      if (e.boss) {
        // Per-enemy spin also provides a stable animation phase.
        drawBossCore(ctx, r, { time: now + e.spin, color: e.color, ring: pal.highlight, tier });
        if (e._phase > 0) {
          ctx.strokeStyle = e._phase > 1 ? COLORS.danger : COLORS.gold;
          ctx.lineWidth = 2 + e._phase;
          ctx.beginPath(); ctx.arc(0, 0, r * 1.18, now, now + Math.PI * 1.4); ctx.stroke();
        }
      }
      ctx.restore();

      // Defer the elite marker ring to drawEliteRings() so it lands on top of the
      // enemy-bullet layer and always reads as an at-a-glance threat cue.
      if (e.elite) elites.push(e);

      if (e.boss) this.drawBossBar(ctx, e);
      else if (e.maxHp > 60 && e.hp < e.maxHp) this.drawHpBar(ctx, e);
      // Telegraph cue for a charging boss special, drawn over the body so the
      // player can read the incoming attack and pre-position a dodge.
      if (e.tele && e.tele.t > 0) this.drawTelegraph(ctx, e);
    }
  }

  // Draw the warning for a boss's charging special: a pulsing ring that tightens
  // onto the boss as the attack charges, a radial "charge meter" arc, and — for
  // aimed specials — a lance pointing at the player so the threat direction is
  // unmistakable. Purely cosmetic; the fire itself happens in enemies.bossThink.
  drawTelegraph(ctx, e) {
    const tl = e.tele;
    const k = telegraphProgress(tl);
    const col = tl.color || COLORS.danger;
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // Pulsing warning ring that closes in on the boss.
    const rr = e.radius * (1.15 + (1 - k) * 1.7);
    ctx.strokeStyle = withAlpha(col, 0.45 + 0.4 * (0.5 + 0.5 * Math.sin(now / 60)));
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(e.x, e.y, rr, 0, TAU); ctx.stroke();
    // Charge meter: an arc that fills clockwise as the windup completes.
    ctx.strokeStyle = withAlpha(col, 0.95);
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(e.x, e.y, e.radius + 10, -Math.PI / 2, -Math.PI / 2 + k * TAU); ctx.stroke();
    // Directional lance toward the player for aimed specials.
    if (tl.aim) {
      const a = angleTo(e.x, e.y, this.world.player.x, this.world.player.y);
      const len = 170 + k * 170;
      ctx.strokeStyle = withAlpha(col, 0.3 + 0.45 * k);
      ctx.lineWidth = 3 + k * 4;
      ctx.beginPath();
      ctx.moveTo(e.x, e.y);
      ctx.lineTo(e.x + Math.cos(a) * len, e.y + Math.sin(a) * len);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Elite markers: a crisp, non-rotating gold glow ring just outside each elite's
  // body. Drawn after the enemy bullets (so the cue is never buried under fire)
  // from a cached glow sprite (keyed by integer radius) — a single blit each,
  // never a per-frame shadowBlur. Fed by the reused this._eliteFrame buffer.
  drawEliteRings(ctx) {
    for (const e of this._eliteFrame) {
      // Defensive only: the buffer holds elites that were alive during the cull
      // and rendering never kills anything, so this never fires today — but it
      // keeps a ring from ever floating over a corpse if the draw order changes.
      if (!e.alive) continue;
      const rr = e.radius + 5;
      const ring = this.sprite('elite|' + rr, rr, 10, (g) => {
        g.shadowColor = ELITE.ring; g.shadowBlur = 10;
        g.strokeStyle = ELITE.ring; g.lineWidth = 2.5;
        g.beginPath(); g.arc(0, 0, rr, 0, TAU); g.stroke();
      });
      if (ring) {
        this.blit(ctx, ring, e.x, e.y);
      } else {
        ctx.save();
        ctx.strokeStyle = ELITE.ring; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(e.x, e.y, rr, 0, TAU); ctx.stroke();
        ctx.restore();
      }
      ctx.save();
      ctx.strokeStyle = withAlpha(ELITE.ring, 0.55);
      ctx.lineWidth = 2;
      const a = performance.now() / 900 + e.spin;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath(); ctx.arc(e.x, e.y, rr + 4, a + i * TAU / 3, a + i * TAU / 3 + 0.7); ctx.stroke();
      }
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 2; i++) {
        const sparkAngle = a * (i + 1) + i * Math.PI;
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 120 + i * 2);
        const sx = e.x + Math.cos(sparkAngle) * (rr + 5);
        const sy = e.y + Math.sin(sparkAngle) * (rr + 5);
        ctx.globalAlpha = pulse;
        ctx.fillStyle = '#fff2b0';
        ctx.beginPath(); ctx.arc(sx, sy, 1.5 + pulse, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }
  }

  // Thin wrapper kept for compatibility: the authoritative silhouette geometry
  // now lives in enemyArt.enemyPath (shared by the fill and the dark outline).
  drawShape(ctx, shape, r) {
    enemyPath(ctx, shape, r);
    ctx.fill();
  }

  drawHpBar(ctx, e) {
    const w = e.radius * 2;
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(e.x - w / 2, e.y - e.radius - 9, w, 4);
    ctx.fillStyle = COLORS.danger;
    ctx.fillRect(e.x - w / 2, e.y - e.radius - 9, w * clamp(e.hp / e.maxHp, 0, 1), 4);
  }

  drawBossBar(ctx, e) {
    const frac = clamp(e.hp / e.maxHp, 0, 1);
    const w = e.radius * 2.6;
    const h = 7;
    const x = e.x - w / 2;
    const y = e.y - e.radius - 20;
    // Housing with a danger-tinted border so the boss bar reads as a heavy,
    // segmented health gauge rather than a thin enemy strip.
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
    // Glowing fill.
    ctx.save();
    ctx.fillStyle = COLORS.danger;
    ctx.fillRect(x, y, w * frac, h);
    ctx.restore();
    // Hot leading edge.
    ctx.fillStyle = '#ffd0dc';
    ctx.fillRect(x + Math.max(0, w * frac - 2), y, 2, h);
    // Segment ticks (quarters) for an at-a-glance "phase" read.
    ctx.fillStyle = 'rgba(6,10,22,0.85)';
    for (let i = 1; i < 4; i++) ctx.fillRect(x + (w * i) / 4 - 1, y, 1.5, h);
    // Bright border.
    ctx.strokeStyle = withAlpha(COLORS.danger, 0.9);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x - 2, y - 2, w + 4, h + 4);
  }

  drawBullets(ctx) {
    const bnd = this.world.camera.viewBounds(60);
    ctx.save();
    ctx.globalAlpha = this.world.store?.getSettings().projectileOpacity === 'subtle' ? 0.5 : 0.85;
    ctx.globalCompositeOperation = 'lighter';
    for (const b of this.world.bullets) {
      if (b.x < bnd.minX || b.x > bnd.maxX || b.y < bnd.minY || b.y > bnd.maxY) continue;
      const color = b.tint || (b.crit ? COLORS.gold : COLORS.player);
      const glow = b.glow || (b.crit ? COLORS.gold : COLORS.playerGlow);
      // A bullet's radius/crit/tint never change, so resolve its glow sprite once
      // and cache it on the bullet — avoids rebuilding the key string every frame.
      let spr = this._bulletSprites.get(b);
      if (spr === undefined) {
        spr = this.sprite('b|' + b.r + '|' + (b.crit ? 1 : 0) + '|' + color + '|' + glow, b.r * 2.2, 12, (g) => {
          g.fillStyle = color; g.shadowColor = glow; g.shadowBlur = 12;
          g.beginPath(); g.ellipse(0, 0, b.r * 2.2, b.r, 0, 0, TAU); g.fill();
          g.shadowBlur = 0;
          g.fillStyle = '#ffffff';
          g.beginPath(); g.ellipse(0, 0, b.r * 1.35, b.r * 0.45, 0, 0, TAU); g.fill();
        });
        this._bulletSprites.set(b, spr);
      }
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(Math.atan2(b.vy, b.vx));
      if (spr) {
        this.blit(ctx, spr, 0, 0);
      } else {
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.ellipse(0, 0, b.r * 2.2, b.r, 0, 0, TAU); ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.ellipse(0, 0, b.r * 1.35, b.r * 0.45, 0, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
  }

  drawEnemyBullets(ctx) {
    const bnd = this.world.camera.viewBounds(50);
    // Enemy fire reads as a solid, high-contrast *danger pellet*: a dark rim, a
    // saturated body in the firer's colour, and a white-hot core, with only a
    // tight glow. Drawn source-over (not additive) and on top of the enemies, so
    // incoming shots never blend into the enemy bloom the way the old additive
    // same-colour dots did — the core/rim make them unmistakably projectiles.
    for (const b of this.world.enemyBullets) {
      if (b.x < bnd.minX || b.x > bnd.maxX || b.y < bnd.minY || b.y > bnd.maxY) continue;
      let spr = this._bulletSprites.get(b);
      if (spr === undefined) {
        const r = b.r;
        const blur = Math.max(5, r * 0.7);
        spr = this.sprite('eb2|' + r + '|' + b.color, r + 2.5, blur, (g) => {
          g.shadowColor = b.color; g.shadowBlur = blur;
          g.fillStyle = 'rgba(8,2,12,0.92)';
          g.beginPath(); g.arc(0, 0, r + 1.5, 0, TAU); g.fill();
          g.shadowBlur = 0;
          g.fillStyle = '#e5297d';
          g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill();
          g.fillStyle = '#ffffff';
          g.beginPath(); g.arc(0, 0, Math.max(1.6, r * 0.42), 0, TAU); g.fill();
        });
        this._bulletSprites.set(b, spr);
      }
      if (spr) {
        this.blit(ctx, spr, b.x, b.y);
      } else {
        ctx.fillStyle = 'rgba(8,2,12,0.92)';
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r + 1.5, 0, TAU); ctx.fill();
        ctx.fillStyle = '#e5297d';
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU); ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(b.x, b.y, Math.max(1.6, b.r * 0.42), 0, TAU); ctx.fill();
      }
    }
  }

  drawOrbs(ctx) {
    const bnd = this.world.camera.viewBounds(40);
    const spr = this.sprite('orb', 4, 8, (g) => {
      g.fillStyle = COLORS.xp; g.shadowColor = COLORS.xp; g.shadowBlur = 8;
      g.beginPath(); g.arc(0, 0, 4, 0, TAU); g.fill();
    });
    ctx.globalCompositeOperation = 'lighter';
    if (spr) {
      const full = spr.width;
      for (const o of this.world.orbs) {
        if (o.x < bnd.minX || o.x > bnd.maxX || o.y < bnd.minY || o.y > bnd.maxY) continue;
        const sc = (3 + Math.sin(o.t * 8) * 0.6) / 4; // pulse, relative to the 4px baked core
        const d = full * sc;
        ctx.drawImage(spr.canvas, o.x - spr.off * sc, o.y - spr.off * sc, d, d);
      }
    } else {
      ctx.fillStyle = COLORS.xp;
      for (const o of this.world.orbs) {
        if (o.x < bnd.minX || o.x > bnd.maxX || o.y < bnd.minY || o.y > bnd.maxY) continue;
        const s = 3 + Math.sin(o.t * 8) * 0.6;
        ctx.beginPath(); ctx.arc(o.x, o.y, s, 0, TAU); ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  drawPickups(ctx) {
    const bnd = this.world.camera.viewBounds(40);
    for (const it of this.world.pickups) {
      if (it.x < bnd.minX || it.x > bnd.maxX || it.y < bnd.minY || it.y > bnd.maxY) continue;
      const y = it.y + Math.sin(it.bob) * 3;
      const color = it.type === 'heal' ? COLORS.heal : it.type === 'magnet' ? COLORS.gold : COLORS.danger;
      ctx.save();
      ctx.translate(it.x, y);
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(0, 0, it.r, 0, TAU); ctx.fill();
      ctx.fillStyle = '#05060f';
      ctx.font = 'bold 12px system-ui';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(it.type === 'heal' ? '+' : it.type === 'magnet' ? 'M' : '☢', 0, 1);
      ctx.restore();
    }
  }

  drawSingularities(ctx, layer) {
    for (const sg of this.world.singularities) {
      if (layer === 'under') {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const grd = ctx.createRadialGradient(sg.x, sg.y, sg.r, sg.x, sg.y, sg.pullRadius);
        grd.addColorStop(0, 'rgba(176,107,255,0.35)');
        grd.addColorStop(1, 'rgba(176,107,255,0)');
        ctx.fillStyle = grd;
        ctx.beginPath(); ctx.arc(sg.x, sg.y, sg.pullRadius, 0, TAU); ctx.fill();
        ctx.restore();
      } else {
        ctx.save();
        ctx.translate(sg.x, sg.y);
        // accretion ring
        ctx.rotate(sg.spin);
        ctx.strokeStyle = 'rgba(176,107,255,0.9)';
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.ellipse(0, 0, sg.r * 2.4, sg.r * 1.1, 0, 0, TAU); ctx.stroke();
        ctx.strokeStyle = 'rgba(103,201,255,0.55)'; ctx.lineWidth = Math.max(2, sg.r * 0.12);
        ctx.beginPath(); ctx.ellipse(0, 0, sg.r * 1.8, sg.r * 0.7, 0.35, 0, TAU); ctx.stroke();
        ctx.strokeStyle = 'rgba(190,155,255,0.62)'; ctx.lineWidth = Math.max(1, sg.r * 0.06);
        for (let i = 0; i < 4; i++) {
          const a = sg.spin + i * Math.PI / 2;
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * sg.r * 2.8, Math.sin(a) * sg.r * 1.7);
          ctx.quadraticCurveTo(
            Math.cos(a + 0.6) * sg.r * 1.8, Math.sin(a + 0.6) * sg.r * 1.25,
            Math.cos(a + 1.1) * sg.r * 1.05, Math.sin(a + 1.1) * sg.r * 0.7,
          );
          ctx.stroke();
        }
        // core
        ctx.fillStyle = '#05010f';
        ctx.beginPath(); ctx.arc(0, 0, sg.r, 0, TAU); ctx.fill();
        ctx.strokeStyle = '#d9b3ff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(0, 0, sg.r, 0, TAU); ctx.stroke();
        ctx.restore();
      }
    }
  }

  drawShockwaves(ctx) {
    ctx.save();
    for (const wave of this.world.shockwaves || []) {
      const progress = 1 - wave.life / wave.maxLife;
      ctx.globalAlpha = (1 - progress) * 0.7;
      ctx.globalCompositeOperation = 'lighter';
      for (const [offset, color, width] of [
        [-5, '#67c9ff', 2], [0, wave.color, 3 + 3 * (1 - progress)], [5, '#ffd8ff', 1.5],
      ]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath(); ctx.arc(wave.x, wave.y, Math.max(0, wave.radius * progress + offset), 0, TAU); ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawTexts(ctx) {
    const bnd = this.world.camera.viewBounds(60);
    // Collect visible popups into a reused scratch buffer and sort by size so
    // the expensive `ctx.font` (re)parse happens once per distinct size instead
    // of once per popup — a big win when a boss fight stacks hundreds of numbers.
    const vis = this._textScratch || (this._textScratch = []);
    vis.length = 0;
    for (const t of this.world.texts) {
      if (t.x < bnd.minX || t.x > bnd.maxX || t.y < bnd.minY || t.y > bnd.maxY) continue;
      vis.push(t);
    }
    if (vis.length === 0) return;
    vis.sort((a, b) => a.size - b.size);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fonts = this._fontCache || (this._fontCache = new Map());
    let curSize = -1;
    for (const t of vis) {
      if (t.size !== curSize) {
        curSize = t.size;
        let f = fonts.get(curSize);
        if (f === undefined) { f = `bold ${curSize}px system-ui, sans-serif`; fonts.set(curSize, f); }
        ctx.font = f;
      }
      const a = clamp(t.life / t.maxLife, 0, 1);
      ctx.globalAlpha = a;
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1;
  }

  drawVignette(ctx) {
    const w = this.world.viewW, h = this.world.viewH;
    const reduced = this.world.store?.getSettings().reducedFlash;
    if (this.world.flash > 0 && !reduced) {
      ctx.fillStyle = `rgba(255,255,255,${this.world.flash * 0.5})`;
      ctx.fillRect(0, 0, w, h);
    }
    // low-health red pulse
    const hpFrac = this.world.player.hp / this.world.player.stats.maxHp;
    if (hpFrac < 0.35) {
      const pulse = (reduced ? 0.5 : Math.sin(performance.now() / 180) * 0.5 + 0.5) * (0.35 - hpFrac) * 2;
      const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.7);
      g.addColorStop(0, 'rgba(255,0,60,0)');
      g.addColorStop(1, `rgba(255,0,60,${0.45 * pulse})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
    // bullet-time tint
    if (this.world.bulletTime > 0 && this.world.state === 'playing') {
      ctx.fillStyle = 'rgba(8,12,42,0.24)';
      ctx.fillRect(0, 0, w, h);
    }
    if (this.world.player.dashing || this.world.player.overdriveTime > 0) {
      const pulse = reduced ? 0.06 : 0.045 + 0.025 * (0.5 + 0.5 * Math.sin(performance.now() / 400));
      ctx.strokeStyle = this.world.player.dashing ? 'rgba(120,100,255,0.14)' : `rgba(255,190,70,${pulse})`;
      ctx.lineWidth = 8;
      ctx.strokeRect(4, 4, w - 8, h - 8);
    }
  }

}
