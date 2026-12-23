// Backlog mode on View: Active (with open slots) and Queued.
// Many things can be in flight (AI workflows running side by side); One Focus
// still holds: the oldest request (an active task waiting on you) is the one
// thing to do now, and it leads the list. Auto mode fills free
// slots from the top of the queue. The switches sit in View's bottom-left
// corner and only show when the pointer is near. Logic lives in src/backlog.js
// (main process); this file draws it.
// The ui/*.js files share one global scope (plain scripts, loaded in order by index.html).

// Lists are the groups: each Google list shown is a tab on View, and each has
// its own switch for Active / Queued (off: a plain list).
function shownLists() {
  if (!S || !S.mainListId) return [];
  const names = Object.fromEntries((S.googleLists || []).map((l) => [l.id, l.title]));
  const extra = (S.settings.extraLists || []).filter((x) => x && x !== S.mainListId);
  return [{ id: S.mainListId, name: names[S.mainListId] || S.settings.listName || 'Tasks' }, ...extra.map((x) => ({ id: x, name: names[x] || 'List' }))];
}
function curList() {
  const ls = shownLists();
  return (ls.find((l) => l.id === (S.backlog && S.backlog.listTab)) || ls[0] || {}).id || null;
}
const listLanes = (id) => !!(S && S.backlog && (S.backlog.groups || []).some((g) => g.id === id && g.lanes));
const backlogOn = () => !!(S && S.backlog && listLanes(curList()));

// A task's work day: set here, else its date (the Planner's), overdue = today.
const workDay = (it, t) => it.day || (t && t.due ? (t.due < S.todayDate ? S.todayDate : t.due) : undefined);
// Lanes as the main process orders them (see Backlog.lanes).
function backlogLanes() {
  const b = S.backlog;
  const byId = new Map(S.today.open.map((t) => [t.id, t]));
  const rows = (lane) =>
    Object.entries(b.items)
      .filter(([id, it]) => it.lane === lane && byId.has(id))
      .map(([id, it]) => ({ ...it, day: workDay(it, byId.get(id)), task: byId.get(id), group: (b.groupOf || {})[id] || (b.groups && b.groups[0] ? b.groups[0].id : 'main') }));
  const rank = (x, y) => (x.rank || 0) - (y.rank || 0);
  const active = rows('active').sort((x, y) => (x.turn === y.turn ? Date.parse(x.since) - Date.parse(y.since) : x.turn === 'you' ? -1 : 1));
  const groups = b.groupInfo || [{ id: 'main', name: 'Active', slots: b.slots, active: active.length, pending: [] }];
  return { active, queued: rows('queued').sort(rank), slots: b.slots, groups };
}

// "just now", "12m ago", "3h ago", "yesterday", "Mon", "Nov 3".
const weekdayFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short' });
const monthDayFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
function ago(iso) {
  const t = Date.parse(iso);
  if (!t) return '';
  const m = Math.floor((Date.now() - t) / 60e3);
  if (m < 1) return 'just now';
  if (m < 60) return m + 'm ago';
  const d0 = new Date();
  d0.setHours(0, 0, 0, 0);
  if (t >= d0.getTime()) return Math.floor(m / 60) + 'h ago';
  if (t >= d0.getTime() - 86400e3) return 'yesterday';
  if (t >= d0.getTime() - 6 * 86400e3) return weekdayFmt.format(new Date(t));
  return monthDayFmt.format(new Date(t));
}
// Live labels: refreshed every tick without re-rendering the list.
function timeLabel(kind, iso) {
  const ms = Date.now() - Date.parse(iso);
  if (kind === 'you') return ms < 60e3 ? 'Your turn' : 'Your turn · ' + dur(ms);
  if (kind === 'run') return ms < 60e3 ? 'Running' : 'Running ' + dur(ms);
  if (kind === 'done') return iso ? 'done ' + ago(iso) : '';
  if (kind === 'now') return dur(ms);
  return ago(iso);
}
function paintBacklogTimes() {
  const root = view === 'view' && backlogOn() ? '#vw-list' : view === 'now' ? '#fx-tasks .bl' : null;
  if (!root) return;
  for (const n of document.querySelectorAll(root + ' [data-at]')) n.textContent = timeLabel(n.dataset.kind, n.dataset.at);
}

async function blItem(id, patch) {
  const r = await api.backlogItem(id, patch);
  if (r && r.backlog) S = r;
  render();
}

// Deadlines: "today", "tomorrow", "overdue", "Fri", "Nov 28".
function dueLabel(d) {
  const day = new Date(d + 'T12:00:00');
  const t0 = new Date();
  t0.setHours(12, 0, 0, 0);
  const days = Math.round((day - t0) / 86400e3);
  if (days < 0) return 'overdue';
  if (days === 0) return 'due today';
  if (days === 1) return 'due tomorrow';
  if (days < 7) return 'due ' + weekdayFmt.format(day);
  return 'due ' + monthDayFmt.format(day);
}
// Work days: "today", "tomorrow", "Fri", "Nov 28".
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayKey = () => localDay(new Date());
const tomorrowKey = () => localDay(new Date(Date.now() + 86400e3));
function dayLabel(d) {
  if (d <= todayKey()) return 'today';
  if (d === tomorrowKey()) return 'tomorrow';
  const day = new Date(d + 'T12:00:00');
  return day - Date.now() < 6 * 86400e3 ? weekdayFmt.format(day) : monthDayFmt.format(day);
}
const inDayTab = (r, tab) =>
  tab === 'today' ? !!r.day && r.day <= todayKey() : tab === 'tomorrow' ? r.day === tomorrowKey() : tab === 'later' ? !r.day || r.day > tomorrowKey() : true;
