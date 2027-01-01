// Content packs: the characters' art and the behavior graphs, published from
// the studio (tomstretch.erfanfarhadi.com) without an app update. The desktop
// app fetches and verifies them (desktop/content.js); the preload hands the
// verified pack over as text before any of this runs.
//
// Loaded after the bundled art (characters/*.morshed.js) and behaviors
// (behaviors/pair.morshed.js), before anything reads them: swaps in the pack's
// copies. The bundled ones stay as morshed.bundled, and pick() falls back to
// them if a pack's behavior needs an action this app doesn't have.
(function (g) {
  const DP = (g.DeskPet = g.DeskPet || {});
  const rk = (g.morshed = g.morshed || {});
  rk.art = rk.art || {};
  rk.behaviors = rk.behaviors || {};
  rk.bundled = { art: { ...rk.art }, behaviors: { ...rk.behaviors } };

  const content = (DP.content = {
    version: 0, // the pack's version, 0 for what came with the app
    fromPack: new Set(), // names of the behaviors that came from the pack

    // The behavior graph to run, given the actions this app supplies: the
    // pack's, unless it calls an action that isn't here (a newer app's).
    pick(name, actions) {
      const doc = rk.behaviors[name];
      if (!doc || !this.fromPack.has(name)) return doc;
      const missing = actionsIn(doc).filter((a) => !(a in actions));
      if (!missing.length) return doc;
      console.warn(`[DeskPet] content pack ${this.version}: behavior "${name}" needs ${missing.join(', ')}; using the app's own`);
      return rk.bundled.behaviors[name];
    },
  });

  function actionsIn(doc) {
    const out = new Set();
    const walk = (steps) =>
      (steps || []).forEach((s) => {
        if (!s) return;
        if (s.do === 'action' && s.action) out.add(s.action);
        if (s.do === 'together') (s.branches || []).forEach(walk);
      });
    for (const n of Object.values(doc.nodes || {})) walk(n.steps);
    return [...out];
  }

  const text = g.deskpetBridge && g.deskpetBridge.contentPack;
  if (!text) return;
  try {
    const pack = JSON.parse(text);
    const art = pack.art || {};
    const behaviors = pack.behaviors || {};
    // Only what this app already has: a pack can't add a character or a scene
    // the code doesn't know how to play.
    for (const [name, a] of Object.entries(art)) {
      if (!rk.bundled.art[name]) throw new Error(`unknown character "${name}"`);
      if (!a || typeof a.svg !== 'string' || !a.svg.startsWith('<svg')) throw new Error(`${name}: no SVG`);
    }
    for (const [name, b] of Object.entries(behaviors)) {
      if (!rk.bundled.behaviors[name]) throw new Error(`unknown behavior "${name}"`);
      if (!b || (b['morshed-behavior'] !== 1 && b['rigkit-behavior'] !== 1) || !b.nodes) throw new Error(`${name}: not a morshed behavior`);
      if (rk.behavior && rk.behavior.validate) {
        const { errors } = rk.behavior.validate(b);
        if (errors.length) throw new Error(`${name}: ${errors[0]}`);
      }
    }
    Object.assign(rk.art, art);
    Object.assign(rk.behaviors, behaviors);
    Object.keys(behaviors).forEach((n) => content.fromPack.add(n));
    content.version = pack.version;
  } catch (e) {
    console.warn('[DeskPet] content pack not used:', e.message);
  }
})(globalThis);
