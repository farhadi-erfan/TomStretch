// TomStretch desktop app (Electron main process).
//
// Plays the role the service worker plays in the Chrome extension: owns the
// break timer, settings storage and window control. The pets themselves are
// the same code as the extension's content script (src/content), running in a
// transparent, click-through, always-on-top overlay that covers the screen.
const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage, nativeTheme, powerMonitor, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const windowControl = require('./window-control');
const vision = require('./vision');

require('../src/shared/settings.js'); // defines globalThis.DeskPet.settings
const DEFAULTS = globalThis.DeskPet.settings.DEFAULTS;

const IDLE_AWAY_SECONDS = 90; // no input for this long = the user has left
const CURSOR_HZ = 30;

let overlay = null;
let settingsWin = null;
let tray = null;

// ---- Storage (stands in for chrome.storage) --------------------------------

let store = {};
const storeFile = () => path.join(app.getPath('userData'), 'store.json');

// A plain-text log of warnings and errors (ours and the overlay's), so a
// problem on someone else's machine can be sent over. Kept small.
const logFile = () => path.join(app.getPath('userData'), 'tomstretch.log');
function log(...parts) {
  try {
    const file = logFile();
    if (fs.existsSync(file) && fs.statSync(file).size > 512 * 1024) fs.renameSync(file, file + '.old');
    fs.appendFileSync(file, `${new Date().toISOString()} ${parts.join(' ')}\n`);
  } catch (e) {
    /* logging must never break the app */
  }
}

function loadStore() {
  try {
    store = JSON.parse(fs.readFileSync(storeFile(), 'utf8'));
  } catch (e) {
    store = {};
  }
}

function getSettings() {
  return globalThis.DeskPet.settings.merge(store.settings); // defaults filled in, bad numbers repaired
}

function setStore(obj) {
  const before = getSettings();
  const changes = {};
  for (const key of Object.keys(obj)) {
    changes[key] = { oldValue: store[key], newValue: obj[key] };
    store[key] = obj[key];
  }
  fs.writeFileSync(storeFile(), JSON.stringify(store, null, 2));
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('storage-changed', changes);
  if (changes.settings) {
    const after = getSettings();
    if (after.mode !== before.mode || after.intervalMinutes !== before.intervalMinutes) schedule();
    if (['enabled', 'visionTerrain', 'visionHz'].some((k) => after[k] !== before[k])) scanSoon(0);
    buildTrayMenu();
  }
}

const saveSettings = (patch) => setStore({ settings: { ...getSettings(), ...patch } });

// ---- Break timer -----------------------------------------------------------

let nextBreakAt = null;
let snoozeAt = null;
let pendingBreak = false; // a break came due while the user was away
let away = false;
let located = null; // window whose minimize button the cat is heading for
let minimizedTarget = null; // window we minimized for the current break
let lastUserPid = null; // app the user was in before opening our settings

const intervalMs = () => Math.max(1, Number(getSettings().intervalMinutes) || 30) * 60000;

function schedule() {
  snoozeAt = null;
  nextBreakAt = globalThis.DeskPet.settings.reminds(getSettings()) ? Date.now() + intervalMs() : null; // no timer while sleeping or hanging around
}

function triggerBreak(force) {
  const s = getSettings();
  if (!s.enabled) return { ok: false, reason: 'disabled' };
  if (!force && !globalThis.DeskPet.settings.reminds(s)) return { ok: false, reason: 'roaming' };
  if (!force && s.pausedUntil > Date.now()) return { ok: false, reason: 'paused' };
  if (!force && away) {
    pendingBreak = true; // nobody to stretch; wait until they're back
    return { ok: false, reason: 'away' };
  }
  pendingBreak = false;
  if (!overlayLive()) return { ok: false, reason: 'quitting' };
  overlay.webContents.send('message', { type: 'BREAK_START' });
  return { ok: true };
}

function tick() {
  if (!overlayLive()) return;
  const nowAway = powerMonitor.getSystemIdleTime() >= IDLE_AWAY_SECONDS;
  if (nowAway !== away) {
    away = nowAway;
    overlay.webContents.send('presence', { away });
    if (!away && pendingBreak) setTimeout(() => triggerBreak(false), 4000); // after the welcome back
  }
  const now = Date.now();
  if (snoozeAt && now >= snoozeAt) {
    snoozeAt = null;
    triggerBreak(false);
  }
  if (nextBreakAt && now >= nextBreakAt) {
    nextBreakAt = now + intervalMs();
    triggerBreak(false);
  }
}

