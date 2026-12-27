// Settings: the Features list and every card.
// The ui/*.js files share one global scope (plain scripts, loaded in order by index.html).

// ---------- Settings ----------

const fields = { 's-client-id': 'clientId', 's-client-secret': 'clientSecret', 's-review': 'reviewUrl' };
const toggles = {
  's-since': 'showSince',
  's-elapsed': 'showElapsed',
  's-ask-cat': 'askCategory',
  's-ask-rating': 'askRating',
  's-top': 'alwaysOnTop',
  's-login': 'launchAtLogin',
};
for (const [sel, key] of [['#s-check', 'checkMinutes'], ['#s-away', 'awayMinutes']])
  document.querySelectorAll(sel + ' .tab').forEach((t) =>
    t.addEventListener('click', async () => (S = await api.updateSettings({ [key]: +t.dataset.min })) && render())
  );
$('s-eod').addEventListener('change', async (e) => (S = await api.updateSettings({ endOfDay: e.target.value })) && render());
$('s-eod-off').addEventListener('click', async () => (S = await api.updateSettings({ endOfDay: '' })) && render());
document.querySelectorAll('#s-app-mode .tab').forEach((t) =>
  t.addEventListener('click', async () => (S = await api.updateSettings({ appMode: t.dataset.v })) && render())
);
for (const [id, key] of [['s-blur-close', 'plannerBlurClose'], ['s-shortcuts', 'shortcuts'], ['s-remind-blocks', 'remindBlocks'], ['s-remind-over', 'remindOver'], ['s-color-time', 'colorTime']])
  $(id).addEventListener('change', async (e) => (S = await api.updateSettings({ [key]: e.target.checked })) && render());
document.querySelectorAll('#s-start-early .tab').forEach((t) =>
  t.addEventListener('click', async () => (S = await api.updateSettings({ startEarly: t.dataset.v })) && render())
);
$('s-types').addEventListener('click', () => openTypes());
$('cl-key-save').addEventListener('click', async () => {
  const v = $('cl-key').value.trim();
  if (!v) return;
  S = await api.claudeKey(v);
  $('cl-key').value = '';
  render();
});
$('cl-key').addEventListener('keydown', (e) => e.key === 'Enter' && $('cl-key-save').click());
$('cl-key-off').addEventListener('click', async () => ((S = await api.claudeKey('')), render()));
document.querySelectorAll('#s-work-hours .tab').forEach((t) =>
  t.addEventListener('click', async () => (S = await api.updateSettings({ workHours: t.dataset.v })) && render())
);
document.querySelectorAll('#s-planner-tab .tab').forEach((t) =>
  t.addEventListener('click', async () => (S = await api.updateSettings({ plannerTab: t.dataset.v })) && render())
);
const CORNERS = [['off', 'Off'], ['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']];
for (const [id, key] of [['s-corner-today', 'cornerToday']])
  $(id).append(
    ...CORNERS.map(([v, label]) => {
      const b = el('button', 'tab', label);
      b.dataset.v = v;
      b.addEventListener('click', async () => (S = await api.updateSettings({ [key]: v })) && render());
      return b;
    })
  );
const autoSave = async (patch) => (S = await api.updateSettings({ autoPlan: { ...S.settings.autoPlan, ...patch } })) && render();
$('s-autoplan').append(
  ...[['off', 'Off'], ['startEnd', 'Start & end of day'], ['every', 'Every few hours'], ['times', 'At set times']].map(([v, label]) => {
    const b = el('button', 'tab', label);
    b.dataset.v = v;
    b.addEventListener('click', () => autoSave({ mode: v }));
    return b;
  })
);
$('s-autoplan-every').append(
  ...[2, 3, 4].map((h) => {
    const b = el('button', 'tab', `every ${h}h`);
    b.dataset.v = h;
    b.addEventListener('click', () => autoSave({ every: h }));
    return b;
  })
);
// Sounds: on/off, volume, and a sound for each kind of reminder (picking one plays it).
const soundSet = (patch) => api.updateSettings({ sounds: patch }).then((s) => ((S = s), render()));
const SOUND_CUES = [['start', 'Task started'], ['done', 'Task done'], ['block', 'A planned block starts'], ['over', 'Running over'], ['break', 'Break'], ['quality', 'Quality']];
const soundNow = () => Sounds.clean(S && S.settings.sounds);
$('s-sound-on').addEventListener('change', () => soundSet({ on: $('s-sound-on').checked }));
document.querySelectorAll('#s-sound-vol .tab').forEach((t) =>
  t.addEventListener('click', () => (Sounds.play(soundNow().block === 'off' ? 'chime' : soundNow().block, Sounds.VOLUME[t.dataset.v]), soundSet({ volume: t.dataset.v })))
);
for (const [cue, label] of SOUND_CUES) {
  const row = el('div', 'st-row st-row--wrap');
  const l = el('div', 'st-l');
  l.append(el('span', 'st-name', label));
  const seg = el('div', 'tabs st-seg st-sounds');
  seg.dataset.cue = cue;
  for (const v of ['off', ...Sounds.NAMES]) {
    const b = el('button', 'tab', v[0].toUpperCase() + v.slice(1));
    b.dataset.v = v;
    b.addEventListener('click', () => {
      if (v !== 'off') Sounds.play(v, Sounds.VOLUME[soundNow().volume]);
      soundSet({ [cue]: v });
    });
    seg.append(b);
  }
  row.append(l, seg);
  $('s-sound-cues').append(row);
}

