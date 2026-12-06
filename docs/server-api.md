# TomStretch server API

What the desktop app (0.11.0 and later) expects from `https://tomstretch.erfanfarhadi.com`.
The private `tomstretch-web` repo implements it. `DESKPET_SERVER` points the app at another server, such as a local copy.

All bodies are JSON. Errors are `{"reason": "<a sentence the app can show>"}` with a 4xx or 5xx status.

## Health

`GET /api/health` → `200 {"ok": true}`. It needs no login and returns nothing sensitive, because the shared server's deploy and DNS checks call it.

## Content packs

`GET /api/content/latest?channel=<stable|beta>&app=<app version>&have=<pack version>`

There are two channels:
- `stable`: built from TomStretch's `main`; what everyone gets.
- `beta`: what the studio publishes from its draft branch, to try before merging. The app's Content setting picks it.

Merging the draft PR into `main` produces the next stable pack. To roll back, publish an earlier `main` under a new stable version.

The app keeps the last pack of each channel and asks again every 6 hours on stable, every 2 minutes on beta, or when the user chooses "Check for new content".

- `204`: there's nothing newer than `have` on that channel that this app can use.
- `200`: a signed envelope, `{"pack": "<pack JSON as text>", "sig": "<base64 Ed25519 signature over that text, UTF-8>"}`.

The pack is `{format: 1, channel, version, minApp, created, note, art: {cat, mouse}, behaviors: {pair, break}}`.
`tools/content-pack.js` makes and signs one (`make(root, {version, channel})`, then `sign(text, key)`).

The app only accepts a pack that:
- is signed with the server's key (the public half is in `desktop/content.js`);
- names the channel it was asked for, so a beta pack can't be served as stable;
- has `minApp` ≤ the app's version;
- has a `version` greater than the pack it already has on that channel.

To roll back, publish the old content under a new version number.

The pack can only replace characters and behaviors the app already has. A behavior that calls an action the app lacks is skipped in favor of the app's own copy.

The signing key is `/opt/tomstretch/pack-signing.pem` on the server, readable only by root. It never goes into Git.

## Installs

`POST /api/install {app, platform}` → `{install, token}`

This is called once per install. The app keeps both in `<userData>/install.json` and sends `Authorization: Bearer <token>` on the calls below.

A `401` makes the app forget the install and ask for a new one.

## Playground

Every playground call includes `app`, the app's version.

- **Remaining drawings:** `POST /api/playground/quota {}` → `{left, perDay}`.
- **A new drawing:** `POST /api/playground/make {drawing, png, tomStates, content}` → `{plan, art, cat, left}`.
  - It counts against the daily limit; return `429` with a `reason` when none are left.
  - `drawing`: `{id, title, description, size, strokes, created}`, as the note window sends it (`desktop/playground/index.js`).
  - `png`: the drawing as base64 PNG, without a `data:` prefix.
  - `tomStates`: the moves of the user's earlier drawings, oldest first (`store.tomStates()`). Tom's art keeps all of them, and this drawing's moves go last.
  - `content`: the content pack version the app runs (0 means the app's own). Build Tom from that version's art.
  - Reply:
    - `plan`: the normalized plan (`planner.normalize`), stored as `plan.json`.
    - `art`: the object's art (`asset.art.json`).
    - `cat`: `{art, states}` for Tom with every drawing's moves (`cat.art.json`, `cat-states.json`), or `null`.
    - `left`: how many drawings remain today.
- **Rebuilding Tom without AI:** `POST /api/playground/tom {tomStates, content}` → `{cat}`.
  - The app calls this after a drawing is deleted, and when a new content pack arrives.
  - It doesn't count against the limit, but it should be rate limited.

The server keeps no drawings after replying, only the usage counts per install.
