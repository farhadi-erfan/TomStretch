// The sticky note: draw with a pencil (colours, three sizes, Fill makes a
// stroke a filled shape), erase whole strokes, undo/redo, then "Bring it to
// life" sends the strokes (vector, note pixels) and a PNG to the app.
'use strict';
(function () {
  const $ = (id) => document.getElementById(id);
  const pad = $('pad');
  const ctx = pad.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  pad.width = 380 * dpr;
  pad.height = 330 * dpr;
  ctx.scale(dpr, dpr);

  const COLORS = ['#3B2A20', '#E8463C', '#F29A2E', '#F2CF3A', '#3FAE5A', '#2F7FD8', '#8A5BD6', '#F28FB3', '#8B5A2B', '#FFFFFF'];
  let color = COLORS[1];
  let size = 6;
  let fill = false;
  let erasing = false;
  let strokes = [];
  let past = [];
  let future = [];
  let current = null;

  // ---- tools ------------------------------------------------------------------
  for (const c of COLORS) {
    const b = document.createElement('button');
    b.className = 'swatch' + (c === color ? ' on' : '');
    b.style.background = c;
    b.title = c;
    b.setAttribute('aria-label', 'Colour ' + c);
    b.onclick = () => {
      color = c;
      setEraser(false);
      for (const s of document.querySelectorAll('.swatch')) s.classList.toggle('on', s === b);
    };
    $('colors').append(b);
  }
  for (const b of document.querySelectorAll('.size')) {
    b.onclick = () => {
      size = +b.dataset.size;
      setEraser(false);
      for (const s of document.querySelectorAll('.size')) s.classList.toggle('on', s === b);
    };
  }
  function setEraser(on) {
    erasing = on;
    $('eraser').setAttribute('aria-pressed', on);
    pad.classList.toggle('erasing', on);
  }
  $('fill').onclick = () => {
    fill = !fill;
    $('fill').setAttribute('aria-pressed', fill);
    setEraser(false);
  };
  $('eraser').onclick = () => setEraser(!erasing);

  const snapshot = () => JSON.stringify(strokes);
  function commit(before) {
    past.push(before);
    if (past.length > 100) past.shift();
    future = [];
    changed();
  }
  function undo() {
    if (!past.length) return say('Nothing to undo.');
    future.push(snapshot());
    strokes = JSON.parse(past.pop());
    changed();
  }
  function redo() {
    if (!future.length) return say('Nothing to redo.');
    past.push(snapshot());
    strokes = JSON.parse(future.pop());
    changed();
  }
  $('undo').onclick = undo;
  $('redo').onclick = redo;
  $('clear').onclick = () => {
    if (!strokes.length) return;
    const before = snapshot();
    strokes = [];
    commit(before);
  };

  // ---- drawing ----------------------------------------------------------------
  function draw() {
    ctx.clearRect(0, 0, 380, 330);
    for (const s of current ? [...strokes, current] : strokes) paint(ctx, s);
  }
  function paint(c, s) {
    const p = s.points;
    if (!p.length) return;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(p[0][0], p[0][1]);
    if (p.length === 1) c.lineTo(p[0][0] + 0.1, p[0][1]);
    for (let i = 1; i < p.length; i++) c.lineTo(p[i][0], p[i][1]);
    if (s.fill && p.length > 2) {
      c.closePath();
      c.fillStyle = s.color;
      c.fill();
      c.strokeStyle = '#3B2A20';
      c.lineWidth = 3;
    } else {
      c.strokeStyle = s.color;
      c.lineWidth = s.width;
    }
    c.stroke();
  }
  function changed() {
    draw();
    $('go').disabled = !strokes.length;
    say('');
  }

  const at = (e) => {
    const r = pad.getBoundingClientRect();
    return [+((e.clientX - r.left) * (380 / r.width)).toFixed(1), +((e.clientY - r.top) * (330 / r.height)).toFixed(1)];
  };
  // Erase: drop every stroke passing near the point.
  function eraseAt(p, before) {
    const near = (s) => s.points.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < s.width / 2 + 8);
    const keep = strokes.filter((s) => !near(s));
    if (keep.length !== strokes.length) {
      if (!before.done) {
        past.push(before.snap);
        future = [];
        before.done = true;
      }
      strokes = keep;
      draw();
      $('go').disabled = !strokes.length;
    }
  }
  let eraseBefore = null;
  pad.addEventListener('pointerdown', (e) => {
    try {
      pad.setPointerCapture(e.pointerId);
    } catch (err) {
      /* a synthetic pointer (tests) can't be captured */
    }
    if (erasing) {
      eraseBefore = { snap: snapshot(), done: false };
      eraseAt(at(e), eraseBefore);
      return;
    }
    current = { color, width: size, fill, points: [at(e)] };
    draw();
  });
  pad.addEventListener('pointermove', (e) => {
    if (erasing && eraseBefore) return eraseAt(at(e), eraseBefore);
    if (!current) return;
    const p = at(e);
    const q = current.points[current.points.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) >= 1.5) {
      current.points.push(p);
      draw();
    }
  });
  const end = () => {
    if (erasing) {
      eraseBefore = null;
      return;
    }
    if (!current) return;
    const before = snapshot();
    strokes.push(current);
    current = null;
    commit(before);
  };
  pad.addEventListener('pointerup', end);
  pad.addEventListener('pointercancel', end);

  addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Escape') return window.noteBridge.cancel();
    if (mod && e.key.toLowerCase() === 'z' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
      e.preventDefault();
      return e.shiftKey ? redo() : undo();
    }
  });

  // ---- sending ----------------------------------------------------------------
  function say(text, error) {
    $('msg').textContent = text;
    $('msg').classList.toggle('error', !!error);
  }
  $('cancel').onclick = () => window.noteBridge.cancel();
  $('go').onclick = async () => {
    if (!strokes.length) return;
    // The PNG the planner sees: the strokes on white.
    const c = document.createElement('canvas');
    c.width = 760;
    c.height = 660;
    const x = c.getContext('2d');
    x.fillStyle = '#ffffff';
    x.fillRect(0, 0, c.width, c.height);
    x.scale(2, 2);
    for (const s of strokes) paint(x, s);
    const png = c.toDataURL('image/png').split(',')[1];
    // The one that flies onto the stage: the strokes alone, on transparent.
    const t = document.createElement('canvas');
    t.width = 760;
    t.height = 660;
    const tx = t.getContext('2d');
    tx.scale(2, 2);
    for (const s of strokes) paint(tx, s);
    const preview = t.toDataURL('image/png').split(',')[1];
    // Where the drawing sits on the note, for the hand-off to the stage.
    const r = pad.getBoundingClientRect();
    $('go').disabled = true;
    say('Sending to Tom…');
    const res = await window.noteBridge.submit({
      title: $('title').value.trim(),
      description: $('desc').value.trim(),
      size: [380, 330],
      strokes,
      png,
      preview,
      box: { x: r.left, y: r.top, w: r.width, h: r.height },
    });
    if (!res || !res.ok) {
      $('go').disabled = false;
      say((res && res.reason) || 'Something went wrong.', true);
    }
  };
  changed();
})();
