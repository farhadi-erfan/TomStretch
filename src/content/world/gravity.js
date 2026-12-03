// Gravity: nobody stands on nothing. Whatever a resting character stands on
// (a window top, a page element, a ledge seen inside a window) it rides along
// with when that moves up or sideways. When it drops away or disappears, the
// character has lost its ground:
//   1. the scene that is playing may take it (Behaviors hands it to its
//      behavior graph as the event "ground-lost", with the character's name
//      as the var "event"): the graph then plays the reaction (airFall, fall);
//   2. otherwise the character just falls to whatever is below, lands, and
//      goes on with what it was doing (its state comes back).
// Left alone: characters on the floor, moving (Locomotion lands its own
// runs and jumps), clinging to something, or held by a scene that drops them
// itself (hold / release: the break's stomp).
(function (g) {
  const DP = (g.DeskPet = g.DeskPet || {});

  const GRAVITY = 2600; // px/s^2, as Locomotion's falls

  class Gravity {
    constructor(world) {
      this.w = world;
      this.listeners = [];
      this.held = new Set();
      this.falling = new Set();
      world.terrain.on(() => this.onTerrain());
      // What everyone at rest stands on, noted a few times a second.
      setInterval(() => this.settle(), 250);
    }

    get chars() {
      return [this.w.cat, this.w.mouse];
    }

    // fn(character) -> true if it handles the fall itself.
    onLost(fn) {
      this.listeners.push(fn);
    }

    // A scene drops this character itself for a while.
    hold(c) {
      this.held.add(c);
      c.perch = null;
    }
    release(c) {
      this.held.delete(c);
    }

    atRest(c) {
      return !c.hidden && !c._cancelMove && !c.clinging && !this.held.has(c) && !this.falling.has(c);
    }

    // Note what a character at rest stands on (c.perch: {rectId, kind, dx, top}).
    settle(only) {
      for (const c of only ? [only] : this.chars) {
        if (!this.atRest(c)) {
          if (c.hidden || c._cancelMove) c.perch = null;
          continue;
        }
        const p = this.w.terrain.standingOn(c.x, c.y);
        if (!p || !p.rect) {
          c.perch = null;
          continue;
        }
        c.perch = { rectId: p.rectId, kind: p.kind, dx: c.x - p.rect.left, top: p.rect.top };
      }
    }

    // Surfaces changed (a window was dragged or closed, the page scrolled).
    onTerrain() {
      const { terrain } = this.w;
      const vh = window.innerHeight;
      for (const c of this.chars) {
        const perch = c.perch;
        if (!perch || !this.atRest(c)) continue;
        let lost = false;
        if (perch.kind === 'ledge') {
          // Seen ledges have no identity: still there if one is under the feet.
          lost = !terrain.standingOn(c.x, c.y);
        } else {
          const r = terrain.rect(perch.rectId);
          if (!r || r.top - perch.top > 14) lost = true;
          else {
            perch.top = r.top;
            c.setPos(r.left + perch.dx, vh - r.top);
          }
        }
        if (lost) this.lost(c);
      }
    }

    lost(c) {
      c.perch = null;
      let taken = false;
      for (const fn of this.listeners) {
        try {
          if (fn(c)) taken = true;
        } catch (e) {
          console.warn('[DeskPet] ground-lost:', e);
        }
      }
      if (!taken) this.drop(c);
    }

    // The plain fall: down to whatever is below, a landing, and back to the
    // state it was in. Stops quietly if a scene moves it meanwhile.
    async drop(c) {
      if (this.falling.has(c)) return;
      const below = this.w.terrain.below(c.x, c.y - 6).top;
      const h = c.y - below;
      if (h <= 2) return;
      const state = c.state;
      this.falling.add(c);
      try {
        c.setState('fall');
        await c.moveTo(c.x, below, { duration: Math.max(160, Math.sqrt((2 * h) / GRAVITY) * 1000), ease: 'in' });
        if (Math.abs(c.y - below) > 2) return; // a scene took it somewhere else
        c.setState('land');
        this.w.sfx.play('pop');
        await DP.sleep(420);
        if (c.state === 'land' && !c._cancelMove && state && state !== 'fall') c.setState(state);
      } finally {
        this.falling.delete(c);
      }
    }
  }

  DP.Gravity = Gravity;
})(globalThis);
