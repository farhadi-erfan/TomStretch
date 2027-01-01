// Turns a sticky-note drawing into a morshed rig (the same .rig.json format
// morshed's Python side writes), so morshed can build it into a Rive file.
//
// The strokes are already vector: each is smoothed (a Catmull-Rom curve
// through simplified points) and becomes a stroked path, or a filled shape
// with an ink outline when it was drawn with Fill. The planner says how the
// strokes group into moving parts and where each part pivots.
'use strict';

const INK = '#3B2A20';
// Outline width in rig units: about Tom's own line weight.
const OUTLINE = 1.8;
// Tom's height in rig units (ear tip to sole in the cat's 120 x 140 box).
const TOM_H = 124;

// Ramer-Douglas-Peucker: drop points within eps of the line.
function simplify(pts, eps) {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let worst = 0;
  let at = 0;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + b[0] * a[1] - b[1] * a[0]) / len;
    if (d > worst) [worst, at] = [d, i];
  }
  if (worst <= eps) return [a, b];
  return simplify(pts.slice(0, at + 1), eps).slice(0, -1).concat(simplify(pts.slice(at), eps));
}

// Simplify a closed loop: its ends meet, so split it at the point farthest
// from the start and simplify each half (RDP needs two distinct ends).
function simplifyLoop(points, eps) {
  let pts = points.slice();
  const [a, z] = [pts[0], pts[pts.length - 1]];
  if (pts.length > 2 && Math.hypot(a[0] - z[0], a[1] - z[1]) < 2) pts.pop();
  if (pts.length < 4) return pts;
  let far = 1;
  for (let i = 1; i < pts.length; i++) if (Math.hypot(pts[i][0] - a[0], pts[i][1] - a[1]) > Math.hypot(pts[far][0] - a[0], pts[far][1] - a[1])) far = i;
  const one = simplify(pts.slice(0, far + 1), eps);
  const two = simplify(pts.slice(far).concat([a]), eps);
  return one.concat(two.slice(1, -1));
}

// Points -> {closed, start, segs: [{c1, c2, p}]} (Catmull-Rom as cubics).
function smooth(points, closed, R) {
  let pts = closed ? simplifyLoop(points, 1.2) : simplify(points, 1.2);
  if (pts.length === 1) pts = [pts[0], [pts[0][0] + 0.5, pts[0][1]]]; // a dot
  const n = pts.length;
  const at = (i) => (closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  const segs = [];
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    segs.push({ c1: R(c1), c2: R(c2), p: R(p2) });
  }
  return { closed, start: R(pts[0]), segs };
}

// The drawing's bounds, including stroke widths.
function bounds(strokes) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of strokes) {
    const h = s.width / 2;
    for (const [x, y] of s.points) {
      x0 = Math.min(x0, x - h);
      y0 = Math.min(y0, y - h);
      x1 = Math.max(x1, x + h);
      y1 = Math.max(y1, y + h);
    }
  }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

// Any CSS hex colour -> #RRGGBB (Rive wants six digits).
function hex(c) {
  let s = String(c || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3,4}$/i.test(s)) s = s.slice(0, 3).split('').map((ch) => ch + ch).join('');
  if (/^[0-9a-f]{8}$/i.test(s)) s = s.slice(0, 6);
  return /^[0-9a-f]{6}$/i.test(s) ? '#' + s.toUpperCase() : INK;
}

const safeName = (s, i) => (String(s || '').replace(/[^a-zA-Z0-9]/g, '') || `part${i}`).replace(/^[0-9]/, 'p$&');

