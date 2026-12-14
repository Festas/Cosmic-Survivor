// shipArt.js — the player's 3D-shaded starfighter (and its orbiting drones).
//
// Like enemyArt, this is pure 2D-canvas path work with no DOM lookups, so it runs
// against the real context, the offscreen sprite context (world.drawPlayer bakes
// the hull into a cached glow sprite), or a mock context in tests. The hull is
// baked once per ship colour / radius / hit-flash state and blitted every frame,
// so the layered gradients below are free per frame — the same trick the swarm
// uses. Every gradient call is feature-guarded with a flat-fill fallback so a
// minimal mock ctx without gradient factories still renders without throwing.
//
// The ship points toward +x (nose at +x, engines at -x) and is lit by the SAME
// upper-left key light as the mobs, for a unified volumetric look across the game.

import { TAU } from '../engine/utils.js';
import { shade, withAlpha } from './enemyArt.js';

// Swept-wing hull silhouette, as a top-half outline (nose → flat tail, y <= 0)
// in units of the radius r. The bottom half is the mirror, so the craft is always
// symmetric. Shared by the base fill, the clip for volumetric shading, and the
// crisp dark outline so every pass lines up exactly.
const HULL_TOP = [
  [1.5, 0.0],    // nose tip
  [0.45, -0.17], // forward fuselage shoulder
  [0.1, -0.2],   // wing leading-edge root
  [-0.5, -0.98], // wingtip (leading)
  [-0.72, -0.9], // wingtip (trailing)
  [-0.12, -0.3], // wing trailing-edge root
  [-0.9, -0.32], // rear hull shoulder
  [-0.9, 0.0],   // tail centre (flat vertical rear edge)
];

// Top-half outlines in nose-to-tail order; all share the same layered renderer.
export const SHIP_BLUEPRINTS = Object.freeze({
  vanguard: HULL_TOP,
  striker: [[1.65,0],[.4,-.12],[-.25,-.36],[-.75,-1.05],[-.9,-.85],[-.4,-.24],[-1,-.18],[-1,0]],
  juggernaut: [[1.1,0],[.85,-.42],[.25,-.58],[-.35,-.92],[-1,-.92],[-1.12,-.55],[-1.15,-.38],[-1.15,0]],
  tempest: [[1.6,0],[.5,-.14],[.2,-.25],[-.12,-1.2],[-.37,-1.1],[-.3,-.25],[-1.1,-.24],[-1.1,0]],
  pyre: [[1.45,0],[.65,-.27],[.05,-.28],[-.45,-1],[-.85,-.72],[-.35,-.45],[-1.1,-.34],[-1.1,0]],
  oracle: [[1.45,0],[.25,-.3],[.05,-.52],[-.5,-1.1],[-.38,-.55],[-.62,-.3],[-1,-.43],[-1,0]],
  frostbite: [[1.4,0],[.75,-.38],[.1,-.28],[-.35,-1.02],[-.75,-.9],[-.65,-.42],[-1.15,-.3],[-1.15,0]],
  basilisk: [[1.55,0],[.45,-.22],[.1,-.42],[-.6,-.83],[-.98,-.95],[-.68,-.32],[-1.2,-.22],[-1.2,0]],
  demolisher: [[1.18,0],[.9,-.4],[.3,-.46],[-.2,-.8],[-1.1,-.8],[-.9,-.48],[-1.2,-.38],[-1.2,0]],
  spectre: [[1.7,0],[.55,-.15],[.2,-.32],[-.55,-1.15],[-.45,-.58],[-.55,-.25],[-1.15,-.16],[-1.15,0]],
  nova: [[1.5,0],[.55,-.24],[.12,-.32],[-.15,-1.05],[-.5,-.96],[-.38,-.36],[-1.05,-.4],[-1.05,0]],
});

export function resolveShipPalette(color, skin) {
  const hull = skin === 'solarflare-skin' ? '#ff9a3c' : (color || '#51e9ff');
  return { hull, accent: shade(hull, -0.5), highlight: shade(hull, 0.55), halo: skin === 'solarflare-skin' ? '#ffb448' : hull };
}

function shipHullPath(ctx, r, id) {
  const points = SHIP_BLUEPRINTS[id] || HULL_TOP;
  const n = points.length;
  ctx.beginPath();
  ctx.moveTo(points[0][0] * r, points[0][1] * r);
  for (let i = 1; i < n; i++) ctx.lineTo(points[i][0] * r, points[i][1] * r);
  // Mirror the interior points back along the bottom (skip the shared nose/tail).
  for (let i = n - 2; i >= 1; i--) ctx.lineTo(points[i][0] * r, -points[i][1] * r);
  ctx.closePath();
}

