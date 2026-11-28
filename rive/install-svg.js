#!/usr/bin/env node
// Puts what the SVG renderer needs where the app loads it (run by `npm run rive`
// after `rigkit build`):
//   node_modules/rigkit/js/runtime/rigkit.js  ->  src/vendor/rigkit.js
//   rive/<name>.rigkit.js                     ->  src/content/characters/<name>.rigkit.js
// The Chrome extension, the demo page and the desktop app's "Simple art" (and
// Rive fallback) draw the characters from these: rigkit's animated SVG, which
// plays the same poses as the .riv files.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const copy = (from, to) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  console.log('wrote', path.relative(process.cwd(), to), fs.statSync(to).size, 'bytes');
};
copy(require.resolve('rigkit/runtime'), path.join(ROOT, 'src', 'vendor', 'rigkit.js'));
for (const ch of require(path.join(ROOT, 'rigkit.config.js')).characters) {
  const name = path.basename(ch.rig).replace(/\.rig\.json$/, '');
  copy(path.join(__dirname, `${name}.rigkit.js`), path.join(ROOT, 'src', 'content', 'characters', `${name}.rigkit.js`));
}
