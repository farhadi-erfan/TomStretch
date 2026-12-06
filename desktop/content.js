// Content packs (see src/content/content-pack.js): new art and behaviors from
// the studio, without an app update.
//
// A pack comes from the server as {pack: "<JSON text>", sig: "<base64>"}: an
// Ed25519 signature over the exact text, made with the server's key. This app
// only takes packs signed with that key, for its channel, made for an app this
// old or older (minApp), and newer than the one it has.
//
// Channels: "stable" (built from main, what everyone gets) and "beta" (what
// the studio publishes from a draft branch, to try before merging). The menu
// picks one. The last good pack of each is kept in
// <userData>/content/pack-<channel>.json; the overlay starts with the current
// channel's, so switching back and forth needs no download.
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
const CHANNELS = ['stable', 'beta'];
// How often to ask: beta is for trying a publish right away.
const EVERY_MS = { stable: 6 * 60 * 60 * 1000, beta: 2 * 60 * 1000 };

function create({ app, log, onNew, channel: getChannel = () => 'stable' }) {
  const channel = () => (CHANNELS.includes(getChannel()) ? getChannel() : 'stable');
  const dir = () => path.join(app.getPath('userData'), 'content');
  const file = (ch = channel()) => path.join(dir(), `pack-${ch}.json`);
  // From source, DESKPET_PACK_KEY can name a test key's public half.
  const key = () => (!app.isPackaged && process.env.DESKPET_PACK_KEY ? fs.readFileSync(process.env.DESKPET_PACK_KEY, 'utf8') : PUBLIC_KEY);
  const cache = {}; // channel -> {text, version} | null, once read

  // A signed envelope for this channel -> {text, pack}; throws why not.
  function open(envelope, ch = channel()) {
    if (!envelope || typeof envelope.pack !== 'string' || typeof envelope.sig !== 'string') throw new Error('not a signed pack');
    const ok = crypto.verify(null, Buffer.from(envelope.pack, 'utf8'), key(), Buffer.from(envelope.sig, 'base64'));
    if (!ok) throw new Error('bad signature');
    const pack = JSON.parse(envelope.pack);
    if (pack.format !== FORMAT) throw new Error(`format ${pack.format}, this app reads ${FORMAT}`);
    if ((pack.channel || 'stable') !== ch) throw new Error(`a ${pack.channel} pack, not ${ch}`);
    if (!Number.isInteger(pack.version) || pack.version < 1) throw new Error('no version');
    if (pack.minApp && !server.atLeast(app.getVersion(), pack.minApp)) throw new Error(`needs app ${pack.minApp}`);
    return { text: envelope.pack, pack };
  }

  // The pack the overlay should use (the current channel's): {text, version, channel} or null.
  function current() {
    const ch = channel();
    if (cache[ch] !== undefined) return cache[ch];
    cache[ch] = null;
    try {
      if (fs.existsSync(file(ch))) {
        const { text, pack } = open(JSON.parse(fs.readFileSync(file(ch), 'utf8')), ch);
        cache[ch] = { text, version: pack.version, channel: ch };
      }
    } catch (e) {
      log(`content: the saved ${ch} pack is not usable:`, e.message);
    }
    return cache[ch];
  }

  function save(envelope, pack, text) {
    fs.mkdirSync(dir(), { recursive: true });
    const tmp = file(pack.channel || 'stable') + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(envelope));
    fs.renameSync(tmp, file(pack.channel || 'stable'));
    cache[pack.channel || 'stable'] = { text, version: pack.version, channel: pack.channel || 'stable' };
  }

  let lastError = '';
  // Asks the server for something newer on the current channel. -> the new version, or 0.
  async function check() {
    const ch = channel();
    const have = current() ? current().version : 0;
    try {
      const res = await server.request(`/api/content/latest?channel=${ch}&app=${encodeURIComponent(app.getVersion())}&have=${have}`);
      if (res.status === 204 || res.status === 404) return 0;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const envelope = await res.json();
      if (ch !== channel()) return 0; // switched while asking
      const { text, pack } = open(envelope, ch);
      if (pack.version <= have) return 0;
      save(envelope, pack, text);
      log(`content: ${ch} pack`, pack.version, 'saved');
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

  let timer = null;
  function start(first = 20 * 1000) {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await check();
      start(EVERY_MS[channel()]);
    }, first);
  }

  // Back to what came with the app, on every channel.
  function reset() {
    for (const ch of CHANNELS) {
      fs.rmSync(file(ch), { force: true });
      cache[ch] = null;
    }
  }

  return { current, check, start, reset, open, channel };
}

module.exports = { create, PUBLIC_KEY, FORMAT, CHANNELS };
