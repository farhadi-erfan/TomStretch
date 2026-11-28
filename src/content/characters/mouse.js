// The mouse: its size on screen, where it stands and holds a sign, and its art
// (see cat.js).
(function (g) {
  const DP = (g.DeskPet = g.DeskPet || {});
  DP.characters = DP.characters || {};

  DP.characters.mouse = {
    id: 'mouse',
    displayName: 'Pip',
    width: 46,
    height: 55,
    sole: 94 / 96,
    hand: { x: 0.78, y: 0.45 },
    rive: { file: 'mouse.riv', artboard: 'Mouse', stateMachine: 'Pet', frame: { width: 160, height: 126, left: 40, box: [80, 96] } }, // optional, see cat.js
    // The drawing and its animation: rigkit's animated SVG (mouse.rigkit.js,
    // built by `npm run rive` from characters/mouse/draw.py). Used by the
    // extension, and on the desktop when Rive is off or fails.
    art: g.rigkit && g.rigkit.art.mouse,
  };
  if (DP.characters.mouse.art) DP.characters.mouse.css = DP.characters.mouse.art.css; // adopted by the stage
})(globalThis);
