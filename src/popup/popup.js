// Popup: every control writes straight to chrome.storage; the service worker
// and content scripts react to the change event.
(async function () {
  const { settings, exercises } = DeskPet;
  const $ = (id) => document.getElementById(id);
  if (window.deskpetBridge) document.body.classList.add('desktop');
  // The desktop app's menu-bar panel: Escape closes it.
  if (new URLSearchParams(location.search).has('panel')) {
    document.body.classList.add('panel');
    addEventListener('keydown', (e) => e.key === 'Escape' && window.close());
  }
  let s = await settings.load();

  const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => null);
  const save = async (patch) => {
    s = await settings.save(patch);
    render();
  };

  // Exercise checkboxes.
  for (const ex of exercises) {
    const label = document.createElement('label');
    label.className = 'check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.dataset.exercise = ex.id;
    const text = document.createElement('span');
    text.textContent = ex.name;
    label.append(box, text);
    $('exercises').append(label);
    box.addEventListener('change', () => save({ exercises: { ...s.exercises, [ex.id]: box.checked } }));
  }

  for (const r of document.querySelectorAll('input[name="mode"]')) r.addEventListener('change', () => r.checked && save({ mode: r.value }));

  const CHECKS = ['restoreAfterBreak', 'cursorGag', 'buttonReactions', 'visionTerrain'];
  const NUMBERS = ['intervalMinutes', 'snoozeMinutes', 'volume', 'opacity', 'size', 'visionHz', 'visitMinutes'];

  for (const id of CHECKS) $(id).addEventListener('change', () => save({ [id]: $(id).checked }));
  // "Drop by": minutes between visits on average, 0 = only for breaks.
  const visitText = (m) => (m > 0 ? `about every ${m} min` : 'only for breaks');
  $('visitMinutes').addEventListener('input', () => ($('visitLabel').textContent = visitText(Number($('visitMinutes').value))));
  for (const id of NUMBERS) {
    $(id).addEventListener('change', () => {
      const el = $(id);
      let v = Number(el.value);
      if (!Number.isFinite(v)) return render();
      // Only inputs have min/max (a <select> has neither: clamping against
      // undefined gave NaN, saved as null, which shrank the pets to nothing).
      if (el.min) v = Math.max(Number(el.min), v);
      if (el.max) v = Math.min(Number(el.max), v);
      save({ [id]: v });
    });
  }

  $('breakNow').addEventListener('click', async () => {
    const res = await send({ type: 'TRIGGER_BREAK_NOW' });
    if (res && res.ok) window.close();
    else $('status').textContent = res && res.reason === 'disabled'
      ? 'Wake them up first: pick Remind me or Hang around.'
      : window.deskpetBridge ? "Couldn't start a break." : "The pets can't appear on this page — the break will start on your next tab.";
  });
  $('snooze').addEventListener('click', async () => {
    await send({ type: 'SNOOZE' });
    renderStatus();
  });
  for (const btn of document.querySelectorAll('[data-pause]')) {
    btn.addEventListener('click', () => save({ pausedUntil: Date.now() + Number(btn.dataset.pause) * 60000 }));
  }
  $('resume').addEventListener('click', () => save({ pausedUntil: 0 }));

  // ---- Playground (desktop): drawings Tom can play with --------------------------
  async function renderPlayground() {
    if (!window.deskpetBridge) return;
    const st = (await send({ type: 'PLAYGROUND_STATUS' })) || {};
    $('pgNew').disabled = !!st.blocked || st.busy || st.left === 0;
    const left = typeof st.left === 'number' ? (st.left === 0 ? "That's today's drawings. Come back tomorrow!" : `${st.left} drawing${st.left === 1 ? '' : 's'} left today`) : '';
    $('pgStatus').textContent = st.blocked || (st.busy ? 'Tom is busy with a drawing…' : left);
    const list = (await send({ type: 'PLAYGROUND_LIST' })) || [];
    const ul = $('pgList');
    ul.textContent = '';
    for (const d of list) {
      const li = document.createElement('li');
      const img = document.createElement('img');
      img.alt = '';
      if (d.thumb) img.src = d.thumb;
      const name = document.createElement('div');
      name.className = 'pg-name';
      const b = document.createElement('b');
      b.textContent = d.title;
      const small = document.createElement('small');
      small.textContent = d.summary || d.description || '';
      name.title = [d.description, d.summary].filter(Boolean).join(' · ');
      name.append(b, small);
      const playBtn = document.createElement('button');
      playBtn.textContent = 'Play';
      playBtn.title = `Tom plays with ${d.title}`;
      playBtn.onclick = () => send({ type: 'PLAYGROUND_PLAY', id: d.id });
      const del = document.createElement('button');
      del.textContent = 'Delete';
      del.title = `Delete ${d.title}`;
      del.onclick = async () => {
        if (!confirm(`Delete "${d.title}"? Tom forgets how to play with it.`)) return;
        await send({ type: 'PLAYGROUND_DELETE', id: d.id });
        renderPlayground();
      };
      li.append(img, name, playBtn, del);
      ul.append(li);
    }
  }
  $('pgNew').addEventListener('click', async () => {
    const r = await send({ type: 'PLAYGROUND_NEW' });
    if (r && !r.ok) $('pgStatus').textContent = r.reason;
  });
  if (window.deskpetBridge) {
    chrome.runtime.onMessage.addListener((msg) => msg && msg.type === 'PLAYGROUND_CHANGED' && renderPlayground());
    addEventListener('focus', renderPlayground);
    renderPlayground();
  }
  if ($('quit')) $('quit').addEventListener('click', () => send({ type: 'QUIT' }));

  // Desktop: the content channel (desktop/content.js): stable, or beta to try
  // what the studio published first.
  if ($('contentCheck') && document.body.classList.contains('desktop')) {
    const showContent = async () => {
      const st = (await send({ type: 'CONTENT_STATUS' })) || {};
      for (const r of document.querySelectorAll('input[name="channel"]')) r.checked = r.value === st.channel;
      $('contentStatus').textContent = st.using ? `Using ${st.using}.` : '';
    };
    for (const r of document.querySelectorAll('input[name="channel"]'))
      r.addEventListener('change', async () => {
        await send({ type: 'CONTENT_CHANNEL', channel: r.value });
        showContent();
      });
    $('contentCheck').addEventListener('click', async () => {
      $('contentCheck').disabled = true;
      $('contentStatus').textContent = 'Checking…';
      const r = (await send({ type: 'CONTENT_CHECK' })) || {};
      $('contentCheck').disabled = false;
      await showContent();
      if (!r.version) $('contentStatus').textContent += ' Nothing newer.';
    });
    addEventListener('focus', showContent);
    showContent();
  }

  // Desktop: rebuild the app with the studio's edits (desktop/updater.js).
  if ($('update') && document.body.classList.contains('desktop')) {
    const showUpdate = async () => {
      const st = (await send({ type: 'UPDATE_STATUS' })) || {};
      $('update').hidden = !st.available;
      $('update').disabled = !!st.busy;
      $('update').textContent = st.label || 'Update from project';
      $('updateStatus').textContent = st.busy ? 'Building… TomStretch reopens when it is done (about half a minute).' : '';
    };
    $('update').addEventListener('click', async () => {
      await send({ type: 'UPDATE_APP' });
      showUpdate();
    });
    addEventListener('focus', showUpdate);
    showUpdate();
  }

  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  async function renderStatus() {
    const paused = s.pausedUntil > Date.now();
    $('resume').hidden = !paused;
    if (s.mode === 'sleep') return ($('status').textContent = 'Sleeping: no pets, no reminders.');
    if (s.mode === 'roam') return ($('status').textContent = 'Hanging around: no break reminders. They drop by now and then.');
    if (paused) return ($('status').textContent = `Breaks paused until ${clock(s.pausedUntil)}.`);
    const res = await send({ type: 'GET_STATUS' });
    $('status').textContent = res && res.nextBreakAt ? `Next break around ${clock(res.nextBreakAt)}.` : 'No break scheduled.';
  }

  function render() {
    for (const r of document.querySelectorAll('input[name="mode"]')) r.checked = r.value === s.mode;
    for (const el of document.querySelectorAll('.remind-only')) el.hidden = s.mode !== 'remind';
    for (const id of CHECKS) $(id).checked = !!s[id];
    for (const id of NUMBERS) $(id).value = s[id];
    $('visitLabel').textContent = visitText(Number($('visitMinutes').value));
    $('visionHz').disabled = !s.visionTerrain;
    $('snooze').textContent = `Snooze ${s.snoozeMinutes} min`;
    for (const box of document.querySelectorAll('[data-exercise]')) box.checked = !!s.exercises[box.dataset.exercise];
    renderStatus();
  }

  render();
})();
