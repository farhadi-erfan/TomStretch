// TomStretch's server (the private tomstretch-web repo): content packs and the
// playground, so the app needs no API keys. docs/server-api.md describes it.
// DESKPET_SERVER points the app at another one (a local copy, staging).
'use strict';

const DEFAULT = 'https://tomstretch.erfanfarhadi.com';

function base() {
  return (process.env.DESKPET_SERVER || DEFAULT).replace(/\/+$/, '');
}

// fetch() with a time limit. -> Response; throws on network errors and timeouts.
async function request(pathname, opts = {}, ms = 15000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(base() + pathname, { ...opts, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

// "0.10.2" >= "0.10.0"
function atLeast(version, min) {
  const a = String(version).split('.').map((n) => parseInt(n, 10) || 0);
  const b = String(min).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return true;
}

module.exports = { base, request, atLeast, DEFAULT };
