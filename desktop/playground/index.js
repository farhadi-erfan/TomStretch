// The playground: draw on a sticky note, and Tom plays with what you drew.
//
//   New drawing   -> the note window opens; Tom comes over and watches.
//   Bring it to life -> the drawing drops beside Tom, a dust cloud covers
//                    them, and meanwhile:
//                      1. an AI (OpenAI, or Gemini) plans the interaction
//                         (planner.js), with the drawing's image and strokes;
//                      2. the drawing becomes a rig (asset.js);
//                      3. morshed builds the object's animated SVG and a new
//                         SVG of Tom with the new moves (build-worker.js; no
//                         Rive, so nothing to publish or sign in to).
//                    Then the cloud clears and Tom plays it out twice.
//   A saved drawing -> Tom comes back with it and plays a few more times.
//
// Where the planning and building happen:
//   the server (remote.js): any install, no keys; a few drawings a day.
//   this machine: when the TomStretch project (with morshed) and an API key in
//                 its .env are here, as in development. A built app finds the
//                 project it was built from (desktop/project.js).
// DESKPET_PLAYGROUND=remote or =local picks one.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const keysLib = require('./keys');
const planner = require('./planner');
const { toRig } = require('./asset');
const { Store } = require('./store');
const project = require('../project');
const remoteLib = require('./remote');

const NOTE = { w: 420, h: 620 };

