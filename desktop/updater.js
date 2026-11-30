// "Update from project" in the menu: brings this app up to date with the
// TomStretch folder it was built from, so edits made in rigkit's studio (and
// any code changes) reach the app without a terminal.
//
//   from source (npm start):  npm run art, then restart.
//   a built app (macOS):      npm run art, rebuild the app into dist/.update,
//                             quit, swap the new app in where this one is, and
//                             open it again.
//
// The project folder: the one this app sits in (<project>/dist/...), else the
// one chosen the first time (kept in <userData>/update.json).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function create({ app, dialog, shell, log, logFile, onChange }) {
  let busy = false;
  const conf = () => path.join(app.getPath('userData'), 'update.json');

  const isProject = (dir) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name === 'tomstretch' && fs.existsSync(path.join(dir, 'rigkit.config.js'));
    } catch (e) {
      return false;
    }
  };

  // This app's bundle (macOS): .../TomStretch.app
  const bundle = () => path.resolve(app.getPath('exe'), '..', '..', '..');

  function projectDir() {
    if (!app.isPackaged) return path.join(__dirname, '..');
    for (let d = path.dirname(bundle()); d !== path.dirname(d); d = path.dirname(d)) if (isProject(d)) return d;
    try {
      const saved = JSON.parse(fs.readFileSync(conf(), 'utf8')).project;
      if (saved && isProject(saved)) return saved;
    } catch (e) {
      /* not chosen yet */
    }
    return null;
  }

  async function chooseProject() {
    const r = await dialog.showOpenDialog({ title: 'Where is your TomStretch project folder?', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const dir = r.filePaths[0];
    if (!isProject(dir)) {
      dialog.showErrorBox('Not a TomStretch project', `${dir} has no TomStretch package.json and rigkit.config.js.`);
      return null;
    }
    fs.writeFileSync(conf(), JSON.stringify({ project: dir }));
    return dir;
  }

  // Runs a command in the project through a login shell (an app opened from
  // Finder doesn't have the PATH that finds node and npm). -> output; throws.
  function sh(dir, cmd) {
    return new Promise((resolve, reject) => {
      const env = cleanEnv();
      const shell = process.platform === 'win32' ? 'cmd.exe' : process.env.SHELL || '/bin/zsh';
      const args = process.platform === 'win32' ? ['/d', '/s', '/c', cmd] : ['-lc', cmd];
      const child = spawn(shell, args, { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (c) => (out += c));
      child.stderr.on('data', (c) => (out += c));
      child.on('error', reject);
      child.on('close', (code) => {
        log('update:', cmd, '->', code, out.trim().split('\n').slice(-3).join(' | '));
        if (code === 0) resolve(out);
        else reject(Object.assign(new Error(`${cmd} failed`), { out }));
      });
    });
  }

  function failed(err) {
    const tail = String(err.out || '').trim().split('\n').slice(-12).join('\n');
    dialog.showMessageBox({
      type: 'error',
      message: "TomStretch couldn't update",
      detail: `${err.message}\n\n${tail}\n\nThe full output is in the log file.`,
      buttons: ['OK', 'Show log file'],
    }).then((r) => r.response === 1 && shell.showItemInFolder(logFile()));
  }

  async function run() {
    if (busy) return;
    let dir = projectDir();
    if (!dir) dir = await chooseProject();
    if (!dir) return;
    busy = true;
    onChange();
    try {
      // The art and behaviors, from what the studio saved.
      await sh(dir, 'npm run art');
      if (!app.isPackaged) {
        log('update: restarting from source');
        app.relaunch();
        return app.exit(0);
      }
      if (process.platform !== 'darwin') throw new Error('Updating a built app works on macOS for now. Rebuild it with npm run dist:win.');
      const out = path.join(dir, 'dist', '.update');
      fs.rmSync(out, { recursive: true, force: true });
      const arch = process.arch === 'arm64' ? '--arm64' : '--x64';
      await sh(dir, `npx electron-builder --mac dir ${arch} -c.directories.output=dist/.update`);
      const built = ['mac-arm64', 'mac'].map((d) => path.join(out, d, 'TomStretch.app')).find((p) => fs.existsSync(p));
      if (!built) throw new Error('the build finished but no TomStretch.app came out of it');
      // Once this app has quit: swap the new one in, and open it.
      const dest = bundle();
      const old = `${dest}.old`;
      const script = [
        `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.2; done`,
        `rm -rf ${q(old)}`,
        `mv ${q(dest)} ${q(old)} && mv ${q(built)} ${q(dest)} && rm -rf ${q(old)} ${q(out)}`,
        `open ${q(dest)}`,
      ].join('\n');
      log('update: built', built, '- swapping into', dest);
      spawn('/bin/sh', ['-c', script], { detached: true, stdio: 'ignore', env: cleanEnv() }).unref();
      app.quit();
    } catch (err) {
      log('update failed:', err.message);
      failed(err);
    } finally {
      busy = false;
      onChange();
    }
  }

  // The environment for what update runs: without Electron's node switch or
  // this app's own dev aids (the new app must start plainly).
  function cleanEnv() {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    for (const k of Object.keys(env)) if (k.startsWith('DESKPET_')) delete env[k];
    return env;
  }

  const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

  return {
    run,
    get busy() {
      return busy;
    },
    // The menu item's label.
    label() {
      if (busy) return 'Updating…';
      return app.isPackaged ? 'Update from project' : 'Update (rebuild art and restart)';
    },
    available: () => !app.isPackaged || process.platform === 'darwin',
  };
}

module.exports = { create };
