#!/usr/bin/env node
// Builds the SVG rig art (Chrome extension, demo page, and the desktop app's
// "Simple art" fallback) from the same parts as the Rive files:
//   characters/<name>/<name>.rig.json  ->  src/content/characters/art.js
//
//   node rive/build-svg.js     (npm run art)
//
// The .rig.json files come from characters/<name>/draw.py (rigkit). The class
// names below are the CSS rig's contract (src/content/animation/rig.css.js);
// pivots come from the parts. rigkit build also writes an animated SVG of its
// own (rive/<name>.rigkit.js), which plays the Rive poses; the app does not
// use it yet.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const n = (v) => +v.toFixed(2);
const pt = (p) => `${n(p[0])} ${n(p[1])}`;

function pathD(subs) {
  return subs
    .map((s) => 'M' + pt(s.start) + s.segs.map((g) => (g.c1 ? `C${pt(g.c1)} ${pt(g.c2)} ${pt(g.p)}` : `L${pt(g.p)}`)).join('') + (s.closed ? 'Z' : ''))
    .join('');
}

function shape(s) {
  const p = s.paint;
  const at = [`d="${pathD(s.paths)}"`, `fill="${p.fill || 'none'}"`];
  if (p.stroke) at.push(`stroke="${p.stroke}" stroke-width="${n(p.width)}" stroke-linecap="round" stroke-linejoin="round"`);
  if (p.alpha != null && p.alpha !== 1) at.push(`opacity="${n(p.alpha)}"`);
  return `<path ${at.join(' ')}/>`;
}

const g = (cls, inner) => `<g class="${cls}">${inner}</g>`;

// rigkit part -> the CSS rig's classes. A part not listed is drawn without a
// group of its own (rigkit's ears, which the CSS rig doesn't move).
const CLASSES = {
  rig: 'rig', tail: 'tail', torso: 'torso', head: 'head', blush: 'blush', eyes: 'eyes', pupils: 'pupil',
  browL: 'brow brow-l', browR: 'brow brow-r', sweat: 'sweat',
  mSmile: 'm m-smile', mFlat: 'm m-flat', mWavy: 'm m-wavy', mOpen: 'm m-open', mPant: 'm m-pant',
  armL: 'arm arm-l', foreL: 'fore', armR: 'arm arm-r', foreR: 'fore',
  legL: 'leg leg-l', shinL: 'shin', legR: 'leg leg-r', shinR: 'shin',
  sRig: 's-rig', sTail: 's-tail', sTorso: 's-torso', sHead: 's-head', sEyes: 's-eyes', sPupil: 's-pupil',
  sArmN: 's-arm s-near', sForeN: 's-fore', sArmF: 's-arm s-far', sForeF: 's-fore',
  sLegN: 's-leg s-near', sShinN: 's-shin', sLegF: 's-leg s-far', sShinF: 's-shin',
  smSmile: 'm m-smile',
};
// The side view has three mouths; the CSS rig asks for five.
const SIDE_MOUTHS = { smFlat: ['m m-flat', 'm m-wavy'], smOpen: ['m m-open', 'm m-pant'] };

function draw(node) {
  if (node.kind === 'svg') return shape(node);
  if (node.kind !== 'part' || node.name === 'sEdge') return ''; // sEdge holds the climb mask: a clipPath here
  const inner = node.children.map(draw).join('');
  if (SIDE_MOUTHS[node.name]) return SIDE_MOUTHS[node.name].map((c) => g(c, inner)).join('');
  if (node.name === 'sArmF') return g('s-far-clip', g(CLASSES.sArmF, inner)); // the climb state clips this at the wall's edge
  return CLASSES[node.name] ? g(CLASSES[node.name], inner) : inner;
}

function index(node, out = {}) {
  if (node.kind === 'part') {
    out[node.name] = node;
    node.children.forEach((c) => index(c, out));
  } else if (node.kind === 'poly' && node.maskName) out[node.maskName] = node;
  return out;
}

function css(id, P, pupilTravel, lim) {
  const o = (name) => `transform-origin: ${n(P[name].pivot[0])}px ${n(P[name].pivot[1])}px;`;
  const rules = {
    '.rig': 'rig', '.tail': 'tail', '.torso': 'torso', '.head': 'head', '.eyes': 'eyes',
    '.brow-l': 'browL', '.brow-r': 'browR',
    '.arm-l': 'armL', '.arm-l .fore': 'foreL', '.arm-r': 'armR', '.arm-r .fore': 'foreR',
    '.leg-l': 'legL', '.leg-l .shin': 'shinL', '.leg-r': 'legR', '.leg-r .shin': 'shinR',
    '.s-rig': 'sRig', '.s-tail': 'sTail', '.s-torso': 'sTorso', '.s-head': 'sHead', '.s-eyes': 'sEyes',
    '.s-arm.s-near': 'sArmN', '.s-near .s-fore': 'sForeN', '.s-arm.s-far': 'sArmF', '.s-far .s-fore': 'sForeF',
    '.s-leg.s-near': 'sLegN', '.s-near .s-shin': 'sShinN', '.s-leg.s-far': 'sLegF', '.s-far .s-shin': 'sShinF',
  };
  const sel = `.dp-char[data-char="${id}"]`;
  return [
    `${sel} { --pr: ${pupilTravel}px; --lim: ${lim}deg; }`,
    `${sel} svg { overflow: visible; }`,
    `${sel}[data-state="climb"] .s-far-clip { clip-path: url(#dp-edge-${id}); }`, // the far paw goes behind the wall
  ]
    .concat(Object.entries(rules).map(([k, p]) => `${sel} ${k} { ${o(p)} }`))
    .join('\n');
}

// Pupil travel and arm limit: the same numbers rigkit.config.js gives the Rive build.
const { characters } = require(path.join(ROOT, 'rigkit.config.js'));
const art = {};
for (const ch of characters) {
  const rig = JSON.parse(fs.readFileSync(path.join(ROOT, ch.rig), 'utf8'));
  const id = rig.name;
  const P = { ...index(rig.views.front), ...index(rig.views.side) };
  const vb = `0 0 ${rig.box[0]} ${rig.box[1]}`;
  // The climb mask rests parked out of the way; the clip uses its climbing place.
  const park = 1000;
  const mask = P.climbEdge.points.map(([x, y]) => [x - park, y]);
  art[id] = {
    svg: `<svg viewBox="${vb}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${draw(rig.views.front)}</svg>`,
    sideSvg:
      `<svg class="view-side" viewBox="${vb}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
      `<defs><clipPath id="dp-edge-${id}" clipPathUnits="userSpaceOnUse"><path d="M${mask.map(pt).join('L')}Z"/></clipPath></defs>` +
      `${draw(rig.views.side)}</svg>`,
    css: css(id, P, ch.options.look, ch.options.headLimit),
  };
}

const out = path.join(ROOT, 'src', 'content', 'characters', 'art.js');
fs.writeFileSync(
  out,
  `// Generated by rive/build-svg.js from characters/*/*.rig.json; do not edit.
// The SVG rig art for both characters. cat.js / mouse.js use it in place of
// their built-in placeholder drawings when this file is loaded before them.
(function (g) {
  const DP = (g.DeskPet = g.DeskPet || {});
  DP.drawnArt = ${JSON.stringify(art)};
})(globalThis);
`,
);
console.log('wrote', path.relative(process.cwd(), out), fs.statSync(out).size, 'bytes');