// View's day filter (the corner pill): All → Today → Tomorrow.
const DAY_TABS = ['all', 'today', 'tomorrow'];
const DAY_LABEL = { all: 'All', today: 'Today', tomorrow: 'Tomorrow' };
const dayTab = () => (S && S.backlog && DAY_TABS.includes(S.backlog.dayTab) ? S.backlog.dayTab : 'all');
// A plain task's day: View's own day, else its planned day, else its date; past = today.
function taskDay(t) {
  const it = (S.backlog && S.backlog.items && S.backlog.items[t.id]) || {};
  const p = typeof planOf === 'function' && planOf('g:' + t.id);
  const d = it.day || (p ? localDay(new Date(p.start)) : t.due);
  return d ? (d < S.todayDate ? S.todayDate : d) : undefined;
}
const dueSoon = (d) => d && new Date(d + 'T23:59:59') - Date.now() < 86400e3;

// One small ⋯ menu per row instead of a row of actions (only one open).
let blMenu = null;
function closeBlMenu() {
  if (!blMenu) return;
  blMenu.remove();
  blMenu = null;
  document.removeEventListener('pointerdown', blMenuAway, true);
  document.removeEventListener('keydown', blMenuKey, true);
}
const blMenuAway = (e) => blMenu && !blMenu.contains(e.target) && !e.target.closest('.bl-more, .od-menu') && closeBlMenu();
const blMenuKey = (e) => e.key === 'Escape' && (e.stopPropagation(), closeBlMenu());
function openBlMenu(btn, items, at = null) {
  const had = !at && blMenu && blMenu.parentElement === btn.parentElement;
  closeBlMenu();
  if (had) return;
  const m = el('div', 'bl-menu');
  if (at) {
    // Right-click: at the pointer (kept inside the row's width).
    const r = btn.parentElement.getBoundingClientRect();
    Object.assign(m.style, { left: Math.max(6, Math.min(at.x - r.left, r.width - 160)) + 'px', right: 'auto', top: at.y - r.top + 4 + 'px' });
  }
  for (const [label, fn] of items) {
    const b = el('button', null, label);
    b.addEventListener('click', (e) => (e.stopPropagation(), closeBlMenu(), fn()));
    m.append(b);
  }
  btn.parentElement.append(m);
  blMenu = m;
  document.addEventListener('pointerdown', blMenuAway, true);
  document.addEventListener('keydown', blMenuKey, true);
}

// Today's fixed commitments from the day structure (a review, a call): timed,
// apart from the sequential queue. Past ones drop off.
function fixedToday() {
  const day = typeof dayOn === 'function' ? dayOn(new Date()) : null;
  if (!day || day.off || !(day.fixed || []).length) return null;
  const at = (v) => { const [h, m] = v.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); return d.getTime(); };
  const now = Date.now();
  const rows = day.fixed.map(([a, b, n]) => ({ a: at(a), b: at(b), n: n || 'Fixed' })).filter((x) => x.b > now).sort((x, y) => x.a - y.a);
  if (!rows.length) return null;
  const sec = el('section', 'bl-group bl-fixed');
  const h = el('div', 'bl-head');
  h.append(el('span', 'bl-head__name', 'Today'));
  sec.append(h);
  const ul = el('ul', 'bl-fixed__list');
  for (const x of rows) {
    const li = el('li', 'bl-fixed__row' + (x.a <= now ? ' is-now' : x.a - now <= 30 * 60e3 ? ' is-near' : ''));
    const pill = el('span', 'time-pill' + (x.a - now <= 30 * 60e3 ? ' is-near' : ''), hm(x.a));
    li.title = `${hm(x.a)}–${hm(x.b)}`;
    li.append(pill, el('span', 't', x.n), el('span', 'd', x.a <= now ? 'until ' + hm(x.b) : Math.round((x.b - x.a) / 60e3) + 'm'));
    ul.append(li);
  }
  sec.append(ul);
  return sec;
}

// The Claude toggle on the add field (AI mode), remembered on this computer.
let aiAdd = null;
const aiAddOn = () => {
  if (aiAdd === null) try { aiAdd = localStorage.getItem('of-aiadd') === '1'; } catch { aiAdd = false; }
  return !!(aiAdd && S.backlog && S.backlog.auto);
};