// ---- Messages from the renderers (same protocol as the extension) ----------

const windowCtx = () => ({ selfPid: process.pid, fallbackPid: lastUserPid });

const handlers = {
  // Where is the real minimize button of the user's window? Answered in
  // overlay coordinates so the cat can run and jump to it.
  async LOCATE_MINIMIZE() {
    located = null;
    const res = await windowControl.locateMinimizeButton(windowCtx());
    if (!res.ok) return res;
    const b = overlay.getBounds();
    const x = res.button.x + res.button.width / 2 - b.x;
    let y = res.button.y + res.button.height / 2 - b.y;
    if (y < 0 && y > -40) y = 2; // a title bar tucked under the menu bar: just reachable
    if (x < 0 || y < 0 || x > b.width || y > b.height) return { ok: false, hint: "Can't reach that screen" };
    located = res.target;
    return { ok: true, x, y };
  },
  async MINIMIZE_WINDOW() {
    // Test runs leave the user's windows alone unless DESKPET_LIVE is set.
    if (process.env.DESKPET_SMOKE && !process.env.DESKPET_LIVE) return (located = null), { ok: true };
    const res = await windowControl.pressMinimizeButton(windowCtx(), located);
    located = null;
    if (!res.ok) return res;
    minimizedTarget = res.target;
    return { ok: true };
  },
  async SNOOZE(msg) {
    snoozeAt = Date.now() + Math.max(1, Number(msg.minutes) || getSettings().snoozeMinutes) * 60000;
    return { ok: true };
  },
  async BREAK_DONE() {
    if (minimizedTarget && getSettings().restoreAfterBreak) await windowControl.restoreWindow(minimizedTarget);
    minimizedTarget = null;
    schedule();
    return { ok: true };
  },
  async TRIGGER_BREAK_NOW() {
    return triggerBreak(true);
  },
  QUIT() {
    setTimeout(() => app.quit(), 50); // let the reply go back first
    return true;
  },
  async GET_STATUS() {
    const times = [nextBreakAt, snoozeAt].filter(Boolean);
    return { nextBreakAt: times.length ? Math.min(...times) : null };
  },
  // The playground (desktop/playground): draw something, Tom plays with it.
  PLAYGROUND_STATUS() {
    return playground ? playground.status() : { blocked: 'not ready' };
  },
  PLAYGROUND_LIST() {
    return playground ? playground.list() : [];
  },
  PLAYGROUND_NEW() {
    if (settingsWin) settingsWin.hide(); // out of the way of the note
    return playground.openNote();
  },
  PLAYGROUND_PLAY(msg) {
    if (settingsWin) settingsWin.hide();
    return playground.play(String(msg.id));
  },
  PLAYGROUND_DELETE(msg) {
    return playground.remove(String(msg.id));
  },
  // The content channel (content.js), from the panel.
  CONTENT_STATUS() {
    return { channel: contentChannel(), using: contentLabel() };
  },
  CONTENT_CHANNEL(msg) {
    setContentChannel(msg.channel === 'beta' ? 'beta' : 'stable');
    return { ok: true };
  },
  async CONTENT_CHECK() {
    const version = content ? await content.check() : 0;
    buildTrayMenu();
    return { version };
  },
  // "Update from project" (desktop/updater.js), from the panel.
  UPDATE_STATUS() {
    return updater ? { available: updater.available(), busy: updater.busy, label: updater.label() } : { available: false };
  },
  UPDATE_APP() {
    if (!updater || updater.busy) return { ok: false };
    updater.run(); // runs on; the panel shows it's busy
    return { ok: true };
  },
};

let playground = null;

// ---- Content packs (content.js): new art and behaviors from the studio ------