document.querySelectorAll('.s-taskview .tab').forEach((t) =>
  t.addEventListener('click', async () => (S = await api.updateSettings({ taskView: { [t.parentElement.dataset.k]: t.dataset.v } })) && render())
);
document.querySelectorAll('#s-dups .tab').forEach((t) =>
  t.addEventListener('click', async () => (S = await api.updateSettings({ dupEdits: t.dataset.v })) && render())
);
document.querySelectorAll('#s-overdue .tab').forEach((t) =>
  t.addEventListener('click', async () => (S = await api.updateSettings({ archiveAfter: +t.dataset.h })) && render())
);
// Breaks: on/off, how long to work, how long a break is.
const breakSet = (patch) => api.updateSettings({ breaks: patch }).then((s) => ((S = s), render()));
$('s-breaks-on').addEventListener('change', () => breakSet({ on: $('s-breaks-on').checked }));
document.querySelectorAll('#s-breaks-work .tab').forEach((t) => t.addEventListener('click', () => breakSet({ workMins: +t.dataset.min })));
document.querySelectorAll('#s-breaks-len .tab').forEach((t) => t.addEventListener('click', () => breakSet({ breakMins: +t.dataset.min })));
document.querySelectorAll('#s-goal-display .tab').forEach((t) =>
  t.addEventListener('click', async () => (S = await api.updateSettings({ goalDisplay: t.dataset.v })) && render())
);
document.querySelectorAll('#s-jolt .tab').forEach((t) =>
  t.addEventListener('click', async () => (S = await api.updateSettings({ joltMinutes: +t.dataset.min })) && render())
);

for (const [id, key] of Object.entries(fields))
  $(id).addEventListener('change', async (e) => (S = await api.updateSettings({ [key]: e.target.value })) && render());
for (const [id, key] of Object.entries(toggles))
  $(id).addEventListener('change', async (e) => (S = await api.updateSettings({ [key]: e.target.checked })) && render());

$('g-connect').addEventListener('click', async () => {
  // Make sure typed-but-not-blurred values are saved first.
  const patch = {};
  for (const [id, key] of Object.entries(fields)) patch[key] = $(id).value;
  S = await api.updateSettings(patch);
  $('g-connect').disabled = true;
  $('g-msg').textContent = 'Finish signing in in your browser…';
  const r = await api.connect();
  $('g-connect').disabled = false;
  $('g-msg').textContent = r.error || 'Connected.';
});

$('app-update').addEventListener('click', () => api.installUpdate());
$('app-check').addEventListener('click', () => api.checkUpdate());

$('g-disconnect').addEventListener('click', async () => {
  S = await api.disconnect();
  $('g-msg').textContent = 'Disconnected.';
  render();
});

const FEATURE_LIST = [
  ['planner', 'Planner', 'Plan Today and Week on your main monitor.'],
  ['clickCreate', 'Click to create', 'Click an empty spot in the Planner to add a task there.'],
  ['fit', 'Pin', 'Pin a task so it stays put when other blocks move.'],
  ['oneColumn', 'One column', 'Tasks never overlap: whatever a moved or longer block lands on moves later. Running, done and pinned ones stay.'],
  ['offHours', 'Off-hours marks', 'Blocks planned outside your work hours are marked.'],
  ['=colorTime', 'Colour time', 'Overrun fades to red; done under time stays green.'],
  ['reminders', 'Reminder popups', 'When a planned block starts or you run over.'],
  ['items', 'Subtasks', 'Checklist steps inside a task, each with its own time.'],
  ['goals', 'Goal time', 'A finish-by time with a ring.'],
  ['hold', 'Hold', 'Pause a task for a call or an interruption.'],
  ['log', 'Log', 'Where your time went.'],
  ['autoNow', 'Back to Now', 'One Focus returns to the time screen after 2 minutes untouched on another tab.'],
  ['idleClaim', 'Count idle time', 'Offer to add forgotten idle time to the task you start.'],
  ['=showSince', 'When the task started', 'Under the task on Now.'],
  ['=showElapsed', 'Time on task', 'Under the task on Now.'],
  ['jolt', 'Jolt', 'A blue flash every so often so your eye comes back.'],
  ['check', 'Still on this?', 'Screens blur after a long run until you confirm.'],
  ['endOfDay', 'End of day check', 'Done or Tomorrow for a task still running.'],
  ['=askCategory', 'Category after Done', 'Pick what kind of work it was.'],
  ['=askRating', 'Rating after Done', 'Focus and vibe, 1–5.'],
  ['hopOff', 'Hop off', 'A clean exit when the day’s tasks are done.'],
  ['~breaks', 'Breaks', 'A break after so long working.'],
];
function renderFeatures() {
  const box = $('s-features');
  if (!box || box.contains(document.activeElement)) return;
  box.replaceChildren();
  for (const [k, name, desc] of FEATURE_LIST) {
    const own = k.startsWith('=');
    const brk = k === '~breaks'; // its own setting (Settings → Breaks)
    const key = own ? k.slice(1) : k;
    const row = el('label', 'st-row');
    const l = el('div', 'st-l');
    l.append(el('span', 'st-name', name), el('span', 'st-desc', desc));
    const input = el('input');
    input.type = 'checkbox';
    input.checked = brk ? !!(S.settings.breaks && S.settings.breaks.on) : own ? !!S.settings[key] : feat(key);
    input.addEventListener('change', async () => {
      S = await api.updateSettings(brk ? { breaks: { on: input.checked } } : own ? { [key]: input.checked } : { features: { [key]: input.checked } });
      render();
    });
    row.append(l, input);
    box.append(row);
  }
}