// o.day: All / Today / Tomorrow (else View's); o.root: where it is drawn;
// o.fixed: false leaves out today's fixed commitments (Flex shows them once).
function backlogList(gid, o = {}) {
  closeBlMenu();
  if (typeof paintNowColor === 'function') paintNowColor();
  const L0 = backlogLanes();
  const gInfo = L0.groups.find((g) => g.id === gid) || L0.groups[0];
  const mine = (r) => r.group === gInfo.id;
  const L = { ...L0, active: L0.active.filter(mine), queued: L0.queued.filter(mine), groups: [gInfo] };
  const box = el('div', 'su-tasks bl');
  const tab = DAY_TABS.includes(o.day) ? o.day : dayTab();
  // Now: the task you started (it's running) is the one thing to do; it sits
  // on its own above the lanes. Without one, the oldest request is marked.
  const nowId = S.current && S.current.googleId;
  const nowRow = nowId ? [...L.active, ...L.queued].find((r) => r.task.id === nowId) : null;
  if (nowRow) for (const k of ['active', 'queued']) L[k] = L[k].filter((r) => r !== nowRow);
  const focusId = nowRow ? null : (L.active.find((r) => r.turn === 'you') || {}).task?.id; // the oldest request anywhere
  const freeIn = (gid) => {
    const g = L.groups.find((x) => x.id === gid) || L.groups[0];
    return g.slots - L.active.filter((r) => r.group === g.id).length - (g.pending || []).length;
  };
  const act = (label, title, fn) => {
    const b = el('button', 'bl-act', label);
    b.title = title;
    b.addEventListener('click', (e) => (e.stopPropagation(), fn(e)));
    return b;
  };
  const timeNode = (cls, kind, at) => {
    const n = el('span', cls, timeLabel(kind, at));
    if (at) Object.assign(n.dataset, { kind, at });
    return n;
  };

  const row = (r, lane) => {
    const t = r.task;
    const you = lane === 'active' && r.turn === 'you';
    const running = S.current && S.current.googleId === t.id;
    const li = el('li', 'bl-row' + (lane === 'active' ? (you ? ' is-you' : ' is-agent') : '') + (you && t.id === focusId ? ' is-focus' : '') + (running ? ' is-running' : ''));
    li.dataset.id = t.id;
    li.dataset.lane = lane;

    const grip = el('span', 'su-tasks__grip');
    grip.title = 'Drag to move';
    grip.innerHTML = '<svg viewBox="0 0 6 10"><circle cx="1.2" cy="1.2" r="1"/><circle cx="4.8" cy="1.2" r="1"/><circle cx="1.2" cy="5" r="1"/><circle cx="4.8" cy="5" r="1"/><circle cx="1.2" cy="8.8" r="1"/><circle cx="4.8" cy="8.8" r="1"/></svg>';
    grip.addEventListener('pointerdown', (e) => beginLaneDrag(e, li, box));

    const check = el('button', 'check');
    check.setAttribute('aria-label', 'Done');
    check.title = 'Done';
    check.addEventListener('click', async (e) => {
      e.stopPropagation();
      li.classList.add('is-busy');
      await api.task('complete', t.id);
    });

    const main = el('div', 'bl-main');
    const name = titleWithSeries(el('span', 't', t.title), t);
    renameOnClick(name, t);
    const line = el('div', 'bl-line');
    line.append(name);
    const pill = timePill(t);
    if (pill) line.append(pill);
    if (pill && pill.classList.contains('is-late')) li.classList.add('is-late');
    main.append(line);
    if (r.link) {
      const go = el('button', 'bl-link');
      go.title = 'Open ' + r.link;
      go.setAttribute('aria-label', 'Open link');
      go.innerHTML = '<svg viewBox="0 0 10 10"><path d="M4 2H2v6h6V6M6 1.5h2.5V4M8.5 1.5 4.5 5.5"/></svg>';
      go.addEventListener('click', (e) => (e.stopPropagation(), api.openLink(r.link)));
      line.append(go);
    }
    if (you && r.ask) main.append(el('span', 'bl-ask', r.ask));
    const steps = feat('items') && stepsEl(t);
    if (steps) main.append(steps);
    if (S.backlog.show === 'details' && (t.notes || '').trim()) {
      const card = el('div', 'bl-notes');
      card.append(el('span', null, t.notes.trim())); // the clamp sits inside the padding
      card.title = t.notes.trim();
      main.append(card);
    }

    // Editors open on a line under the title, so the title stays in view.
    const below = () => {
      const slot = el('span', 'bl-ask');
      main.append(slot);
      return slot;
    };
    const editLink = () =>
      inlineEdit(below(), r.link || '', 2000, (v) => blItem(t.id, { link: v && !/^https?:\/\//i.test(v) && /^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(v) ? 'https://' + v : v }), 'Link');
    const editDue = () => {
      const input = el('input', 'bl-date');
      input.type = 'date';
      input.value = r.deadline || '';
      let done = false;
      const finish = (save) => {
        if (done) return;
        done = true;
        rowEdit = false;
        input.remove();
        if (save && input.value !== (r.deadline || '')) blItem(t.id, { deadline: input.value });
        else render();
      };
      input.addEventListener('change', () => finish(true));
      input.addEventListener('blur', () => finish(true));
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(true);
        if (e.key === 'Escape') finish(false);
        if ((e.key === 'Backspace' || e.key === 'Delete') && !input.value) finish(true);
      });
      input.addEventListener('click', (e) => e.stopPropagation());
      rowEdit = true;
      main.append(input);
      input.focus();
      try {
        input.showPicker();
      } catch {}
    };
    const editNotes = () => {
      const old = (t.notes || '').trim();
      inlineEdit(main.querySelector('.bl-notes') || below(), old, 8000, async (v) => {
        if (v === old) return;
        t.notes = v;
        await api.taskDetail(t.id, { notes: v });
      }, 'Details');
    };
    const editPrompt = () => openPromptEditor(main, r, L);
    // Day: when you'll work on it. A row of quick picks under the title.
    const editDay = () => {
      rowEdit = true;
      const card = el('div', 'bl-daypick');
      const done = (day) => {
        rowEdit = false;
        card.remove();
        if (day === undefined) return render();
        blItem(t.id, { day });
      };
      const pick = (label, day) => {
        const b = el('button', 'bl-chip' + ((r.day || '') === day ? ' is-on' : ''), label);
        b.addEventListener('click', (e) => (e.stopPropagation(), done(day)));
        return b;
      };
      const date = el('input', 'bl-date');
      date.type = 'date';
      date.min = todayKey();
      date.value = r.day && r.day > tomorrowKey() ? r.day : '';
      date.addEventListener('change', () => date.value && done(date.value));
      date.addEventListener('click', (e) => e.stopPropagation());
      card.append(pick('Today', todayKey()), pick('Tomorrow', tomorrowKey()), date);
      if (r.day) card.append(pick('No day', ''));
      card.addEventListener('keydown', (e) => (e.stopPropagation(), e.key === 'Escape' && done(undefined)));
      card.addEventListener('focusout', (e) => !card.contains(e.relatedTarget) && setTimeout(() => card.isConnected && done(undefined), 150));
      main.append(card);
      card.querySelector('button').focus();
    };
    const items = [];
    if (lane === 'active') {
      items.push([r.day ? 'Day · ' + dayLabel(r.day) : 'Day', editDay], ['Details', editNotes], [r.deadline ? 'Deadline · ' + r.deadline : 'Deadline', editDue], [r.link ? 'Change link' : 'Link', editLink], ['Back to queue', () => blItem(t.id, { lane: 'queued', index: 0 })]);
    } else if (lane === 'queued') {
      if (freeIn(r.group) > 0) items.push(['Move to Active', () => blItem(t.id, { lane: 'active' })]);
      items.push([r.day ? 'Day · ' + dayLabel(r.day) : 'Day', editDay], [r.prompt || r.when ? 'Edit prompt & trigger' : 'Prompt & trigger', editPrompt], ['Details', editNotes], [r.deadline ? 'Deadline · ' + r.deadline : 'Deadline', editDue], [r.link ? 'Change link' : 'Link', editLink]);
    }
    if (feat('items')) items.unshift([(t.items || []).length ? `Steps · ${t.items.filter((x) => x.done).length}/${t.items.length}` : 'Steps', () => openSteps(main, t)]);
    if (!(r.turn === 'agent' && lane === 'active')) items.push(['Start in Claude', () => startInClaude(t)]);
    if (claudeReach()) items.push(['Message Claude', () => messageClaude(main, t)]);
    items.push(['Delete', () => deleteTask(t)]);
    const more = el('button', 'bl-more', '⋯');
    more.title = 'More';
    more.setAttribute('aria-label', 'More');
    more.addEventListener('click', (e) => (e.stopPropagation(), openBlMenu(more, items)));
    li.addEventListener('contextmenu', (e) => {
      if (e.target.closest('input, textarea, select')) return;
      e.preventDefault();
      openBlMenu(more, items, { x: e.clientX, y: e.clientY });
    });

    // Right side: whose turn (click to flip), the deadline or queued time, or last done.
    const side = el('span', 'bl-side');
    if (r.deadline) side.append(el('span', 'bl-due' + (dueSoon(r.deadline) ? ' is-soon' : ''), lane === 'active' ? dueLabel(r.deadline).replace(/^due /, '') : dueLabel(r.deadline)));
    if (lane === 'active') {
      const st = el('button', 'bl-state' + (you ? ' is-you' : ''));
      st.title = (you ? 'Hand it back: mark it running' : 'Mark it as needing you') + (r.guess ? '\nClaude went quiet past its estimate' : !you && r.session ? '\nClaude Code: updates exactly' : !you ? `\nEstimate ${r.eta || 15}m` : '');
      if (r.guess) st.classList.add('is-guess');
      st.append(el('i'), timeNode('bl-time', you ? 'you' : 'run', r.since));
      // Running in a chat: the time against Claude's estimate (e.g. 4m / ~10m).
      if (!you && !r.session && r.eta) st.append(el('span', 'bl-eta', '/ ~' + (r.eta >= 60 ? Math.round(r.eta / 6) / 10 + 'h' : r.eta + 'm')));
      st.addEventListener('click', (e) => (e.stopPropagation(), blItem(t.id, { turn: you ? 'agent' : 'you' })));
      side.append(st);
    } else if (lane === 'queued') {
      if (r.when || r.prompt) {
        const m = el('span', 'bl-trigger', '⏵');
        m.title = (r.prompt ? 'Prompt: ' + r.prompt.slice(0, 200) + '\n' : '') + 'Starts ' + whenLabel(r.when, L);
        side.append(m);
      }
      if (r.day) side.append(el('span', 'bl-day' + (r.day <= todayKey() ? ' is-today' : ''), dayLabel(r.day)));
      else if (!r.deadline) side.append(timeNode('d', 'ago', r.queuedAt));
    } else side.append(timeNode('d', 'done', r.lastDone));
    // Start (on hover): make it the task you're on now; the running one can stop.
    const go = el('button', 'bl-start', running ? 'Stop' : 'Start');
    go.title = running ? 'Stop the timer' : 'Work on this now';
    go.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (running) S = await api.stop();
      else await startWithClaim(t.id);
      render();
    });
    if (running) side.prepend(timeNode('bl-nowtime', 'now', S.current.since));
    // Queued: its priority (place in the queue). Click to type another.
    if (lane === 'queued' && r !== nowRow) {
      const n = el('span', 'su-tasks__n is-edit', String(L.queued.indexOf(r) + 1));
      n.title = 'Priority · click to change';
      n.addEventListener('click', (e) => {
        e.stopPropagation();
        const inp = el('input', 'su-tasks__nin');
        Object.assign(inp, { type: 'text', inputMode: 'numeric', maxLength: 3, value: n.textContent });
        let fin = false;
        const finish = (save) => {
          if (fin) return;
          fin = true;
          rowEdit = false;
          const want = parseInt(inp.value, 10);
          inp.replaceWith(n);
          if (save && want && want !== L.queued.indexOf(r) + 1) blItem(t.id, { lane: 'queued', index: Math.max(0, want - 1) });
          else render();
        };
        inp.addEventListener('keydown', (ev) => {
          ev.stopPropagation();
          if (ev.key === 'Enter') finish(true);
          if (ev.key === 'Escape') finish(false);
        });
        inp.addEventListener('blur', () => finish(true));
        inp.addEventListener('click', (ev) => ev.stopPropagation());
        rowEdit = true;
        n.replaceWith(inp);
        inp.focus();
        inp.select();
      });
      li.append(n);
    }
    li.append(grip, check, main, more, go, side);
    return li;
  };

  const head = (label, count, extra) => {
    const h = el('div', 'bl-head');
    h.append(el('span', 'bl-head__name', label));
    if (count) h.append(el('span', 'bl-head__count', count));
    if (extra) h.append(extra);
    return h;
  };
  const list = (lane, rows, gid) => {
    const ul = el('ul', 'su-tasks__list bl-list');
    ul.dataset.lane = lane;
    if (gid) ul.dataset.group = gid;
    rows.forEach((r) => ul.append(row(r, lane)));
    return ul;
  };
  const addField = (g) => {
    const wrap = el('div', 'su-tasks__addwrap bl-add');
    const add = el('input', 'su-tasks__add');
    add.type = 'text';
    add.maxLength = 300;
    add.placeholder = 'Add a task';
    add.addEventListener('keydown', async (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') return add.blur();
      if (e.key !== 'Enter' || !add.value.trim()) return;
      const title = add.value.trim();
      add.value = '';
      // Shown at once; Google catches up in its own time.
      const tmp = 'tmp-' + Date.now().toString(36);
      // On Today / Tomorrow, it takes that day, so it stays in view.
      const tb = tab;
      const day = tb === 'today' ? todayKey() : tb === 'tomorrow' ? tomorrowKey() : null;
      S = {
        ...S,
        today: { ...S.today, open: [...S.today.open, { id: tmp, title, notes: '', items: [], due: day }] },
        backlog: { ...S.backlog, items: { ...S.backlog.items, [tmp]: { lane: 'queued', rank: 1e9, queuedAt: new Date().toISOString(), title, group: g.id } }, groupOf: { ...(S.backlog.groupOf || {}), [tmp]: g.id } },
      };
      render();
      const r = await api.backlogAdd(title, g.id, { claude: aiAddOn(), day });
      if (r && r.backlog) S = r;
      render();
      setTimeout(() => {
        const again = document.querySelector(`${o.root || '#vw-list'} .bl-group[data-group="${CSS.escape(g.id)}"] .su-tasks__add`);
        if (again) again.focus();
      }, 60);
    });
    wrap.append(add);
    // AI mode: the Claude toggle — on, a new task opens straight in a fresh
    // Claude chat and Claude manages it from there.
    if (S.backlog && S.backlog.auto) {
      const ai = el('button', 'bl-aiadd');
      ai.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2"/></svg>';
      ai.title = 'Claude takes new tasks';
      ai.setAttribute('aria-pressed', String(aiAddOn()));
      ai.addEventListener('click', () => {
        aiAdd = !aiAddOn();
        try { localStorage.setItem('of-aiadd', aiAdd ? '1' : '0'); } catch {}
        ai.setAttribute('aria-pressed', String(aiAdd));
        add.placeholder = aiAdd ? 'Add a task for Claude' : 'Add a task';
        add.focus();
      });
      if (aiAddOn()) add.placeholder = 'Add a task for Claude';
      wrap.classList.add('has-ai');
      wrap.append(ai);
    }
    return wrap;
  };

  const cur = gInfo.id;
  if (nowRow) {
    const sec = el('section', 'bl-group bl-nowsec');
    const ul = list(nowRow.lane, [nowRow], nowRow.group);
    ul.classList.add('bl-nowlist');
    ul.dataset.lane = 'now'; // not a drop target for lanes
    sec.append(head('Now', ''), ul);
    box.append(sec);
  }
  if (o.fixed !== false && (tab === 'all' || tab === 'today')) {
    const fx = fixedToday();
    if (fx) box.append(fx);
  }

  // The list's section: what's in flight, its slots, then its queue
  // (quieter), then a field to add to it on hover.
  for (const g of L.groups) {
    const sec = el('section', 'bl-group');
    sec.dataset.group = g.id;
    const rows = L.active.filter((r) => r.group === g.id);
    const holds = g.pending || [];
    const slotBtns = el('span', 'bl-slots');
    const setSlots = (n) => api.backlog({ slots: n, group: g.id }).then((r) => ((S = r), render()));
    const minus = act('−', 'Remove an open slot', () => setSlots(g.slots - 1));
    const plus = act('+', 'Add a slot', () => setSlots(g.slots + 1));
    minus.disabled = g.slots <= Math.max(1, rows.length);
    plus.disabled = g.slots >= 9;
    slotBtns.append(minus, plus);
    const ul = list('active', rows, g.id);
    for (const p of holds) {
      const h = el('li', 'bl-slot is-starting');
      const tm = el('span', 'bl-slot__time', ago(p.at));
      Object.assign(tm.dataset, { kind: 'ago', at: p.at });
      h.append(el('i'), el('span', null, 'Starting Claude ·'), tm);
      h.title = 'A Claude session was started for this list; the slot is held until it adds its task (up to 15 minutes).';
      ul.append(h);
    }
    for (let i = rows.length + holds.length; i < g.slots; i++) ul.append(el('li', 'bl-slot', 'Open slot'));
    const hd = head('Active', `${rows.length + holds.length}/${g.slots}`, slotBtns);
    const queue = list('queued', L.queued.filter((r) => r.group === g.id && inDayTab(r, tab)), g.id);
    queue.classList.add('bl-queue');
    sec.append(hd, ul, queue, addField(g));
    box.append(sec);
  }

  // Done: finished in the last day in this list, as in the plain list — tick
  // again to bring one back (an accidental finish), × to clear it.
  const doneHere = tab === 'tomorrow' ? [] : (S.today.recent || S.today.done || []).filter((t) => (t.list || S.mainListId) === gInfo.id);
  if (doneHere.length) {
    const sec = el('section', 'bl-group bl-donesec');
    const ul = el('ul', 'su-tasks__list bl-donelist');
    for (const t of doneHere) {
      const li = el('li', 'is-done');
      const c = el('button', 'check');
      c.setAttribute('aria-label', 'Not done');
      c.title = 'Not done';
      c.addEventListener('click', async (e) => {
        e.stopPropagation();
        li.classList.add('is-busy');
        await api.task('reopen', t.id);
      });
      const x = el('button', 'act su-tasks__clear', '×');
      x.title = 'Clear (stays completed in Google Tasks)';
      x.addEventListener('click', async (e) => {
        e.stopPropagation();
        li.classList.add('is-busy');
        S = await api.clearDone(t.id);
        render();
      });
      li.append(check0(), c, el('span', 't', t.title), el('span', 'd', t.completed ? hm(t.completed) : ''), x);
      ul.append(li);
    }
    sec.append(head('Done', String(doneHere.length)), ul);
    box.append(sec);
  }
  return box;
}
const check0 = () => el('span', 'su-tasks__n', '');
let rowEdit = false; // a deadline picker or the prompt editor is open

