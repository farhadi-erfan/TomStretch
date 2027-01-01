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
    // The drawing and its animation: morshed's animated SVG (mouse.morshed.js,
    // built by `npm run art` from characters/mouse/draw.py).
    art: g.morshed && g.morshed.art.mouse,
  };
  if (DP.characters.mouse.art) DP.characters.mouse.css = DP.characters.mouse.art.css; // adopted by the stage
})(globalThis);
