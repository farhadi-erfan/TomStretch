// API keys for the playground, read from a .env file and never written,
// logged or sent anywhere but the provider they belong to.
//   <project>/.env  the project folder (git-ignored, left out of the installers);
//                   a built app's is the folder it was built from, if found
//   <userData>/.env any build
// The environment wins over the files. Only these names are read.
'use strict';
const fs = require('fs');
const path = require('path');

const NAMES = ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'TOMSTRETCH_PLANNER', 'TOMSTRETCH_OPENAI_MODEL', 'TOMSTRETCH_GEMINI_MODEL'];

function parse(file) {
  const out = {};
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return out;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || !NAMES.includes(m[1])) continue;
    const v = m[2].replace(/^(['"])(.*)\1$/, '$2');
    if (v) out[m[1]] = v;
  }
  return out;
}

// {OPENAI_API_KEY, GEMINI_API_KEY, ...}: whatever is set, nothing else.
function load(app, root = app.isPackaged ? null : path.join(__dirname, '..', '..')) {
  const files = [path.join(app.getPath('userData'), '.env')];
  if (root) files.unshift(path.join(root, '.env'));
  const keys = {};
  for (const f of files) Object.assign(keys, parse(f), keys);
  for (const n of NAMES) if (process.env[n]) keys[n] = process.env[n];
  return keys;
}

// Which planner to use: TOMSTRETCH_PLANNER, else OpenAI if its key is set, else Gemini.
function planner(keys) {
  const want = (keys.TOMSTRETCH_PLANNER || '').toLowerCase();
  if (want === 'openai' || want === 'gemini') return keys[`${want.toUpperCase()}_API_KEY`] ? want : null;
  if (keys.OPENAI_API_KEY) return 'openai';
  if (keys.GEMINI_API_KEY) return 'gemini';
  return null;
}

// Hide any key that turns up in a message (an error body, say).
function redact(text, keys) {
  let s = String(text || '');
  for (const n of ['OPENAI_API_KEY', 'GEMINI_API_KEY']) if (keys[n]) s = s.split(keys[n]).join('[key]');
  return s;
}

module.exports = { load, planner, redact };