let content = null;
let contentReload = false; // a new pack waits for the pets to be off stage
// The preload asks for it synchronously, so it's there before the overlay's scripts run.
ipcMain.on('content-pack', (e) => {
  const c = content && overlay && e.sender === overlay.webContents ? content.current() : null;
  e.returnValue = c ? c.text : null;
});
function reloadForContent() {
  contentReload = false;
  if (overlayLive()) overlay.webContents.reload();
}
const contentChannel = () => (store.contentChannel === 'beta' ? 'beta' : 'stable');
// Stable or beta (the menu's Content). Each keeps its own last pack, so the
// overlay swaps right away (once the pets are off stage), then asks for newer.
function setContentChannel(ch) {
  if (ch === contentChannel()) return;
  setStore({ contentChannel: ch });
  log('content: channel', ch);
  if (petsOnStage) contentReload = true;
  else reloadForContent();
  if (content) content.start(0);
  buildTrayMenu();
}
async function checkContentNow() {
  if (!content) return;
  const v = await content.check();
  buildTrayMenu();
  if (!v) dialog.showMessageBox({ type: 'info', message: 'No new content', detail: `You have the newest ${contentChannel()} content (${contentLabel()}).`, buttons: ['OK'] });
}
function contentLabel() {
  const c = content && content.current();
  return c ? `${c.channel} pack ${c.version}` : "the app's own";
}

ipcMain.handle('message', (e, msg) => (msg && handlers[msg.type] ? handlers[msg.type](msg) : null));
// Character art files (assets/rive/*.riv). Only that folder, only by file name.
ipcMain.handle('read-asset', (e, name) => {
  if (!getSettings().riveArt) return null; // the default: rigkit's animated SVG
  try {
    return fs.readFileSync(path.join(__dirname, '..', 'assets', 'rive', path.basename(String(name))));
  } catch (err) {
    return null;
  }
});
ipcMain.handle('storage-get', (e, key) => ({ [key]: store[key] }));
ipcMain.handle('storage-set', (e, obj) => setStore(obj));

// The overlay ignores the mouse except while the cursor is over the break
// panel or the minimize button.
ipcMain.on('set-interactive', (e, on) => {
  if (overlay && e.sender === overlay.webContents) overlay.setIgnoreMouseEvents(!on);
});

// ---- Terrain: what the pets can stand on ------------------------------------

// Layer 1: app windows. A small helper process streams their geometry.
let tracker = null;
let quitting = false;
// The overlay is usable (not closing down with the app).
const overlayLive = () => !quitting && overlay && !overlay.isDestroyed();
let windowRects = []; // overlay coordinates, front-most first

function startWindowTracker() {
  if (process.platform !== 'darwin') return;
  let buf = '';
  const launch = () => {
    buf = '';
    // In a packaged app the helper is unpacked next to the archive, where osascript can read it.
    const helper = path.join(__dirname, 'window-tracker.jxa.js').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
    tracker = spawn('osascript', ['-l', 'JavaScript', helper, String(process.pid)], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    tracker.stdout.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        try {
          onWindows(JSON.parse(line));
        } catch (e) {
          /* partial line */
        }
      }
    });
    tracker.on('exit', () => {
      if (!quitting) setTimeout(launch, 1000);
    });
  };
  launch();
  setInterval(() => tracker && tracker.kill(), 10 * 60 * 1000); // recycle: the helper leaks slowly
}

function onWindows(list) {
  if (!overlayLive()) return;
  const b = overlay.getBounds();
  windowRects = list.map(([id, pid, x, y, w, h]) => ({ id: 'w' + id, left: x - b.x, top: y - b.y, right: x - b.x + w, bottom: y - b.y + h }));
  overlay.webContents.send('windows', windowRects);
  scanSoon(250); // what's inside them has probably changed too
}

// Layer 2: edges seen inside windows (toolbars, cards, images, web pages):
// ledges to stand on and walls to climb. A hidden window keeps a live,
// low-resolution stream of the screen and looks at it several times a second
// (the visionHz setting) while the pets are on screen, once a second
// otherwise. If the stream can't start, one-off screenshots (about 0.3 s
// each) are the fallback.
const LOOK_HZ_IDLE = 1;
let scanTimer = null;
let scanning = false;
let petsOnStage = false;
let visionWin = null;
let streamFailed = false;
ipcMain.on('on-stage', (e, on) => {
  if (!overlay || e.sender !== overlay.webContents) return;
  petsOnStage = !!on;
  if (!petsOnStage && contentReload) return reloadForContent();
  if (petsOnStage) scanSoon(0);
  else updateVision(); // slow the stream down
});

function sendEdges(edges) {
  if (!overlayLive()) return;
  const b = overlay.getBounds();
  const local = (r) => ({ ...r, left: r.left - b.x, right: r.right - b.x, top: r.top - b.y, bottom: r.bottom - b.y });
  overlay.webContents.send('ledges', edges.ledges.map(local));
  overlay.webContents.send('walls', edges.walls.map(local));
}

