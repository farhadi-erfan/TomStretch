// Builds the playground's Rive files with rigkit, in its own process so the
// app stays responsive (rigkit runs the Rive CLI synchronously):
//   node build-worker.js <job.json> <result.json>
// job: {root, out, asset?: {id, rig, states}, tomStates: [{name, view, mouth, frames, loop, parts}]}
// Publishing needs the Rive CLI signed in (`rive login`, which only the user can do).
'use strict';
const fs = require('fs');
const path = require('path');

const [jobFile, resultFile] = process.argv.slice(2);
const job = JSON.parse(fs.readFileSync(jobFile, 'utf8'));
const rigkit = require(path.join(job.root, 'node_modules', 'rigkit'));

function publish(rig, setup, ch, dir, dest) {
  const r = rigkit.rive.build(rig, setup, ch, dir, { check: true, publish: true });
  fs.copyFileSync(r.riv, dest);
  rigkit.stamp.write(dest, { name: rig.name, artboard: ch.artboard, scene: r.scene });
  return r;
}

const states = (list, extra) => Object.fromEntries(list.map((s) => [s.name, extra ? extra(s) : {}]));
const poses = (list) => Object.fromEntries(list.map((s) => [s.name, { frames: s.frames, loop: s.loop, parts: s.parts }]));

try {
  const st = rigkit.rive.status();
  if (!st.ok) throw new Error(st.installed ? `the Rive CLI isn't signed in: run \`rive login\` yourself, then try again (${st.error})` : 'the Rive CLI is not installed');
  const result = {};

  if (job.asset) {
    const { id, rig, states: list } = job.asset;
    const setup = {
      states: states(list),
      poses: () => poses(list),
      switches: {},
      inputs: {},
      stateMachine: 'Main',
      margin: { x: 40, top: 60, bottom: 10 },
      anchor: 'bottom',
      blendMs: 90,
    };
    const ch = { name: 'asset', artboard: 'Asset', options: {} };
    const folder = path.join(job.out, 'drawings', id);
    const r = publish(rig, setup, ch, path.join(job.out, 'build', `asset-${id}`), path.join(folder, 'asset.riv'));
    const art = rigkit.svg.build(rig, setup, ch, r.frame);
    fs.writeFileSync(path.join(folder, 'asset.art.json'), JSON.stringify(art));
    result.asset = { riv: path.join(folder, 'asset.riv') };
  }

  // Tom, with every drawing's moves after his own (so state numbers stay put).
  const cfg = rigkit.config.load(path.join(job.root, 'rigkit.config.js'));
  const ch = cfg.characters.find((c) => c.name === 'cat');
  const rig = rigkit.config.readRig(ch);
  const base = rigkit.config.setupFor(cfg, ch);
  const catRiv = path.join(job.out, 'cat.riv');
  const statesFile = path.join(job.out, 'cat-states.json');
  if (job.tomStates.length) {
    const setup = {
      ...base,
      states: { ...base.states, ...states(job.tomStates, (s) => ({ view: s.view, mouth: s.mouth })) },
      poses: (o) => ({ ...base.poses(o), ...poses(job.tomStates) }),
    };
    publish(rig, setup, ch, path.join(job.out, 'build', 'cat'), catRiv);
    fs.writeFileSync(statesFile, JSON.stringify(job.tomStates.map((s) => ({ name: s.name, view: s.view, mouth: s.mouth }))));
    result.cat = { riv: catRiv, states: job.tomStates.length };
  } else {
    for (const f of [catRiv, catRiv + '.json', statesFile]) fs.rmSync(f, { force: true });
    result.cat = null;
  }
  fs.writeFileSync(resultFile, JSON.stringify({ ok: true, ...result }));
} catch (e) {
  fs.writeFileSync(resultFile, JSON.stringify({ ok: false, error: e.message }));
  process.exitCode = 1;
}
