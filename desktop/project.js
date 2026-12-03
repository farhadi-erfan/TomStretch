// The TomStretch project folder this app comes from: where Update from
// project rebuilds it, and where the playground finds rigkit and its keys.
//   from source:  this repository
//   a built app:  the folder it sits in (<project>/dist/...), else the one
//                 chosen once (kept in <userData>/update.json)
'use strict';
const fs = require('fs');
const path = require('path');

function isProject(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name === 'tomstretch' && fs.existsSync(path.join(dir, 'rigkit.config.js'));
  } catch (e) {
    return false;
  }
}

const conf = (app) => path.join(app.getPath('userData'), 'update.json');

// This app's bundle (macOS): .../TomStretch.app
const bundle = (app) => path.resolve(app.getPath('exe'), '..', '..', '..');

// -> the folder, or null.
function find(app) {
  if (!app.isPackaged) return path.join(__dirname, '..');
  for (let d = path.dirname(bundle(app)); d !== path.dirname(d); d = path.dirname(d)) if (isProject(d)) return d;
  try {
    const saved = JSON.parse(fs.readFileSync(conf(app), 'utf8')).project;
    if (saved && isProject(saved)) return saved;
  } catch (e) {
    /* not chosen yet */
  }
  return null;
}

function remember(app, dir) {
  fs.writeFileSync(conf(app), JSON.stringify({ project: dir }));
}

module.exports = { find, remember, isProject, bundle };