// drawing: {strokes: [{color, width, points: [[x, y]...], fill}]}
// plan: {size (Tom heights), parts: [{name, strokes: [i], pivot_x, pivot_y, parent}]}
// -> {rig, scale, box}
function toRig(name, drawing, plan) {
  const strokes = drawing.strokes.filter((s) => s.points && s.points.length);
  if (!strokes.length) throw new Error('the drawing is empty');
  const b = bounds(strokes);
  // Cartoon scale: nothing smaller than about half of Tom, or it reads as a speck.
  const size = Math.max(0.5, Math.min(2, Number(plan.size) || 0.5));
  const k = (size * TOM_H) / Math.max(b.w, b.h, 1); // rig units per note pixel
  const pad = 2;
  const box = [Math.round(b.w * k + pad * 2), Math.round(b.h * k + pad * 2)];
  // Feet (the object's place on the ground): its bottom centre.
  const feet = [box[0] / 2, box[1] - pad];
  const R = (p) => [+((p[0] - (b.x0 + b.w / 2)) * k + feet[0]).toFixed(3), +((p[1] - b.y1) * k + feet[1]).toFixed(3)];

  const shape = (s) => {
    const fill = !!s.fill;
    const path = smooth(s.points, fill, R);
    return {
      kind: 'svg',
      paths: [path],
      paint: fill
        ? { fill: hex(s.color), stroke: INK, width: OUTLINE }
        : { fill: null, stroke: hex(s.color), width: +Math.max(OUTLINE * 0.8, s.width * k * 1.6).toFixed(3) },
    };
  };

  // Parts from the plan; strokes it doesn't mention go in "body".
  const seen = new Set();
  const parts = [];
  (plan.parts || []).forEach((p, i) => {
    let nm = safeName(p.name, i);
    while (seen.has(nm) || nm === 'rig' || nm === 'front' || nm === 'frontFlip') nm += 'X';
    seen.add(nm);
    const idx = (p.strokes || []).filter((j) => Number.isInteger(j) && j >= 0 && j < strokes.length);
    parts.push({ name: nm, strokes: idx, pivot: [Number(p.pivot_x), Number(p.pivot_y)], parent: safeName(p.parent, -1) });
  });
  const used = new Set(parts.flatMap((p) => p.strokes));
  const loose = strokes.map((_, i) => i).filter((i) => !used.has(i));
  if (loose.length || !parts.length) {
    let nm = 'body';
    while (seen.has(nm)) nm += 'X';
    parts.unshift({ name: nm, strokes: loose, pivot: [b.x0 + b.w / 2, b.y0 + b.h / 2], parent: '' });
    seen.add(nm);
  }
  // A part owns each stroke once (first claim wins); parents must exist and
  // not loop back.
  const owned = new Set();
  for (const p of parts) p.strokes = p.strokes.filter((i) => !owned.has(i) && owned.add(i));
  const byName = Object.fromEntries(parts.map((p) => [p.name, p]));
  for (const p of parts) {
    if (!byName[p.parent] || p.parent === p.name) p.parent = '';
    let q = p;
    for (let guard = 0; q.parent && guard < 50; guard++) q = byName[q.parent];
    if (q.parent) p.parent = '';
  }
  const pivotOf = (p) => (Number.isFinite(p.pivot[0]) && Number.isFinite(p.pivot[1]) ? R(p.pivot) : R([b.x0 + b.w / 2, b.y0 + b.h / 2]));
  // Stacking follows the strokes' order: a part sits where its first stroke was drawn.
  const first = (p) => (p.strokes.length ? Math.min(...p.strokes) : Infinity);
  const node = (p) => {
    const kids = parts.filter((c) => c.parent === p.name);
    const items = [...p.strokes.map((i) => ({ at: i, n: shape(strokes[i]) })), ...kids.map((c) => ({ at: first(c), n: node(c) }))];
    items.sort((a, c) => a.at - c.at);
    return { kind: 'part', name: p.name, pivot: pivotOf(p), children: items.map((x) => x.n) };
  };
  const roots = parts.filter((p) => !p.parent).sort((a, c) => first(a) - first(c));
  const rig = {
    morshed: 1,
    name,
    box,
    feet,
    views: { front: { kind: 'part', name: 'rig', pivot: feet, children: roots.map(node) } },
    groups: {},
  };
  return { rig, scale: k, box, partNames: ['rig', ...parts.map((p) => p.name)] };
}

module.exports = { toRig, TOM_H };