// Tiny line drawings beside a few choices, so you can see what each one does.
// Added next to the existing controls; nothing else moves.
const MON = (inner) => `<svg viewBox="0 0 34 22" width="34" height="22" aria-hidden="true"><rect x="1" y="1" width="32" height="18" rx="2.5" fill="none" stroke="currentColor" stroke-opacity=".45"/>${inner}</svg>`;
function miniSvg(kind, v) {
  const f = 'fill="currentColor"';
  if (kind === 'popup')
    return MON(v === 'bar' ? `<rect x="10" y="3.5" width="14" height="2.6" rx="1.3" ${f}/>` : v === 'center' ? `<rect x="11" y="7" width="12" height="6" rx="1.2" ${f}/>` : `<rect x="22" y="12.5" width="9" height="4.5" rx="1" ${f}/>`);
  if (kind === 'corner') {
    if (v === 'off') return MON('');
    const x = v === 'tl' || v === 'bl' ? 4 : 30;
    const y = v === 'tl' || v === 'tr' ? 4 : 16;
    return MON(`<circle cx="${x}" cy="${y}" r="2" ${f}/>`);
  }
  if (kind === 'where') {
    // Two monitors: the main one on the left, One Focus's on the right.
    const main = v === 'modal';
    return `<svg viewBox="0 0 44 22" width="44" height="22" aria-hidden="true"><rect x="1" y="2" width="24" height="15" rx="2" fill="${main ? 'currentColor' : 'none'}" fill-opacity="${main ? '.35' : '0'}" stroke="currentColor" stroke-opacity=".45"/><rect x="29" y="5" width="14" height="10" rx="1.6" fill="${main ? 'none' : 'currentColor'}" fill-opacity="${main ? '0' : '.35'}" stroke="currentColor" stroke-opacity=".45"/></svg>`;
  }
  if (kind === 'goal') {
    const ring = '<circle cx="9" cy="11" r="6" fill="none" stroke="currentColor" stroke-opacity=".25" stroke-width="1.6"/><path d="M9 5a6 6 0 0 1 5.2 9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>';
    if (v === 'text') return '<svg viewBox="0 0 44 22" width="44" height="22" aria-hidden="true"><text x="1" y="15" font-size="10" fill="currentColor">12m left</text></svg>';
    return `<svg viewBox="0 0 44 22" width="44" height="22" aria-hidden="true">${ring}${v === 'ringPct' ? '<text x="18" y="15" font-size="10" fill="currentColor">62%</text>' : ''}</svg>`;
  }
  return '';
}
function renderMinis() {
  const s = S.settings;
  const minis = [
    ['s-popup', 'popup', s.popupStyle || 'corner'],
    ['s-corner-today', 'corner', s.cornerToday || 'off'],
    ['s-settings-mode', 'where', s.settingsMode === 'modal' ? 'modal' : 'inline'],
    ['s-goal-display', 'goal', s.goalDisplay || 'ring'],
  ];
  for (const [id, kind, v] of minis) {
    const row = $(id) && $(id).closest('.st-row');
    const l = row && row.querySelector('.st-l');
    if (!l) continue;
    let m = l.querySelector('.st-mini');
    if (!m) l.append((m = el('span', 'st-mini')));
    if (m.dataset.v !== kind + v) {
      m.dataset.v = kind + v;
      m.innerHTML = miniSvg(kind, v);
    }
  }
}

