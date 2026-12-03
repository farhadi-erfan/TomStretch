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
  runtime: 'src/vendor/rigkit.js', // rigkit's browser runtime (and rigkit-behavior.js beside it), copied here by every build

  // State machines the studio's Behavior tab edits (npm run studio):
  //   behavior/pair.json   what the pair do when they drop by (behaviors.js runs it)
  //   behavior/break.json  the break's "Take a break?" question, from the cat
  //                        arriving on the button to the answer (break-sequence.js
  //                        runs it; its "answered" node hands the answer back)
  // The app supplies these actions to both. The rest of the break and the
  // playground are still scripted in code (break-sequence.js, playground.js).
  behavior: {
    files: ['behavior/pair.json', 'behavior/break.json'],
    out: 'src/content/behaviors/pair.rigkit.js',
    actions: {
      begin: { params: { from: { type: 'enum', values: ['random', 'far'], required: true }, speed: { type: 'number', min: 100, max: 2000 }, gag: 'boolean' }, doc: 'start a scene: pick the side they come in from (far = away from the pointer) and the scene speed (px/s, more on wide screens); gag starts the pointer-gag cooldown' },
      enter: { actor: true, params: { behind: { type: 'number', min: 0, max: 600 } }, doc: "step on from the scene's side, behind px further back" },
      exit: { actor: true, params: { way: { type: 'enum', values: ['ahead', 'back', 'nearest', 'fromPointer'] }, pace: { type: 'number', min: 0.2, max: 3 }, speed: { type: 'number', min: 100, max: 2000 } }, doc: "get down and run off a side (ahead = the scene's direction); pace × scene speed, or speed in px/s" },
      leaveStage: { params: { way: { type: 'enum', values: ['ahead', 'back', 'nearest'] } }, doc: 'everyone on stage walks off' },
      comeIn: { actor: true, doc: 'run in from a side if off stage, else stop where it is' },
      freeze: { doc: 'everyone on stage stops moving' },
      face: { actor: true, params: { toward: { type: 'enum', values: ['pointer', 'ahead', 'back'], required: true } }, doc: 'turn toward the pointer, or along the scene' },
      gaze: { actor: true, params: { x: { type: 'number', min: -1, max: 1 }, y: { type: 'number', min: -1, max: 1 }, lock: 'boolean' }, doc: 'look somewhere; lock keeps the eyes there' },
      say: { actor: true, params: { text: { type: 'string', required: true }, ms: { type: 'number', min: 200, max: 10000 } }, doc: 'a speech bubble' },
      sfx: { params: { sound: { type: 'enum', values: ['squeak', 'boing', 'pop', 'chime'], required: true } }, doc: 'play a sound' },
      chaseRun: { doc: 'the mouse runs ahead with the cat on its tail, along the floor or up onto a window top or ledge, until they stop' },
      approach: { actor: true, params: { delay: { type: 'number', min: 0, max: 5000 }, pace: { type: 'number', min: 0.2, max: 3 } }, doc: "make its way to somewhere it can leap at the pointer from (up edges, over things); true if it got there" },
      arrive: { actor: true, doc: "wait for this actor's approach (one that ran on) to finish; its result" },
      leap: { actor: true, params: { at: { type: 'enum', values: ['pointer', 'grip', 'mouse', 'hop'], required: true } }, doc: "leap: into the pointer, up to grab it (grip), onto the mouse, or a hopeful hop that falls short" },
      burst: { doc: 'a little burst where the pointer is' },
      hold: { params: { on: { type: 'boolean', required: true } }, doc: 'the cat hangs on to the pointer and follows it' },
      fall: { actor: true, doc: 'drop to whatever is underneath' },
      scurry: { actor: true, params: { pace: { type: 'number', min: 0.2, max: 3 } }, doc: 'drop down and run off ahead' },
      toNapSpot: { actor: true, doc: 'climb up to a ledge or window top to nap on; true if it got there' },
      perch: { actor: true, params: { on: { type: 'boolean', required: true } }, doc: 'note the surface it stands on now (gravity does this for everyone at rest anyway, so it rides along and ground-lost comes when it goes)' },
      airFall: { actor: true, doc: 'the surface left: hang in the air, look around, look down, wave, fall' },
      ask: { actor: true, params: { text: 'string' }, doc: 'break.json only: hold up the "Take a break?" sign (text replaces the question) and wait for Yes / Snooze / No; its result is start, snooze or skip (snooze after 3 minutes unanswered). Leaving the node takes the sign down' },
    },
    events: {
      'visit-time': 'time for a drop-in visit (the "Drop by" setting paces it)',
      shake: 'the user shook the pointer',
      return: 'the user came back after being away',
      'ground-lost': 'the ground under a character went away (a window moved down or closed, the page scrolled); its name (cat, mouse) is the var "event". Goes to the scene playing; if no edge takes it, the character just falls and carries on',
    },
    vars: {
      helloReady: 'boolean', // the first visit can open with the hello (pointer gag on, pointer seen)
      gagReady: 'boolean', // the pointer gag is on, the pointer is reachable, and it is a minute since the last one
      napSpot: 'boolean', // there is a ledge worth napping on
      onStage: 'boolean', // someone is on stage
    },
  },
};