function whenLabel(w, L) {
  w = String(w || '');
  if (w === 'slot') return 'when a slot opens';
  if (w === 'empty') return 'when its list is empty';
  if (w.startsWith('after:')) {
    const t = S.today.open.find((x) => x.id === w.slice(6));
    return 'after ' + (t ? '“' + t.title + '”' : 'a task') + ' is done';
  }
  if (w.startsWith('at:')) return 'at ' + new Date(w.slice(3)).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return 'by hand';
}

// A queued task's prompt (sent to a new Claude session when it starts) and
// its trigger (when it starts by itself, in auto mode). A mini card under
// the title; Save or Escape.
function openPromptEditor(main, r, L) {
  rowEdit = true;
  const card = el('div', 'bl-prompt');
  const text = el('textarea', 'bl-prompt__text');
  text.rows = 2;
  text.maxLength = 4000;
  text.placeholder = 'Prompt';
  text.value = r.prompt || '';
  const sel = el('select', 'bl-prompt__when');
  const opt = (v, label) => {
    const o = el('option', null, label);
    o.value = v;
    sel.append(o);
  };
  opt('', 'By hand');
  opt('slot', 'When a slot opens');
  opt('empty', 'When the list is empty');
  for (const x of [...L.active, ...L.queued].filter((y) => y.group === r.group && y.task.id !== r.task.id)) opt('after:' + x.task.id, 'After “' + (x.task.title.length > 40 ? x.task.title.slice(0, 39) + '…' : x.task.title) + '”');
  opt('at', 'At a time');
  const at = el('input', 'bl-prompt__at');
  at.type = 'datetime-local';
  const w = String(r.when || '');
  sel.value = w.startsWith('at:') ? 'at' : w;
  if (w.startsWith('at:')) {
    const d = new Date(w.slice(3));
    at.value = new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
  }
  at.hidden = sel.value !== 'at';
  sel.addEventListener('change', () => (at.hidden = sel.value !== 'at'));
  const save = el('button', 'bl-act', 'Save');
  const close = (ok) => {
    rowEdit = false;
    card.remove();
    if (!ok) return render();
    const when = sel.value === 'at' ? (at.value ? 'at:' + new Date(at.value).toISOString() : '') : sel.value;
    blItem(r.task.id, { prompt: text.value, when });
  };
  save.addEventListener('click', (e) => (e.stopPropagation(), close(true)));
  card.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close(false);
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) close(true);
  });
  card.addEventListener('click', (e) => e.stopPropagation());
  const foot = el('div', 'bl-prompt__foot');
  foot.append(sel, at, save);
  card.append(text, foot);
  main.append(card);
  text.focus();
}

