// Time tracking. While you're at the computer, exactly one session runs:
// a task session when a task is started, otherwise an idle session.
// Away (10 min no input) counts as idle, even mid-task.
// Locked, asleep or quit = nothing runs.
// Pure logic: no Electron imports.
const MIN_SESSION_MS = 5000;
const IDLE = { key: 'idle', title: 'Idle', googleId: null };
const iso = () => new Date().toISOString();

class Tracker {
  constructor(state, save) {
    this.s = state;
    this.save = save;
    this.pauses = new Set(); // reasons nothing is timed: lock, sleep, quit
    this.away = false; // no input for a while: time goes to idle
    this.idleOff = false; // before the workday starts: idle isn't counted (tasks still are)
  }

  // On launch: close a session left open by a crash at the last heartbeat.
  recover() {
    const o = this.s.open;
    if (o) this._close(this.s.heartbeat && this.s.heartbeat > o.start ? this.s.heartbeat : o.start);
    this._open();
    this.save();
  }

  _open(at = iso()) {
    if (this.pauses.size || this.s.open) return;
    if (this.idleOff && (this.away || !this.s.current)) return;
    const { key, title, googleId } = (!this.away && this.s.current) || IDLE;
    this.s.open = { key, title, googleId, start: at };
  }

  _close(at = iso()) {
    const o = this.s.open;
    if (!o) return;
    this.s.open = null;
    if (Date.parse(at) - Date.parse(o.start) >= MIN_SESSION_MS) this.s.sessions.push({ ...o, end: at });
  }

  // Start a task ({ key, title, googleId }) or stop (null). Returns true when it changed.
  setCurrent(task) {
    const cur = this.s.current;
    if (cur && task && cur.key === task.key) {
      if (cur.title !== task.title) {
        cur.title = task.title;
        if (this.s.open) this.s.open.title = task.title;
        this.save();
      }
      return false;
    }
    if (!cur && !task) return false;
    this._close();
    this.s.current = task ? { ...task, since: iso() } : null;
    this._open();
    this.save();
    return true;
  }

  pause(reason, at) {
    this.pauses.add(reason);
    this._close(at);
    this.save();
  }

  resume(reason) {
    this.pauses.delete(reason);
    this._open();
    this.save();
  }

  // Away: end the task session at `at` (when input stopped) and count the
  // time since as idle. Coming back resumes the task.
  setAway(on, at) {
    if (on === this.away) return;
    this.away = on;
    if (!this.s.current) return; // already idle: nothing to split
    this._close(at);
    this._open(at);
    this.save();
  }

  // Outside the workday idle time isn't logged; a running task still is.
  setIdleOff(on, at) {
    if (on === this.idleOff) return;
    this.idleOff = on;
    if (on && this.s.open && this.s.open.key === 'idle') this._close(at);
    if (!on) this._open(at);
    this.save();
  }

  isPaused(reason) {
    return this.pauses.has(reason);
  }

  recordCompletion(task, at) {
    if (this.s.completions.some((c) => c.key === task.key && c.at === at)) return;
    this.s.completions.push({ ...task, at });
    this.save();
  }

  removeCompletion(key) {
    for (let i = this.s.completions.length - 1; i >= 0; i--) {
      if (this.s.completions[i].key === key) {
        this.s.completions.splice(i, 1);
        this.save();
        return;
      }
    }
  }

  // Finished time on the current task since it became current.
  trackedSince(cur) {
    let ms = 0;
    for (const x of this.s.sessions)
      if (x.key === cur.key && x.start >= cur.since) ms += Date.parse(x.end) - Date.parse(x.start);
    return ms;
  }

  // ----- corrections from the Log. A session is identified by key + start. -----

  _find(id) {
    return this.s.sessions.findIndex((x) => x.key === id.key && x.start === id.start);
  }

  editSession(id, { start, end }) {
    const i = this._find(id);
    if (i < 0 || !(Date.parse(start) < Date.parse(end))) return false;
    Object.assign(this.s.sessions[i], { start, end });
    this.save();
    return true;
  }

  // Split at `at`: the part after becomes a Hold called `name` (e.g. "Meeting").
  splitSession(id, at, name) {
    const i = this._find(id);
    if (i < 0 || !name) return false;
    const x = this.s.sessions[i];
    if (!(Date.parse(x.start) < Date.parse(at) && Date.parse(at) < Date.parse(x.end))) return false;
    const after = { key: 'hold:' + name, title: name, googleId: null, start: at, end: x.end };
    x.end = at;
    this.s.sessions.splice(i + 1, 0, after);
    this.save();
    return true;
  }

  // "This was <task>": turn a session (usually idle) into time on a task.
  convertSession(id, task) {
    const i = this._find(id);
    if (i < 0 || !task || !task.key) return false;
    Object.assign(this.s.sessions[i], { key: task.key, title: task.title, googleId: task.googleId || null });
    this.save();
    return true;
  }

  // Time you forgot to log: add a finished session for a task.
  addSession(task, start, end) {
    if (!task || !task.key || !(Date.parse(start) < Date.parse(end))) return false;
    this.s.sessions.push({ key: task.key, title: task.title, googleId: task.googleId || null, start, end });
    this.s.sessions.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    this.save();
    return true;
  }

  // Count start–end as time on a task, over idle and unlogged time only: work
  // logged on something else stays. Returns the starts of the sessions added.
  claimRange(task, start, end) {
    const a = Date.parse(start);
    const b = Date.parse(end);
    if (!task || !task.key || !(a < b)) return [];
    const at = (ms) => new Date(ms).toISOString();
    let free = [[a, b]];
    const keep = [];
    for (const x of this.s.sessions) {
      const p = Date.parse(x.start);
      const q = Date.parse(x.end);
      if (q <= a || p >= b) keep.push(x);
      else if (x.key === 'idle') {
        if (p < a) keep.push({ ...x, end: at(a) });
        if (q > b) keep.push({ ...x, start: at(b) });
      } else {
        keep.push(x);
        free = free.flatMap(([y, z]) => (q <= y || p >= z ? [[y, z]] : [[y, p], [q, z]].filter(([m, n]) => n > m)));
      }
    }
    free = free.filter(([y, z]) => z - y >= MIN_SESSION_MS);
    for (const [y, z] of free) keep.push({ key: task.key, title: task.title, googleId: task.googleId || null, start: at(y), end: at(z) });
    this.s.sessions.splice(0, this.s.sessions.length, ...keep.sort((x, y) => Date.parse(x.start) - Date.parse(y.start)));
    this.save();
    return free.map(([y]) => at(y));
  }

  // The running task really started earlier (or later): move its open session's start.
  editOpenStart(start) {
    const o = this.s.open;
    if (!o || o.key === 'idle' || !(Date.parse(start) < Date.now())) return false;
    o.start = start;
    if (this.s.current && this.s.current.key === o.key) this.s.current.since = start;
    this.save();
    return true;
  }

  // Forgot to stop: end the running task at a past time; from then on it's idle.
  stopAt(at) {
    const o = this.s.open;
    if (!o || o.key === 'idle' || !(Date.parse(o.start) < Date.parse(at) && Date.parse(at) <= Date.now())) return false;
    this._close(at);
    this.s.current = null;
    this._open(at);
    this.save();
    return true;
  }

  deleteSession(id) {
    const i = this._find(id);
    if (i < 0) return false;
    this.s.sessions.splice(i, 1);
    this.save();
    return true;
  }

  heartbeat() {
    this.s.heartbeat = iso();
    this.save();
  }
}

module.exports = Tracker;
