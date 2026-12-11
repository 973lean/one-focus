# Flex — spec (built in v0.57)

Flex replaces **Now**. The default is the same time screen, plus containers you can add, move and resize. Everything in a container already exists in the app except the **Subtasks** container and the **break timer**.

## 1. Menu and Plan

- Menu goes from `Now · View · Log · Plan` to **`Flex · View · Log`**. `data-view="now"` stays as the internal name, so shortcuts, Back to Now and the blur keep working.
- **Plan leaves the main window.** The Planner only opens as its own pop-up window (the existing `setupWin`, `?mode=setup`). Shortcuts, corners and auto-open still work and always open the pop-up.
  - Settings → Planner → **Opens** (here / pop-up) is removed, because pop-up is the only option.
  - Inline `#view-setup` stays in `index.html`: the pop-up window loads the same page. The main window just never shows it.
  - The last commit (db0d70c) made Plan in the menu open inline. That change is reverted with this.
- **How to open the Planner by click:** clicking the Map container's header opens the Planner pop-up on Today. See open question 1.

## 2. Containers

| Container | Source (already built) | Notes |
|---|---|---|
| **Time** (always on, no switch) | `#view-now` stage: date, clock, task, meta, ring, Start/Hold/Done, goal timeline, claim, wrap, remind, blur pills | The existing DOM is moved into the container, not rebuilt. With nothing else added, Flex looks and works exactly like Now does today. |
| **Map** | Planner Today `dayCard(0, …, { wide: true })`: plan vs actual, now line, click to create, drag/resize | The same function and interactions. Scrolls inside its box and starts scrolled to now. Header click opens the Planner pop-up. |
| **Tasks** | `tasksList({ inMain: true })`, as in View | A plain list only: no backlog lanes, project tabs, corner switches or Backlog mode, even when Backlog is on in View. Tick, Start on hover, rename, drag to reorder. |
| **Subtasks** (new) | Running task's `items` (Google subtasks), through `api.item(parentId, action, itemId, value)` and `S.itemMins` | Tick circles like the View rows, each with its time on the right if set, then a "2/5 · 35m left" line. No running task, or no subtasks: the box stays and is empty, with no helper text. Ticking uses the same IPC as the Planner details checklist. |
| **Insights** | `todaySummary()` "So far", trimmed | See §4. |

Each container has a 24px header strip that is hidden at rest. On hover it fades in with a 11px uppercase tertiary label, a 6-dot grip on the left and a × on the right. The Time container has no ×.

## 3. Layout model

- **A split tree, like VS Code or Notion columns.** Each node is either a container or a split (`row` | `col`) with child sizes as fractions. Saved in `settings.flex = { tree, on: [...] }`, so it survives restarts.
- **Default spots** when a container is added:
  - Map goes under Time, full width (matches the screenshot).
  - Tasks goes right of Map.
  - Subtasks goes under Tasks.
  - Insights goes right of Time.
  - If the anchor container is off, the new one goes under Time.
- **Removing** a container (× or its dock switch) collapses its split, and its sibling takes the space. Re-adding it puts it back in its default spot.
- **Move:** drag by the grip. Over another container, the nearest edge decides the drop (left / right / above / below, using the diagonal quadrants). A 2px secondary-ink line plus a 4% fill on that half shows where it lands. On drop it slots in at 50/50 of the target. A drop outside, or Esc, cancels.
- **Resize:** dragging the 8px gutter between siblings changes their split fraction. The gutter shows a hairline on hover. Minimum size is 160 × 120 per container, and the Time container's minimum is 240 × 180. Double-clicking a gutter resets it to even.
- **Window size:** once more than Time is on, the window grows to at least 640 × 480, like panels do today. Back to Time only returns it to its Now size. See open question 3.
- **Motion** (DESIGN_SYSTEM: calm):
  - A container being added or removed fades in or out over 240ms with `cubic-bezier(0.2,0,0,1)`.
  - On add, remove or drop, the other containers animate to their new boxes (FLIP, transform only, 240ms).
  - Resize follows the pointer with no easing.
  - Nothing bounces.
- Text sizes inside the Time container already scale with `cqw`. Each container is its own `container-type: size`, so the clock scales with its box.

## 4. Insights container

