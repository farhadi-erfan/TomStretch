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
  if ($('quit')) $('quit').addEventListener('click', () => send({ type: 'QUIT' }));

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
    $('visionHz').disabled = !s.visionTerrain;
    $('snooze').textContent = `Snooze ${s.snoozeMinutes} min`;
    for (const box of document.querySelectorAll('[data-exercise]')) box.checked = !!s.exercises[box.dataset.exercise];
    renderStatus();
  }

  render();
})();