// Drag a row by its grip to another place or lane. A copy follows the
// pointer; a line shows where it lands. A full Active lane won't take more.
function beginLaneDrag(e, li, box) {
  if (e.button !== 0 || rowDrag) return;
  e.preventDefault();
  e.stopPropagation();
  const grip = e.currentTarget;
  grip.setPointerCapture(e.pointerId);
  const from = li.dataset.lane;
  const r0 = li.getBoundingClientRect();
  closeBlMenu();
  const ghost = li.cloneNode(true);
  ghost.classList.add('bl-ghost');
  Object.assign(ghost.style, { left: r0.left + 'px', top: r0.top + 'px', width: r0.width + 'px', height: r0.height + 'px' });
  document.body.append(ghost);
  li.classList.add('is-placeholder');
  const line = el('div', 'bl-dropline');
  box.append(line);
  const lists = [...box.querySelectorAll('.bl-list:not(.bl-nowlist)')];
  const groupInfo = backlogLanes().groups;
  let target = null;
  rowDrag = { x: e.clientX, y: e.clientY };
  box.classList.add('is-dragging');

  const ptabs = [...document.querySelectorAll('#vw-list .bl-ptab[data-list]')];
  const move = (ev) => {
    ghost.style.transform = `translate(${ev.clientX - rowDrag.x}px, ${ev.clientY - rowDrag.y}px)`;
    // Over another list's tab: it moves to that list (its queue).
    const overTab = ptabs.find((t) => { const r = t.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top - 6 && ev.clientY <= r.bottom + 6; });
    for (const t of ptabs) t.classList.toggle('is-drop', t === overTab);
    if (overTab && overTab.getAttribute('aria-selected') !== 'true') {
      line.hidden = true;
      target = { lane: 'queued', index: null, group: overTab.dataset.list };
      return;
    }
    // The lane under the pointer (its heading counts), else the nearest.
    let best = null;
    for (const ul of lists) {
      const top = ul.getBoundingClientRect().top - (ul.dataset.lane === 'queued' ? 0 : 24);
      const bottom = ul.getBoundingClientRect().bottom;
      const d = ev.clientY < top ? top - ev.clientY : ev.clientY > bottom ? ev.clientY - bottom : 0;
      if (!best || d < best.d) best = { ul, d };
    }
    const ul = best.ul;
    const lane = ul.dataset.lane;
    const headOf = (x) => x.closest('.bl-group').querySelector('.bl-head');
    for (const x of lists) headOf(x).classList.remove('is-full');
    const g = lane === 'active' ? groupInfo.find((x) => x.id === ul.dataset.group) : null;
    const used = g ? ul.querySelectorAll('.bl-row:not(.is-placeholder)').length : 0;
    if (g && li.parentElement !== ul && used + (g.pending || []).length >= g.slots) {
      headOf(ul).classList.add('is-full');
      line.hidden = true;
      target = null;
      return;
    }
    const rows = [...ul.querySelectorAll('.bl-row')].filter((x) => x !== li);
    let index = rows.findIndex((x) => { const b = x.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
    if (index < 0) index = rows.length;
    const boxTop = box.getBoundingClientRect().top;
    let y;
    if (rows.length === 0) y = ul.getBoundingClientRect().top;
    else if (index < rows.length) y = rows[index].getBoundingClientRect().top;
    else y = rows[rows.length - 1].getBoundingClientRect().bottom;
    line.hidden = false;
    line.style.top = y - boxTop - 1 + 'px';
    target = { lane, index, group: ul.dataset.group || undefined };
  };
  const end = (commit) => {
    grip.removeEventListener('pointermove', move);
    grip.removeEventListener('pointerup', up);
    grip.removeEventListener('pointercancel', cancel);
    document.removeEventListener('keydown', esc, true);
    ghost.remove();
    line.remove();
    for (const t of ptabs) t.classList.remove('is-drop');
    li.classList.remove('is-placeholder');
    box.classList.remove('is-dragging');
    for (const x of lists) x.closest('.bl-group').querySelector('.bl-head').classList.remove('is-full');
    rowDrag = null;
    const t = target;
    if (commit && t) {
      // Same lane: the index counts rows without this one, as the main process expects.
      blItem(li.dataset.id, { lane: t.lane, index: t.index, ...(t.group ? { group: t.group } : {}) });
    } else render();
  };
  const up = () => end(true);
  const cancel = () => end(false);
  const esc = (ev) => ev.key === 'Escape' && (ev.stopPropagation(), end(false));
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', up);
  grip.addEventListener('pointercancel', cancel);
  document.addEventListener('keydown', esc, true);
}

// View's bottom-left corner: Backlog on/off, then (when on) the light
// settings and Tidy.
function paintBacklogCorner() {
  const c = $('bl-corner');
  if (!c || !S) return;
  c.hidden = setupMode || view !== 'view' || !!(S.check && S.current); // the blur's answer stands alone
  if (c.hidden) return closeMini();
  const on = backlogOn();
  $('bl-toggle').setAttribute('aria-pressed', String(on));
  $('bl-tidy').hidden = !on; // the settings button stays: it also holds Steps
  $('bl-mode').hidden = !on;
  const auto = !!(S.backlog && S.backlog.auto);
  for (const b of $('bl-mode').children) b.setAttribute('aria-pressed', String((b.dataset.v === 'auto') === auto));
  $('bl-opts').setAttribute('aria-pressed', String(!!mini));
  const tab = dayTab();
  $('vw-day').textContent = DAY_LABEL[tab];
  $('vw-day').setAttribute('aria-pressed', String(tab !== 'all'));
  c.classList.toggle('is-day', tab !== 'all'); // a filter stays visible
  $('bl-push').hidden = !(on && tab === 'today' && backlogLanes().queued.some((r) => r.group === curList() && inDayTab(r, 'today')));
  c.classList.toggle('is-on', on);
  c.classList.toggle('is-open', !!mini);
  if (mini) paintMini();
}
// Manual / AI, beside the Backlog pill while backlog mode is on.
for (const b of $('bl-mode').children)
  b.addEventListener('click', async () => {
    S = await api.backlog({ auto: b.dataset.v === 'auto' });
    render();
  });
$('vw-day').addEventListener('click', async () => {
  const next = DAY_TABS[(DAY_TABS.indexOf(dayTab()) + 1) % DAY_TABS.length];
  S = await api.backlog({ dayTab: next });
  render();
});
$('vw-sort').addEventListener('click', async () => {
  await api.task('sort', curList());
});
$('bl-push').addEventListener('click', async () => {
  S = await api.backlog({ pushTo: tomorrowKey(), group: curList() });
  render();
});
$('bl-toggle').addEventListener('click', async () => {
  S = await api.backlog({ lanes: !backlogOn(), group: curList() });
  if (!backlogOn()) closeMini();
  render();
});

// Light settings for backlog mode, in View: mode, cards, the Claude
// connection, and the groups (name, slots, what a free slot starts).
// Folders, words and messages stay in Settings → Groups.
let mini = null;
function closeMini() {
  if (!mini) return;
  mini.remove();
  mini = null;
  document.removeEventListener('pointerdown', miniAway, true);
  document.removeEventListener('keydown', miniKey, true);
  const c = $('bl-corner');
  if (c) c.classList.remove('is-open');
}
const miniAway = (e) => mini && !mini.contains(e.target) && !e.target.closest('#bl-opts') && closeMini();
// Escape also lets go of the button's focus, so the corner hides again with the pointer away.
const miniKey = (e) => e.key === 'Escape' && (e.stopPropagation(), closeMini(), document.activeElement && document.activeElement.blur());
$('bl-opts').addEventListener('click', () => {
  if (mini) return closeMini();
  mini = el('div', 'bl-mini');
  mini.addEventListener('keydown', (e) => e.key !== 'Escape' && e.stopPropagation());
  $('bl-corner').append(mini);
  document.addEventListener('pointerdown', miniAway, true);
  document.addEventListener('keydown', miniKey, true);
  paintMini(true);
  $('bl-corner').classList.add('is-open');
});
function paintMini(force) {
  if (!mini || !S || !S.backlog) return;
  if (!force && mini.contains(document.activeElement) && document.activeElement.matches('input')) return; // not while typing
  const b = S.backlog;
  const seg = (opts, cur, set) => {
    const w = el('div', 'tabs st-seg');
    for (const [v, label] of opts) {
      const x = el('button', 'tab', label);
      x.setAttribute('aria-selected', String(cur === v));
      x.addEventListener('click', async () => ((S = await set(v)), render()));
      w.append(x);
    }
    return w;
  };
  const row = (label, ctl) => {
    const r = el('div', 'bl-mini__row');
    r.append(el('span', 'bl-mini__label', label), ctl);
    return r;
  };
  mini.replaceChildren();
  // Steps: how many of a task's next steps show under it.
  const sv = S.settings.stepsShow === undefined ? 1 : S.settings.stepsShow;
  const preset = sv === 0 ? 'none' : sv === 1 ? 'one' : sv === 'all' ? 'all' : 'n';
  const stepsBox = el('div', 'bl-mini__btns');
  stepsBox.append(seg([['none', 'None'], ['one', '1'], ['all', 'All']], preset, (v) => api.updateSettings({ stepsShow: v === 'none' ? 0 : v === 'one' ? 1 : 'all' })));
  const cap = el('input', 'bl-mini__cap' + (preset === 'n' ? ' is-on' : ''));
  Object.assign(cap, { type: 'text', inputMode: 'numeric', maxLength: 2, placeholder: '#', value: preset === 'n' ? String(sv) : '' });
  cap.title = 'Show this many';
  cap.addEventListener('keydown', (e) => e.key === 'Enter' && cap.blur());
  cap.addEventListener('change', async () => {
    const n = parseInt(cap.value, 10);
    if (n >= 0) (S = await api.updateSettings({ stepsShow: n })), render();
  });
  stepsBox.append(cap);
  if (feat('items'))
    mini.append(
      row('Steps', stepsBox),
      row('Done steps', seg([['hide', 'Hide'], ['strike', 'Cross out']], S.settings.stepsDone === 'strike' ? 'strike' : 'hide', (v) => api.updateSettings({ stepsDone: v })))
    );
  if (backlogOn())
    mini.append(
      row('Cards', seg([['titles', 'Titles'], ['details', 'Details']], b.show === 'details' ? 'details' : 'titles', (v) => api.backlog({ show: v })))
    );
  // Claude: on/off; when on, add to Desktop / copy for Code.
  const cl = S.claude || {};
  const clBox = el('div', 'bl-mini__btns');
  clBox.append(seg([['off', 'Off'], ['on', 'On']], cl.on ? 'on' : 'off', (v) => api.claudeSet(v === 'on')));
  if (cl.on) {
    const d = el('button', 'bl-act', cl.desktop ? 'Desktop ✓' : 'Add to Desktop');
    d.title = 'Add One Focus to Claude Desktop (then restart it)';
    d.addEventListener('click', async () => {
      const r = await api.claudeDesktop();
      d.textContent = r.error ? 'Couldn’t add' : 'Added · restart Claude';
      if (r.error) d.title = r.error;
    });
    const c = el('button', 'bl-act', 'Copy for Code');
    c.title = 'Copy the command that adds One Focus to Claude Code';
    c.addEventListener('click', async () => {
      const r = await api.claudeCode();
      c.textContent = r.error ? 'Couldn’t copy' : 'Copied';
      setTimeout(() => c.isConnected && (c.textContent = 'Copy for Code'), 2000);
    });
    clBox.append(d, c);
  }
  mini.append(row('Claude', clBox));
}
$('bl-tidy').addEventListener('click', async () => {
  const b = $('bl-tidy');
  const r = await api.backlogTidy();
  b.textContent = r.error ? 'Claude is off' : r.last && r.last.error ? 'Couldn’t start' : 'Tidying…';
  b.title = r.error || (r.last && r.last.error) || 'A Claude Code session is tidying titles and details';
  setTimeout(() => ((b.textContent = 'Tidy'), (b.title = 'Claude tidies titles and details')), 4000);
});
