// The playground: draw on a sticky note, and Tom plays with what you drew.
//
//   New drawing   -> the note window opens; Tom comes over and watches.
//   Bring it to life -> the drawing drops beside Tom, a dust cloud covers
//                    them, and meanwhile:
//                      1. an AI (OpenAI, or Gemini) plans the interaction
//                         (planner.js), with the drawing's image and strokes;
//                      2. the drawing becomes a rig (asset.js);
//                      3. rigkit builds and publishes the object's .riv and
//                         Tom's .riv with the new moves (build-worker.js;
//                         needs the Rive CLI signed in).
//                    Then the cloud clears and Tom plays it out twice.
//   A saved drawing -> Tom comes back with it and plays a few more times.
//
// Runs from source only for now: it needs rigkit (a dev dependency), the Rive
// CLI and API keys in TomStretch/.env. (Later this can move to a server.)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const keysLib = require('./keys');
const planner = require('./planner');
const { toRig } = require('./asset');
const { Store } = require('./store');

const ROOT = path.join(__dirname, '..', '..');
const NOTE = { w: 420, h: 620 };

function create({ app, BrowserWindow, ipcMain, screen, overlay, log, onChange }) {
  const store = new Store(app);
  let note = null;
  let busy = false;
  const send = (msg) => {
    const o = overlay();
    if (o) o.webContents.send('message', msg);
  };

  // Tom's own states (the order his .riv numbers them in).
  const baseStates = () => {
    const DP = (globalThis.DeskPet = globalThis.DeskPet || {});
    if (!DP.STATES) require('../../src/content/animation/states.js');
    return Object.keys(DP.STATES);
  };

  // Can it run here? -> null, or why not.
  function blocker(keys) {
    if (app.isPackaged) return 'The playground runs from source for now (it builds Rive files with rigkit and the Rive CLI).';
    if (!fs.existsSync(path.join(ROOT, 'node_modules', 'rigkit'))) return 'rigkit is missing: run `npm install` in the TomStretch folder.';
    if (!keysLib.planner(keys)) return 'Add OPENAI_API_KEY or GEMINI_API_KEY to TomStretch/.env.';
    return null;
  }

  function riveStatus() {
    try {
      return require(path.join(ROOT, 'node_modules', 'rigkit')).rive.status();
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  // ---- the note window -----------------------------------------------------------

  function noteBounds() {
    const area = screen.getPrimaryDisplay().workArea;
    return { x: Math.round(area.x + area.width / 2 - NOTE.w / 2 + 60), y: Math.round(area.y + Math.max(20, area.height / 2 - NOTE.h / 2 - 40)), width: NOTE.w, height: NOTE.h };
  }

  function openNote() {
    const keys = keysLib.load(app);
    const why = blocker(keys);
    if (why) return { ok: false, reason: why };
    if (busy) return { ok: false, reason: 'Tom is still busy with the last drawing.' };
    if (note) {
      note.focus();
      return { ok: true };
    }
    const b = noteBounds();
    note = new BrowserWindow({
      ...b,
      frame: false,
      transparent: true,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      show: false,
      webPreferences: { preload: path.join(__dirname, 'note-preload.js'), backgroundThrottling: false },
    });
    note.loadFile(path.join(__dirname, 'note.html'));
    note.once('ready-to-show', () => note && note.show());
    note.on('closed', () => {
      note = null;
      if (!busy) send({ type: 'PLAYGROUND_CANCEL' });
    });
    const area = screen.getPrimaryDisplay().workArea;
    send({ type: 'PLAYGROUND_INTRO', note: { x: b.x - area.x, y: b.y - area.y, w: b.width, h: b.height } });
    return { ok: true };
  }

  ipcMain.handle('pg-cancel', () => {
    if (note) note.close();
  });

  ipcMain.handle('pg-submit', async (e, d) => {
    if (busy) return { ok: false, reason: 'busy' };
    const keys = keysLib.load(app);
    const why = blocker(keys);
    if (why) return { ok: false, reason: why };
    const rive = riveStatus();
    if (!rive.ok) return { ok: false, reason: `Rive isn't ready: ${rive.error}. Run \`rive login\` yourself, then try again.` };
    if (!d || !Array.isArray(d.strokes) || !d.strokes.length) return { ok: false, reason: 'Draw something first.' };
    busy = true;
    const id = store.newId();
    const drawing = {
      id,
      title: String(d.title || '').slice(0, 60),
      description: String(d.description || '').slice(0, 400),
      size: d.size,
      strokes: d.strokes.slice(0, 400).map((s) => ({ color: String(s.color), width: +s.width || 4, fill: !!s.fill, points: s.points.slice(0, 2000).map((p) => [+p[0], +p[1]]) })),
      created: Date.now(),
    };
    store.saveDrawing(drawing, d.png);
    const area = screen.getPrimaryDisplay().workArea;
    const b = note ? note.getBounds() : noteBounds();
    send({ type: 'PLAYGROUND_DRAWN', id, png: d.preview || d.png, note: { x: b.x - area.x, y: b.y - area.y, w: b.width, h: b.height }, box: d.box });
    if (note) note.close();
    make(drawing, d.png, keys)
      .then((payload) => send({ type: 'PLAYGROUND_READY', ...payload }))
      .catch((err) => {
        log('playground', 'failed:', err.message);
        send({ type: 'PLAYGROUND_FAILED', error: err.message });
      })
      .finally(() => {
        busy = false;
        onChange();
      });
    return { ok: true };
  });

  // ---- making it ---------------------------------------------------------------------

  async function make(drawing, png, keys) {
    const provider = keysLib.planner(keys);
    const redact = keysLib.redact;
    const t0 = Date.now();
    const { raw, model } = await planner.plan({ drawing, png, keys, provider, redact, baseStates: baseStates() });
    store.write(drawing.id, 'plan.raw.json', raw);
    const { rig, partNames } = toRig('asset', drawing, raw.object);
    const plan = planner.normalize(raw, drawing.id, baseStates(), partNames);
    plan.model = `${provider}:${model}`;
    store.write(drawing.id, 'plan.json', plan);
    log('playground', `planned "${plan.summary}" with ${plan.model} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    const t1 = Date.now();
    await build({ asset: { id: drawing.id, rig, states: plan.object_states }, tomStates: [...store.tomStates(), ...plan.tom_states] });
    log('playground', `built in ${((Date.now() - t1) / 1000).toFixed(1)}s`);
    return { ...payload(drawing.id), cat: catArt(), repeat: 2 };
  }

  // Runs build-worker.js in its own process. -> its result, or throws.
  function build(job) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tomstretch-pg-'));
    const jobFile = path.join(tmp, 'job.json');
    const resultFile = path.join(tmp, 'result.json');
    fs.writeFileSync(jobFile, JSON.stringify({ root: ROOT, out: store.root, ...job }));
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(__dirname, 'build-worker.js'), jobFile, resultFile], {
        cwd: ROOT,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (c) => (out += c));
      child.stderr.on('data', (c) => (out += c));
      child.on('close', () => {
        let r = null;
        try {
          r = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
        } catch (e) {
          r = { ok: false, error: 'the build stopped without a result' };
        }
        fs.rmSync(tmp, { recursive: true, force: true });
        if (r.ok) return resolve(r);
        log('playground', 'build output:', out.split('\n').filter((l) => /error|fail|allowance/i.test(l)).slice(-6).join(' | '));
        // Rive's Free plan allows so many CLI publishes a month.
        const allowance = out.split('\n').find((l) => /allowance used up/i.test(l));
        reject(new Error(allowance ? `Rive's monthly publish allowance is used up (${allowance.replace(/\s*Upgrade:.*$/, '').trim()})` : r.error));
      });
    });
  }

  // What the overlay needs to play a drawing.
  function payload(id) {
    const plan = store.read(id, 'plan.json');
    const d = store.read(id, 'drawing.json');
    return {
      id,
      title: d.title || plan.object.kind,
      plan: {
        summary: plan.summary,
        script: plan.script,
        tom_states: plan.tom_states.map((s) => ({ name: s.name, view: s.view, mouth: s.mouth, frames: s.frames, loop: s.loop })),
        object_states: plan.object_states.map((s) => ({ name: s.name, frames: s.frames, loop: s.loop })),
      },
      art: store.read(id, 'asset.art.json'),
      riv: store.read(id, 'asset.riv', false),
    };
  }

  // Tom's playground .riv and the states it adds, or null.
  function catArt() {
    const riv = path.join(store.root, 'cat.riv');
    const states = path.join(store.root, 'cat-states.json');
    if (!fs.existsSync(riv) || !fs.existsSync(states)) return null;
    return { riv: fs.readFileSync(riv), states: JSON.parse(fs.readFileSync(states, 'utf8')) };
  }

  // ---- the menu's side -------------------------------------------------------------------

  const list = () => store.list().map((d) => ({ ...d, thumb: store.thumb(d.id) }));

  function play(id) {
    if (busy) return { ok: false, reason: 'Tom is busy.' };
    try {
      send({ type: 'PLAYGROUND_PLAY', ...payload(id), repeat: 3 });
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e.message };
    }
  }

  async function remove(id) {
    if (busy) return { ok: false, reason: 'Tom is busy.' };
    store.remove(id);
    onChange();
    // Tom's .riv drops that drawing's moves (needs the Rive CLI; if it can't
    // run, the extra moves just stay unused).
    if (riveStatus().ok) {
      busy = true;
      build({ tomStates: store.tomStates() })
        .catch((e) => log('playground', 'rebuild after delete failed:', e.message))
        .finally(() => (busy = false));
    }
    return { ok: true };
  }

  function status() {
    const keys = keysLib.load(app);
    return { blocked: blocker(keys), planner: keysLib.planner(keys), busy };
  }

  // The playground's Tom file replaces the shipped one once it exists.
  function catRivFor(name) {
    if (name !== 'cat.riv') return null;
    const art = catArt();
    return art ? art.riv : null;
  }

  ipcMain.handle('playground-states', () => {
    const art = catArt();
    return art ? art.states : [];
  });

  return { openNote, list, play, remove, status, catRivFor, store };
}

module.exports = { create };
