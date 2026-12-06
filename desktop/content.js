// Content packs (see src/content/content-pack.js): new art and behaviors from
// the studio, without an app update.
//
// A pack comes from the server as {pack: "<JSON text>", sig: "<base64>"}: an
// Ed25519 signature over the exact text, made with the server's key. This app
// only takes packs signed with that key, made for an app this old or older
// (minApp), and newer than the one it has. The last good pack is kept in
// <userData>/content/pack.json and handed to the overlay as it starts.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const server = require('./server');

// The server's content-pack key (its private half never leaves the server).
const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAT5nHqIbo3PCajDqxKQYv/yi4/1QUJtfQzEtmmCb3DjY=
-----END PUBLIC KEY-----
`;
const FORMAT = 1;
const EVERY_MS = 6 * 60 * 60 * 1000;

function create({ app, log, onNew }) {
  const dir = () => path.join(app.getPath('userData'), 'content');
  const file = () => path.join(dir(), 'pack.json');
  // From source, DESKPET_PACK_KEY can name a test key's public half.
  const key = () => (!app.isPackaged && process.env.DESKPET_PACK_KEY ? fs.readFileSync(process.env.DESKPET_PACK_KEY, 'utf8') : PUBLIC_KEY);
  let cached; // {text, version} | null, once read

  // A signed envelope -> {text, pack}; throws why not.
  function open(envelope) {
    if (!envelope || typeof envelope.pack !== 'string' || typeof envelope.sig !== 'string') throw new Error('not a signed pack');
    const ok = crypto.verify(null, Buffer.from(envelope.pack, 'utf8'), key(), Buffer.from(envelope.sig, 'base64'));
    if (!ok) throw new Error('bad signature');
    const pack = JSON.parse(envelope.pack);
    if (pack.format !== FORMAT) throw new Error(`format ${pack.format}, this app reads ${FORMAT}`);
    if (!Number.isInteger(pack.version) || pack.version < 1) throw new Error('no version');
    if (pack.minApp && !server.atLeast(app.getVersion(), pack.minApp)) throw new Error(`needs app ${pack.minApp}`);
    return { text: envelope.pack, pack };
  }

  // The pack the overlay should use: {text, version} or null.
  function current() {
    if (cached !== undefined) return cached;
    cached = null;
    try {
      if (fs.existsSync(file())) {
        const { text, pack } = open(JSON.parse(fs.readFileSync(file(), 'utf8')));
        cached = { text, version: pack.version };
      }
    } catch (e) {
      log('content: the saved pack is not usable:', e.message);
    }
    return cached;
  }

  function save(envelope, version, text) {
    fs.mkdirSync(dir(), { recursive: true });
    const tmp = file() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(envelope));
    fs.renameSync(tmp, file());
    cached = { text, version };
  }

  let lastError = '';
  // Asks the server for something newer. -> the new version, or 0.
  async function check() {
    const have = current() ? current().version : 0;
    try {
      const res = await server.request(`/api/content/latest?app=${encodeURIComponent(app.getVersion())}&have=${have}`);
      if (res.status === 204 || res.status === 404) return 0;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const envelope = await res.json();
      const { text, pack } = open(envelope);
      if (pack.version <= have) return 0;
      save(envelope, pack.version, text);
      log('content: pack', pack.version, 'saved');
      lastError = '';
      onNew(pack.version);
      return pack.version;
    } catch (e) {
      // Offline, or the server isn't up yet: quietly try again later.
      if (e.message !== lastError) log('content: check failed:', e.message);
      lastError = e.message;
      return 0;
    }
  }

  function start() {
    setTimeout(check, 20 * 1000);
    setInterval(check, EVERY_MS);
  }

  // Back to what came with the app (Settings, or a broken pack).
  function reset() {
    fs.rmSync(file(), { force: true });
    cached = null;
  }

  return { current, check, start, reset, open };
}

module.exports = { create, PUBLIC_KEY, FORMAT };
