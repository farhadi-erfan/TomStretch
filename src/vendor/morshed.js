// morshed runtime: shows a character built by `morshed build` in a web page.
// The animated SVG in the art module is the main output: no dependencies,
// and state changes ease over meta.blendMs (110 ms by default), the way Rive
// cross-fades. With the Rive export on (morshed build --rive) it can play the
// .riv instead, through the Rive web runtime (@rive-app/canvas, global `rive`).
//
//   <script src="morshed.js"></script>
//   <script src="build/cat.morshed.js"></script>          <!-- the art: morshed.art.cat -->
//   const cat = morshed.puppet(el, morshed.art.cat);                                   // the SVG
//   const cat = morshed.puppet(el, morshed.art.cat, { riv: 'build/cat.riv', strict: true });  // the Rive export
//   cat.setState('walk');  cat.set('dir', -1);  cat.set('lookX', 80);  cat.set('holding', true);
//
// With { riv }, strict: true (use it in development and tests) makes a
// missing Rive runtime, a load error, a load slower than strictTimeout (ms,
// default 8000) or a .riv whose stamp (<riv>.json) doesn't match the art an
// error: console.error, opts.onError(error), and a red marker over the
// character. Without strict, those fall back to the SVG with a console.warn.
// opts.blendMs overrides how long state changes ease (0: snap).
//
// The container decides the size: the character's box fills its width
// (height follows the box's proportions). art.meta.anchor says which point of
// the box is the character's place: 'bottom' (its feet, on the bottom edge) or
// 'center' (top-down characters and props); puppet.anchor repeats it. Squashes,
// tails and raised arms may draw outside the box.
(function (g) {
  'use strict';
  const rk = (g.morshed = g.rigkit = g.morshed || g.rigkit || {});
  rk.art = rk.art || {};

  const styled = new WeakMap(); // root (document or shadow root) -> Set(names)
  // Puppets with dynamic layers: reshapeAll() draws them at once after a seek.
  const shaped = new Set();
  rk.reshapeAll = () => { for (const p of shaped) p.reshape(); };
  function addStyle(root, art) {
    const seen = styled.get(root) || new Set();
    styled.set(root, seen);
    if (seen.has(art.meta.name)) return;
    seen.add(art.meta.name);
    const style = document.createElement('style');
    style.textContent = art.css;
    (root.head || root).appendChild(style);
  }

  // Whether a toggle input is on for value v.
  function toggleOn(when, v) {
    const [op, x] = when;
    switch (op) {
      case 'equal': return v === x;
      case 'notEqual': return v !== x;
      case 'lessThan': return v < x;
      case 'lessThanOrEqual': return v <= x;
      case 'greaterThan': return v > x;
      case 'greaterThanOrEqual': return v >= x;
    }
    return false;
  }

  // The container must be a positioning box for the canvas and the marker. A
  // container not in the page yet has no computed position, so check for the
  // positioned values rather than for 'static'.
  function positioned(el) {
    if (!['relative', 'absolute', 'fixed', 'sticky'].includes(getComputedStyle(el).position)) el.style.position = 'relative';
  }

  // A failure that strict mode reports loudly (and normal mode quietly).
  function fail(el, opts, message, err) {
    const e = err instanceof Error ? err : new Error(message);
    if (!(err instanceof Error)) e.cause = err;
    e.message = `[morshed] ${message}`;
    if (opts.strict) {
      console.error(e.message, err || '');
      if (el && !el.querySelector('.morshed-error')) {
        positioned(el);
        const m = document.createElement('div');
        m.className = 'morshed-error';
        m.setAttribute('role', 'alert');
        m.textContent = message;
        m.style.cssText = 'position:absolute;inset:0;border:3px solid #d0021b;background:rgba(208,2,27,.12);color:#8a0010;font:700 11px/1.3 system-ui,sans-serif;padding:4px;z-index:2147483647;overflow:hidden;pointer-events:none';
        el.appendChild(m);
      }
    } else console.warn(e.message + ' Showing the SVG fallback.', err || '');
    if (opts.onError) opts.onError(e);
    return e;
  }

  const EASED = ['translate', 'rotate', 'scale', 'opacity', 'transform']; // what a part's animation sets

  // A near colour on the far side, darkened as the build does (js/lib/paint.js).
  const farther = (c, t) => (/^#[0-9a-f]{6}$/i.test(c) ? '#' + [1, 3, 5].map((k, i) => Math.round(parseInt(c.slice(k, k + 2), 16) * (1 - t) + [26, 8, 6][i] * t).toString(16).padStart(2, '0')).join('') : c);
  class SvgPuppet {
    constructor(el, art, opts = {}) {
      this.el = el;
      this.art = art;
      this.kind = 'svg';
      this.anchor = art.meta.anchor || 'bottom';
      addStyle(opts.styleRoot || el.getRootNode() || document, art);
      el.insertAdjacentHTML('beforeend', art.svg);
      this.svg = el.lastElementChild;
      this.svg.style.cssText = 'display:block;width:100%;height:auto;overflow:visible';
      this.state = art.meta.states[0];
      this.blendMs = opts.blendMs; // override meta.blendMs (0: snap)
      for (const [name, def] of Object.entries(art.meta.inputs)) if (def.default != null) this.set(name, def.default);
      // Dynamic layers (meta.dynamic): parts whose drawing blends key shapes by
      // amounts the CSS animates (--rk-k-<key> on the part); reshaped each frame.
      this._dyn = [];
      for (const [part, d] of Object.entries(art.meta.dynamic || {})) {
        const el = this.svg.querySelector(`g.p-${part}`);
        if (!el) continue;
        const shapes = [];
        for (const [i, attrs] of Object.entries(d.shapes)) {
          const sh = this.svg.querySelector(`[data-rk-s="${part}:${i}"]`);
          if (sh) shapes.push({ el: sh, attrs: Object.entries(attrs).map(([a, g]) => ({ a, bits: g.tmpl.split('#'), base: g.base, keys: g.keys })) });
        }
        if (shapes.length) this._dyn.push({ el, keys: d.keys, shapes, was: '' });
      }
      if (this._dyn.length) shaped.add(this);
      if (this._dyn.length && typeof requestAnimationFrame === 'function') {
        const tick = () => { if (!this._dyn) return; this.reshape(); this._raf = requestAnimationFrame(tick); };
        this._raf = requestAnimationFrame(tick);
      }
    }
    // Dynamic layers to the amounts the CSS shows now (each frame by itself;
    // call it after seeking paused animations to draw that moment at once).
    reshape() {
      for (const d of this._dyn || []) {
        const cs = getComputedStyle(d.el);
        const w = d.keys.map((k) => { const v = parseFloat(cs.getPropertyValue(`--rk-k-${k}`)); return Number.isFinite(v) ? v : 0; });
        const sig = w.map((v) => v.toFixed(4)).join(',');
        if (sig === d.was) continue;
        d.was = sig;
        for (const sh of d.shapes) for (const at of sh.attrs) {
          let out = at.bits[0];
          for (let i = 0; i < at.base.length; i++) {
            let v = at.base[i];
            for (let j = 0; j < d.keys.length; j++) { const kn = at.keys[d.keys[j]]; if (w[j] && kn) v += (kn[i] - at.base[i]) * w[j]; }
            out += Math.round(v * 1000) / 1000 + at.bits[i + 1];
          }
          sh.el.setAttribute(at.a, out);
        }
      }
    }
    // Colour slots (morshed parts <char> slot): {hair: 'red'} picks an option,
    // {hair: ['#b8432f', '#7a2a1d']} gives colours; null puts a slot back as drawn.
    setColors(map) {
      const slots = this.art.meta.colors || {};
      for (const [name, pick] of Object.entries(map || {})) {
        const sl = slots[name];
        if (!sl) throw new Error(`${this.art.meta.name} has no colour slot "${name}" (${Object.keys(slots).join(', ') || 'none'})`);
        const list = pick == null ? [] : Array.isArray(pick) ? pick : sl.options[pick] || (/^#/.test(pick) ? [pick] : null);
        if (!list) throw new Error(`${name} has no option "${pick}" (${Object.keys(sl.options).join(', ')})`);
        const set = (k, v) => { if (v) this.svg.style.setProperty(k, v); else this.svg.style.removeProperty(k); };
        const far = sl.far && typeof pick === 'string' ? sl.far[pick] : null; // the look's far side; colours given by hand are darkened
        sl.colors.forEach((c, i) => {
          set(`--rk-c-${name}-${i}`, list[i]);
          if (sl.far) set(`--rk-c-${name}-${i}-far`, far ? far[i] : list[i] ? farther(list[i], sl.shade) : null);
        });
      }
      return this;
    }
    // A random option for every slot (or the ones named): one look per NPC.
    randomColors(only, rand = Math.random) {
      const slots = this.art.meta.colors || {}, picked = {};
      for (const [name, sl] of Object.entries(slots)) {
        if (only && !only.includes(name)) continue;
        const opts = Object.keys(sl.options);
        if (opts.length) picked[name] = opts[Math.floor(rand() * opts.length)];
      }
      this.setColors(picked);
      return picked;
    }
    setState(name) {
      if (!this.art.meta.states.includes(name)) throw new Error(`${this.art.meta.name} has no state "${name}"`);
      if (name === this.state && this.svg.dataset.state === name) return;
      this.state = name;
      this._ease(() => (this.svg.dataset.state = name));
    }
    // Make a change (a new state, a toggle, a view) without a snap: note each
    // part's pose as it is now, make the change, then ease from the noted pose
    // into whatever the CSS now animates, over meta.blendMs (Rive cross-fades
    // the same way). The easing animation has only its starting keyframe, so
    // it ends on the live value of the new animation, not a frozen copy.
    _ease(change, own) {
      const noted = this._note(own);
      this._drop(noted);
      change();
      this._start(this._aims(noted), noted);
    }
    // Its steps, apart, so a stage can take many characters through them
    // together (each step reads or writes, never both: reads after a write
    // make the browser work out every style again).
    _note(own) {
      const ms = own != null ? own : this.blendMs != null ? this.blendMs : this.art.meta.blendMs != null ? this.art.meta.blendMs : 110;
      const els = ms > 0 && this.svg.isConnected && typeof Element.prototype.animate === 'function' ? this.svg.querySelectorAll('g[class^="p-"]') : [];
      const before = [];
      for (const el of els) {
        const cs = getComputedStyle(el);
        before.push([el, EASED.map((k) => cs[k])]);
      }
      return { ms, before, old: this._easing || [] };
    }
    _drop(noted) { for (const a of noted.old) a.cancel(); }
    _aims(noted) {
      const aims = [];
      for (const [el, was] of noted.before) {
        const cs = getComputedStyle(el);
        const from = {};
        EASED.forEach((k, i) => {
          if (k !== 'rotate' && cs[k] !== was[i]) from[k] = was[i] === 'none' && k !== 'transform' ? (k === 'scale' ? '1' : '0px') : was[i];
        });
        const left = (parseFloat(was[1]) || 0) - (parseFloat(cs.rotate) || 0);
        if (Object.keys(from).length || Math.abs(left) > 1e-3) aims.push([el, from, left]);
      }
      return aims;
    }
    _start(aims, { ms }) {
      this._easing = [];
      const how = { duration: ms, easing: 'ease-in-out' };
      for (const [el, from, left] of aims) {
        if (Object.keys(from).length) this._easing.push(el.animate([{ ...from, offset: 0 }], how));
        // The turn it still has to make goes on top, as a transform that runs
        // out: Chrome (seen in 159) loses part of a running animation's rotate
        // under a second animation of rotate, so the part would jump.
        if (Math.abs(left) > 1e-3) this._easing.push(el.animate([{ transform: `rotate(${left}deg)` }, { transform: 'rotate(0deg)' }], { ...how, composite: 'add' }));
      }
    }
    // An input's own transition (meta.inputs[name].blendMs, or opts.blendMs
    // here; 0 snaps, e.g. a facing flip) is apart from state changes; the
    // running clip keeps its phase either way.
    set(name, value, opts = {}) {
      const def = this.art.meta.inputs[name];
      if (!def) throw new Error(`${this.art.meta.name} has no input "${name}"`);
      const own = opts.blendMs != null ? opts.blendMs : def.blendMs;
      if (def.views) {
        const v = String(Math.max(0, Math.min(def.views.length - 1, Math.round(value))));
        if (this.svg.getAttribute(`data-${name}`) !== v) this._ease(() => this.svg.setAttribute(`data-${name}`, v), own);
      } else if (def.toggle) {
        const v = toggleOn(def.toggle.when, value) ? 'on' : 'off';
        if (this.svg.getAttribute(`data-${name}`) !== v) this._ease(() => this.svg.setAttribute(`data-${name}`, v), own);
      } else if (def.blend) {
        const t = (value - def.blend.from) / (def.blend.to - def.blend.from);
        this.svg.style.setProperty(`--rk-${name}`, String(Math.max(0, Math.min(1, t))));
      }
    }
    destroy() {
      if (this._raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this._raf);
      this._dyn = null;
      shaped.delete(this);
      this.svg.remove();
    }
  }

  // Draws the .riv on a canvas lined up with the character's box (the
  // artboard has room round the box: meta.rive.frame). Shows the SVG until
  // the file has loaded, and keeps it if loading fails.
  class RivePuppet {
    constructor(el, art, opts) {
      const R = opts.rive || g.rive;
      if (!R) throw new Error('morshed: the Rive runtime (global `rive`) is not loaded');
      this.opts = opts;
      this.el = el;
      this.art = art;
      this.kind = 'rive';
      this.anchor = art.meta.anchor || 'bottom';
      this.values = {};
      this.fallback = new SvgPuppet(el, art, opts);
      positioned(el);
      const f = art.meta.rive.frame;
      const k = 100 / f.box[0];
      this.canvas = document.createElement('canvas');
      Object.assign(this.canvas.style, {
        position: 'absolute', bottom: -((f.bottom || 0) / f.box[1]) * 100 + '%', pointerEvents: 'none',
        // Widths are shares of the box's width (the container's), heights of
        // the box's height (the SVG's, which sets the container's height).
        left: -f.left * k + '%', width: f.width * k + '%',
        height: (f.height / f.box[1]) * 100 + '%',
        visibility: 'hidden',
      });
      el.appendChild(this.canvas);
      const src = typeof opts.riv === 'string' ? { src: opts.riv } : { buffer: opts.riv };
      this.rive = new R.Rive({
        ...src,
        canvas: this.canvas,
        artboard: art.meta.rive.artboard,
        stateMachines: art.meta.rive.stateMachine, // the older name: works on every runtime version
        autoplay: true,
        autoBind: true,
        layout: new R.Layout({ fit: R.Fit.Contain, alignment: R.Alignment.BottomCenter }),
        onLoad: () => {
          clearTimeout(this._timer);
          this.vmi = this.rive.viewModelInstance || null;
          this.loaded = true;
          this._resize();
          for (const [k, v] of Object.entries(this.values)) this._apply(k, v);
          this.canvas.style.visibility = 'visible';
          this.fallback.svg.style.visibility = 'hidden';
          if (opts.onLoad) opts.onLoad(this);
        },
        onLoadError: (e) => {
          clearTimeout(this._timer);
          this.canvas.remove();
          this.kind = 'svg';
          this.error = fail(el, opts, `could not load the Rive file for ${art.meta.name} (${typeof opts.riv === 'string' ? opts.riv : 'buffer'})`, e);
        },
      });
      if (opts.strict) {
        this._timer = setTimeout(() => {
          if (!this.loaded && this.kind === 'rive') this.error = fail(el, opts, `the Rive file for ${art.meta.name} didn't load within ${opts.strictTimeout || 8000} ms`);
        }, opts.strictTimeout || 8000);
      }
      // Does the .riv come from the same scene as this art? Its stamp says.
      const want = art.meta.rive && art.meta.rive.scene;
      if (want && typeof opts.riv === 'string' && g.fetch) {
        g.fetch(opts.riv.replace(/([?#].*)?$/, '.json$1'), { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .then((s) => {
            if (!s) {
              if (opts.strict) this.error = fail(el, opts, `no stamp next to ${opts.riv}: publish it with morshed build`);
            } else if (s.scene !== want) {
              this.error = fail(el, opts, `${opts.riv} doesn't match ${art.meta.name}'s art (published ${s.published}): run morshed build`);
              this.stale = true;
            }
          })
          .catch(() => {});
      }
      this._ro = new ResizeObserver(() => this._resize());
      this._ro.observe(el);
      this.state = art.meta.states[0];
      for (const [name, def] of Object.entries(art.meta.inputs)) if (def.default != null) this.values[name] = def.default;
    }
    _resize() {
      if (!this.loaded) return;
      const dpr = g.devicePixelRatio || 1;
      const r = this.canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width * dpr));
      const h = Math.max(1, Math.round(r.height * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
        this.rive.resizeToCanvas();
      }
    }
    _apply(name, value) {
      if (!this.vmi) return;
      try {
        const p = typeof value === 'boolean' ? this.vmi.boolean(name) : this.vmi.number(name);
        if (p) p.value = value;
      } catch (e) {
        /* no such property */
      }
    }
    setState(name) {
      this.fallback.setState(name);
      this.state = name;
      this.values.state = this.art.meta.states.indexOf(name);
      this._apply('state', this.values.state);
    }
    set(name, value) {
      this.fallback.set(name, value);
      this.values[name] = value;
      this._apply(name, value);
    }
    // Colour slots are an SVG feature: the Rive export draws as drawn.
    setColors(map) { this.fallback.setColors(map); return this; }
    randomColors(only, rand) { return this.fallback.randomColors(only, rand); }
    destroy() {
      clearTimeout(this._timer);
      this._ro.disconnect();
      try {
        this.rive.cleanup();
      } catch (e) {
        /* already gone */
      }
      this.canvas.remove();
      this.fallback.destroy();
    }
  }

  // opts.riv: URL or ArrayBuffer of the .riv (the Rive export; needs the Rive
  //           runtime). Without it, the animated SVG: morshed's main output.
  // opts.strict: with riv, report a missing or failing Rive loudly (dev, tests).
  // opts.onError(error), opts.onLoad(puppet), opts.strictTimeout (ms).
  // opts.blendMs: how long state changes ease (default meta.blendMs; 0 snaps).
  // opts.styleRoot: where the SVG's <style> goes (a shadow root, say);
  //           defaults to the container's document or shadow root.
  rk.puppet = (el, art, opts = {}) => {
    if (opts.riv && (opts.rive || g.rive)) return new RivePuppet(el, art, opts);
    const p = new SvgPuppet(el, art, opts);
    if (opts.riv) p.error = fail(el, opts, `the Rive runtime (global \`rive\`) isn't loaded, so ${art.meta.name} can't show its .riv`);
    return p;
  };
  rk.SvgPuppet = SvgPuppet;
  rk.RivePuppet = RivePuppet;
})(typeof globalThis !== 'undefined' ? globalThis : window);
