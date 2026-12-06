// Settings shared by the service worker, content script and popup.
// Loaded as a classic script everywhere; attaches to the DeskPet namespace.
(function (g) {
  const DP = (g.DeskPet = g.DeskPet || {});

  // mode: what the companion does.
  //   'sleep'   do not disturb: no pets, no reminders
  //   'remind'  break reminders every intervalMinutes, visits as "Drop by" says
  //   'roam'    hanging around: no reminders; the pets drop by now and then
  //             (rarely: every ROAM_MINUTES or so, or less often if Drop by
  //             is set rarer)
  // `enabled` (pets on screen at all) follows from it: false only in sleep.
  const MODES = ['sleep', 'remind', 'roam'];
  const ROAM_MINUTES = 5;

  const DEFAULTS = {
    mode: 'remind',
    enabled: true,
    intervalMinutes: 30,
    snoozeMinutes: 5,
    pausedUntil: 0, // epoch ms; breaks are suppressed until then
    autoMinimize: false, // opt-in: cat presses the minimize button by itself
    restoreAfterBreak: true, // desktop app: bring the minimized window back afterwards
    exercises: {
      chin: true,
      tilt: true,
      chest: true,
      overhead: true,
      side: true,
      shoulders: true,
      walk: true,
      eyes: true,
      wrists: true,
    },
    visitMinutes: 5, // average gap between drop-in visits, in minutes; 0 = only for breaks
    settingsVersion: 2,
    cursorGag: true,
    buttonReactions: true,
    volume: 0, // 0..1, silent by default
    opacity: 1, // 0.2..1
    size: 1, // character scale
    visionTerrain: true, // desktop: look at the screen to find ledges inside windows
    visionHz: 8, // desktop: how many times a second to look while the pets are out
    riveArt: false, // desktop: draw with the Rive files (assets/rive) instead of rigkit's SVG (experimental)
  };

  const area = () => chrome.storage.sync || chrome.storage.local;

  // Allowed range for each number; anything else (missing, null, NaN, out of
  // range) falls back to the default, so a bad saved value can't break the pets.
  const RANGES = {
    intervalMinutes: [1, 240],
    snoozeMinutes: [1, 120],
    volume: [0, 1],
    opacity: [0.2, 1],
    size: [0.5, 2],
    visitMinutes: [0, 60],
    visionHz: [1, 15],
  };

  function merge(stored) {
    const s = { ...DEFAULTS, ...(stored || {}) };
    // Settings saved before modes existed: the on/off switch decides.
    if (!MODES.includes(stored && stored.mode)) s.mode = stored && stored.enabled === false ? 'sleep' : 'remind';
    s.enabled = s.mode !== 'sleep';
    s.exercises = { ...DEFAULTS.exercises, ...((stored && stored.exercises) || {}) };
    // Version 2: "Drop by" became a slider in whole minutes and its default went
    // from 1.25 to 5 (every minute or so was too much). Settings from before
    // that, still on the old default, move to the new one; "Often" (0.5) becomes 1.
    if (stored && !(stored.settingsVersion >= 2)) {
      const v = Number(stored.visitMinutes);
      if (stored.visitMinutes === undefined || v === 1.25) s.visitMinutes = DEFAULTS.visitMinutes;
      else if (v > 0 && v < 1) s.visitMinutes = 1;
      s.settingsVersion = 2;
    }
    for (const [key, [lo, hi]] of Object.entries(RANGES)) {
      const v = Number(s[key]);
      s[key] = s[key] !== null && Number.isFinite(v) && v >= lo && v <= hi ? v : DEFAULTS[key];
    }
    return s;
  }

  async function load() {
    try {
      const r = await area().get('settings');
      return merge(r.settings);
    } catch (e) {
      return merge(null);
    }
  }

  async function save(patch) {
    const next = { ...(await load()), ...patch };
    await area().set({ settings: next });
    return next;
  }

  // cb(newSettings, oldSettings)
  function onChange(cb) {
    chrome.storage.onChanged.addListener((changes) => {
      if (changes.settings) cb(merge(changes.settings.newValue), merge(changes.settings.oldValue));
    });
  }

  // Break reminders run only in 'remind' (a break asked for by hand works in
  // 'roam' too).
  const reminds = (s) => s.mode === 'remind';
  // Minutes between drop-in visits on average; 0 = none (only for breaks).
  function visitPace(s) {
    if (s.mode === 'sleep') return 0;
    if (s.mode === 'roam') return Math.max(ROAM_MINUTES, Number(s.visitMinutes) || 0);
    return Number(s.visitMinutes) || 0;
  }

  DP.settings = { DEFAULTS, MODES, merge, load, save, onChange, reminds, visitPace };
})(globalThis);