function renderSettings() {
  renderFeatures();
  if (!S) return;
  renderMinis();
  const s = S.settings;
  for (const [id, key] of Object.entries(fields)) if (document.activeElement !== $(id)) $(id).value = s[key] || '';
  for (const [id, key] of Object.entries(toggles)) $(id).checked = !!s[key];
  document.querySelectorAll('#s-jolt .tab').forEach((t) => t.setAttribute('aria-selected', String(+t.dataset.min === (s.joltMinutes || 0))));
  document.querySelectorAll('#s-goal-display .tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.v === (s.goalDisplay || 'ring'))));
  {
    const so = Sounds.clean(s.sounds);
    $('s-sound-on').checked = so.on;
    document.querySelectorAll('#s-sound-vol .tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.v === so.volume)));
    document.querySelectorAll('#s-sound-cues .st-sounds').forEach((g) => {
      for (const t of g.children) t.setAttribute('aria-selected', String(t.dataset.v === so[g.dataset.cue]));
      g.closest('.st-row').classList.toggle('is-off', !so.on);
    });
    $('s-sound-vol').closest('.st-row').classList.toggle('is-off', !so.on);
  }
  {
    const b = s.breaks || {};
    $('s-breaks-on').checked = !!b.on;
    document.querySelectorAll('#s-breaks-work .tab').forEach((t) => t.setAttribute('aria-selected', String(+t.dataset.min === (b.workMins || 120))));
    document.querySelectorAll('#s-breaks-len .tab').forEach((t) => t.setAttribute('aria-selected', String(+t.dataset.min === (b.breakMins || 25))));
    for (const id of ['s-breaks-work', 's-breaks-len']) $(id).closest('.st-row').classList.toggle('is-off', !b.on);
  }
  document.querySelectorAll('#s-app-mode .tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.v === (s.appMode || 'full'))));
  document.querySelectorAll('#s-settings-mode .tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.v === (s.settingsMode || 'inline'))));
  document.querySelectorAll('#s-popup .tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.v === (s.popupStyle || 'corner'))));
  $('s-blur-close').checked = s.plannerBlurClose !== false;
  $('s-shortcuts').checked = s.shortcuts !== false;
  {
    const mods = { ctrlAlt: 'Ctrl+Alt', ctrlShift: 'Ctrl+Shift', altShift: 'Alt+Shift', shift: 'Shift' };
    const mod = mods[s.shortcutMod] || mods.ctrlAlt;
    const fk = s.shortcutMod === 'shift';
    const k = fk ? { today: 'F8', week: 'F9', settings: 'F10', update: 'F11', ...(s.shortcutFKeys || {}) } : { today: 'T', week: 'W', settings: 'S', update: 'U', ...(s.shortcutKeys || {}) };
    const taken = (S.shortcutTaken || []).map((a) => a.replace('CommandOrControl', 'Ctrl'));
    $('s-shortcuts-desc').textContent = `${mod}+${k.today} Planner, ${mod}+${k.settings} Settings, ${mod}+${k.update} Notes to Claude.` + (taken.length ? ` ${taken.join(', ')} ${taken.length > 1 ? 'are' : 'is'} taken by another app: pick another letter.` : '');
    $('s-keys-row').hidden = s.shortcuts === false;
    document.querySelectorAll('#s-shortcut-mod .tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.v === (s.shortcutMod || 'ctrlAlt'))));
    for (const n of ['today', 'settings', 'update']) if (document.activeElement !== $('s-key-' + n)) $('s-key-' + n).value = k[n];
  }
  $('s-remind-blocks').checked = s.remindBlocks !== false;
  $('s-remind-over').checked = s.remindOver !== false;
  $('s-color-time').checked = !!s.colorTime;
  {
    const n = (S.taskTypes || []).length;
    const c = S.typeStats && S.typeStats.claude;
    $('s-types-n').textContent = [n ? `${n} type${n > 1 ? 's' : ''}` : '', c && c.set ? `Claude ${Math.round(((c.set - c.fixed) / c.set) * 100)}%` : ''].filter(Boolean).join(' · ');
  }
  $('cl-key-st').textContent = S.claudeKeySet ? 'Key saved' : '';
  $('cl-key-off').hidden = !S.claudeKeySet;
  $('cl-key').hidden = $('cl-key-save').hidden = !!S.claudeKeySet;
  document.querySelectorAll('.s-taskview .tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.v === s.taskView[t.parentElement.dataset.k])));
  document.querySelectorAll('#s-dups .tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.v === (s.dupEdits || 'ask'))));
  document.querySelectorAll('#s-overdue .tab').forEach((t) => t.setAttribute('aria-selected', String(+t.dataset.h === (s.archiveAfter ?? 72))));
  document.querySelectorAll('#s-work-hours .tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.v === (s.workHours === 'free' ? 'free' : 'fit'))));
  document.querySelectorAll('#s-start-early .tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.v === (s.startEarly === 'keep' ? 'keep' : 'push'))));
  document.querySelectorAll('#s-planner-tab .tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.v === (s.plannerTab || 'today'))));
  for (const [id, key] of [['s-corner-today', 'cornerToday']])
    document.querySelectorAll('#' + id + ' .tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.v === (s[key] || 'off'))));
  const ap = s.autoPlan || { mode: 'startEnd', every: 3, times: [] };
  document.querySelectorAll('#s-autoplan .tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.v === ap.mode)));
  $('s-autoplan-every').hidden = ap.mode !== 'every';
  document.querySelectorAll('#s-autoplan-every .tab').forEach((t) => t.setAttribute('aria-selected', String(+t.dataset.v === ap.every)));
  const times = $('s-autoplan-times');
  times.hidden = ap.mode !== 'times';
  if (ap.mode === 'times' && !times.contains(document.activeElement)) {
    times.replaceChildren();
    (ap.times || []).forEach((v, i) => {
      const inp = el('input');
      inp.type = 'time';
      inp.value = v;
      onCommit(inp, (v) => autoSave({ times: ap.times.map((x, j) => (j === i ? v : x)) }));
      const rm = el('button', 'act', '×');
      rm.addEventListener('click', () => autoSave({ times: ap.times.filter((_, j) => j !== i) }));
      times.append(inp, rm);
    });
    const add = el('button', 'act', '+ Add time');
    add.addEventListener('click', () => autoSave({ times: [...(ap.times || []), '13:00'] }));
    times.append(add);
  }
  const ds = s.dayStructure;
  $('s-autoplan-hint').textContent =
    ap.mode === 'startEnd' ? `Today at ${ds ? ds.start : '09:00'}, Week at ${ds ? ds.end : '17:30'} (from your day structure).` : ap.mode === 'every' ? 'Today, during your workday.' : ap.mode === 'times' ? 'Today, at these times.' : '';
  document.querySelectorAll('#s-check .tab').forEach((t) => t.setAttribute('aria-selected', String(+t.dataset.min === (s.checkMinutes ?? 120))));
  document.querySelectorAll('#s-away .tab').forEach((t) => t.setAttribute('aria-selected', String(+t.dataset.min === (s.awayMinutes || 10))));
  if (document.activeElement !== $('s-eod')) $('s-eod').value = s.endOfDay || '';
  $('s-eod-off').hidden = !s.endOfDay;
  const u = (S.app && S.app.update) || {};
  const words = {
    dev: 'running from source',
    checking: 'checking for updates…',
    current: 'up to date',
    downloading: `downloading ${u.version || 'update'}…`,
    ready: `${u.version} ready`,
    error: 'couldn’t check for updates',
  };
  $('app-version').textContent = `Version ${S.app ? S.app.version : ''}${words[u.status] ? ' · ' + words[u.status] : ''}`;
  $('app-update').hidden = u.status !== 'ready';
  renderGroups();
  paintNowColor();
  // Claude: on/off, then add to Claude Desktop / copy the Claude Code command.
  const cl = S.claude || {};
  const live = !!(cl.on && cl.port);
  $('cl-on').hidden = !!cl.on;
  $('cl-off').hidden = !cl.on;
  $('cl-step-on').classList.toggle('is-done', live);
  $('cl-step-add').classList.toggle('is-locked', !live);
  $('cl-step-add').classList.toggle('is-done', live && !!(cl.desktop || cl.last));
  $('cl-step-ask').classList.toggle('is-locked', !live);
  document.querySelectorAll('#cl-auto .tab').forEach((t) => t.setAttribute('aria-selected', String((t.dataset.v === 'on') === (cl.autoTrack !== false))));
  $('cl-step-ask').classList.toggle('is-done', !!cl.last);
  $('cl-desktop').disabled = $('cl-code').disabled = !live;
  if (!$('cl-desktop').dataset.busy) $('cl-desktop').textContent = cl.desktop ? 'Claude Desktop ✓' : 'Claude Desktop';
  const ago = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60e3); return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago'; };
  $('cl-status').textContent = cl.error ? cl.error : !cl.on ? 'Off' : !cl.port ? 'Starting…' : cl.last ? 'Working · last used ' + ago(cl.last) : 'On · not used yet';
  paintClaudeAsks(live);
  // Cloud: the relay claude.ai and cloud sessions reach (src/relay).
  const rl = S.relay || {};
  $('cl-step-cloud').classList.toggle('is-done', !!rl.on && !rl.error);
  $('cl-token').hidden = $('cl-cloud-go').hidden = !!rl.on;
  $('cl-cloud-copy').hidden = $('cl-cloud-off').hidden = !rl.on;
  if (!$('cl-cloud-go').dataset.busy)
    $('cl-cloud-st').textContent = rl.error || (rl.on ? (rl.last ? 'Connected · last used ' + ago(rl.last) : 'Connected') + (rl.waiting ? ` · ${rl.waiting} message${rl.waiting > 1 ? 's' : ''} waiting` : '') : '');
  $('app-check').hidden = u.status === 'dev' || u.status === 'ready';
  $('app-check').classList.toggle('is-spinning', u.status === 'checking' || u.status === 'downloading');
  $('g-setup').hidden = S.connected;
  $('g-connect').hidden = S.connected;
  $('g-disconnect').hidden = !S.connected;
  $('g-status').textContent = S.connected
    ? S.today.error || 'Connected'
    : 'Not connected. One Focus will use one Google Tasks list and create it if it doesn’t exist.';
}

// Shortcut keys: the modifier pair and one letter per action.
document.querySelectorAll('#s-shortcut-mod .tab').forEach((t) =>
  t.addEventListener('click', async () => (S = await api.updateSettings({ shortcutMod: t.dataset.v })) && render())
);
for (const n of ['today', 'settings', 'update']) {
  const input = $('s-key-' + n);
  input.addEventListener('focus', () => input.select());
  input.addEventListener('input', async () => {
    const v = input.value.trim().toUpperCase();
    if (S.settings.shortcutMod === 'shift') {
      // F-keys: type 9 or F9 (wait for a second digit after 1, for F10–F12).
      const f = v.replace(/^F?/, '');
      if (!/^([2-9]|1[0-2]?)$/.test(f) || f === '1') return;
      input.value = 'F' + f;
      S = await api.updateSettings({ shortcutFKeys: { [n]: 'F' + f } });
    } else {
      if (!/^[A-Z0-9]$/.test(v)) return;
      input.value = v;
      S = await api.updateSettings({ shortcutKeys: { [n]: v } });
    }
    input.blur();
    render();
  });
  // Shift mode: click the box and press the F-key itself (F1–F12). Typing a
  // number also works; 1 is taken on Enter or when you click away.
  const saveF = async (k) => {
    S = await api.updateSettings({ shortcutFKeys: { [n]: k } });
    input.value = k;
    input.blur();
    render();
  };
  input.addEventListener('keydown', async (e) => {
    if (S.settings.shortcutMod !== 'shift') return;
    if (/^F([1-9]|1[0-2])$/.test(e.key)) {
      e.preventDefault();
      return saveF(e.key);
    }
    if (e.key === 'Enter' && input.value.trim().toUpperCase().replace(/^F?/, '') === '1') saveF('F1');
  });
  input.addEventListener('change', () => {
    if (S.settings.shortcutMod !== 'shift') return;
    const f = input.value.trim().toUpperCase().replace(/^F?/, '');
    if (/^([1-9]|1[0-2])$/.test(f)) saveF('F' + f);
  });
}

// Search: cards without a match hide; inside the rest, matching settings get
// a light highlight and the matched words are marked. Escape clears.
function settingsFilter() {
  const input = $('st-search');
  const q = input.value.trim().toLowerCase();
  const cards = document.querySelectorAll('#view-settings .st-card');
  let shown = 0;
  const mark = (node, on) => {
    // Mark the match inside the setting's name (restored from the original text).
    if (!node) return;
    if (node.dataset.orig == null) node.dataset.orig = node.textContent;
    const text = node.dataset.orig;
    const i = on ? text.toLowerCase().indexOf(q) : -1;
    if (i < 0) return void (node.textContent = text);
    node.replaceChildren(text.slice(0, i), el('mark', null, text.slice(i, i + q.length)), text.slice(i + q.length));
  };
  for (const card of cards) {
    const head = card.querySelector('.st-h');
    const rows = [...card.querySelectorAll('.st-row, .field')];
    const titleHit = !!q && head && head.textContent.toLowerCase().includes(q);
    let hits = 0;
    for (const r of rows) {
      const hit = !!q && r.textContent.toLowerCase().includes(q);
      r.classList.toggle('is-hit', hit && !titleHit);
      mark(r.querySelector('.st-name, .field > span'), hit);
      if (hit) hits++;
    }
    mark(head, titleHit);
    // Only some rows match: show just those (a title match keeps the whole card).
    const only = !!q && !titleHit && hits > 0;
    for (const r of rows) r.classList.toggle('is-miss', only && !r.classList.contains('is-hit'));
    const sub = card.querySelector('.st-sub');
    if (sub) sub.classList.toggle('is-miss', only);
    const show = !q || titleHit || hits > 0;
    card.hidden = !show;
    if (show) shown++;
  }
  $('st-none').hidden = !q || shown > 0;
  // While searching, every matching card shows open.
  $('view-settings').classList.toggle('is-searching', !!q);
  $('st-search-x').hidden = !input.value;
}
$('st-search').addEventListener('input', settingsFilter);
$('st-search-x').addEventListener('click', (e) => {
  e.preventDefault();
  $('st-search').value = '';
  settingsFilter();
  $('st-search').focus();
});

// Cards fold: each starts closed and opens from its title (Google Tasks, App
// and Notes stay open). Folding is per visit to Settings.
for (const card of document.querySelectorAll('#view-settings .st-card:not([data-pinned])')) {
  card.classList.add('is-fold');
  const h = card.querySelector('.st-h');
  h.setAttribute('role', 'button');
  h.tabIndex = 0;
  h.setAttribute('aria-expanded', 'false');
  const flip = () => {
    const open = card.classList.toggle('is-open');
    h.setAttribute('aria-expanded', String(open));
  };
  h.addEventListener('click', flip);
  h.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), flip()));
}
function foldSettings() {
  for (const card of document.querySelectorAll('#view-settings .st-card.is-open')) {
    card.classList.remove('is-open');
    card.querySelector('.st-h').setAttribute('aria-expanded', 'false');
  }
}
$('st-search').addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') {
    if ($('st-search').value) ($('st-search').value = ''), settingsFilter();
    else $('st-search').blur();
  }
});
// Rows redrawn by renderSettings (Features) keep the current filter.
const _renderSettings = renderSettings;
renderSettings = function () {
  _renderSettings();
  if ($('st-search').value.trim()) settingsFilter();
};

// Notes: saved as you type (quietly); Copy & clear copies, clears and archives.
const notesEl = $('s-notes');
let notesTimer = null;
notesEl.addEventListener('input', () => {
  clearTimeout(notesTimer);
  notesTimer = setTimeout(() => api.setNotes(notesEl.value), 400);
});
notesEl.addEventListener('keydown', (e) => e.stopPropagation());
$('s-notes-cut').addEventListener('click', async () => {
  clearTimeout(notesTimer);
  await api.setNotes(notesEl.value);
  if (!notesEl.value.trim()) return;
  S = await api.cutNotes();
  notesEl.value = '';
  $('s-notes-msg').textContent = 'Copied. Paste it into your prompt.';
  setTimeout(() => ($('s-notes-msg').textContent = ''), 2600);
  renderNotes();
});
const notesFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
function renderNotes() {
  if (!S) return;
  if (document.activeElement !== notesEl && notesEl.value !== (S.notes || '')) notesEl.value = S.notes || '';
  const arch = S.notesArchive || [];
  $('s-archive').hidden = !arch.length;
  $('s-archive-sum').textContent = `Earlier · ${arch.length}`;
  const list = $('s-archive-list');
  list.replaceChildren();
  for (const a of arch) {
    const li = el('li');
    const again = el('button', 'act', 'Copy');
    again.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(a.text); again.textContent = 'Copied'; } catch { again.textContent = 'Select it'; }
      setTimeout(() => (again.textContent = 'Copy'), 1500);
    });
    li.append(el('span', 'when', notesFmt.format(new Date(a.at)) + (a.sent ? ' · sent' : '')), again, el('p', 'txt', a.text));
    list.append(li);
  }
}
const _renderSettings2 = renderSettings;
renderSettings = function () {
  _renderSettings2();
  renderNotes();
};

// ---------- Claude ----------
$('cl-on').addEventListener('click', async () => ((S = await api.claudeSet(true)), renderSettings()));
$('cl-off').addEventListener('click', async () => ((S = await api.claudeSet(false)), renderSettings()));
$('cl-desktop').addEventListener('click', async () => {
  const b = $('cl-desktop');
  b.dataset.busy = '1';
  const r = await api.claudeDesktop();
  b.textContent = r.error ? 'Couldn’t add' : 'Added · restart Claude';
  if (r.error) $('cl-status').textContent = r.error;
  setTimeout(async () => {
    delete b.dataset.busy;
    S = await api.getState();
    renderSettings();
  }, 2500);
});
$('cl-code').addEventListener('click', async () => {
  const b = $('cl-code');
  const r = await api.claudeCode();
  b.textContent = r.error ? r.error : r.hooks ? 'Copied · hooks added' : 'Copied · paste in a terminal';
  setTimeout(() => (b.textContent = 'Claude Code'), 2500);
});
$('cl-cloud-go').addEventListener('click', async () => {
  const b = $('cl-cloud-go');
  b.dataset.busy = '1';
  b.disabled = true;
  $('cl-cloud-st').textContent = 'Setting up…';
  const r = await api.relaySetup($('cl-token').value);
  delete b.dataset.busy;
  b.disabled = false;
  S = r.state;
  if (!r.error) $('cl-token').value = '';
  renderSettings();
  if (r.error) $('cl-cloud-st').textContent = r.error;
});
$('cl-token').addEventListener('keydown', (e) => e.key === 'Enter' && $('cl-cloud-go').click());
$('cl-cloud-copy').addEventListener('click', async () => {
  const b = $('cl-cloud-copy');
  const r = await api.relayCopy();
  b.textContent = r.ok ? 'Copied' : 'Not set up';
  setTimeout(() => (b.textContent = 'Copy connector URL'), 2000);
});
$('cl-cloud-off').addEventListener('click', async () => ((S = await api.relayOff()), renderSettings()));
// Things to ask Claude once it's connected; a click copies one.
const CLAUDE_ASKS = [
  'Add this chat to One Focus',
  'What’s on my One Focus backlog?',
  'Mark this done in One Focus',
];
function paintClaudeAsks(live) {
  const box = $('cl-asks');
  if (box.childElementCount) return;
  for (const q of CLAUDE_ASKS) {
    const b = el('button', 'cl-ask', q.trim());
    b.title = 'Copy';
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(q);
        b.textContent = 'Copied';
        setTimeout(() => (b.textContent = q.trim()), 1200);
      } catch {}
    });
    box.append(b);
  }
}