// Starts, retunes or stops the stream to match the settings and whether the
// pets are on screen.
const streamAlive = () => visionWin && !visionWin.isDestroyed();
let sentRate = null;
function updateVision() {
  const s = getSettings();
  const want = !quitting && s.enabled && s.visionTerrain && !streamFailed && vision.ensurePermission();
  if (!want) {
    if (streamAlive()) visionWin.destroy();
    visionWin = null;
    return;
  }
  if (!streamAlive()) {
    sentRate = null;
    visionWin = new BrowserWindow({
      show: false,
      webPreferences: { preload: path.join(__dirname, 'vision-preload.js'), backgroundThrottling: false },
    });
    visionWin.on('closed', () => (visionWin = null));
    visionWin.webContents.on('render-process-gone', (e, d) => streamGone('vision window gone: ' + d.reason));
    visionWin.loadFile(path.join(__dirname, 'vision-capture.html'));
  }
  const rate = petsOnStage ? s.visionHz : LOOK_HZ_IDLE;
  if (rate !== sentRate) {
    sentRate = rate;
    visionWin.webContents.send('vision-rate', rate);
  }
}

// The stream stopped for good: fall back to screenshots.
function streamGone(why) {
  log('screen stream failed, using screenshots:', why);
  streamFailed = true;
  scanSoon(0); // destroys the window, starts the screenshot loop
}

const fromVision = (e) => streamAlive() && e.sender === visionWin.webContents;
ipcMain.handle('vision-start', async (e) => {
  if (!fromVision(e)) return null;
  const d = screen.getPrimaryDisplay();
  const sourceId = await vision.sourceId(d);
  if (!sourceId) return null;
  sentRate = null; // the page is listening now: send the rate again
  updateVision();
  return { sourceId, width: Math.round(d.size.width * vision.SCALE), height: Math.round(d.size.height * vision.SCALE) };
});
ipcMain.on('vision-edges', (e, raw) => {
  if (!fromVision(e) || !getSettings().visionTerrain) return;
  if (process.env.DESKPET_VISION_DEBUG) console.log('[vision]', Date.now() % 100000, raw.ledges.length, 'ledges', raw.walls.length, 'walls');
  sendEdges(vision.toScreen(raw, screen.getPrimaryDisplay(), raw.w, raw.h));
});
ipcMain.on('vision-failed', (e, why) => fromVision(e) && streamGone(why));

// Looks at the screen after `delay` ms: the stream's next frame, or a
// screenshot when there is no stream.
function scanSoon(delay) {
  updateVision();
  clearTimeout(scanTimer);
  scanTimer = setTimeout(() => {
    if (streamAlive()) visionWin.webContents.send('vision-now');
    else scanLedges();
  }, delay);
}

// Fallback without the stream: one-off screenshots.
async function scanLedges() {
  if (streamAlive()) return; // the stream took over
  scanSoon(petsOnStage ? 900 : 3000);
  if (scanning || !overlayLive() || !getSettings().enabled) return;
  if (!getSettings().visionTerrain) {
    overlay.webContents.send('ledges', []);
    return overlay.webContents.send('walls', []);
  }
  scanning = true;
  try {
    const edges = await vision.scan(screen.getPrimaryDisplay());
    if (edges) sendEdges(edges);
  } catch (e) {
    console.warn('[DeskPet] screen scan failed:', e.message);
  } finally {
    scanning = false;
  }
}

// ---- Windows ---------------------------------------------------------------

const webPreferences = () => ({
  preload: path.join(__dirname, 'preload.js'),
  backgroundThrottling: false,
  autoplayPolicy: 'no-user-gesture-required',
  // From source, the pets must be drawn with Rive: no quiet SVG fallback.
  additionalArguments: app.isPackaged ? [] : ['--deskpet-strict-art'],
});

