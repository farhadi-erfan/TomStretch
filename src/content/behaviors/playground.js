// The playground's scenes on the stage (desktop app only; the main process
// side is desktop/playground). Messages from the main process:
//   PLAYGROUND_INTRO  {note}      Tom comes over to the sticky note and watches you draw
//   PLAYGROUND_CANCEL             the note was closed: he shrugs and goes
//   PLAYGROUND_DRAWN  {png, note, box}   the drawing drops beside him, and a dust
//                                 cloud covers them while it's being made
//   PLAYGROUND_READY  {plan, art, riv, cat, repeat}   the cloud clears and he plays
//   PLAYGROUND_FAILED {error}     the cloud clears and he gives up
//   PLAYGROUND_PLAY   {plan, art, riv, repeat}       a saved drawing: he comes back with it
// The object is a rigkit puppet (its animated SVG); Tom plays his new moves
// from his rebuilt SVG art, swapped in under the cloud.
(function (g) {
  const DP = (g.DeskPet = g.DeskPet || {});

  // Extra states for Tom (the playground's moves): [{name, view, mouth}].
  function addStates(list) {
    for (const st of list || []) DP.STATES[st.name] = { view: st.view, mouth: st.mouth };
    if (DP.RIVE_STATE_IDS) DP.RIVE_STATE_IDS = Object.keys(DP.STATES);
  }

  // Before the stage is made: Tom's art with every drawing's moves, if any.
  DP.loadPlaygroundCat = async function () {
    const bridge = g.deskpetBridge;
    if (!bridge || !bridge.playgroundCat || !DP.characters.cat) return;
    try {
      const r = await bridge.playgroundCat();
      if (!r) return;
      addStates(r.states);
      DP.characters.cat.art = r.art;
      DP.characters.cat.css = r.art.css;
    } catch (e) {
      console.warn('[DeskPet] playground art not loaded:', e && e.message);
    }
  };

  // Swap Tom's art for a new build in place (same spot, state, heading, gaze).
  function swapCatArt(world, cat, art, states) {
    addStates(states);
    const def = cat.def;
    def.art = art;
    def.css = art.css;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(art.css);
    world.stage.root.adoptedStyleSheets = [...world.stage.root.adoptedStyleSheets, sheet];
    if (cat.renderer && cat.renderer.destroy) cat.renderer.destroy();
    cat.renderer = new DP.SvgRigRenderer(def);
    cat.renderer.mount(cat.el);
    const state = cat.state;
    cat.state = null;
    cat.setScale(cat.scale);
    cat.setState(state || 'idle');
    cat.face(cat.dir);
    cat.gaze(0, 0);
  }

  // Over visits and scares, under a break. Later steps outrank earlier ones,
  // so each can take over from the last (watching -> making, or cancelling).
  const PRIORITY = { watch: 2.5, make: 2.6, replay: 2.6 };
  const PX_PER_UNIT = 96 / 120; // Tom's box: 120 rig units -> 96 px at size 1
  const frameMs = (frames) => Math.round((frames / 60) * 1000);

  class Playground {
    constructor(world) {
      this.w = world;
      this.phase = null; // 'drawing' | 'making' | null
      this.made = null; // {resolve} while the cloud waits for the build
    }

    get vw() {
      return window.innerWidth;
    }
    get vh() {
      return window.innerHeight;
    }
    get cat() {
      return this.w.cat;
    }
    get root() {
      return this.w.stage.el;
    }

    onMessage(msg) {
      const t = msg.type;
      if (t === 'PLAYGROUND_INTRO') return this.intro(msg.note);
      if (t === 'PLAYGROUND_CANCEL') return this.cancel();
      if (t === 'PLAYGROUND_DRAWN') return this.drawn(msg);
      if (t === 'PLAYGROUND_READY' || t === 'PLAYGROUND_FAILED') {
        if (this.made) return this.made.resolve(msg);
        if (t === 'PLAYGROUND_READY') return this.replay(msg); // the cloud was interrupted
        return;
      }
      if (t === 'PLAYGROUND_PLAY') return this.replay(msg);
    }

    play(name, fn, priority = PRIORITY.watch) {
      return this.w.behaviors.play(name, priority, fn);
    }

    // ---- watching you draw -----------------------------------------------------------

    intro(note) {
      this.phase = 'drawing';
      this.note = note;
      const { cat, loco } = this.w;
      const leftOf = note.x - cat.w * 0.7;
      const x = leftOf > cat.w ? leftOf : note.x + note.w + cat.w * 0.7;
      this.play('playground', async (s) => {
        if (cat.hidden) loco.enter(cat, x < this.vw / 2 ? -1 : 1);
        await loco.walk(s, cat, x, { state: 'run' });
        cat.face(note.x + note.w / 2 > cat.x ? 1 : -1);
        cat.setState('wave');
        cat.say('Draw me something!', 2600);
        await s.wait(1400);
        cat.setState('look');
        // Eyes on the pencil while you draw.
        while (this.phase === 'drawing') {
          const c = this.w.sensors.cursor;
          if (c && c.seen) cat.lookAt(c.x, c.y);
          await s.wait(120);
        }
      });
    }

    cancel() {
      if (this.phase !== 'drawing') return;
      this.phase = null;
      const { cat, loco } = this.w;
      this.play('playground-cancel', async (s) => {
        cat.setState('confused');
        cat.say('Next time!', 1600);
        await s.wait(1600);
        await loco.exit(s, cat, cat.x < this.vw / 2 ? -1 : 1);
      }, PRIORITY.make);
    }

    // ---- the dust cloud ------------------------------------------------------------

    drawn({ png, note, box }) {
      this.phase = 'making';
      const { cat, loco } = this.w;
      const waiting = new Promise((resolve) => (this.made = { resolve }));
      this.play('playground-make', async (s) => {
        // The drawing comes off the note and drops beside Tom.
        const img = document.createElement('img');
        img.className = 'dp-pg-drawing';
        img.src = 'data:image/png;base64,' + png;
        const nb = box ? { x: note.x + box.x, y: note.y + box.y, w: box.w, h: box.h } : { x: note.x + 20, y: note.y + 60, w: note.w - 40, h: note.h - 200 };
        Object.assign(img.style, { left: nb.x + 'px', top: nb.y + 'px', width: nb.w + 'px', height: nb.h + 'px' });
        this.root.appendChild(img);
        if (cat.hidden) loco.enter(cat, -1);
        const side = cat.x < this.vw / 2 ? 1 : -1;
        const land = Math.max(cat.w * 2, Math.min(this.vw - cat.w * 2, cat.x + side * cat.w * 1.6));
        const size = cat.h * 1.2;
        await this.animate(s, 700, (t) => {
          const e = t * t;
          const cx = nb.x + nb.w / 2 + (land - nb.x - nb.w / 2) * e;
          const cy = nb.y + nb.h / 2 + (this.vh - size / 2 - (nb.y + nb.h / 2)) * e;
          const k = 1 + (size / nb.w - 1) * e;
          img.style.transform = `translate(${cx - nb.x - nb.w / 2}px, ${cy - nb.y - nb.h / 2}px) scale(${k}) rotate(${t * 8}deg)`;
        });
        cat.face(Math.sign(land - cat.x) || 1);
        cat.setState('pounce');
        await s.wait(250);
        // The cloud: Tom and the drawing tumble about in it.
        const mid = (cat.x + land) / 2;
        const cloud = this.dust(mid, Math.max(cat.h, size) * 1.5);
        cat.hide();
        img.style.opacity = '0';
        this.w.sfx.play('squeak');
        const started = Date.now();
        const msg = await Promise.race([waiting, new Promise((r) => setTimeout(() => r({ type: 'PLAYGROUND_FAILED', error: 'it took too long' }), 6 * 60000))]);
        this.made = null;
        s.check();
        if (msg.type === 'PLAYGROUND_FAILED') {
          console.error('[DeskPet] playground failed:', msg.error);
          await s.wait(Math.max(0, 1500 - (Date.now() - started)));
          this.clearDust(cloud);
          img.style.opacity = '1';
          cat.setPos(mid - cat.w * 0.6, 0);
          cat.show();
          cat.setState('embarrassed');
          cat.say("Couldn't do it", 2600);
          await s.wait(2600);
          img.remove();
          this.phase = null;
          return loco.exit(s, cat, cat.x < this.vw / 2 ? -1 : 1);
        }
        // Tom's new moves and the object, swapped in under the cloud.
        if (msg.cat) swapCatArt(this.w, cat, msg.cat.art, msg.cat.states);
        const obj = this.makeObject(msg, mid + side * cat.w * 0.5);
        await s.wait(Math.max(0, 2200 - (Date.now() - started))); // let the cloud have its moment
        this.clearDust(cloud);
        img.remove();
        cat.setPos(mid - side * cat.w * 0.6, 0);
        cat.face(side);
        cat.show();
        obj.show();
        this.phase = null;
        await this.perform(s, msg.plan, obj, msg.repeat || 2);
        await this.outro(s, obj);
      }, PRIORITY.make);
    }

    dust(x, size) {
      const el = document.createElement('div');
      el.className = 'dp-pg-dust';
      Object.assign(el.style, { left: x - size / 2 + 'px', width: size + 'px', height: size * 0.8 + 'px' });
      el.innerHTML = '<i></i><i></i><i></i><i></i><i></i><b>✦</b><b>✷</b><b>!</b><b>✦</b>';
      this.root.appendChild(el);
      return el;
    }

    clearDust(el) {
      el.classList.add('dp-pg-dust-out');
      setTimeout(() => el.remove(), 600);
    }

    // ---- the object --------------------------------------------------------------------

    // A rigkit puppet on the stage, placed by its feet: x across, y above the floor.
    makeObject(msg, x) {
      const box = msg.art.meta.box;
      const scale = this.cat.scale || 1;
      const w = box[0] * PX_PER_UNIT * scale;
      const h = box[1] * PX_PER_UNIT * scale;
      const el = document.createElement('div');
      el.className = 'dp-pg-object dp-hidden';
      Object.assign(el.style, { width: w + 'px', height: h + 'px' });
      this.root.appendChild(el);
      // rigkit's animated SVG; its CSS goes into the stage's shadow root.
      const puppet = g.rigkit.puppet(el, msg.art, { styleRoot: this.w.stage.root, fallback: true });
      const obj = {
        el,
        puppet,
        w,
        h,
        x,
        y: 0,
        rot: 0,
        states: Object.fromEntries(msg.plan.object_states.map((st) => [st.name, st])),
        place: (nx, ny, rot) => {
          obj.x = nx;
          obj.y = ny;
          obj.rot = rot;
          el.style.transform = `translate(${(nx - w / 2).toFixed(1)}px, ${(-ny).toFixed(1)}px) rotate(${rot.toFixed(1)}deg)`;
        },
        show: () => el.classList.remove('dp-hidden'),
        remove: () => {
          puppet.destroy();
          el.remove();
        },
      };
      obj.place(x, 0, 0);
      puppet.setState('idle');
      return obj;
    }

    // ---- playing it out --------------------------------------------------------------

    async animate(s, ms, fn) {
      const t0 = performance.now();
      for (;;) {
        await new Promise((r) => requestAnimationFrame(r));
        s.check();
        const t = Math.min(1, (performance.now() - t0) / Math.max(1, ms));
        fn(t);
        if (t >= 1) return;
      }
    }

    async perform(s, plan, obj, repeat) {
      const tomMs = Object.fromEntries(plan.tom_states.map((st) => [st.name, frameMs(st.frames)]));
      for (let round = 0; round < repeat; round++) {
        // Steps run in order; a step marked parallel starts with the one before.
        const groups = [];
        for (const step of plan.script) {
          if (step.parallel && groups.length) groups[groups.length - 1].push(step);
          else groups.push([step]);
        }
        for (const group of groups) await s.all(group.map((step) => this.step(s, step, obj, tomMs)));
        await s.wait(400);
      }
    }

    async step(s, st, obj, tomMs) {
      const { cat, loco } = this.w;
      const tom = cat.h;
      const away = Math.sign(obj.x - cat.x) || cat.dir; // from Tom towards the object, and on
      const margin = obj.w / 2 + 8;
      const clampX = (x) => Math.max(margin, Math.min(this.vw - margin, x));
      if (st.actor === 'tom') {
        if (st.action === 'goto') {
          let side = st.side === 'left' ? -1 : st.side === 'right' ? 1 : Math.sign(cat.x - obj.x) || -1;
          let x = obj.x + side * (obj.w / 2 + cat.w * 0.32);
          if (x < cat.w / 2 || x > this.vw - cat.w / 2) {
            side = -side;
            x = obj.x + side * (obj.w / 2 + cat.w * 0.32);
          }
          if (Math.abs(x - cat.x) > 4) await loco.run(s, cat, x, { state: 'walk', speed: 320 });
          cat.face(Math.sign(obj.x - cat.x) || 1);
          cat.setState('idle');
          return;
        }
        if (st.action === 'play') {
          cat.setState(st.state);
          return s.wait(st.ms || tomMs[st.state] || 1200);
        }
        if (st.action === 'face') {
          const dir = st.side === 'left' ? -1 : st.side === 'right' ? 1 : st.side === 'away' ? -away : away;
          cat.face(dir);
          return s.wait(st.ms || 150);
        }
        if (st.action === 'say') {
          cat.say(st.text || '!', st.ms || 1800);
          return s.wait(st.ms || 1800);
        }
        if (st.action === 'wait') return s.wait(st.ms || 400);
        return;
      }
      // The object.
      if (st.action === 'play') {
        obj.puppet.setState(st.state);
        const def = obj.states[st.state];
        await s.wait(st.ms || (def ? frameMs(def.frames) : 800));
        if (def && !def.loop) obj.puppet.setState('idle');
        return;
      }
      if (st.action === 'wait') return s.wait(st.ms || 400);
      if (st.action === 'fly') {
        const x0 = obj.x;
        const x1 = clampX(x0 + away * (st.dx || 1.5) * tom);
        const peak = (st.height || 0.8) * tom;
        const ms = st.ms || 900;
        const r0 = obj.rot;
        const spin = st.spin * away;
        await this.animate(s, ms, (t) => obj.place(x0 + (x1 - x0) * t, 4 * peak * t * (1 - t), r0 + spin * t));
        // A couple of small bounces.
        for (const k of [0.25, 0.08]) await this.animate(s, ms * k * 1.4, (t) => obj.place(obj.x, 4 * peak * k * t * (1 - t), obj.rot));
        obj.place(obj.x, 0, ((obj.rot % 360) + 360) % 360);
        return;
      }
      if (st.action === 'roll') {
        const x0 = obj.x;
        const x1 = clampX(x0 + away * (st.dx || 1) * tom);
        const spin = st.spin ? st.spin * away : ((x1 - x0) / Math.max(10, obj.h / 2)) * (180 / Math.PI);
        const r0 = obj.rot;
        await this.animate(s, st.ms || 900, (t) => {
          const e = 1 - (1 - t) * (1 - t);
          obj.place(x0 + (x1 - x0) * e, 0, r0 + spin * e);
        });
        return;
      }
      if (st.action === 'hop') {
        const peak = (st.height || 0.3) * tom;
        await this.animate(s, st.ms || 500, (t) => obj.place(obj.x, 4 * peak * t * (1 - t), obj.rot));
        obj.place(obj.x, 0, obj.rot);
      }
    }

    async outro(s, obj) {
      const { cat, loco } = this.w;
      cat.face(1);
      cat.setState('cheer');
      cat.say('Ta-da!', 1600);
      await s.wait(1600);
      this.w.stage.burst(obj.x, this.vh - obj.y - obj.h / 2);
      obj.remove();
      await s.wait(300);
      await loco.exit(s, cat, cat.x < this.vw / 2 ? -1 : 1);
    }

    // ---- a saved drawing -------------------------------------------------------------

    replay(msg) {
      const { cat, loco } = this.w;
      this.play('playground-replay', async (s) => {
        const side = Math.random() < 0.5 ? -1 : 1;
        const x = this.vw * (0.35 + Math.random() * 0.3);
        const obj = this.makeObject(msg, x);
        if (cat.hidden) loco.enter(cat, side);
        await loco.walk(s, cat, x - side * (obj.w / 2 + cat.w * 0.9), { state: 'run' });
        cat.face(-side);
        cat.setState('look');
        await s.wait(300);
        this.w.stage.burst(obj.x, this.vh - obj.h / 2);
        obj.show();
        cat.setState('startled');
        await s.wait(500);
        await this.perform(s, msg.plan, obj, msg.repeat || 3);
        await this.outro(s, obj);
      }, PRIORITY.replay);
    }
  }

  DP.Playground = Playground;
})(globalThis);
