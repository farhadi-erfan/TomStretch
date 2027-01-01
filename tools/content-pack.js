#!/usr/bin/env node
// Makes a content pack (see src/content/content-pack.js and desktop/content.js)
// from this project's built art and behaviors (npm run art first):
//
//   node tools/content-pack.js --version 3 [--channel stable|beta] [--min-app 0.11.0] [--key signing.pem] [--out pack.json]
//
// With --key (an Ed25519 private key) it writes the signed envelope the server
// hands out, {pack, sig}; without, the bare pack for the server to sign.
// tomstretch-web requires it: make(root, opts) and sign(text, key).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FORMAT = 1;
const MIN_APP = '0.11.0'; // the first app that reads packs
const CHANNELS = ['stable', 'beta']; // stable: built from main; beta: a draft branch, to try first

// The built files are browser scripts that hang their data on globalThis.morshed.
function loadBuilt(root) {
  const saved = globalThis.morshed;
  globalThis.morshed = {};
  try {
    const dir = path.resolve(root, 'src', 'content'); // absolute, or require() takes it for a package
    const art = {};
    for (const f of fs.readdirSync(path.join(dir, 'characters')).filter((f) => f.endsWith('.morshed.js'))) {
      const file = path.join(dir, 'characters', f);
      delete require.cache[require.resolve(file)];
      art[f.replace(/\.morshed\.js$/, '')] = require(file);
    }
    const file = path.join(dir, 'behaviors', 'pair.morshed.js');
    delete require.cache[require.resolve(file)];
    require(file);
    // Apps before 0.14 know a behavior by the mark it had when Morshed was called rigkit.
    const behaviors = Object.fromEntries(Object.entries(globalThis.morshed.behaviors).map(([n, b]) => [n, { 'rigkit-behavior': 1, ...b }]));
    return { art, behaviors };
  } finally {
    globalThis.morshed = saved;
  }
}

// -> the pack's text (what gets signed, byte for byte).
function make(root, { version, channel = 'stable', minApp = MIN_APP, note = '' } = {}) {
  if (!Number.isInteger(version) || version < 1) throw new Error('version must be a whole number from 1');
  if (!CHANNELS.includes(channel)) throw new Error(`channel must be ${CHANNELS.join(' or ')}`);
  const { art, behaviors } = loadBuilt(root);
  if (!Object.keys(art).length) throw new Error('no built art: run npm run art');
  return JSON.stringify({ format: FORMAT, channel, version, minApp, created: new Date().toISOString(), note, art, behaviors });
}

// -> the signed envelope.
function sign(text, privateKeyPem) {
  const sig = crypto.sign(null, Buffer.from(text, 'utf8'), privateKeyPem).toString('base64');
  return { pack: text, sig };
}

module.exports = { make, sign, loadBuilt, FORMAT, MIN_APP, CHANNELS };

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  try {
    const text = make(path.resolve(__dirname, '..'), { version: parseInt(opt('version'), 10), channel: opt('channel') || 'stable', minApp: opt('min-app') || MIN_APP, note: opt('note') || '' });
    const key = opt('key');
    const out = key ? JSON.stringify(sign(text, fs.readFileSync(key, 'utf8'))) : text;
    if (opt('out')) fs.writeFileSync(opt('out'), out);
    else process.stdout.write(out);
    if (opt('out')) console.error(`content pack: ${(out.length / 1024).toFixed(0)} KB${key ? ', signed' : ''} -> ${opt('out')}`);
  } catch (e) {
    console.error('content pack:', e.message);
    process.exit(1);
  }
}