// ---------- Lists: per Google list, categories on/off (Active / Queued), its slots and what a free slot starts ----------
const LAUNCH_WORDS = { off: 'Nothing', code: 'Claude Code', chat: 'Claude chat' };
const grpOpen = new Set(); // groups whose details are open
function readGroups() {
  return [...document.querySelectorAll('#grp-list .grp')].map((d) => {
    const v = (k) => d.querySelector(`[data-k="${k}"]`);
    return {
      id: d.dataset.id,
      name: d.dataset.name,
      lanes: d.dataset.lanes === '1',
      slots: +v('slots').value,
      launch: d.dataset.launch,
      dir: v('dir').value,
      taskMsg: v('taskMsg').value,
      emptyMsg: v('emptyMsg').value,
      perHour: +v('perHour').value,
    };
  });
}
// Field edits save quietly (only the summary line updates, focus stays);
// adding, removing or changing what a group starts rebuilds the list.
async function saveGroups(groups = readGroups(), rebuild = true) {
  S = await api.backlog({ groups });
  if (rebuild) return renderGroups(true);
  for (const g of S.backlog.groups || []) {
    const d = document.querySelector(`#grp-list .grp[data-id="${CSS.escape(g.id)}"] summary`);
    if (d) d.replaceChildren(...grpSummary(g));
  }
}
function grpSummary(g) {
  if (!g.lanes) return [el('b', null, g.name)];
  return [el('b', null, g.name), el('span', null, ` · Categories · ${g.slots} slot${g.slots > 1 ? 's' : ''}${g.launch === 'off' ? '' : ' · ' + LAUNCH_WORDS[g.launch]}`)];
}
function renderGroups(force) {
  const list = $('grp-list');
  if (!list || !S || !S.backlog) return;
  const last = (S.launches || [])[0];
  $('grp-last').textContent = last ? `Last: ${last.group} · ${LAUNCH_WORDS[last.how] || ''} · ${hm(last.at)}${last.title ? ' · ' + last.title : ''}${last.error ? ' · ' + last.error : ''}` : '';
  if (!force && list.contains(document.activeElement) && document.activeElement.matches('input, textarea')) return; // not while typing
  const groups = S.backlog.groups || [];
  list.replaceChildren();
  groups.forEach((g) => {
    const d = el('details', 'grp');
    d.dataset.id = g.id;
    d.dataset.launch = g.launch;
    d.dataset.name = g.name;
    d.dataset.lanes = g.lanes ? '1' : '';
    d.open = grpOpen.has(g.id);
    d.addEventListener('toggle', () => (d.open ? grpOpen.add(g.id) : grpOpen.delete(g.id)));
    const sum = el('summary');
    sum.append(...grpSummary(g));
    const body = el('div', 'grp__body');
    const field = (label, k, val, attrs = {}) => {
      const f = el('label', 'field');
      const input = el(attrs.area ? 'textarea' : 'input', attrs.area ? 'st-notes grp__msg' : '');
      if (!attrs.area) input.type = attrs.type || 'text';
      Object.assign(input, { value: val ?? '', placeholder: attrs.ph || '', spellcheck: false });
      if (attrs.min) Object.assign(input, { min: attrs.min, max: attrs.max });
      if (attrs.area) input.rows = 3;
      input.dataset.k = k;
      input.addEventListener('change', () => saveGroups(readGroups(), false));
      input.addEventListener('keydown', (e) => e.stopPropagation());
      f.append(el('span', null, label), input);
      if (attrs.hide) f.hidden = true;
      if (attrs.off) Object.assign(input, { disabled: true, title: attrs.off });
      return f;
    };
    // Categories: this list sorted into Active / Queued, or plain.
    const catSeg = el('div', 'tabs st-seg');
    for (const [k, label] of [['', 'Off'], ['1', 'On']]) {
      const b = el('button', 'tab', label);
      b.setAttribute('aria-selected', String((g.lanes ? '1' : '') === k));
      b.addEventListener('click', () => {
        d.dataset.lanes = k;
        saveGroups();
      });
      catSeg.append(b);
    }
    const cat = el('div', 'field');
    cat.title = 'Active and Queued for this list';
    cat.append(el('span', null, 'Categories'), catSeg);
    const row = el('div', 'grp__row');
    row.append(field('Slots', 'slots', g.slots, { type: 'number', min: 1, max: 9 }), field('Max starts an hour', 'perHour', g.perHour, { type: 'number', min: 1, max: 30 }));
    const seg = el('div', 'tabs st-seg');
    for (const k of ['off', 'code', 'chat']) {
      const b = el('button', 'tab', LAUNCH_WORDS[k]);
      b.setAttribute('aria-selected', String(g.launch === k));
      b.addEventListener('click', () => {
        d.dataset.launch = k;
        saveGroups();
      });
      seg.append(b);
    }
    const when = el('div', 'field');
    when.append(el('span', null, 'When a slot opens, start'), seg);
    const off = g.launch === 'off';
    for (const x of [row, when]) x.hidden = !g.lanes;
    body.append(
      cat,
      row,
      when,
      field('Folder', 'dir', g.dir, { hide: !g.lanes || g.launch !== 'code' }),
      field('Message for a task', 'taskMsg', g.taskMsg, { area: true, hide: !g.lanes || off }),
      field('Message when nothing is queued', 'emptyMsg', g.emptyMsg, { area: true, hide: !g.lanes || off, off: S.claude && S.claude.on ? '' : 'Needs Settings → Claude turned on, so the session can add its task here.' })
    );
    const acts = el('div', 'actions');
    if (g.lanes && !off) {
      const test = el('button', 'btn btn--quiet', 'Start one now');
      test.addEventListener('click', async () => {
        const r = await api.backlogTest(g.id);
        test.textContent = r.error || (r.last && r.last.error) || 'Started';
        setTimeout(() => (test.textContent = 'Start one now'), 2500);
      });
      acts.append(test);
    }
    if (acts.children.length) body.append(acts);
    d.append(sum, body);
    list.append(d);
  });
  $('grp-card').hidden = !S.connected || !groups.length;
}

