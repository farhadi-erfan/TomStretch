// How TomStretch's characters are built with rigkit (github:farhadi-erfan/rigkit):
//   characters/<name>/draw.py  ->  characters/<name>/<name>.rig.json
//   npm run art          ->  art/<name>.rigkit.js, copied to src/content/characters/
//                             (the animated SVG the app draws; no Rive needed)
//   npm run rive:export  ->  also assets/rive/<name>.riv (optional Rive art;
//                             needs your own `rive login`)
//   npm run art:check    ->  fails if the art is missing or behind its drawing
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
    { rig: 'characters/cat/cat.rig.json', artboard: 'Cat', options: { look: 2.6, headLimit: 110 }, art: 'src/content/characters/cat.rigkit.js', riv: 'assets/rive/cat.riv' },
    { rig: 'characters/mouse/mouse.rig.json', artboard: 'Mouse', options: { look: 1.8, headLimit: 80, simpleArms: true }, art: 'src/content/characters/mouse.rigkit.js', riv: 'assets/rive/mouse.riv' },
  ],
  out: 'art',
  runtime: 'src/vendor/rigkit.js', // rigkit's browser runtime, copied here by every build
};
