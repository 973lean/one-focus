// Changes made here, held until Google has them (pure, tested).
//
// A sync reads the lists over a second or two, so it can carry a task as it was
// before a change: showing that puts the old version back for a moment. Every
// change to a Google task or subtask is therefore held here, field by field:
//   const h = holds.set(id, { status: 'completed' });   // shown at once
//   toGoogle((c) => c.patch(...), h.sent, h.failed);     // Google catches up
// and each sync shows Google's task through apply(). A held field is let go
// only when a sync begun after Google confirmed it reads it back, or 10 seconds
// on, when Google is believed. A newer change to a field replaces the older one,
// so the older one's confirmation can't release it.
const BELIEVE = 10e3;
const norm = (k, v) => (k === 'due' ? (v ? String(v).slice(0, 10) : null) : k === 'title' ? String(v || '').trim() : k === 'notes' ? v || '' : v);

class Holds {
  constructor() {
    this.edits = new Map(); // id -> { field: { v, extra, at } }; at: when Google confirmed
  }

  // extra: values shown along with these while Google's differ (when it was completed).
  set(id, fields, extra = {}) {
    const mine = {};
    for (const [k, v] of Object.entries(fields)) mine[k] = { v, extra, at: Infinity };
    this.edits.set(id, { ...(this.edits.get(id) || {}), ...mine });
    return {
      sent: () => Object.values(mine).forEach((r) => (r.at = Date.now())),
      // Google refused: the next sync shows what it really has.
      failed: () => {
        for (const [i, e] of this.edits) this._keep(i, e, (r) => !Object.values(mine).includes(r));
      },
    };
  }

  _keep(id, e, ok) {
    const left = Object.fromEntries(Object.entries(e).filter(([, r]) => ok(r)));
    if (Object.keys(left).length) this.edits.set(id, left);
    else this.edits.delete(id);
  }

  // The task got its real id (or a new one, moved to another list).
  rename(from, to) {
    if (!this.edits.has(from)) return;
    this.edits.set(to, { ...(this.edits.get(to) || {}), ...this.edits.get(from) });
    this.edits.delete(from);
  }

  // A task as Google gave it, in a sync begun at `fetchedAt` → as it is here.
  // `heldStatus` marks one whose done / not done is ours, not Google's yet.
  apply(t, fetchedAt) {
    const e = this.edits.get(t.id);
    if (!e) return t;
    let out = t;
    const done = new Set();
    for (const [k, r] of Object.entries(e)) {
      const same = norm(k, t[k]) === norm(k, r.v);
      if (r.at < fetchedAt && (same || r.at + BELIEVE < fetchedAt)) done.add(r);
      else if (!same) out = { ...out, [k]: r.v, ...r.extra, ...(k === 'status' ? { heldStatus: true } : {}) };
    }
    if (done.size) this._keep(t.id, e, (r) => !done.has(r));
    return out;
  }

  // Edits to tasks no list has any more.
  prune(fetchedAt) {
    for (const [id, e] of this.edits) this._keep(id, e, (r) => r.at + 60e3 > fetchedAt);
  }
}
module.exports = Holds;