// A soft bright dot with a tight glow — cockpit lights and engine ports. Mirrors
// enemyArt's `lamp`; the shadowBlur is baked into the sprite so it costs nothing
// per frame.
function lamp(ctx, x, y, rad, color, glow = color) {
  ctx.shadowColor = glow; ctx.shadowBlur = rad * 2.2;
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y, rad, 0, TAU); ctx.fill();
  ctx.shadowBlur = 0;
}

// Volumetric form shading, clipped to the hull: an upper-left directional form
// light, a tight specular hotspot, and a lower-right core-shadow / ambient
// occlusion. Same recipe (and the same upper-left key light) as the enemy hulls.
// All three gradient fills are feature-guarded, degrading to a no-op without them.
function shadeHull(ctx, r, fill, id) {
  ctx.save();
  shipHullPath(ctx, r, id);
  ctx.clip();
  const box = r * 1.75, d = box * 2;

  if (typeof ctx.createLinearGradient === 'function') {
    const lg = ctx.createLinearGradient(-box, -box, box, box);
    lg.addColorStop(0, withAlpha(shade(fill, 0.5), 0.8));
    lg.addColorStop(0.5, withAlpha(shade(fill, 0.5), 0));
    lg.addColorStop(1, withAlpha(shade(fill, -0.5), 0.8));
    ctx.fillStyle = lg;
    ctx.fillRect(-box, -box, d, d);
  }

  if (typeof ctx.createRadialGradient === 'function') {
    const hx = -r * 0.3, hy = -r * 0.5, hr = r * 1.15;
    const sg = ctx.createRadialGradient(hx, hy, 0, hx, hy, hr);
    sg.addColorStop(0, withAlpha('#ffffff', 0.5));
    sg.addColorStop(1, withAlpha('#ffffff', 0));
    ctx.fillStyle = sg;
    ctx.fillRect(-box, -box, d, d);
  }

  if (typeof ctx.createRadialGradient === 'function') {
    const sx = r * 0.15, sy = r * 0.55, sr = r * 1.6;
    const ag = ctx.createRadialGradient(sx, sy, r * 0.1, sx, sy, sr);
    ag.addColorStop(0, withAlpha('#000000', 0.3));
    ag.addColorStop(1, withAlpha('#000000', 0));
    ctx.fillStyle = ag;
    ctx.fillRect(-box, -box, d, d);
  }

  ctx.restore();
}

// Bright rim light on the lit (upper-left) edge. The wide stroke is clipped to the
// hull so only its inner half shows, and faded across the body so the shadowed
// lower-right keeps its crisp edge. Flat-stroke fallback without gradients.
function rimHull(ctx, r, fill, id) {
  const rim = shade(fill, 0.6);
  ctx.save();
  shipHullPath(ctx, r, id);
  ctx.clip();
  shipHullPath(ctx, r, id);
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(2, r * 0.3);
  if (typeof ctx.createLinearGradient === 'function') {
    const lg = ctx.createLinearGradient(-r, -r, r, r);
    lg.addColorStop(0, withAlpha(rim, 0.6));
    lg.addColorStop(0.5, withAlpha(rim, 0));
    lg.addColorStop(1, withAlpha(rim, 0));
    ctx.strokeStyle = lg;
  } else {
    ctx.strokeStyle = withAlpha(rim, 0.4);
  }
  ctx.stroke();
  ctx.restore();
}

// Trapezoidal engine nacelle (flares wider toward the rear) as a filled path.
function podPath(ctx, xBack, xFront, y, hBack, hFront) {
  ctx.beginPath();
  ctx.moveTo(xFront, y - hFront * 0.5);
  ctx.lineTo(xBack, y - hBack * 0.5);
  ctx.lineTo(xBack, y + hBack * 0.5);
  ctx.lineTo(xFront, y + hFront * 0.5);
  ctx.closePath();
}