// Start in Claude: a Claude Code session on the web in the One Focus repo,
// with the notes as its prompt; the notes then go to the archive (as Copy &
// clear does), so they aren't sent twice.
const notesMsg = (t) => {
  $('s-notes-msg').textContent = t;
  setTimeout(() => $('s-notes-msg').textContent === t && ($('s-notes-msg').textContent = ''), 4000);
};
$('s-notes-claude').addEventListener('click', async () => {
  clearTimeout(notesTimer);
  await api.setNotes(notesEl.value);
  if (!notesEl.value.trim()) return;
  const r = await api.notesClaude();
  if (r && r.error) return notesMsg(r.error);
  S = await api.cutNotes();
  notesEl.value = '';
  notesMsg('Opened in Claude.');
  renderNotes();
});

// Google Tasks → Lists: pick which of your Google lists One Focus shows (each
// is a tab on View). The first one picked is the main list (new tasks from
// Now go there); at least one stays picked.
function renderLists() {
  const box = $('s-lists');
  if (!box || !S) return;
  const all = S.googleLists || [];
  $('s-lists-row').hidden = !S.connected || !all.length;
  const on = new Set([S.mainListId, ...(S.settings.extraLists || [])].filter(Boolean));
  box.replaceChildren();
  for (const l of all) {
    const b = el('button', 'tab', l.title);
    b.setAttribute('aria-pressed', String(on.has(l.id)));
    if (l.id === S.mainListId) b.title = 'Main list';
    b.addEventListener('click', async () => {
      const next = new Set(on);
      if (next.has(l.id)) next.delete(l.id);
      else next.add(l.id);
      if (!next.size) return;
      // Keep the main list first while it stays picked; the rest in account order.
      const ordered = [...(next.has(S.mainListId) ? [S.mainListId] : []), ...all.map((x) => x.id).filter((x) => next.has(x) && x !== S.mainListId)];
      S = await api.updateSettings({ showLists: ordered });
      render();
    });
    box.append(b);
  }
}
// Google Tasks → New tasks: the list a task goes to when you don't pick one
// (Now, Today, Planner, Claude): one list, the list Now is on, or by time of
// day (a list from each time until the next).
function renderAddTo() {
  const box = $('s-addto');
  if (!box || !S) return;
  const lists = S.shownLists || [];
  $('s-addto-row').hidden = !S.connected || lists.length < 2;
  const a = S.settings.addTo || {};
  const sched = a.sched || [];
  const valid = lists.some((l) => l.id === a.list) || a.list === 'now' || a.list === 'time';
  const cur = valid ? a.list : S.mainListId;
  const save = async (patch) => {
    S = await api.updateSettings({ addTo: { list: cur, sched, ...patch } });
    render();
  };
  const name = (id) => (lists.find((l) => l.id === id) || {}).name || '';
  const chip = (label, on, tip, fn) => {
    const b = el('button', 'tab', label);
    b.setAttribute('aria-pressed', String(on));
    if (tip) b.title = tip;
    b.addEventListener('click', fn);
    return b;
  };
  const times = () =>
    fxSchedOpen({ title: 'New tasks by time', sched, save: (next) => save({ list: 'time', sched: next }) });
  box.replaceChildren(
    ...lists.map((l) => chip(l.name, cur === l.id, '', () => save({ list: l.id }))),
    chip('Follow Now', cur === 'now', 'The list Now is on', () => save({ list: 'now' })),
    chip(cur === 'time' && sched.length ? 'By time · ' + sched.length : 'By time', cur === 'time', cur === 'time' && S.addListId ? 'Now: ' + name(S.addListId) : 'A list from each time until the next', () => (cur === 'time' ? times() : (save({ list: 'time' }), sched.length || times())))
  );
}
const _renderSettings3 = renderSettings;
renderSettings = function () {
  _renderSettings3();
  renderLists();
  renderAddTo();
};

