// Interaction logic: the pair's drop-in visits. The pair does not live on
// screen; they drop in for a scene and leave again.
//
// *What* happens and *when* is behavior/pair.json: a state machine (rigkit's
// behavior format, edited in the studio's Behavior tab, built into
// pair.rigkit.js) that rigkit's runner plays. This file supplies what only the
// app can do, as the actions that file calls (enter, approach the pointer,
// leap, exit...), feeds it events (visit-time, shake, return, perch-lost) and
// vars, and runs each scene under the Director so the break and the
// playground can still take over. Characters only move through Locomotion
// (run, jump, climb, fall - never float).
//
// Priorities (higher interrupts lower; the nodes' priorities in pair.json):
//   1 visits (chase, wrong-mouse gag, nap)   1.5 welcome back
//   2 scared by the pointer                  2.5+ playground   3 break sequence
(function (g) {
  const DP = (g.DeskPet = g.DeskPet || {});

  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const LEAP = 230; // how far above its feet a character can leap at the pointer

  // Old scene names (the tray menu, the demo page) -> nodes of pair.json.
  const SCENES = { wrongMouse: 'wrong-mouse', chaseThrough: 'chase', napVisit: 'nap', hello: 'hello' };

  class Behaviors {
    constructor(world) {
      this.w = world;
      this.running = false;
      this.lastGag = 0;
      this.holding = false; // the cat is clinging to the user's pointer
      this.current = null; // the scene the runner is playing on the Director: {s, priority}
      this.pending = {}; // actions that ran on, by actor (approach)
      this.perchLostFns = []; // others who want to know (the break's question)

      this.doc = g.rigkit && g.rigkit.behaviors && g.rigkit.behaviors.pair;
      if (!this.doc || !g.rigkit.behavior) throw new Error('behavior/pair.json is not built (npm run art), or rigkit-behavior.js is not loaded');
      this.runner = g.rigkit.behavior(this.doc, { actors: { cat: world.cat, mouse: world.mouse }, actions: this.actions() });
      this.runner.on('node', (name) => this.onNode(name));
      this.runner.on('error', (e) => {
        if (typeof e !== 'symbol') console.warn('[DeskPet] behavior:', this.runner.node, e); // a symbol: the Director cancelled the scene
      });

      const { sensors, director, terrain } = world;
      sensors.on('cursor', (c) => this.onCursor(c));
      sensors.on('shake', () => this.onShake());
      sensors.on('button-click', () => this.onButtonClick());
      sensors.on('return', (e) => this.onReturn(e));
      terrain.on(() => this.onTerrain());
      director.onIdle = () => this.scheduleVisit();
    }

    get chars() {
      return [this.w.cat, this.w.mouse];
    }
    get vw() {
      return window.innerWidth;
    }
    get vh() {
      return window.innerHeight;
    }

    start() {
      if (this.running) return;
      this.running = true;
      for (const c of this.chars) c.hide(); // off-stage until a scene brings them on
      this.runner.start();
      this.scheduleVisit(2500); // say hello soon after launch
    }

    // The visit pace changed in settings: start counting again from now.
    setPace() {
      if (this.running) this.scheduleVisit();
    }

    // Drop-in visits (and the welcome back) are off; they only come for breaks.
    get visitsOff() {
      return !(DP.settings.visitPace(this.w.settings) > 0);
    }

    stop() {
      this.running = false;
      clearTimeout(this.visitTimer);
      this.current = null;
      this.runner.stop();
      this.w.director.stop();
      this.release();
      for (const c of this.chars) {
        c.stop();
        c.hide();
      }
    }

    // Drop every hold a scene may have left behind (used when one scene
    // interrupts another).
    release() {
      this.holding = false;
      for (const c of this.chars) {
        c.perch = null;
        c.perchLost = false;
        c.gazeLock = false;
        c.hush();
      }
    }

    // Everyone still on stage walks off.
    async leaveStage(s, side, opts) {
      const { loco } = this.w;
      await s.all(this.chars.filter((c) => !c.hidden).map((c) => loco.exit(s, c, side, opts)));
    }

    // ---- the runner and the Director ------------------------------------------

    // The runner moved to a node. A node above priority 0 is part of a scene,
    // which runs as one routine on the Director (so a break or the playground
    // can take over, and a lower-priority scene can't start over them):
    //   - a higher priority than the scene playing interrupts it (a new routine);
    //   - the same or lower carries on the same scene (visit -> pick -> chase);
    //   - priority 0 (offstage) ends it.
    onNode(name) {
      const prio = +((this.doc.nodes[name] || {}).priority) || 0;
      const { director } = this.w;
      const sc = this.current;
      if (sc && prio > 0 && prio <= sc.priority) {
        director.name = name; // carry on (shows in the smoke test's log)
        return;
      }
      if (sc) {
        this.current = null;
        this.holding = false;
        director.stop();
        sc.resolve();
      }
      if (prio <= 0) {
        this.scheduleVisit();
        return;
      }
      const next = { priority: prio };
      const started = director.play(
        name,
        prio,
        (s) => {
          next.s = s;
          this.release();
          this.current = next;
          return new Promise((resolve) => (next.resolve = resolve));
        },
        {
          // A break, the playground or a test scene took over.
          onCancel: () => {
            if (this.current !== next) return;
            this.current = null;
            this.holding = false;
            this.runner.goto(this.doc.start);
          },
        }
      );
      if (!started) this.runner.goto(this.doc.start); // something bigger is playing
    }

    // The values the behavior's conditions test.
    updateVars() {
      const { settings, sensors } = this.w;
      const r = this.runner;
      r.set('helloReady', !!(settings.cursorGag && sensors.cursor.seen));
      r.set('gagReady', !!(settings.cursorGag && this.cursorReachable() && Date.now() - this.lastGag > 60000));
      r.set('napSpot', !!this.napSpot());
      r.set('onStage', this.chars.some((c) => !c.hidden));
    }

    // Play one scene now (the tray menu, the demo page): a node of pair.json,
    // or its old name.
    scene(name) {
      const node = SCENES[name] || name;
      if (!this.doc.nodes[node] || !this.running) return false;
      const sc = this.current;
      if (sc) {
        this.current = null;
        this.w.director.stop();
        sc.resolve();
      }
      this.updateVars();
      this.runner.goto(node);
      return true;
    }

    hasScene(name) {
      return !!this.doc.nodes[SCENES[name] || name];
    }

    // ---- scheduling --------------------------------------------------------

    // The gap averages the "Drop by" setting (at least every few minutes
    // when hanging around: see settings.js), give or take half of it.
    scheduleVisit(delay = DP.settings.visitPace(this.w.settings) * 60000 * rand(0.5, 1.5)) {
      clearTimeout(this.visitTimer);
      if (!this.running || this.visitsOff) return;
      this.visitTimer = setTimeout(() => {
        if (document.hidden) return this.scheduleVisit(5000);
        this.updateVars();
        if (!this.runner.event('visit-time')) this.scheduleVisit();
      }, delay);
    }

    // Start a scripted scene (the playground, tests); whatever it interrupts
    // gets tidied up first.
    play(name, priority, fn) {
      return this.w.director.play(name, priority, async (s) => {
        this.release();
        try {
          await fn(s);
        } finally {
          this.holding = false;
        }
      });
    }

    // ---- the actions pair.json calls (declared in rigkit.config.js) -------------

    // scene: the Director scene they run in (default: the visit playing). The
    // break passes its own, so break.json can use them too.
    actions(scene = () => this.current && this.current.s) {
      const W = this.w;
      const cur = () => W.sensors.cursor;
      const s = () => {
        const sc = scene();
        if (!sc) throw new Error('no scene is playing');
        return sc;
      };
      const sideOf = (c, way) =>
        way === 'ahead' ? this.away : way === 'back' ? -this.away : way === 'fromPointer' ? (cur().x > c.x ? -1 : 1) : undefined;
      return {
        begin: ({ from, speed = 520, gag }) => {
          this.side = from === 'far' ? (cur().x > this.vw / 2 ? -1 : 1) : pick([-1, 1]);
          this.away = -this.side;
          this.v = Math.max(speed, (this.vw * speed) / 1800);
          this.spot = null;
          this.pending = {};
          if (gag) this.lastGag = Date.now();
        },
        enter: ({ behind = 0 }, { actor: c }) => {
          W.loco.enter(c, this.side);
          if (behind) c.setPos(c.x + this.side * behind, 0);
        },
        exit: async ({ way, pace = 1, speed }, { actor: c }) => {
          if (c.hidden) return true;
          await W.loco.exit(s(), c, sideOf(c, way), { speed: speed || (this.v || 520) * pace });
        },
        leaveStage: ({ way }) => this.leaveStage(s(), way === 'ahead' ? this.away : way === 'back' ? -this.away : undefined),
        comeIn: async (a, { actor: c }) => {
          if (!c.hidden) return c.stop();
          const side = pick([-1, 1]);
          W.loco.enter(c, side);
          await W.loco.run(s(), c, side < 0 ? 150 : this.vw - 150, { speed: 480, ease: 'out' });
        },
        freeze: () => {
          for (const c of this.chars) if (!c.hidden) c.stop();
        },
        face: ({ toward }, { actor: c }) => {
          if (!c.hidden) c.face(toward === 'pointer' ? (cur().x >= c.x ? 1 : -1) : toward === 'ahead' ? this.away : -this.away);
        },
        gaze: ({ x = 0, y = 0, lock }, { actor: c }) => {
          if (lock !== undefined) c.gazeLock = !!lock;
          if (lock !== false) c.gaze(x, y);
        },
        say: ({ text, ms = 1500 }, { actor: c }) => c.say(text, ms),
        sfx: ({ sound }) => W.sfx.play(sound),
        chaseRun: () => this.chaseRun(s()),
        approach: ({ delay = 0, pace = 1 }, ctx) => {
          const sc = s();
          const p = (async () => {
            if (delay) await sc.wait(delay);
            return this.approachPointer(sc, ctx.actor, { speed: (this.v || 480) * pace });
          })();
          this.pending[ctx.actorName] = p;
          return p;
        },
        arrive: async (a, ctx) => {
          const sc = s();
          let r = false;
          try {
            r = await this.pending[ctx.actorName];
          } catch (e) {
            /* it was cut short */
          }
          sc.check();
          return !!r;
        },
        leap: async ({ at }, { actor: c }) => {
          const sc = s();
          const p = cur();
          if (at === 'pointer') {
            const H = this.vh - p.y;
            await sc.move(c, p.x, Math.max(c.y, H - c.h * 0.5), { duration: clamp(240 + (H - c.y) * 0.4, 260, 520), ease: 'out' });
          } else if (at === 'grip') {
            const rise = this.gripY() - c.y;
            await sc.move(c, p.x, this.gripY(), { duration: clamp(280 + rise * 0.4, 300, 600), arc: 30, ease: 'out' });
          } else if (at === 'mouse') {
            const m = W.mouse;
            await W.loco.jump(sc, c, m.x, this.spot ? this.spot.top : m.y, { windup: 300 });
          } else {
            // A hopeful jump straight at the pointer that falls short.
            const top = Math.min(this.vh - p.y - c.h * 0.6, c.y + LEAP);
            await sc.move(c, c.x + clamp(p.x - c.x, -120, 120), Math.max(c.y, top), { duration: 380, ease: 'out' });
          }
          c.clinging = false;
        },
        burst: () => W.stage.burst(cur().x, cur().y),
        hold: ({ on }) => {
          this.holding = !!on;
        },
        fall: (a, { actor: c }) => W.loco.fall(s(), c),
        scurry: async ({ pace = 1.2 }, { actor: c }) => {
          const sc = s();
          await W.loco.fall(sc, c);
          await W.loco.exit(sc, c, this.away, { speed: (this.v || 520) * pace });
        },
        toNapSpot: async (a, { actor: c }) => {
          const p = this.napSpot();
          if (!p) return false;
          await W.loco.travel(s(), c, p, rand(p.x1 + c.w, p.x2 - c.w));
          this.napAt = p;
          return true;
        },
        perch: ({ on }, { actor: c }) => {
          if (!on) {
            c.hush();
            c.perch = null;
            return;
          }
          // On the floor: nothing to tie to (the floor stays put).
          // The nap spot as a fallback, if it is still there and under the feet.
          const nap = this.napAt && W.terrain.platforms.find((q) => q.id === this.napAt.id);
          const p = W.terrain.standingOn(c.x, c.y) || (nap && c.x >= nap.x1 - 4 && c.x <= nap.x2 + 4 && Math.abs(nap.top - c.y) <= 12 ? nap : null);
          if (p) this.perchOn(c, p);
        },
        airFall: (a, { actor: c }) => this.airFall(s(), c),
      };
    }

    // ---- the chase ---------------------------------------------------------------

    // A surface up off the floor with room for a chase: wide enough for both,
    // with headroom, and that they can get onto from the floor.
    chaseSpot() {
      const { cat, terrain, loco } = this.w;
      const floor = terrain.floor();
      const ok = terrain.platforms.filter(
        (p) => p.x2 - p.x1 >= cat.w * 3 && p.top >= 90 && p.top <= this.vh - cat.h - 30 && loco.route(floor, p, cat)
      );
      return ok.length ? pick(ok) : null;
    }

    // The mouse runs ahead with the cat on its tail until they stop. Mostly
    // the chase goes up onto something - a window top, a ledge on screen -
    // and plays out there; sometimes along the bottom, where whatever is in
    // the way gets hopped over or climbed (if it can't be, the mouse turns
    // back and the chase goes out the way it came).
    async chaseRun(s) {
      const { cat, mouse, loco } = this.w;
      const v = this.v;
      const dir = this.away;
      const p = Math.random() < 0.7 ? this.chaseSpot() : null;
      this.spot = p;
      if (p) {
        const m = cat.w * 0.6;
        const from = dir > 0 ? p.x1 + m : p.x2 - m;
        const along = dir > 0 ? rand(0.55, 0.8) : rand(0.2, 0.45); // well past the middle, going their way
        const stopX = clamp(p.x1 + (p.x2 - p.x1) * along, p.x1 + m, p.x2 - m);
        const mouseUp = loco.travel(s, mouse, p, from);
        const catUp = s.wait(450).then(() => loco.travel(s, cat, p, from));
        await mouseUp;
        s.check();
        const catAlong = catUp.then(() => loco.walk(s, cat, clamp(stopX - dir * 180, p.x1 + m, p.x2 - m), { speed: v * 0.85 }));
        await loco.walk(s, mouse, stopX, { speed: v * 0.85 });
        await catAlong;
        s.check();
        return true;
      }
      const stopX = this.vw * rand(0.35, 0.65);
      const [mouseOk] = await Promise.all([loco.walk(s, mouse, stopX, { speed: v }), loco.walk(s, cat, stopX - dir * 210, { speed: v })]);
      s.check();
      if (!mouseOk) this.away = -dir;
      return true;
    }

    // ---- the pointer -----------------------------------------------------------

    // Feet height that puts the cat's raised paws on the pointer.
    gripY() {
      const { cat, sensors } = this.w;
      return clamp(this.vh - sensors.cursor.y - cat.h * 0.6, 0, this.vh - cat.h * 0.5);
    }

    // The surface to leap at the pointer from: the highest one under it that
    // is close enough below it. (The floor counts.)
    pointerPerch(c) {
      const { sensors, terrain } = this.w;
      const cur = sensors.cursor;
      const H = this.vh - cur.y;
      const reach = LEAP + c.h * 0.5;
      let best = null;
      for (const p of [terrain.floor(), ...terrain.platforms]) {
        if (cur.x < p.x1 - 200 || cur.x > p.x2 + 200) continue; // a diagonal leap reaches a little sideways
        if (p.top > H - c.h * 0.25 || H - p.top > reach) continue;
        if (!best || p.top > best.top) best = p;
      }
      return best;
    }

    // Close enough to leap at the pointer from where it stands (or clings)?
    canLeapAtPointer(c) {
      const cur = this.w.sensors.cursor;
      const rise = this.vh - cur.y - c.y;
      const footing = this.w.loco.node(c) || c.clinging;
      return !!footing && Math.abs(cur.x - c.x) < 240 && rise > -c.h * 0.3 && rise < LEAP + c.h * 0.5;
    }

    // No surface under the pointer? A vertical edge near it will do: climb it
    // and leap off. Returns {wall, from} - the wall, and the surface at its foot.
    pointerWall(c) {
      const { sensors, terrain, loco } = this.w;
      const cur = sensors.cursor;
      const H = this.vh - cur.y;
      const here = loco.node(c) || terrain.floor();
      let best = null;
      for (const wall of terrain.walls) {
        if (Math.abs(wall.x - cur.x) > 260 || wall.top < H - c.h * 0.4) continue;
        const foot = terrain.below(wall.x, wall.bottom + 2);
        const from = foot.platform || terrain.floor();
        if (wall.bottom > from.top + 220) continue; // can't reach the bottom of it
        const score = Math.abs(wall.x - cur.x) + Math.abs(from.top - here.top) * 0.5;
        if (!best || score < best.score) best = { wall, from, score };
      }
      return best;
    }

    // Is there anywhere to get at the pointer from?
    cursorReachable() {
      const cur = this.w.sensors.cursor;
      return cur.seen && cur.x > 40 && cur.x < this.vw - 40 && !!this.pointerPerch(this.w.mouse);
    }

    // Make its way to a spot it can leap at the pointer from, the way a pet
    // would: along surfaces, up edges, around or over what's in the way.
    // Re-aims when the pointer moves. Resolves whether it got there.
    async approachPointer(s, c, { speed = 480 } = {}) {
      const { sensors, loco } = this.w;
      const cur = sensors.cursor;
      const giveUpAt = Date.now() + 16000;
      c.clinging = false;
      for (let tries = 0; tries < 5 && Date.now() < giveUpAt; tries++) {
        if (this.canLeapAtPointer(c)) return true;
        const perch = this.pointerPerch(c);
        if (!perch) {
          // Up a nearby edge instead.
          const way = this.pointerWall(c);
          if (!way) return false;
          const { wall, from } = way;
          // Climb on the pointer's side of the edge (facing the edge), so the
          // leap pushes off toward the pointer.
          const faceDir = cur.x >= wall.x ? -1 : 1;
          const footX = loco.hugX(c, wall.x, faceDir);
          await loco.travel(s, c, from, footX);
          const H = this.vh - cur.y;
          const toY = clamp(H - c.h * 0.7, wall.bottom + 10, wall.top - c.h * 0.15);
          await loco.climbWall(s, c, wall.x, wall.bottom, toY, faceDir);
          c.clinging = true;
          continue;
        }
        const side = cur.x >= c.x ? 1 : -1;
        const m = perch.kind === 'floor' ? c.w / 2 : Math.min(c.w * 0.4, (perch.x2 - perch.x1) / 2);
        const x = clamp(cur.x - side * 70, perch.x1 + m, perch.x2 - m);
        const here = loco.node(c);
        if (here && here.id === perch.id) {
          const ok = await loco.walk(s, c, x, { speed });
          if (!ok) {
            // Blocked: turn back and look for another way up.
            c.face(-side);
            await s.wait(300);
            await loco.travel(s, c, perch, x);
          }
        } else {
          await loco.travel(s, c, perch, x);
        }
      }
      return this.canLeapAtPointer(c);
    }

    // ---- napping ---------------------------------------------------------------

    // A ledge worth napping on: wide enough, off the floor, with headroom.
    napSpot() {
      const { cat, terrain } = this.w;
      return terrain.platforms.find((p) => p.x2 - p.x1 >= cat.w * 1.6 && p.top >= 90 && p.top <= this.vh - cat.h - 24) || null;
    }

    // Tie a character to the surface it is on, so it rides along when that
    // surface moves (see onTerrain).
    perchOn(c, p) {
      c.perch = { rectId: p.rectId, kind: p.kind, dx: c.x - p.rect.left, top: p.rect.top };
      c.perchLost = false;
    }

    // The old cartoon rule: you don't fall until you look down.
    async airFall(s, c) {
      const { loco } = this.w;
      c.perch = null;
      c.perchLost = false;
      c.hush();
      c.gazeLock = true;
      try {
        c.setState('hang');
        c.gaze(0, 0);
        await s.wait(380);
        c.gaze(-1, 0); // look left
        await s.wait(480);
        c.gaze(1, 0); // look right
        await s.wait(480);
        c.gaze(0, 1); // look down
        await s.wait(650);
        c.gaze(0, 0);
        c.setState('wave'); // bye-bye
        await s.wait(550);
        c.hush();
        await loco.fall(s, c);
        c.setState('confused');
        await s.wait(1000);
      } finally {
        c.gazeLock = false;
      }
    }

    // Surfaces changed (a window was dragged, the page scrolled). Perched
    // characters ride along sideways and upward; if their surface drops away
    // or disappears, they are left standing on nothing.
    onTerrain() {
      const { terrain } = this.w;
      let lost = false;
      for (const c of this.chars) {
        const perch = c.perch;
        if (!perch) continue;
        if (perch.kind === 'ledge') {
          // Seen ledges have no identity; it is still there if one is under the feet.
          const p = terrain.standingOn(c.x, c.y);
          if (!p) {
            c.perch = null;
            c.perchLost = true;
            lost = true;
          }
          continue;
        }
        const r = terrain.rect(perch.rectId);
        if (!r || r.top - perch.top > 14) {
          c.perch = null;
          c.perchLost = true;
          lost = true;
        } else {
          perch.top = r.top;
          c.setPos(r.left + perch.dx, this.vh - r.top);
        }
      }
      if (!lost) return;
      // Asleep up there? The "nap-sleep" node falls. Asking about a break up
      // there? break.json hears it too.
      if (this.running) this.runner.event('perch-lost');
      for (const fn of this.perchLostFns) fn();
    }

    onPerchLost(fn) {
      this.perchLostFns.push(fn);
    }

    // ---- reactions ---------------------------------------------------------

    onCursor(c) {
      if (!this.running) return;
      const { cat } = this.w;
      if (this.holding) cat.setPos(clamp(c.x, 0, this.vw), this.gripY());
      // The eyes stay on the viewer rather than chasing the pointer.
    }

    // The user shook the pointer (which makes it balloon on macOS): terror
    // (the "scared" node, if anyone is on stage).
    onShake() {
      if (!this.running) return;
      this.updateVars();
      this.runner.event('shake');
    }

    // Extension: a click on a page button makes a sleeping cat flinch.
    onButtonClick() {
      const { cat, settings } = this.w;
      if (!this.running || !settings.buttonReactions || cat.hidden || cat.state !== 'sleep') return;
      cat.setState('startled');
      setTimeout(() => {
        if (cat.state === 'startled' && cat.perch) cat.setState('sleep');
      }, 900);
    }

    // Back after a while away: the "welcome" node.
    onReturn({ awayMs }) {
      if (!this.running || this.visitsOff || awayMs < 4000) return;
      this.updateVars();
      this.runner.event('return', { awayMs });
    }
  }

  DP.Behaviors = Behaviors;
})(globalThis);