function create({ app, BrowserWindow, ipcMain, screen, overlay, log, onChange, contentVersion = () => 0 }) {
  const store = new Store(app);
  const remote = remoteLib.create({ app, log });
  // The project folder (morshed, the build worker, .env); null if a built app can't find it.
  const root = () => project.find(app);
  const loadKeys = () => keysLib.load(app, root());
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

  // Plan and build on this machine (the project and a key are here), or on the server?
  function local(keys = loadKeys()) {
    const forced = process.env.DESKPET_PLAYGROUND;
    if (forced === 'remote') return false;
    if (forced === 'local') return true;
    const ROOT = root();
    return !!ROOT && fs.existsSync(path.join(ROOT, 'node_modules', 'morshed')) && !!keysLib.planner(keys);
  }

  // Can it run here? -> null, or why not. The server is always an option.
  function blocker(keys) {
    if (!local(keys)) return null;
    const ROOT = root();
    if (!ROOT) return "Can't find the TomStretch project folder: use Update from project once to choose it.";
    if (!fs.existsSync(path.join(ROOT, 'node_modules', 'morshed'))) return 'morshed is missing: run `npm install` in the TomStretch folder.';
    if (!keysLib.planner(keys)) return 'Add OPENAI_API_KEY or GEMINI_API_KEY to TomStretch/.env.';
    return null;
  }

  // ---- the note window -----------------------------------------------------------

  function noteBounds() {
    const area = screen.getPrimaryDisplay().workArea;
    return { x: Math.round(area.x + area.width / 2 - NOTE.w / 2 + 60), y: Math.round(area.y + Math.max(20, area.height / 2 - NOTE.h / 2 - 40)), width: NOTE.w, height: NOTE.h };
  }

  function openNote() {
    const keys = loadKeys();
    const why = blocker(keys);
    if (why) return { ok: false, reason: why };
    if (busy) return { ok: false, reason: 'Tom is still busy with the last drawing.' };
    if (left === 0 && !local(keys)) return { ok: false, reason: "That's today's drawings. Come back tomorrow!" };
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
    const keys = loadKeys();
    const why = blocker(keys);
    if (why) return { ok: false, reason: why };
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
    (local(keys) ? make(drawing, d.png, keys) : makeRemote(drawing, d.png))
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

  // The same, by the server.
  async function makeRemote(drawing, png) {
    const t0 = Date.now();
    const r = await remote.make(drawing, png, store.tomStates(), contentVersion());
    store.write(drawing.id, 'plan.json', r.plan);
    store.write(drawing.id, 'asset.art.json', r.art);
    saveCat(r.cat);
    if (typeof r.left === 'number') left = r.left;
    log('playground', `"${r.plan.summary}" made by the server in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    return { ...payload(drawing.id), cat: catArt(), repeat: 2 };
  }

  // Tom's art with the playground's moves, from the server.
  function saveCat(cat) {
    const art = path.join(store.root, 'cat.art.json');
    const states = path.join(store.root, 'cat-states.json');
    const base = path.join(store.root, 'cat.content.json');
    if (!cat) {
      for (const f of [art, states, base]) fs.rmSync(f, { force: true });
      return;
    }
    fs.mkdirSync(store.root, { recursive: true });
    fs.writeFileSync(art, JSON.stringify(cat.art));
    fs.writeFileSync(states, JSON.stringify(cat.states));
    fs.writeFileSync(base, JSON.stringify({ content: contentVersion() }));
  }

  // Rebuilds Tom with the moves of the drawings that are left.
  function rebuildTom() {
    if (local()) return build({ tomStates: store.tomStates() });
    return remote.rebuildTom(store.tomStates(), contentVersion()).then((r) => saveCat(r.cat));
  }

  // Runs build-worker.js in its own process. -> its result, or throws.
  function build(job) {
    const ROOT = root();
    if (!ROOT) return Promise.reject(new Error("can't find the TomStretch project folder"));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tomstretch-pg-'));
    const jobFile = path.join(tmp, 'job.json');
    const resultFile = path.join(tmp, 'result.json');
    fs.writeFileSync(jobFile, JSON.stringify({ root: ROOT, out: store.root, ...job }));
    return new Promise((resolve, reject) => {
      // The project's copy of the worker: a built app's own is inside app.asar.
      const child = spawn(process.execPath, [path.join(ROOT, 'desktop', 'playground', 'build-worker.js'), jobFile, resultFile], {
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
        log('playground', 'build output:', out.split('\n').filter((l) => /error|fail/i.test(l)).slice(-6).join(' | '));
        reject(new Error(r.error));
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
    };
  }

  // Tom's art with the playground's moves, and the states it adds, or null.
  // Made from the server's Tom of an older content pack: plain Tom for now,
  // and a new one is made for next time.
  function catArt() {
    const art = path.join(store.root, 'cat.art.json');
    const states = path.join(store.root, 'cat-states.json');
    if (!fs.existsSync(art) || !fs.existsSync(states)) return null;
    if (!local() && stale()) {
      refreshTom();
      return null;
    }
    return { art: JSON.parse(fs.readFileSync(art, 'utf8')), states: JSON.parse(fs.readFileSync(states, 'utf8')) };
  }

  function stale() {
    try {
      return JSON.parse(fs.readFileSync(path.join(store.root, 'cat.content.json'), 'utf8')).content !== contentVersion();
    } catch (e) {
      return false; // made on this machine, from the project's own Tom
    }
  }

  let refreshing = false;
  function refreshTom() {
    if (refreshing || busy) return;
    refreshing = true;
    rebuildTom()
      .then(() => log('playground', 'Tom rebuilt for content pack', contentVersion()))
      .catch((e) => log('playground', 'Tom rebuild for the new content failed:', e.message))
      .finally(() => (refreshing = false));
  }

  // Drawings left today (from the server), refreshed now and then.
  let left = null;
  let quotaAt = 0;
  function refreshQuota() {
    if (local() || Date.now() - quotaAt < 5 * 60 * 1000) return;
    quotaAt = Date.now();
    remote
      .quota()
      .then((q) => {
        if (q.left !== left) {
          left = q.left;
          onChange();
        }
      })
      .catch(() => (quotaAt = 0));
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
    // Tom's art drops that drawing's moves.
    busy = true;
    rebuildTom()
      .catch((e) => log('playground', 'rebuild after delete failed:', e.message))
      .finally(() => (busy = false));
    return { ok: true };
  }

  function status() {
    const keys = loadKeys();
    const here = local(keys);
    if (!here) refreshQuota();
    return { blocked: blocker(keys), planner: here ? keysLib.planner(keys) : 'server', busy, left: here ? null : left };
  }

  // Tom's art with the playground's moves, for the overlay as it starts.
  ipcMain.handle('playground-cat', () => catArt());

  return { openNote, list, play, remove, status, store };
}

module.exports = { create };