// Now colour: the Now card's highlight (Settings → Lists).
const NOW_COLORS = { white: '#F5F5F4', blue: '#5B8CFF', orange: '#F2994A' };
const nowHex = () => NOW_COLORS[(S && S.settings.nowColor) || 'white'] || S.settings.nowColor;
function paintNowColor() {
  if (!S) return;
  document.documentElement.style.setProperty('--now', nowHex());
  const v = S.settings.nowColor || 'white';
  const custom = !NOW_COLORS[v];
  document.querySelectorAll('#s-now-color .swatch').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v ? b.dataset.v === v : custom)));
  const box = document.querySelector('#s-now-color .swatch--custom');
  if (custom) {
    box.style.setProperty('--c', v);
    if (document.activeElement !== $('s-now-hex')) $('s-now-hex').value = v;
  } else box.style.removeProperty('--c');
}
document.querySelectorAll('#s-now-color .swatch[data-v]').forEach((b) =>
  b.addEventListener('click', async () => ((S = await api.updateSettings({ nowColor: b.dataset.v })), render()))
);
$('s-now-hex').addEventListener('input', (e) => document.documentElement.style.setProperty('--now', e.target.value));
$('s-now-hex').addEventListener('change', async (e) => ((S = await api.updateSettings({ nowColor: e.target.value })), render()));

