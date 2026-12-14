// background.js — parallax starfield and drifting nebula, rendered in screen space.

import { rand, randRange, TAU } from '../engine/utils.js';
import { glowSprite } from '../engine/sprites.js';
import { COLORS } from './config.js';

export class Background {
  constructor() {
    this.layers = [];
    const counts = [90, 60, 36];
    const depths = [0.15, 0.35, 0.6];
    const sizes = [0.7, 1.2, 1.9];
    for (let l = 0; l < counts.length; l++) {
      const stars = [];
      for (let i = 0; i < counts[l]; i++) {
        stars.push({ x: rand() * 2000, y: rand() * 2000, s: sizes[l] * (0.6 + rand()), tw: rand() * TAU });
      }
      this.layers.push({ stars, depth: depths[l] });
    }
    this.nebulae = [];
    const cols = ['rgba(80,60,180,0.20)', 'rgba(180,60,140,0.16)', 'rgba(40,120,180,0.16)'];
    for (let i = 0; i < 3; i++) {
      this.nebulae.push({ x: rand() * 1600, y: rand() * 1200, r: randRange(320, 560), color: cols[i], depth: 0.08 + i * 0.03 });
    }
    // Theme palette (set per enemy theme by World.applyTheme). Defaults to the
    // base gradient so the attract screen and tests look unchanged until a theme
    // is applied. A tiny eased blend lets the backdrop drift between themes
    // rather than snapping, so the "slightly shifting" background reads smoothly.
    this.bg0 = COLORS.bg0;
    this.bg1 = COLORS.bg1;
    this.t = 0;
    this.drift = 0;
    this.warp = false;
    this.warpX = 1; this.warpY = 0;
  }

  update(dt, dashing = false, overdrive = false, dx = 1, dy = 0) {
    this.t += dt;
    this.drift += dt * (overdrive ? 20 : 2);
    this.warp = dashing || overdrive;
    this.warpX = dx; this.warpY = dy;
  }

  // Swap the arena palette for the current theme: { bg0, bg1, nebula:[c0,c1,c2] }.
  // Nebula colours are reassigned in place so the cached gradient sprites simply
  // re-key by colour; positions/sizes are preserved for continuity.
  setTheme(theme) {
    if (!theme) return;
    if (theme.bg0) this.bg0 = theme.bg0;
    if (theme.bg1) this.bg1 = theme.bg1;
    const neb = theme.nebula;
    if (Array.isArray(neb)) {
      for (let i = 0; i < this.nebulae.length; i++) {
        if (neb[i]) this.nebulae[i].color = neb[i];
      }
    }
  }

  render(ctx, cam, w, h) {
    // base vertical gradient
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, this.bg1);
    g.addColorStop(1, this.bg0);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // nebula blobs (pre-baked to sprites so we avoid rebuilding radial
    // gradients — 9 tiles x 3 nebulae — on every single frame)
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.55;
    for (const n of this.nebulae) {
      const spr = glowSprite('neb|' + n.r.toFixed(0) + '|' + n.color, n.r, 0, (gc) => {
        const grd = gc.createRadialGradient(0, 0, 0, 0, 0, n.r);
        grd.addColorStop(0, n.color);
        grd.addColorStop(1, 'rgba(0,0,0,0)');
        gc.fillStyle = grd;
        gc.beginPath(); gc.arc(0, 0, n.r, 0, TAU); gc.fill();
      });
      const ox = -(cam.x * n.depth) % (w + n.r * 2);
      const oy = -(cam.y * n.depth) % (h + n.r * 2);
      for (let gx = -1; gx <= 1; gx++) {
        for (let gy = -1; gy <= 1; gy++) {
          const cx = ((n.x + ox) % (w + n.r * 2)) + gx * (w + n.r * 2);
          const cy = ((n.y + oy) % (h + n.r * 2)) + gy * (h + n.r * 2);
          if (spr) {
            ctx.drawImage(spr.canvas, cx - spr.off, cy - spr.off);
          } else {
            const grd = ctx.createRadialGradient(cx, cy, 0, cx, cy, n.r);
            grd.addColorStop(0, n.color);
            grd.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grd;
            ctx.fillRect(cx - n.r, cy - n.r, n.r * 2, n.r * 2);
          }
        }
      }
    }

    // Distant silhouettes sit behind stars and move much more slowly than the ship.
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    const planetX = w * 0.76 - (cam.x * 0.025 % (w * 0.4));
    const planetY = h * 0.27 - (cam.y * 0.025 % (h * 0.4));
    const pr = Math.min(w, h) * 0.12;
    ctx.fillStyle = 'rgba(25,33,60,0.28)';
    ctx.beginPath(); ctx.arc(planetX, planetY, pr, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(90,105,145,0.12)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(planetX, planetY, pr * 1.65, pr * 0.32, -0.3, 0, TAU); ctx.stroke();
    const sx = w * 0.14 - (cam.x * 0.05 % (w * 0.3));
    const sy = h * 0.7 - (cam.y * 0.05 % (h * 0.3));
    ctx.strokeStyle = 'rgba(105,120,155,0.10)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(sx - 34, sy); ctx.lineTo(sx + 34, sy);
    ctx.moveTo(sx, sy - 22); ctx.lineTo(sx, sy + 22);
    ctx.strokeRect(sx - 12, sy - 7, 24, 14); ctx.stroke();

    // parallax stars (wrapped across the viewport)
    for (const layer of this.layers) {
      const ox = -(cam.x * layer.depth) - this.drift * layer.depth * this.warpX;
      const oy = -(cam.y * layer.depth) - this.drift * layer.depth * this.warpY;
      for (const st of layer.stars) {
        let sx = (st.x + ox) % w; if (sx < 0) sx += w;
        let sy = (st.y + oy) % h; if (sy < 0) sy += h;
        const tw = 0.5 + Math.sin(this.t * 2 + st.tw) * 0.5;
        ctx.globalAlpha = 0.35 + tw * 0.5;
        ctx.fillStyle = '#cfe4ff';
        if (this.warp && layer.depth > 0.3) {
          ctx.strokeStyle = '#9eb6e2';
          ctx.lineWidth = st.s;
          ctx.beginPath(); ctx.moveTo(sx, sy);
          ctx.lineTo(sx - this.warpX * layer.depth * 18, sy - this.warpY * layer.depth * 18); ctx.stroke();
        } else ctx.fillRect(sx, sy, st.s, st.s);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
}