// Twin engine nacelles flanking the tail. Drawn behind the hull (their front ends
// tuck under it) so the rear pods read as separate 3D engine housings. The glowing
// exhaust ports are drawn separately, last, so they stay crisp on top.
function drawNacelles(ctx, r, accent, highlight, flash) {
  const pod = flash ? '#ffffff' : accent;
  for (const s of [-1, 1]) {
    const y = s * r * 0.26;
    const xBack = -1.25 * r, xFront = -0.6 * r, hBack = r * 0.34, hFront = r * 0.22;
    podPath(ctx, xBack, xFront, y, hBack, hFront);
    ctx.fillStyle = pod;
    ctx.fill();
    // Lit upper bevel then the crisp dark outline for depth + readability.
    podPath(ctx, xBack, xFront, y, hBack, hFront);
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, r * 0.05);
    ctx.strokeStyle = withAlpha(highlight, 0.45);
    ctx.stroke();
    podPath(ctx, xBack, xFront, y, hBack, hFront);
    ctx.lineWidth = Math.max(1, r * 0.07);
    ctx.strokeStyle = 'rgba(4,7,18,0.85)';
    ctx.stroke();
  }
}

// Glowing exhaust ports at the back of each nacelle — drawn last so the bloom is
// crisp over the hull.
function drawEnginePorts(ctx, r) {
  for (const s of [-1, 1]) {
    const y = s * r * 0.26;
    lamp(ctx, -1.18 * r, y, Math.max(1, r * 0.11), '#9af0ff', '#38b7ff');
  }
}

// Glowing cockpit canopy toward the nose, lit from the upper-left.
function drawCanopy(ctx, r) {
  const cx = 0.42 * r, cy = 0, rx = 0.4 * r, ry = 0.17 * r;
  ctx.save();
  ctx.shadowColor = '#bdfcff'; ctx.shadowBlur = r * 0.5;
  if (typeof ctx.createRadialGradient === 'function') {
    const g = ctx.createRadialGradient(cx - rx * 0.35, cy - ry * 0.4, 0, cx, cy, rx);
    g.addColorStop(0, '#f2ffff');
    g.addColorStop(0.5, withAlpha('#7fe9ff', 0.95));
    g.addColorStop(1, withAlpha('#2aa7d8', 0.9));
    ctx.fillStyle = g;
  } else {
    ctx.fillStyle = '#bdfcff';
  }
  ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU); ctx.fill();
  ctx.shadowBlur = 0;
  // Crisp dark rim around the glass for readability against the bloom.
  ctx.lineWidth = Math.max(1, r * 0.05);
  ctx.strokeStyle = 'rgba(4,7,18,0.8)';
  ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU); ctx.stroke();
  // Tiny bright specular on the upper-left of the glass.
  ctx.fillStyle = withAlpha('#ffffff', 0.95);
  ctx.beginPath(); ctx.arc(cx - rx * 0.35, cy - ry * 0.4, Math.max(0.8, r * 0.06), 0, TAU); ctx.fill();
  ctx.restore();
}

// Independently bakeable base hull. Callers can supply a hull palette without
// changing the skin, cockpit, or hardpoint artwork.
export function drawShipHull(ctx, r, opts) {
  const o = opts || {};
  const hull = o.hull || '#51e9ff';
  const accent = o.accent || shade(hull, -0.45);
  const highlight = o.highlight || shade(hull, 0.5);
  const flash = !!o.flash;
  const body = flash ? '#ffffff' : hull;

  // Engine nacelles sit behind the hull.
  drawNacelles(ctx, r, accent, highlight, flash);

  // 1) Glowing base hull (bakes the outer bloom via shadowBlur).
  shipHullPath(ctx, r, o.id);
  ctx.shadowColor = flash ? '#ffffff' : hull; ctx.shadowBlur = r * 0.8;
  ctx.fillStyle = body;
  ctx.fill();
  ctx.shadowBlur = 0;

  // 2) Volumetric form shading (upper-left key light).
  shadeHull(ctx, r, body, o.id);

  // Rim light along the lit edge.
  rimHull(ctx, r, body, o.id);

  // Crisp dark outline over the whole silhouette.
  shipHullPath(ctx, r, o.id);
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1.4, r * 0.1);
  ctx.strokeStyle = 'rgba(4,7,18,0.92)';
  ctx.stroke();
}

