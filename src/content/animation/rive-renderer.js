// Rive renderer: draws a character from a .riv file instead of the SVG rig.
// Implements the same contract as SvgRigRenderer (see character.js), so
// scenes, locomotion and the break system do not know the difference.
//
// It is used when BOTH are present: the Rive runtime (global `rive`) and the
// character's .riv file. The desktop app always ships both; the SVG rig is a
// fallback for real emergencies in a released app (a file that won't load, a
// canvas that stays blank on some graphics setups) and the user's "Simple art"
// choice. Running from source (deskpetBridge.strictArt: npm start, the smoke
// test) there is no quiet fallback: a missing file or a Rive failure is
// reported as an error and the Rive canvas stays, so it gets fixed (usually:
// `rive login`, then `npm run rive`) instead of testing the SVG by mistake.
//
// What the .riv must contain is documented in assets/rive/README.md. In short:
// one state machine driven by the values below. Each can be either a property
// of the artboard's default view model (Rive's data binding, the current way)
// or a state machine input of the same name (the older way); any that are
// missing are ignored:
//   state    Number   index of the animation state, see DP.RIVE_STATE_IDS
//   dir      Number   +1 heading right, -1 heading left
//   lookX    Number   gaze, 0 (left) .. 100 (right), 50 straight ahead
//   lookY    Number   gaze, 0 (up) .. 100 (down), 50 straight ahead
//   holding  Boolean  a paw is raised to hold a sign
(function (g) {
  const DP = (g.DeskPet = g.DeskPet || {});

  // The state input's value is the position of the state's name in this list.
  DP.RIVE_STATE_IDS = Object.keys(DP.STATES);

  const strict = () => !!(g.deskpetBridge && g.deskpetBridge.strictArt);
  const MAX_CANVAS = 2048; // px on the long side, however far the cat zooms
  const LOAD_TIMEOUT = 8000; // ms for a .riv to load before giving up on it

  // Both ways of driving a file are supported; don't nag about the older one.
  if (g.rive && g.rive.Rive) g.rive.Rive.suppressDeprecationWarnings = ['state-machine-inputs'];

  class RiveRenderer {
    constructor(def) {
      this.def = def;
      this.inputs = {};
      this.values = {}; // last value asked for, replayed once the file loads
      this.loaded = false;
    }

    mount(el) {
      this.el = el;
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'dp-rive';
      // The artboard can be bigger than the character's box (room for tails,
      // squashes and leans): cfg.frame gives the box's place inside it, in
      // artboard units. The canvas is sized and offset so the box lines up.
      const frame = this.def.rive.frame;
      if (frame) {
        const k = 100 / frame.box[0]; // percent of the character's box per artboard unit
        Object.assign(this.canvas.style, {
          position: 'absolute',
          width: frame.width * k + '%',
          height: (frame.height * k * frame.box[0]) / frame.box[1] + '%',
          left: -frame.left * k + '%',
          bottom: '0',
        });
      }
      el.prepend(this.canvas);
      this._resize(1);

      const { rive } = g;
      const cfg = this.def.rive;
      this.rive = new rive.Rive({
        buffer: cfg.buffer,
        canvas: this.canvas,
        artboard: cfg.artboard,
        stateMachine: cfg.stateMachine,
        autoplay: true,
        autoBind: true, // bind the default view model, if the file has one
        layout: new rive.Layout({ fit: rive.Fit.Contain, alignment: rive.Alignment.BottomCenter }),
        onLoad: () => {
          if (this.fb) return; // already switched to the simple drawing
          clearTimeout(this._loadTimer);
          this.loaded = true;
          this._resize(this.zoom || 1);
          this.vmi = this.rive.viewModelInstance || null;
          try {
            for (const input of this.rive.stateMachineInputs(cfg.stateMachine) || []) this.inputs[input.name] = input;
          } catch (e) {
            /* file uses data binding only */
          }
          for (const name of Object.keys(this.values)) this._set(name, this.values[name]);
        },
        onLoadError: (e) => this._fallBack('could not load ' + cfg.file + ': ' + (e && (e.data || e.type || e))),
      });
      // A file that never finishes loading, or a canvas that stays empty while
      // the pet is on screen (seen on some Windows graphics setups), means
      // the pet would be invisible: switch to the SVG drawing instead.
      this._loadTimer = setTimeout(() => this.loaded || this._fallBack('load timed out'), LOAD_TIMEOUT);
      this._watchBlank();
    }

    _watchBlank() {
      let shown = 0;
      let checks = 0;
      const tick = () => {
        if (this.fb || checks >= 20) return;
        const r = this.el.getBoundingClientRect();
        const onScreen = r.width > 0 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight && getComputedStyle(this.el).visibility !== 'hidden';
        shown = this.loaded && onScreen ? shown + 1 : 0;
        if (shown >= 2) {
          // Rive draws with a 2D context here; null means it chose WebGL and
          // its pixels can't be read this way, so trust it.
          checks++;
          let ctx = null;
          try {
            ctx = this.canvas.getContext('2d');
          } catch (e) {
            ctx = null;
          }
          if (!ctx) return;
          const { width: w, height: h } = this.canvas;
          const data = ctx.getImageData(0, 0, w, h).data;
          for (let i = 3; i < data.length; i += 16) if (data[i]) return; // something drawn: fine, stop watching
          if (checks >= 2) return this._fallBack('canvas stayed empty');
        }
        this._blankTimer = setTimeout(tick, 1500);
      };
      this._blankTimer = setTimeout(tick, 1500);
    }

    // Take this renderer off its element (before mounting another).
    destroy() {
      clearTimeout(this._loadTimer);
      clearTimeout(this._blankTimer);
      try {
        if (this.rive) this.rive.cleanup();
      } catch (e) {
        /* already gone */
      }
      if (this.canvas) this.canvas.remove();
      if (this.fb && this.fb.puppet) this.fb.puppet.destroy();
      this.fb = { setState() {}, setFacing() {}, lookAt() {}, setHolding() {} }; // inert from now on
    }

    _fallBack(why) {
      if (this.fb) return;
      if (strict()) {
        // From source: report it, keep Rive, don't hide the problem.
        clearTimeout(this._loadTimer);
        clearTimeout(this._blankTimer);
        this.el.dataset.riveError = why;
        console.error('[DeskPet] Rive failed for', this.def.rive.file, '-', why, '- no SVG fallback when running from source; fix the .riv (rive login, then npm run rive)');
        return;
      }
      console.warn('[DeskPet] Rive art not shown for', this.def.rive.file, '-', why, '- using the simple drawing');
      clearTimeout(this._loadTimer);
      clearTimeout(this._blankTimer);
      try {
        if (this.rive) this.rive.cleanup();
      } catch (e) {
        /* already gone */
      }
      this.canvas.remove();
      this.fb = new DP.SvgRigRenderer(this.def);
      this.fb.mount(this.el);
      const v = this.values;
      if (this._state) this.fb.setState(this._state, DP.STATES[this._state]);
      if ('dir' in v) this.fb.setFacing(v.dir);
      if ('lookX' in v) this.fb.lookAt((v.lookX - 50) / 50, (v.lookY - 50) / 50);
      if ('holding' in v) this.fb.setHolding(v.holding);
    }

    _set(name, value) {
      this.values[name] = value;
      if (this.fb) return;
      // Data-bound property first, then a state machine input of that name.
      let target = null;
      if (this.vmi) {
        try {
          target = typeof value === 'boolean' ? this.vmi.boolean(name) : this.vmi.number(name);
        } catch (e) {
          target = null;
        }
      }
      target = target || this.inputs[name];
      if (target) target.value = value;
    }

    // Size the drawing surface for the character's current scale, from our own
    // numbers. (Rive's resizeDrawingSurfaceToCanvas measures the canvas on
    // screen instead, which is 0x0 while a pet is off stage: a size change
    // made then left the pet invisible on Windows.)
    _resize(zoom) {
      if (this.fb) return;
      this.zoom = zoom;
      const dpr = g.devicePixelRatio || 1;
      const f = this.def.rive.frame;
      // CSS size of the canvas at zoom 1.
      const w = f ? (this.def.width * f.width) / f.box[0] : this.def.width;
      const h = f ? (this.def.height * f.height) / f.box[1] : this.def.height;
      const k = Math.min(zoom * dpr, MAX_CANVAS / Math.max(w, h));
      const cw = Math.max(1, Math.round(w * k));
      const ch = Math.max(1, Math.round(h * k));
      if (this.canvas.width !== cw) this.canvas.width = cw;
      if (this.canvas.height !== ch) this.canvas.height = ch;
      if (!this.loaded) return;
      this.rive.devicePixelRatioUsed = k / zoom;
      this.rive.resizeToCanvas();
      this.rive.drawFrame();
    }

    // The pet just came on stage: Rive may have re-measured the canvas while
    // it was hidden or appearing, so put our size back once it is laid out.
    refresh() {
      if (this.fb || !this.loaded) return;
      requestAnimationFrame(() => this._resize(this.zoom || 1));
    }

    setState(name, meta) {
      this._state = name;
      if (this.fb) return this.fb.setState(name, meta || DP.STATES[name]);
      this.el.dataset.state = name; // handy for debugging and tests
      this._set('state', DP.RIVE_STATE_IDS.indexOf(name));
    }
    setFacing(dir) {
      if (this.fb) this.fb.setFacing(dir);
      this._set('dir', dir);
    }
    lookAt(lx, ly) {
      if (this.fb) this.fb.lookAt(lx, ly);
      this._set('lookX', 50 + lx * 50); // lx, ly: -1..1
      this._set('lookY', 50 + ly * 50);
    }
    // Optional parts of the contract:
    setHolding(on) {
      if (this.fb) this.fb.setHolding(on);
      this._set('holding', !!on);
    }
    setZoom(zoom) {
      this._resize(zoom);
    }
  }

  // Fetch each character's .riv (if the shell can supply files and the runtime
  // is loaded). Characters without one keep the SVG rig; running from source
  // that is an error (unless the user chose Simple art).
  DP.loadRiveAssets = async function (settings = {}) {
    const bridge = g.deskpetBridge;
    if (!bridge || !bridge.readAsset) return; // the Chrome extension: SVG by design
    const missing = (why) => {
      if (bridge.strictArt && !settings.simpleArt) console.error('[DeskPet] no Rive art:', why, '- no SVG fallback when running from source; run `rive login`, then `npm run rive`');
    };
    if (!g.rive) return missing('the Rive runtime did not load');
    for (const def of Object.values(DP.characters)) {
      if (!def.rive) continue;
      try {
        const bytes = await bridge.readAsset(def.rive.file);
        if (bytes) def.rive.buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        else missing(`assets/rive/${def.rive.file} could not be read`);
      } catch (e) {
        missing(`assets/rive/${def.rive.file} could not be read (${e && e.message})`);
      }
    }
  };

  DP.rendererFor = function (def) {
    return g.rive && def.rive && def.rive.buffer ? new RiveRenderer(def) : new DP.SvgRigRenderer(def);
  };

  // Extra states (the playground's moves for Tom), appended in the order his
  // .riv numbers them: [{name, view, mouth}].
  DP.addStates = function (list) {
    for (const st of list || []) DP.STATES[st.name] = { view: st.view, mouth: st.mouth };
    DP.RIVE_STATE_IDS = Object.keys(DP.STATES);
  };

  // Load the playground's states before the characters are made (desktop).
  DP.loadExtraStates = async function () {
    const bridge = g.deskpetBridge;
    if (!bridge || !bridge.playgroundStates) return;
    try {
      DP.addStates(await bridge.playgroundStates());
    } catch (e) {
      /* no playground yet */
    }
  };

  // Swap a character's .riv for a new one (the playground's rebuilt Tom), in
  // place: same position, state, heading and gaze.
  DP.swapRiveArt = function (character, bytes, states) {
    DP.addStates(states);
    const def = character.def;
    def.rive.buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const old = character.renderer;
    if (old && old.destroy) old.destroy();
    character.renderer = DP.rendererFor(def);
    character.renderer.mount(character.el);
    const state = character.state;
    character.state = null;
    character.setScale(character.scale);
    character.setState(state || 'idle');
    character.face(character.dir);
    character.gaze(0, 0);
  };

  DP.RiveRenderer = RiveRenderer;
})(globalThis);
