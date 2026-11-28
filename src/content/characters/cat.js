// The cat: its size on screen, where it stands and holds a sign, and its art.
// The art is drawn in characters/cat/draw.py and built with rigkit
// (`npm run rive`): an animated SVG (cat.rigkit.js) and a Rive file
// (assets/rive/cat.riv) that play the same poses.
(function (g) {
  const DP = (g.DeskPet = g.DeskPet || {});
  DP.characters = DP.characters || {};

  DP.characters.cat = {
    id: 'cat',
    displayName: 'Biscuit',
    width: 96,
    height: 112,
    sole: 137 / 140, // where the soles are, as a fraction of the box height (the art leaves room below)
    hand: { x: 0.775, y: 0.37 }, // raised right paw, as a fraction of the box
    // Optional Rive art (desktop). Drop the file in assets/rive/ and it is used
    // instead of the SVG; see assets/rive/README.md for what it must contain.
    rive: { file: 'cat.riv', artboard: 'Cat', stateMachine: 'Pet', frame: { width: 200, height: 170, left: 40, box: [120, 140] } },
    // The drawing and its animation: rigkit's animated SVG (cat.rigkit.js,
    // built by `npm run rive` from characters/cat/draw.py). Used by the
    // extension, and on the desktop when Rive is off or fails.
    art: g.rigkit && g.rigkit.art.cat,
  };
  if (DP.characters.cat.art) DP.characters.cat.css = DP.characters.cat.art.css; // adopted by the stage
})(globalThis);
