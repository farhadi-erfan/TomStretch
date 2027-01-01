// The playground's drawings, kept in <userData>/playground:
//   drawings/<id>/drawing.json   title, description, strokes, canvas size
//   drawings/<id>/drawing.png    what the note showed (sent to the planner)
//   drawings/<id>/plan.json      the planner's interaction plan (normalized)
//   drawings/<id>/asset.art.json   the built object (morshed's animated SVG)
//   cat.art.json, cat-states.json   Tom with every drawing's moves
'use strict';
const fs = require('fs');
const path = require('path');

class Store {
  constructor(app) {
    this.root = path.join(app.getPath('userData'), 'playground');
    this.dir = path.join(this.root, 'drawings');
    fs.mkdirSync(this.dir, { recursive: true });
  }

  folder(id) {
    if (!/^[a-z0-9]+$/.test(String(id))) throw new Error('bad drawing id');
    return path.join(this.dir, id);
  }

  newId() {
    return Date.now().toString(36);
  }

  saveDrawing(d, pngBase64) {
    const f = this.folder(d.id);
    fs.mkdirSync(f, { recursive: true });
    fs.writeFileSync(path.join(f, 'drawing.json'), JSON.stringify(d));
    if (pngBase64) fs.writeFileSync(path.join(f, 'drawing.png'), Buffer.from(pngBase64, 'base64'));
  }

  read(id, name, json = true) {
    const p = path.join(this.folder(id), name);
    if (!fs.existsSync(p)) return null;
    return json ? JSON.parse(fs.readFileSync(p, 'utf8')) : fs.readFileSync(p);
  }

  write(id, name, data) {
    fs.writeFileSync(path.join(this.folder(id), name), typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 1));
  }

  // Finished drawings (with a built object), newest first.
  list() {
    const out = [];
    for (const id of fs.readdirSync(this.dir)) {
      try {
        const d = this.read(id, 'drawing.json');
        const plan = this.read(id, 'plan.json');
        const ready = fs.existsSync(path.join(this.folder(id), 'asset.art.json'));
        if (!d || !plan || !ready) continue;
        out.push({ id, title: d.title || plan.object.kind || 'Untitled', description: d.description || '', summary: plan.summary, created: d.created });
      } catch (e) {
        /* skip a broken folder */
      }
    }
    return out.sort((a, b) => b.created - a.created);
  }

  remove(id) {
    fs.rmSync(this.folder(id), { recursive: true, force: true });
  }

  // Every finished drawing's Tom moves, oldest first (the order they're added
  // to Tom's states, so earlier drawings keep their state numbers).
  tomStates() {
    const list = this.list().slice().reverse();
    const out = [];
    for (const d of list) for (const st of this.read(d.id, 'plan.json').tom_states) out.push(st);
    return out;
  }

  thumb(id) {
    const png = this.read(id, 'drawing.png', false);
    return png ? 'data:image/png;base64,' + png.toString('base64') : null;
  }
}

module.exports = { Store };
