// The director runs one scripted routine at a time. A routine is an async
// function that receives a script handle `s`; every `await s.wait()` /
// `await s.move()` is a cancellation point, so a higher-priority routine can
// take over cleanly mid-gag.
(function (g) {
  const DP = (g.DeskPet = g.DeskPet || {});

  const CANCELLED = Symbol('cancelled');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  class Director {
    constructor() {
      this.gen = 0;
      this.name = null;
      this.priority = -1;
      this.onIdle = null; // called when a routine finishes with nothing queued
    }

    // Starts the routine unless something of equal or higher priority is
    // already playing. Returns whether it started. opts.onCancel is called if
    // another routine (or stop()) takes over before this one finishes.
    play(name, priority, fn, opts = {}) {
      if (this.name && priority <= this.priority) return false;
      this.cancelled();
      const gen = ++this.gen;
      this.name = name;
      this.priority = priority;
      this.onCancel = opts.onCancel || null;

      const s = {
        check: () => {
          if (gen !== this.gen) throw CANCELLED;
        },
        wait: async (ms) => {
          await sleep(ms);
          s.check();
        },
        move: async (character, x, y, opts) => {
          await character.moveTo(x, y, opts);
          s.check();
        },
        all: async (promises) => {
          await Promise.all(promises);
          s.check();
        },
      };

      (async () => {
        try {
          await fn(s);
        } catch (e) {
          if (e !== CANCELLED) console.warn('[DeskPet] routine failed:', name, e);
        }
        if (gen === this.gen) {
          this.name = null;
          this.priority = -1;
          this.onCancel = null;
          if (this.onIdle) this.onIdle();
        }
      })();
      return true;
    }

    // Tell the routine being replaced that it was cut short.
    cancelled() {
      const f = this.onCancel;
      this.onCancel = null;
      if (f) f();
    }

    // Cancel whatever is playing.
    stop() {
      this.cancelled();
      this.gen++;
      this.name = null;
      this.priority = -1;
    }
  }

  DP.Director = Director;
  DP.sleep = sleep;
})(globalThis);
