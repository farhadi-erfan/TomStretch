// The playground through TomStretch's server (docs/server-api.md): it plans
// the drawing with its own AI keys and builds the art with morshed, so this app
// needs neither. A few drawings a day per install; deleting one (which only
// rebuilds Tom) doesn't count.
//
// The install is known by an id and token the server issues the first time
// (kept in <userData>/install.json). Nothing else identifies the user.
'use strict';
const fs = require('fs');
const path = require('path');
const server = require('../server');

function create({ app, log }) {
  const file = () => path.join(app.getPath('userData'), 'install.json');
  let install = null;

  async function identity() {
    if (install) return install;
    try {
      install = JSON.parse(fs.readFileSync(file(), 'utf8'));
      if (install && install.id && install.token) return install;
    } catch (e) {
      /* first time */
    }
    const res = await call('/api/install', { app: app.getVersion(), platform: process.platform }, null);
    install = { id: res.install, token: res.token };
    fs.writeFileSync(file(), JSON.stringify(install), { mode: 0o600 });
    return install;
  }

  // POST JSON. -> the reply; throws an Error whose message can go to the user.
  async function call(pathname, body, auth, ms = 15000) {
    let res;
    try {
      res = await server.request(
        pathname,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth.token}` } : {}) },
          body: JSON.stringify(body),
        },
        ms
      );
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? 'The server took too long. Try again in a bit.' : "Can't reach TomStretch's server. Are you online?");
    }
    let reply = {};
    try {
      reply = await res.json();
    } catch (e) {
      /* not JSON */
    }
    if (res.status === 401 && auth) {
      // The server forgot this install (or it was revoked): start over once.
      fs.rmSync(file(), { force: true });
      install = null;
      throw Object.assign(new Error('Please try again.'), { retry: true });
    }
    if (!res.ok) throw new Error(reply.reason || `The server said no (HTTP ${res.status}).`);
    return reply;
  }

  async function authed(pathname, body, ms) {
    try {
      return await call(pathname, { ...body, app: app.getVersion() }, await identity(), ms);
    } catch (e) {
      if (!e.retry) throw e;
      return call(pathname, { ...body, app: app.getVersion() }, await identity(), ms);
    }
  }

  return {
    // -> {left, perDay}: drawings left today.
    quota: () => authed('/api/playground/quota', {}),
    // A new drawing. -> {plan, art, cat: {art, states} | null, left}
    make: (drawing, png, tomStates, content) => authed('/api/playground/make', { drawing, png, tomStates, content }, 5 * 60 * 1000),
    // Tom with these moves (after a delete, or a new content pack). -> {cat}
    rebuildTom: (tomStates, content) => authed('/api/playground/tom', { tomStates, content }, 2 * 60 * 1000),
  };
}

module.exports = { create };