// Skin/accent overlay is baked independently so cosmetics can replace it while
// reusing the hull, glass, and hardpoint layers.
export function drawShipSkin(ctx, r, opts) {
  const o = opts || {};
  const accent = o.flash ? '#ffffff' : (o.accent || '#1d6f8f');
  const highlight = o.flash ? '#ffffff' : (o.highlight || '#a8f6ff');

  // Panel grooves and the bright central spine.
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = withAlpha('#04070f', 0.5);
  ctx.lineWidth = Math.max(1, r * 0.05);
  ctx.beginPath();
  ctx.moveTo(r * 0.25, -r * 0.13); ctx.lineTo(-r * 0.55, -r * 0.13);
  ctx.moveTo(r * 0.25, r * 0.13); ctx.lineTo(-r * 0.55, r * 0.13);
  ctx.stroke();
  ctx.strokeStyle = withAlpha(highlight, 0.5);
  ctx.lineWidth = Math.max(1, r * 0.04);
  ctx.beginPath(); ctx.moveTo(r * 1.15, 0); ctx.lineTo(-r * 0.6, 0); ctx.stroke();

  // Wing spars follow each blueprint's silhouette, keeping the panel layer
  // distinctive even when every hull uses the same cosmetic material.
  const outline = SHIP_BLUEPRINTS[o.id] || HULL_TOP;
  ctx.strokeStyle = withAlpha(highlight, 0.65);
  ctx.lineWidth = Math.max(1, r * 0.045);
  ctx.beginPath();
  for (const side of [-1, 1]) {
    ctx.moveTo(r * 0.05, side * r * 0.18);
    ctx.lineTo(outline[3][0] * r * 0.8, -side * outline[3][1] * r * 0.8);
  }
  ctx.stroke();

  ctx.save();
  ctx.lineWidth = Math.max(1.5, r * 0.09);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = withAlpha(highlight, 0.85);
  ctx.fillStyle = withAlpha(accent, 0.82);
  if (o.id === 'juggernaut') {
    for (const side of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(r * 0.25, side * r * 0.1);
      ctx.lineTo(r * 1.28, side * r * 0.02); ctx.lineTo(r * 0.72, side * r * 0.3);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
  } else if (o.id === 'pyre') {
    ctx.beginPath(); ctx.moveTo(-r * 0.68, -r * 0.3); ctx.lineTo(-r * 1.05, -r * 0.52);
    ctx.lineTo(-r * 0.85, -r * 0.2); ctx.moveTo(-r * 0.68, r * 0.3);
    ctx.lineTo(-r * 1.05, r * 0.52); ctx.lineTo(-r * 0.85, r * 0.2); ctx.stroke();
  } else if (o.id === 'oracle') {
    ctx.setLineDash([r * 0.12, r * 0.08]);
    ctx.beginPath(); ctx.ellipse(-r * 0.15, 0, r * 1.04, r * 0.58, -0.18, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
  } else if (o.id === 'frostbite') {
    for (const side of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(-r * 0.12, side * r * 0.28);
      ctx.lineTo(-r * 0.44, side * r * 0.84); ctx.lineTo(-r * 0.55, side * r * 0.75);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
  } else if (o.id === 'basilisk') {
    for (const side of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(r * 0.85, side * r * 0.08);
      ctx.lineTo(r * 1.5, side * r * 0.34); ctx.lineTo(r * 1.1, side * r * 0.02);
      ctx.stroke();
    }
  } else if (o.id === 'spectre') {
    ctx.globalAlpha = 0.45;
    ctx.beginPath(); ctx.moveTo(r * 0.25, 0); ctx.lineTo(-r * 0.48, -r * 0.72);
    ctx.lineTo(-r * 0.32, 0); ctx.lineTo(-r * 0.48, r * 0.72); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(r * 0.25, 0); ctx.lineTo(-r * 0.48, -r * 0.72);
    ctx.moveTo(r * 0.25, 0); ctx.lineTo(-r * 0.48, r * 0.72); ctx.stroke();
  } else if (o.id === 'demolisher') {
    for (const side of [-1, 1]) {
      ctx.fillRect(-r * 0.86, side * r * 0.32, r * 0.58, side * r * 0.2);
      ctx.strokeRect(-r * 0.86, side * r * 0.32, r * 0.58, side * r * 0.2);
    }
  } else if (o.id === 'tempest') {
    for (const side of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(r * 0.42, side * r * 0.08);
      ctx.lineTo(r * 0.05, side * r * 0.26); ctx.lineTo(r * 0.26, side * r * 0.34);
      ctx.lineTo(-r * 0.08, side * r * 0.52); ctx.stroke();
    }
  }
  ctx.restore();

  if (o.skin === 'solarflare-skin') {
    ctx.save();
    ctx.globalAlpha = o.flash ? 0.75 : 0.9;
    ctx.fillStyle = '#ff5e20';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(r * 0.08, side * r * 0.24);
      ctx.lineTo(-r * 0.49, side * r * 0.77);
      ctx.lineTo(-r * 0.61, side * r * 0.73);
      ctx.lineTo(-r * 0.04, side * r * 0.2);
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = '#fff0bd';
    ctx.lineWidth = Math.max(1, r * 0.045);
    ctx.beginPath();
    ctx.moveTo(r * 0.26, 0); ctx.lineTo(-r * 0.52, 0);
    ctx.stroke();
    ctx.restore();
  } else {
    ctx.strokeStyle = withAlpha(accent, 0.65);
    ctx.lineWidth = Math.max(1, r * 0.035);
    ctx.beginPath();
    ctx.moveTo(-r * 0.12, -r * 0.3); ctx.lineTo(-r * 0.58, -r * 0.78);
    ctx.moveTo(-r * 0.12, r * 0.3); ctx.lineTo(-r * 0.58, r * 0.78);
    ctx.stroke();
  }
}

// Separate layers can be replaced independently by a future skin or loadout.
export function drawShipCockpit(ctx, r, opts = {}) {
  drawCanopy(ctx, r);
  if (opts.id === 'nova') {
    const coreR = r * 0.11;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = opts.flash ? '#ffffff' : '#fff3a6';
    ctx.beginPath(); ctx.arc(-r * 0.08, 0, coreR, 0, TAU); ctx.fill();
    ctx.strokeStyle = withAlpha('#fff3a6', 0.8);
    ctx.lineWidth = Math.max(1, r * 0.04);
    for (let i = 0; i < 4; i++) {
      ctx.beginPath(); ctx.moveTo(-r * 0.08 - coreR * 1.7, 0); ctx.lineTo(-r * 0.08 + coreR * 1.7, 0);
      ctx.stroke();
      ctx.rotate(Math.PI / 4);
    }
    ctx.restore();
  }
}

export function drawShipHardpoints(ctx, r) {
  drawEnginePorts(ctx, r);
  ctx.fillStyle = '#172535';
  for (const side of [-1, 1]) {
    ctx.fillRect(r * 0.35, side * r * 0.48 - r * 0.08, r * 0.45, r * 0.16);
  }
}

export function drawShipBody(ctx, r, opts) {
  drawShipHull(ctx, r, opts);
  drawShipSkin(ctx, r, opts);
  drawShipCockpit(ctx, r, opts);
  drawShipHardpoints(ctx, r);
}

// A small 3D-shaded orb for the orbiting drones: a domed body lit from the
// upper-left with a core-shadow, a glowing base and a crisp dark outline. Pure
// and testable like the ship hull; all gradients feature-guarded.
//   opts = { hull, flash }
export function drawDroneBody(ctx, r, opts) {
  const o = opts || {};
  const hull = o.hull || '#7fdbff';
  const flash = !!o.flash;
  const body = flash ? '#ffffff' : hull;

  // Glowing base orb.
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU);
  ctx.shadowColor = flash ? '#ffffff' : hull; ctx.shadowBlur = r * 0.8;
  ctx.fillStyle = body;
  ctx.fill();
  ctx.shadowBlur = 0;

  // Domed shading: upper-left highlight + lower-right core shadow, clipped to orb.
  ctx.save();
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.clip();
  if (typeof ctx.createRadialGradient === 'function') {
    const hx = -r * 0.35, hy = -r * 0.35;
    const sg = ctx.createRadialGradient(hx, hy, 0, hx, hy, r * 1.15);
    sg.addColorStop(0, withAlpha('#ffffff', 0.7));
    sg.addColorStop(0.5, withAlpha(shade(hull, 0.35), 0.2));
    sg.addColorStop(1, withAlpha(shade(hull, 0.35), 0));
    ctx.fillStyle = sg;
    ctx.fillRect(-r, -r, 2 * r, 2 * r);
    const ag = ctx.createRadialGradient(r * 0.3, r * 0.35, 0, r * 0.3, r * 0.35, r * 1.15);
    ag.addColorStop(0, withAlpha('#000000', 0.32));
    ag.addColorStop(1, withAlpha('#000000', 0));
    ctx.fillStyle = ag;
    ctx.fillRect(-r, -r, 2 * r, 2 * r);
  }
  ctx.restore();

  // Crisp dark outline.
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU);
  ctx.lineWidth = Math.max(1, r * 0.18);
  ctx.strokeStyle = 'rgba(4,7,18,0.85)';
  ctx.stroke();
}
