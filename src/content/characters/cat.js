// The cat: its size on screen, where it stands and holds a sign, and its art.
// The art is drawn in characters/cat/draw.py and built with rigkit
// (`npm run art`) into an animated SVG (cat.rigkit.js).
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
    // The drawing and its animation: rigkit's animated SVG (cat.rigkit.js,
    // built by `npm run art` from characters/cat/draw.py).
    art: g.rigkit && g.rigkit.art.cat,
  };
  if (DP.characters.cat.art) DP.characters.cat.css = DP.characters.cat.art.css; // adopted by the stage
})(globalThis);