function createOverlay() {
  // The work area excludes the menu bar and Dock/taskbar, so the pets stand on
  // top of the Dock rather than behind it.
  const area = screen.getPrimaryDisplay().workArea;
  overlay = new BrowserWindow({
    ...area,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    movable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false, // never steals focus, so the user's app stays frontmost
    show: false,
    roundedCorners: false,
    webPreferences: webPreferences(),
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  if (process.platform !== 'win32') overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.setIgnoreMouseEvents(true);
  overlay.loadFile(path.join(__dirname, 'overlay.html'));
  overlay.once('ready-to-show', () => overlay.showInactive());
  // Overlay warnings, errors and [DeskPet] notes go to the log file.
  overlay.webContents.on('console-message', (e, level, message, line, source) => {
    if (level >= 2 || /\[DeskPet\]/.test(message)) log('overlay', message, source ? `(${path.basename(source)}:${line})` : '');
  });
  overlay.webContents.on('render-process-gone', (e, d) => log('overlay crashed:', d.reason));
  app.on('child-process-gone', (e, d) => log('process gone:', d.type, d.reason));
  log('start', app.getVersion(), process.platform, process.arch, `gpu=${JSON.stringify(app.getGPUFeatureStatus())}`, `scale=${screen.getPrimaryDisplay().scaleFactor}`);

  const refit = () => overlay.setBounds(screen.getPrimaryDisplay().workArea);
  screen.on('display-metrics-changed', refit);
  screen.on('display-added', refit);
  screen.on('display-removed', refit);

  // Feed the cursor position to the pets (the overlay gets no mouse events).
  let last = '';
  let lastSent = 0;
  setInterval(() => {
    if (!overlayLive()) return;
    const p = screen.getCursorScreenPoint();
    const b = overlay.getBounds();
    const key = p.x + ',' + p.y;
    if (key === last && Date.now() - lastSent < 1000) return; // resend now and then, for late listeners
    last = key;
    lastSent = Date.now();
    overlay.webContents.send('cursor', { x: p.x - b.x, y: p.y - b.y });
  }, 1000 / CURSOR_HZ);
}

// Settings open as a panel under the menu-bar (or taskbar) icon, like a
// browser extension's popup: a click on the icon shows or hides it, and it
// hides when you click anywhere else. The panel is the settings page itself
// (src/popup), so it has everything; the right-click menu keeps the rest.
const PANEL_W = 360;
let panelHiddenAt = 0;

function placePanel() {
  if (!settingsWin) return;
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const icon = tray ? tray.getBounds() : null;
  const [, height] = settingsWin.getSize();
  let x;
  let y;
  if (icon && icon.width) {
    x = Math.round(icon.x + icon.width / 2 - PANEL_W / 2);
    // Menu bar at the top (macOS) or taskbar at the bottom (Windows).
    y = icon.y < area.y + area.height / 2 ? Math.round(icon.y + icon.height + 4) : Math.round(icon.y - height - 4);
  } else {
    x = area.x + area.width - PANEL_W - 8;
    y = area.y + 8;
  }
  x = Math.max(area.x + 4, Math.min(x, area.x + area.width - PANEL_W - 4));
  y = Math.max(area.y + 4, Math.min(y, area.y + area.height - height - 4));
  settingsWin.setPosition(x, y);
}

async function openSettings() {
  if (settingsWin && settingsWin.isVisible()) return settingsWin.focus();
  const pid = await windowControl.frontAppPid(); // remember where the user was
  if (pid && pid !== process.pid) lastUserPid = pid;
  if (!settingsWin) {
    settingsWin = new BrowserWindow({
      width: PANEL_W,
      height: 640,
      title: 'TomStretch',
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#221d26' : '#fffdf8',
      webPreferences: webPreferences(),
    });
    settingsWin.setMenuBarVisibility(false);
    settingsWin.on('blur', () => {
      if (!settingsWin || settingsWin.webContents.isDevToolsOpened() || process.env.DESKPET_SMOKE) return;
      panelHiddenAt = Date.now();
      settingsWin.hide();
    });
    settingsWin.on('closed', () => (settingsWin = null));
    await settingsWin.loadFile(path.join(__dirname, '..', 'src', 'popup', 'popup.html'), { query: { panel: '1' } });
    // As tall as the page, up to the screen's height (it scrolls past that).
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const h = await settingsWin.webContents.executeJavaScript('document.documentElement.scrollHeight').catch(() => 640);
    settingsWin.setSize(PANEL_W, Math.min(Math.ceil(h), area.height - 16));
  }
  placePanel();
  settingsWin.show();
  settingsWin.focus();
  if (process.env.DESKPET_SMOKE) console.log('[smoke] panel', JSON.stringify(settingsWin.getBounds()), 'icon', JSON.stringify(tray && tray.getBounds()));
}

// The icon toggles the panel. (A click on the icon while the panel is open
// first blurs it, which hides it: don't reopen it straight away.)
function togglePanel() {
  if (settingsWin && settingsWin.isVisible()) return settingsWin.hide();
  if (Date.now() - panelHiddenAt < 300) return;
  openSettings();
}

let trayMenu = null;
let updater = null; // "Update from project" (updater.js)

// The right-click menu (a left click opens the settings panel).
function buildTrayMenu() {
  if (!tray) return;
  const s = getSettings();
  const paused = s.pausedUntil > Date.now();
  trayMenu = (
    Menu.buildFromTemplate([
      { label: 'Take a break now', click: () => triggerBreak(true) },
      { label: 'Reach for the pointer', click: () => overlay.webContents.send('message', { type: 'SCENE', name: 'wrongMouse' }) },
      {
        label: 'Playground',
        submenu: [
          { label: 'New drawing…', click: () => playground && playground.openNote() },
          ...(playground ? playground.list() : []).map((d) => ({ label: `Play: ${d.title}`, click: () => playground.play(d.id) })),
        ],
      },
      { label: `Snooze ${s.snoozeMinutes} min`, click: () => handlers.SNOOZE({}) },
      { type: 'separator' },
      { label: 'Pause breaks for 30 min', visible: s.mode === 'remind', click: () => saveSettings({ pausedUntil: Date.now() + 30 * 60000 }) },
      { label: 'Pause breaks for 1 hour', visible: s.mode === 'remind', click: () => saveSettings({ pausedUntil: Date.now() + 60 * 60000 }) },
      { label: 'Resume breaks', visible: paused && s.mode === 'remind', click: () => saveSettings({ pausedUntil: 0 }) },
      { type: 'separator' },
      { label: 'Sleep (do not disturb)', type: 'radio', checked: s.mode === 'sleep', click: () => saveSettings({ mode: 'sleep' }) },
      { label: 'Remind me to take breaks', type: 'radio', checked: s.mode === 'remind', click: () => saveSettings({ mode: 'remind' }) },
      { label: 'Hang around (no reminders)', type: 'radio', checked: s.mode === 'roam', click: () => saveSettings({ mode: 'roam' }) },
      { type: 'separator' },
      { label: 'Climb on things inside windows', type: 'checkbox', checked: s.visionTerrain, click: (item) => saveSettings({ visionTerrain: item.checked }) },
      {
        label: 'Rive art (experimental)',
        type: 'checkbox',
        checked: s.riveArt,
        click: (item) => {
          saveSettings({ riveArt: item.checked });
          if (overlay) overlay.webContents.reload();
        },
      },
      { label: 'Settings…', click: openSettings },
      { type: 'separator' },
      {
        // Art and scenes from the studio (content.js): stable is what everyone
        // gets (main); beta is what the studio published to try first.
        label: 'Content',
        submenu: [
          { label: 'Stable', type: 'radio', checked: contentChannel() === 'stable', click: () => setContentChannel('stable') },
          { label: 'Beta (try what the studio published)', type: 'radio', checked: contentChannel() === 'beta', click: () => setContentChannel('beta') },
          { type: 'separator' },
          { label: 'Check for new content now', click: checkContentNow },
          { label: `Using ${contentLabel()}`, enabled: false },
        ],
      },
      // Developing: this machine's project folder, straight into the app.
      { label: updater ? updater.label() : 'Update from project', enabled: !!updater && !updater.busy, visible: !!updater && updater.available(), click: () => updater.run() },
      { label: 'Show log file', click: () => shell.showItemInFolder(logFile()) },
      { label: 'Quit TomStretch', click: () => app.quit() },
    ])
  );
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setToolTip('TomStretch');
  buildTrayMenu();
  tray.on('click', togglePanel);
  tray.on('right-click', () => trayMenu && tray.popUpContextMenu(trayMenu));
}

// ---- App lifecycle ---------------------------------------------------------

// Test runs get their own profile so they can run beside a normal instance.
if (process.env.DESKPET_SMOKE) app.setPath('userData', path.join(process.env.DESKPET_SMOKE, 'profile'));

// The app was called "Desk Pet" before 0.2.0: bring its settings along once.
function adoptOldSettings() {
  try {
    const dir = app.getPath('userData');
    if (fs.existsSync(path.join(dir, 'store.json'))) return;
    for (const old of ['Desk Pet', 'desk-pet']) {
      const from = path.join(app.getPath('appData'), old);
      if (from === dir || !fs.existsSync(path.join(from, 'store.json'))) continue;
      fs.mkdirSync(dir, { recursive: true });
      for (const f of ['store.json', 'safe-graphics']) if (fs.existsSync(path.join(from, f))) fs.copyFileSync(path.join(from, f), path.join(dir, f));
      return;
    }
  } catch (e) {
    /* start with defaults */
  }
}
if (!process.env.DESKPET_SMOKE) adoptOldSettings();
if (!app.requestSingleInstanceLock()) app.quit();

// Anything that goes wrong in the main process goes to the log, and the user
// gets told once instead of the app vanishing silently.
let errorShown = false;
function fatal(where, err) {
  log(where, err && err.stack ? err.stack : String(err));
  if (errorShown || !app.isReady()) return;
  errorShown = true;
  dialog.showErrorBox('TomStretch ran into a problem', `${err && err.message ? err.message : err}\n\nDetails are in ${logFile()}`);
}
process.on('uncaughtException', (e) => fatal('uncaught exception:', e));
process.on('unhandledRejection', (e) => fatal('unhandled rejection:', e));

// Safe graphics: some setups (virtual machines, older or unusual graphics
// drivers) can't draw a transparent always-on-top window with the GPU. If the
// GPU process dies, restart once with hardware acceleration off, and stay
// that way (delete safe-graphics in the data folder to try the GPU again).
const safeGraphicsFile = () => path.join(app.getPath('userData'), 'safe-graphics');
const safeGraphics = process.argv.includes('--safe-graphics') || fs.existsSync(safeGraphicsFile());
if (safeGraphics) app.disableHardwareAcceleration();
app.on('child-process-gone', (e, d) => {
  if (d.type !== 'GPU' || safeGraphics || d.reason === 'clean-exit') return;
  log('GPU process gone:', d.reason, '- restarting with safe graphics');
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(safeGraphicsFile(), new Date().toISOString());
  } catch (err) {
    /* still restart with the flag below */
  }
  app.relaunch({ args: process.argv.slice(1).concat('--safe-graphics') });
  app.exit(0);
});

app.whenReady().then(() => {
  log('ready', app.getVersion(), process.platform, process.arch, safeGraphics ? 'safe-graphics' : 'gpu');
  if (app.dock) app.dock.hide(); // menu-bar app: no Dock icon
  if (process.platform === 'win32') app.setAppUserModelId('app.deskpet.desktop'); // groups and names it in Windows
  loadStore();
  playground = require('./playground').create({
    app,
    BrowserWindow,
    ipcMain,
    screen,
    log,
    overlay: () => (overlayLive() ? overlay : null),
    contentVersion: () => (content && content.current() ? content.current().version : 0),
    onChange: () => {
      buildTrayMenu();
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('message', { type: 'PLAYGROUND_CHANGED' });
    },
  });
  updater = require('./updater').create({ app, dialog, shell, log, logFile, onChange: () => buildTrayMenu() });
  content = require('./content').create({
    app,
    log,
    channel: contentChannel,
    // Swap it in when nobody would see the overlay reload.
    onNew: () => {
      buildTrayMenu();
      if (petsOnStage) contentReload = true;
      else reloadForContent();
    },
  });
  if (!process.env.DESKPET_SMOKE) content.start();
  createOverlay();
  createTray();
  if (process.env.DESKPET_UPDATE_NOW) {
    delete process.env.DESKPET_UPDATE_NOW; // once: the updated app must not update again
    setTimeout(() => updater.run(), 3000); // dev aid: runs the menu's Update
  }
  startWindowTracker();
  scanSoon(1500);
  schedule();
  setInterval(tick, 1000);
  if (process.env.DESKPET_SMOKE) require('./smoke')(overlay, () => triggerBreak(true), () => ({ located, minimizedTarget, windows: windowRects.length, vision: vision.permission() }), async () => (await openSettings(), settingsWin));
});

app.on('second-instance', openSettings);
app.on('before-quit', () => (quitting = true)); // before the windows close: timers stand down
app.on('will-quit', () => {
  if (tracker) tracker.kill();
});
app.on('window-all-closed', () => {}); // keep running in the tray