- **Today's split:** Focused · Idle · Hold (big focused number, two small stats), and the existing 6px split bar. Done count, Planned, By task and Left today are dropped.
- **Day line**, from the Day structure: "9:00 AM – 6:00 PM · 3h 10m left". With no Day structure it reads "Since 8:42 AM" (the first session today).
- **Break timer** (new, see §5): one line, "Break in 1h 12m". When it reaches zero, a **Take a break** pill. During a break, "Break · 18m left" and **Back**.

## 5. Break timer (new feature)

- **Settings → Breaks** has a switch and two values:
  - **Work for** 1h / 1h 30m / 2h / 3h / 4h, default 2h.
  - **Break length** 10 / 15 / 20 / 25 / 30m, default 25m.
  - It is also in Settings → Features.
- **Countdown** starts at the first session of the day, and again when a break ends. It counts wall time at the computer: it pauses while locked or away, using the tracker's existing away detection.
- **At zero nothing starts by itself.** Insights shows **Take a break** in primary ink, and the time jolts once. If Insights isn't on, the reminder popup ("Take a break · Start / +15m") is used instead.
- **Take a break** puts the running task on Hold: "Break". This reuses Hold, so the log, Back to and the blur all already work. Then the break countdown begins.
- **Break end:**
  - One jolt, and the line reads "Break over".
  - **Back** resumes the task, as Hold's Back does.
  - The work countdown restarts from Back, or from the break's end if Back isn't pressed within 5 minutes.
- **+15m** at zero snoozes the break.
- Tested as a pure module (`src/breaks.js`): next-break time from sessions + settings, like `tracker.js`.

## 6. The dock (bottom, hidden)

- The bottom 56px of the main window. On pointer proximity it fades in over 400ms, like the gear, and fades out on leave.
- It holds 12px text toggles on a solid `--bg` backing: **Map · Tasks · Subtasks · Insights**. An on toggle is primary ink, an off one tertiary. There is no Time toggle.
- A click adds the container to its default spot, or removes it.
- It sits left of the gear and never overlaps it. On View and Log it is hidden.

## 7. Build order

1. Menu and Plan removal (§1).
2. Split-tree layout with only Time, which must look identical to Now today (self-check against a screenshot).
3. The dock, add/remove with default spots, and persistence.
4. Move by drop zones, gutter resize, FLIP animation.
5. Map, Tasks and Insights containers, reusing the existing renderers. Their render functions must take a target element instead of assuming `#su-days` / `#vw-list`.
6. The Subtasks container.
7. The break timer: `breaks.js` plus tests, then Settings, Insights and the popup fallback.
8. DESIGN_SYSTEM.md and ROADMAP.md entries, then version bump to 0.55.

## Decisions (the open questions, as built)

These went with the proposed answer; each is a small change if you want the other one.

1. **Opening Plan by click:** the Map container's name in its header opens the Planner pop-up. Shortcuts, corners and auto-open still work.
2. **Map** is fully interactive, like the Planner's Today tab (drag, resize, click to create). Clicking a block for details opens the Planner pop-up.
3. **Window growth:** with more than Time on, the window grows to at least 640 × 480; back to Time only returns it to its size.
4. **Break countdown:** counts time on tasks only, so it pauses while you're idle, away, locked or on a hold (a hold keeps running through lunch or a call away from the desk).
5. **Minimum size:** 160 × 100 per container (120 in the draft), so the full default layout fits the 640 × 480 window.
6. **Layout memory:** one saved layout, `settings.flex.tree` (no separate `on` list: a container is on when it's in the tree).

Version: 0.56 was already out, so this shipped as **0.57**.

## Open questions (original)

1. **A way to open Plan by click** once it's gone from the menu: the Map container's header (proposed), a "Plan" toggle in the dock, or only shortcuts and corners?
2. **Map:** fully interactive like the Planner Today tab (drag, resize, click to create), as proposed, or view-only?
3. **Window growth:** should adding containers grow the window to 640 × 480, or stay at whatever size you've set?
4. **Break countdown:** count only time at the computer (proposed), or plain clock time since the last break?
5. **Minimum size:** 160 × 100 per container (120 in the draft), so the full default layout fits the 640 × 480 window.
6. **Layout memory:** a single saved layout (proposed), or separate presets later?
