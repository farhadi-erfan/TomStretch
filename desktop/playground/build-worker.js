// Builds the playground's art with morshed, in its own process:
//   node build-worker.js <job.json> <result.json>
// job: {root, out, asset?: {id, rig, states}, tomStates: [{name, view, mouth, frames, loop, parts}]}
// Writes morshed's animated SVG art (no Rive, so no sign-in or publishing):
//   <out>/drawings/<id>/asset.art.json   the object
//   <out>/cat.art.json + cat-states.json  Tom, with every drawing's moves
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const [jobFile, resultFile] = process.argv.slice(2);
const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
const morshed = require(path.join(job.root, 'node_modules', 'morshed'));

const states = (list, extra) => Object.fromEntries(list.map((s) => [s.name, extra ? extra(s) : {}]));
const poses = (list) => Object.fromEntries(list.map((s) => [s.name, { frames: s.frames, loop: s.loop, parts: s.parts }]));
const art = (rig, setup, ch) => morshed.svg.build(rig, setup, ch, morshed.rive.frameOf(rig, setup.margin));

// The characters live in art.barare; morshed works on a copy of it in
// .morshed/work. Any morshed command brings the copy up to date. Electron's own
// Node can't open the file, so the app runs one with the computer's Node
// (through a login shell, which finds it); a server runs this with its own.
// Where the folder is read-only (the server's image), the copy made with the
// image is used as it is.
function settings(root) {
  const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
  const cli = path.join(root, 'node_modules', 'morshed', 'bin', 'morshed.js');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const opt = { cwd: root, env, encoding: 'utf8' };
  let r;
  if (!process.versions.electron) r = spawnSync(process.execPath, [cli, 'check'], opt);
  else if (process.platform === 'win32') r = spawnSync('node', [cli, 'check'], opt);
  else r = spawnSync(process.env.SHELL || '/bin/zsh', ['-lc', `node ${q(cli)} check`], opt);
  const file = path.join(root, '.morshed', 'work', 'morshed.config.js');
  if (!fs.existsSync(file)) throw new Error(`morshed couldn't open art.barare: ${String(r.stderr || (r.error && r.error.message) || '').trim().split('\n').pop()}`);
  return file;
}

try {
  const result = {};

  if (job.asset) {
    const { id, rig, states: list } = job.asset;
    const setup = { states: states(list), poses: () => poses(list), switches: {}, inputs: {}, stateMachine: 'Main', margin: { x: 40, top: 60, bottom: 10 }, anchor: 'bottom', blendMs: 90 };
    const file = path.join(job.out, 'drawings', id, 'asset.art.json');
    fs.writeFileSync(file, JSON.stringify(art(rig, setup, { name: 'asset', artboard: 'Asset', options: {} })));
    result.asset = { art: file };
  }

  // Tom, with every drawing's moves after his own.
  const cfg = morshed.config.load(settings(job.root));
  const ch = cfg.characters.find((c) => c.name === 'cat');
  const rig = morshed.config.readRig(ch);
  const base = morshed.config.setupFor(cfg, ch);
  const artFile = path.join(job.out, 'cat.art.json');
  const statesFile = path.join(job.out, 'cat-states.json');
  if (job.tomStates.length) {
    const setup = {
      ...base,
      states: { ...base.states, ...states(job.tomStates, (s) => ({ view: s.view, mouth: s.mouth })) },
      poses: (o) => ({ ...base.poses(o), ...poses(job.tomStates) }),
    };
    fs.writeFileSync(artFile, JSON.stringify(art(rig, setup, ch)));
    fs.writeFileSync(statesFile, JSON.stringify(job.tomStates.map((s) => ({ name: s.name, view: s.view, mouth: s.mouth }))));
    result.cat = { art: artFile, states: job.tomStates.length };
  } else {
    for (const f of [artFile, statesFile]) fs.rmSync(f, { force: true });
    result.cat = null;
  }
  fs.writeFileSync(resultFile, JSON.stringify({ ok: true, ...result }));
} catch (e) {
  fs.writeFileSync(resultFile, JSON.stringify({ ok: false, error: e.message }));
  process.exitCode = 1;
}
