---
name: vector-character
description: Turn a character idea or a generated reference image into a rigged vector character for TomStretch - clean SVG parts drawn in code, a Rive file and the animated SVG, with every existing animation working. Use when adding or redrawing a character, changing how one looks (new part, colour, outfit, proportions), or fixing joints and art glitches in cat or mouse.
---

# TomStretch characters (with rigkit)

The cat and mouse are drawn and built with [rigkit](https://github.com/farhadi-erfan/rigkit). **Follow the `rigkit` skill (`.claude/skills/rigkit/SKILL.md`) for the process**: the reference turnaround, drawing parts in code with round joints, the preview checks, building. This file is only what is particular to TomStretch.

```
characters/<char>/draw.py ─► <char>.rig.json ─► npm run rive (rigkit build) ─┬─► rive/<char>/scene.rml ─► (rive login) ─► assets/rive/<char>.riv  (desktop: the art)
  (npm run draw)                                                             └─► src/content/characters/<char>.rigkit.js  (fallback: extension, Simple art)
                       rigkit.config.js: the app's states.js order, state machine "Pet", per-character options
```

## Where things are

- **rigkit** is a dev dependency pinned in `package.json` (`node_modules/rigkit`). To change rigkit itself, change it in its own repository and bump the pin; don't patch `node_modules`.
- **Drawings:** `characters/cat/draw.py`, `characters/mouse/draw.py`. `characters/tomstretch.py` finds rigkit's Python side and makes the climbing mask (below).
- **Reference images** live in `design/parts/drawn/` (cat) and `design/parts/mouse-drawn/` (mouse) as `reference-stage.png` (front) and `reference-side.png`. They are not in git; keep it that way.
- **States:** `src/content/animation/states.js` is the source of truth. `rigkit.config.js` hands it to rigkit, so a state's Rive number is its position there. New states go at the end, and need a pose in rigkit's biped preset (the config refuses to build otherwise).
- **Poses:** rigkit's biped preset drives both the Rive file and the animated SVG, so they can't drift apart. Change a pose in rigkit (and bump the pin), or override `poses` in `rigkit.config.js`.
- **SVG runtime:** `npm run rive` also copies rigkit's runtime to `src/vendor/rigkit.js`. `SvgRigRenderer` (`src/content/animation/character.js`) drives it; the art's CSS goes in through the stage's adopted stylesheet (`def.css`), never a `<style>` element, because of page CSPs.

## TomStretch specifics

- **State machine and view model** are named `Pet` (`stateMachine: 'Pet'` in the config); `rive-renderer.js` and `characters/*.js` expect that. Gaze inputs `lookX` / `lookY` run 0..100.
- **Options:** the cat uses `look: 2.6, headLimit: 110`; the mouse `look: 1.8, headLimit: 80, simpleArms: true`. Both outputs use them.
- **The cat's side view** sits at `at=(58, 136)`, two units left of its front view's feet.
- **The climbing paw:** both draw scripts pass `biped.side(..., far_arm_clip=climb_edge(...))`. The mask's edge is where the app's `hugX` (`src/content/world/locomotion.js`, `HUG = 0.2` of the box width) puts the window's edge, undoing the climb pose's body shift and lean. If either changes, update `characters/tomstretch.py`.

## A new character

Besides the drawing and an entry in `rigkit.config.js` (with `riv: 'assets/rive/<char>.riv'`):

- **`src/content/characters/<char>.js`**, modelled on `mouse.js`: `width` / `height` on screen; `sole` = feet y / box height, so it stands with no gap; `hand`, where the sign stick starts; `rive: { file, artboard, stateMachine: 'Pet', frame: { width, height, left, box } }` (frame = box plus the config's margin: 40 each side, 30 on top).
- Load it, and its `<char>.rigkit.js` before it, in `manifest.json`, `desktop/overlay.html` and `demo/index.html`. Set `art: g.rigkit.art.<char>` and `css` from it, as `cat.js` does.

## Check it in the app

- **Rive file:** `npm run rive` verifies the markup and renders `rive/<char>/build/<char>.png`. To check one state, render a frame with the Rive CLI's `--commands`: `viewport 400x400`, `fit contain`, `data state=19` (walk = 1, climb = 19), `advance 400ms`, `screenshot out.png`. Write `advance` in ms.
- **Publishing is required.** Rive is the app's art; the SVG is only a fallback. `npm run rive` publishes the `.riv` files and stops with an error when the Rive CLI isn't signed in. Never sign in for the user, and never treat the SVG as a substitute: stop, ask them to run `rive login`, then run `npm run rive` again. Art work isn't done until `npm run rive:check` passes (it fails when a `.riv` is missing or behind its drawing; the smoke test runs it too). Test on Rive: running from source there's no SVG fallback, and the smoke test fails if the pets aren't drawn with Rive. A Free plan adds Rive's splash watermark; say so and leave it alone.
- **Demo page** (SVG): start the `demo` server from `.claude/launch.json` on port 8765 and open `demo/`. Reload the `.rigkit.js` files with `fetch(src, {cache: 'reload'})`, or the browser serves the old file. Play states from the console: `DeskPet.world.cat.setState('climb')`, `face(-1)`, `say('Hi!', 3000)` (raises the sign paw).
- **Desktop app** (Rive): `DESKPET_SMOKE=<dir> npx electron .` runs a full break, saves screenshots and logs the renderer, which should be `RiveRenderer`. `DESKPET_SMOKE_EVAL=<script>` poses the pets for a screenshot; stub `behaviors.setState` / routines first so a scene doesn't override your pose.
- **Feet:** the gap between sole and ground in a screenshot should be 0; if not, fix `sole`.
- **Climbing:** the far paw should disappear behind the wall's edge, facing left and facing right.

Then update the README's *The artwork* section if the pipeline changed, and commit the scripts, the rig.json files and the build output (`rive/*/scene.rml`, `src/content/characters/*.rigkit.js`, `src/vendor/rigkit.js`, any published `.riv`). Leave reference images and design scratch out.
