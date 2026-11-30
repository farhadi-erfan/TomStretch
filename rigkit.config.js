// How TomStretch's characters are built with rigkit (github:farhadi-erfan/rigkit):
//   characters/<name>/draw.py  ->  characters/<name>/<name>.rig.json
//   npm run rive  ->  rive/<name>/scene.rml (checked by the Rive CLI),
//                     assets/rive/<name>.riv (the app's art: needs `rive login`, and
//                     stops with an error without it), and
//                     src/content/characters/<name>.rigkit.js (the SVG fallback)
//   npm run rive:no-publish  ->  the same without the .riv: the app's Rive art is
//                     then out of date, so only for when you can't sign in yet
//   npm run rive:check  ->  fails if any .riv is missing or behind its drawing
'use strict';
const biped = require('rigkit/presets/biped');

// The app's own list of states: its order is what the `state` input counts in,
// so it, not the preset's copy, decides the numbering.
globalThis.DeskPet = globalThis.DeskPet || {};
require('./src/content/animation/states.js');
const states = globalThis.DeskPet.STATES;
for (const name of Object.keys(states)) if (!biped.poses()[name]) throw new Error(`rigkit's biped preset has no pose for "${name}"`);

module.exports = {
  ...biped,
  states,
  // What src/content/animation/rive-renderer.js and characters/*.js expect.
  stateMachine: 'Pet',
  margin: { x: 40, top: 30 },
  blendMs: 110,
  characters: [
    { rig: 'characters/cat/cat.rig.json', artboard: 'Cat', options: { look: 2.6, headLimit: 110 }, riv: 'assets/rive/cat.riv' },
    { rig: 'characters/mouse/mouse.rig.json', artboard: 'Mouse', options: { look: 1.8, headLimit: 80, simpleArms: true }, riv: 'assets/rive/mouse.riv' },
  ],
  out: 'rive',
};