// ---------- Changes: the log of releases, as a pop-up ----------

function openChangelog() {
  document.querySelectorAll('.cl-modal').forEach((m) => m.remove());
  const back = el('div', 'su-modal cl-modal');
  const box = el('div', 'su-modal__box cl-box');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Changes');
  const close = () => (back.remove(), document.removeEventListener('keydown', key, true), $('st-changes').focus());
  const key = (e) => e.key === 'Escape' && (e.stopPropagation(), close());
  const top = el('div', 'cl-top');
  const x = el('button', 'cl-x');
  x.setAttribute('aria-label', 'Close');
  x.title = 'Close';
  x.innerHTML = '<svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6"/></svg>';
  x.addEventListener('click', close);
  top.append(el('h2', null, 'Changes'), x);
  const list = el('div', 'cl-list');
  for (const c of CHANGELOG) {
    const entry = el('section', 'cl-entry');
    const h = el('h3', 'cl-h');
    h.append(el('span', 'cl-v', 'v' + c.v), el('span', 'cl-d', c.date));
    const ul = el('ul', 'cl-items');
    for (const it of c.items) ul.append(el('li', null, it));
    entry.append(h, ul);
    list.append(entry);
  }
  box.append(top, list);
  back.append(box);
  back.addEventListener('pointerdown', (e) => e.target === back && close());
  document.addEventListener('keydown', key, true);
  document.body.append(back);
  x.focus();
}
$('st-changes').addEventListener('click', openChangelog);

document.querySelectorAll('#cl-auto .tab').forEach((t) => t.addEventListener('click', async () => ((S = await api.claudeAuto(t.dataset.v === 'on')), renderSettings())));
