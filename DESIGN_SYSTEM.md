# One Focus — Design System

> One thing on screen. Nothing else earns a pixel.

One Focus lives in a small window on a secondary monitor, all day, in peripheral vision. Every decision serves a glance from across the desk.

## Principles

1. **One focus at a time.** The screen shows one thing that matters most. If a second thing appears, it must be visibly quieter.
2. **Space is the design.** Generous padding and empty space do the work that borders, cards and dividers usually do.
3. **Hierarchy by opacity, not colour.** One ink colour at three strengths. No accent colours until a feature needs to signal something.
4. **No chrome.** No icons, buttons, shadows, gradients or decoration unless they carry meaning.
5. **Glanceable.** Readable from ~1 m away at a small window size. If it needs reading, it's too much.
6. **Calm motion.** Changes fade; nothing bounces, slides or blinks.

## Colour

Dark by default — it disappears next to a main monitor.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0B0B0C` | Window background |
| `--fg` | `#F5F5F4` | Primary — the time |
| `--fg-secondary` | `rgba(245,245,244,0.62)` | Current task |
| `--fg-date` | `rgba(245,245,244,0.48)` | Date — between task and meta |
| `--fg-tertiary` | `rgba(245,245,244,0.32)` | Meta — task start time, AM/PM, placeholders |
| `--hairline` | `rgba(245,245,244,0.10)` | The only line allowed: input underline |

## Typography

One family: **Inter**, falling back to the system UI font. Numbers always use `tabular-nums` so the clock never jitters.

| Role | Size | Weight | Notes |
|---|---|---|---|
| Time | `clamp(56px, 22cqw, 140px)` | 500 | Tracking −0.04em, line-height 0.9 |
| Task | `clamp(17px, 5cqw, 24px)` | 400 | Secondary ink when running, `--fg-date` ink when queued, single line, ellipsis |
| Date | `clamp(14px, 4cqw, 18px)` | 400 | Above the time, format "Sat, Oct 17", tracking 0.04em, `--fg-date` ink |
| Task start time · time on task (or "Idle 12m") | `clamp(16px, 4.3cqw, 19px)` | 400 | Tertiary ink, own line under the task, `--space-1` gap |
| AM/PM | 0.36em of time | 400 | Tertiary ink, suffix to the time; never wraps |

Sizes scale with the window width (container units, `cqw`) so the hierarchy holds from a tiny corner window to half a screen.

## Spacing

4 px base. Use only these steps.

| Token | Value |
|---|---|
| `--space-1` | 4px |
| `--space-2` | 8px |
| `--space-3` | 16px |
| `--space-4` | 24px |
| `--space-5` | 40px |

Window padding is `--space-5`. Major groups (clock → task) are separated by `--space-5`; related items (date → time) by `--space-3`.

## Layout

- Single column, centred horizontally and vertically: date, time, task, then its start time and time on task.
- Default window 420 × 300, minimum 280 × 220.
- Nothing scrolls. If content doesn't fit, it truncates.

## Motion

- Easing `cubic-bezier(0.2, 0, 0, 1)`, duration `240ms`.
- Only colour and opacity animate.

## Interaction

- Interactions are invisible until needed: click the task to edit it inline, **Enter** to save, **Esc** to cancel.
- No visible buttons. Hover lifts text from secondary to primary ink — that is the only affordance.

## Window chrome

- No OS title bar. The window is frameless and the top 36px strip drags it.
- Top left: the menu (Flex · View · Log), 12px text. Top right: minimize, maximize, close as thin 10px line glyphs. Bottom right: a 15px line gear for Settings.
- All are hidden at rest. Each fades in over 400ms only when the pointer comes near it: the top 64px of the window (left half for the menu, right half for the controls), or the bottom-right corner (72 × 96px) for the gear. The gear stays visible while Settings is open. Inside a panel the menu stays visible so you can always get back.
- On the Now screen, hairline buttons appear on hover in a row under the task. Hold and Done are 30px circles with 12px line icons: pause on the left (Hold), tick on the right (Done). Start (when a task is queued) and Back to stay as text pills. Stop (a rounded square, between Hold and Done) ends a running task without finishing it: it goes back in the queue. They never shift the layout.

## Up next (Flex)

- One card for the next planned block: a small tertiary "in" and a big countdown (secondary ink; primary within 5 minutes; amber "late" once it has begun), the title (up to two lines), "11:00 AM – 11:45 AM · 45m" in tertiary with Start on hover, and a 3px bar that drains from when the running task began (or the previous block ended) to the block's start.
- The blocks after it sit underneath as quiet time · title lines; they drop out when the box is short.

## Panels (Log, Today, Settings)

Panels are for the occasional look, not the resting state, so they can be denser than Now.

- The window grows to at least 440 × 480 while a panel is open and returns to its size on **Now** (or Esc).
- Left-aligned, 13px text in secondary ink, `--space-4` side padding, `--space-3` between blocks.
- Section labels: 11px uppercase, tracking 0.08em, tertiary ink.
- Rows are separated by hairlines, never boxed. Row actions (Focus, Delete) appear on hover.
- Controls: text buttons, a hairline-bordered button for the main action, small switches for toggles. No colour accents.
- The one big number (time tracked in Log) is 32px, weight 500, primary ink. In the session list each date heading shows that day's total on the right in secondary ink.

| Token | Value | Use |
|---|---|---|
| `--fill` | `rgba(245,245,244,0.06)` | Switch background |

## After Done

- When a task is finished from Now, its title stays briefly (struck through, tertiary) with "Done · 47m" under it.
- Below: up to 3 category chips (most recent, or search matches) and a 9ch search field, then five 13px stars. All 12px, hairline, no labels.
- Both are optional. The row closes on its own once everything asked is answered, after 20s without input, or on Esc.

## Goal timeline

- A third round icon (clock) sits left of Hold and Done; it reads brighter when a goal is set.
- Clicking it swaps the buttons for one 6px bar in tertiary ink, `min(78cqw, 340px)` wide: the rest of the day, from now to midnight (at least 4 hours). Faint hour ticks under it, "now" and the end time at the ends in 11px.
- Hover: a 2px marker and a tooltip above it, "2:30 PM · in 4h 25m". Times snap to 15 minutes. Click sets the goal. Esc or clicking elsewhere closes it.
- With a goal, the time line shows progress (Settings → Goal progress): **Ring** (default) — a 0.85em ring right after the time on task, filling from task start to goal, primary ink once over; **Ring + %** — the same with "(54%)"; **Time left** — "2h 10m left" / "15m over". Hovering the time line always shows the goal time. One jolt when the goal is reached.

## Map (hidden for now)

- One 34px rounded bar in `--fill`, from your first block (or 2h ago) to a few hours ahead, whole hours, labels every 1–3 hours in 10px tertiary.
- Past: task blocks at 20% ink (live block 30%), holds at 9%, idle left empty; each block labelled inside at 11px, truncated. Future: a faint hairline texture. Now: a 2px primary-ink line.
- Goals (toggle): a tick above the bar with the task name in 10px, two label rows, ticks only when crowded. Done goals struck through.
- Hover: a 1px cursor and a small bordered tooltip ("Write Q4 · 10:02–11:30 · 1h 28m" or "2:30 PM · in 4h 25m").
- Push plan: text buttons +15m / +30m / +1h, shown when running over a goal or with goals ahead.

## Log summary

- One row per day: date and time focused on the first line, then "7 sessions · avg 44m · longest 1h 30m · 4 breaks · 52m" in 12px tertiary. Stretches under 2 minutes apart count as one session; gaps of 5 minutes or more count as breaks.

## Small additions (v0.13)

- **Count it?** After Start from 5+ minutes idle: one 12px line under the task, "Idle 25m before this. Count it as this task?" with **Count it** (primary ink) and **No** (tertiary). Gone after 20s.
- **This was…** Idle and hold stretches use the same 3 chips + search picker as categories.
- **Tray:** task chips under the Map line; tasks not scheduled for today are at 60% opacity. While dragging, the bar gets a hairline outline and the tooltip shows the drop time.
- **Map popover:** one hairline-bottomed row under the line for goal (Remove) or idle (This was…) actions.

## Setup (week planner)

- Opens as its own frameless window centred on the main monitor (88% of it, max 1560 × 1000), or inline in One Focus (≥ 980 × 660). Same styling either way.
- Header: 26px "Set up" + the date range in tertiary; "Structure" and close as hairline pills on the right. A 20px "Add a task" field. Then the cards: 12px radius, 2.5% fill, hairline border, 15px title + 11px tertiary meta ("1h · ↻ Daily · today"). The Break card is dashed and hatched. The header drags the window.
- Day columns: hours down each at 48px per hour; sticky day header ("Today", "Tomorrow", "13 Fri" + planned total); a 2px now line.
- Blocks: 16% ink, 8px radius, 13px title + 10px time; 15–20 minute blocks collapse to one line. Breaks are hatched. Repeating tasks show faint outlined previews on later days.
- Structure: hours outside the workday shaded darker; work blocks a faint band with a 2px left rule; fixed times hatched with their name. Time off is the gap between work blocks (no breaks of its own since 2026-12-22). Nothing moves: it's a guide under the blocks.
- Structure pane (2026-12-14): 384px wide, 28/30px padding, 26px between sections. Each section: an uppercase label with "+ Add" at the right of the same line, then its rows. Every row is one full-width grid (12px dot · from · – · to · ×) so all times line up; the × and an unset dot appear only on row hover. Days spread across the full width (38px circles); a day another type uses is disabled at 35%.
- Task details as a pop-up (2026-12-27, the default in Planner → Tasks): the same pane, centred at 560px, 16px radius, at most 84% of the height, over the 60% dim; its quiet actions share one row. A click on the dim, × or Escape closes it. A 14px line icon left of the × switches pop-up / side, shown with the pointer on the pane's top line.
- Saved pane (2026-12-27): Structure's layout at 420px, opened by the "Saved" pill beside it. Chips for each saved one and a "+"; then Name, Repeat (the 38px day circles), Dates (chips with ×, "+ Today" / "+ Tomorrow" pills, a date field) and Tasks: rows of time (92px, 5% fill) · name edited in place · length dropdown · × on hover, a dashed "Add a task" line last. "+" (or nothing saved yet) shows a list of what to save: Selected, each day of the next seven that has tasks (count at the right), Empty. Days it repeats on that aren't added yet show its tasks as the same faint outlines as repeating tasks, with "↻ name".
- Adjust time (right-click a task → Adjust time): a small pop-up at the pointer with Start (time) and Length (−/+ in 15m), "Remove time" (quiet, left) and Save (right). Enter saves, Escape or a click away closes.
- A task running without a plan for today draws as a solid card for the stretches worked on it, like a started planned task.
- Work block accents (user's ask, 2026-12-14): a 12px dot left of each work block's times in the Structure pane steps none → sage → sky → amber → rose → violet → none. A tinted band is a 7% fill of that colour with a 55% left rule. Soft, low-chroma; only on work blocks.
- Range: Monday of this week to 30 days ahead; days already gone at 45% opacity and not droppable. Week arrows (32px round) and a "Today" pill in the header; the date range follows what's on screen.
- Custom repeat: "Every [−] n [+]" with day/week/month tabs, then seven 30px weekday circles (Monday first); selected = primary-ink fill.
- Duplicate: a 360px centred window over a 60% dim, "Copies [−] n [+]", Cancel / "Make n copies". Ctrl + click skips the window: one copy in the first free space under the task.
- Change duplicates: a 280px centred window, two choices ("This one", "All 4") and Cancel; labels only. Delete repeating task is the same window ("This one", "This and following").
- Fit into a gap: after 2s over a gap shorter than the dragged task, the gap gets a solid 60% ink hairline, a soft 18px glow and its "start · length"; fades in once, no pulsing. Until then the usual dashed preview.
- Split across a gap: a task's end dragged past a break, off time or another task and held 2s lights every free part of that range the same way; they follow the pointer. Letting go splits the task over them.
- Same-name tasks: a 0.75em tertiary "2/5" after the title.
- Details sheet: a 320px panel sliding in from the right over the columns: title field, notes, When, Length tabs, Repeat tabs, then actions at the bottom.

## Planner → Tasks (board, 2026-12-14)

- One column per list shown, 340px wide, 12px radius, 2.5% fill, 12px gaps; the row of columns scrolls sideways and each column scrolls on its own. Sticky column head: 14px/500 secondary name, tertiary count on the right.
- Left rail (176px): every Google list, 13px; shown lists in secondary ink, the rest tertiary. A 13px check box sits at each row's right end and appears only with the pointer over the rail. The main list stays on.
- Dragging a task (whole row, 5px before it lifts): a copy follows the pointer, the original stays at 25%, the list under it goes to 4.5% fill and a 2px secondary-ink line marks the spot. The board and its lists scroll near their edges.
- Calendar (2026-12-27): the Planner's one date picker (`openCal`), never the browser's own. 268px, 14px radius, month name in 14px with two chevrons, Sunday first, 32px round days; today has a dot, the picked day is filled white, past days are dimmed and off. Arrow keys move, Page Up / Down change month, Esc closes just the calendar.
- Picking several (2026-12-27): Ctrl / ⌘ + click toggles a row, Shift + click takes the range in its column; picked rows sit on a 9% fill, no ring or count at rest. Dragging one moves all (a small count pill on the copy). Right-click opens the bulk pop-up at the pointer: 300px, 14px radius, "5 tasks" in 15px, then the details pane's rows at 42px (Day, From, Length, Type, Repeat, List, Stays put; "Mixed" where they differ) and six 34px actions in a 3-column grid. Changes save as picked and it stays open; actions close it. Delete turns into "Delete 5?" and needs a second click. Esc closes it, then lets go of the rows.
- Overdue / Archive: rail entries above the lists (count at the right), present only when they hold something; each toggles a column (Overdue first, Archive last). Rows: 14px title over an 11px "list · date"; hours left until archive at the right, swapped for Reschedule / Archive on hover. Column actions show on the head's hover.
- Delete a list: a × left of the check box, only on that row's hover. A 360px window names the list and its open task count; Cancel has focus.
- New list: a 13px field under the lists, shown only with the pointer over the rail (or while typing). Enter makes the list in Google, turns it on and focuses its column's add field.

## Planner (Today / Week)

- One window; the title is two 26px tabs, "Today" and "Week" (tertiary when not selected). Week nav hides on Today.
- Today: one wide day card (up to 560px) with a 6px secondary-ink "actual" lane on its right edge (holds tertiary); a summary column: "So far" label, 30px "4h 39m focused", four small stats (Idle, Hold, Done, Planned), one 6px split bar (focused / hold / idle), "By task" and "Left today" lists with hairline rows.
- Finished blocks stay on the card at 55% with the title struck through. Optional colouring (Settings): green 26% tint + 40% edge when under, red likewise when over; within ±20% stays the normal ink. These are the only colours besides the jolt.
- Items: a checklist in the details sheet, 14px circles like Today rows, "Items · 2/4".
- Reminder line on Now: 12px, takes the buttons' place under the task, text truncates; actions as text buttons, the main one in primary ink.

## Plan vs actual (v0.23)
- Not started: the plan is a dashed outline (1px dashed .3, fill .03), draggable.
- Started: one opaque solid card from first start to last stop, title inside ("1h 08m · 0h 08m over" or "0h 30m of 1h 00m"). The plan stays behind it as a faint dashed outline, so it only peeks out where the plan was longer.
- Overrun: neutral until the planned end, then fades to a muted red; done under 80% = muted green.
- Overlapping cards sit side by side in lanes, like a calendar. Never stack text on text.
- Click an empty spot to type a new task right there (snaps to 15 min, 30 min long).
- Behind: amber dashed outline with a ⚠️ mark; one chip in the header.
- Off hours: a block outside the Day structure's work windows is hatched with quieter text and "off hours". Pinned tasks ("Stays put") stay where they are when other blocks move. (The Fit button was removed 2026-12-14.)
- Work hours (Settings → Planner): Keep inside (default) holds every movable block inside the Structure's work windows. Order: Stays put, running and done blocks never move; the rest move later in order, whole, to the next free stretch; in the day's last stretch they shrink to the room left; under 30m they come off the calendar (tray, same day) with the quiet conflict popup ("Off the calendar · no room in the work day"). Runs after every change and each minute (a task running over pushes what follows).
- Week day mode: Times / List, a 20px hairline pill of two 11px line icons at the right of a day's header, shown on header hover; the pressed one sits on --fill in primary ink. A list day: rows of 13px (12px in Week) secondary text, time (11px tertiary, tabular) before the title for timed tasks, length right in 11px tertiary, hairline separators; Add line shows on hover; the whole column is a drop target (--fill while dragging over). Its unplanned tasks leave the tray while the day is a list.
- Group select: Ctrl / ⌘ + click toggles a planned block (not running, not done) into a selection, shown as a 1.5px ring in secondary ink with primary text. Dragging a selected block moves the group by the same offset (time and day); the ghost reads "3 tasks", each block previews dashed where it lands (faded if any would land on a past day or cross midnight, and the drop is refused). Plain click, Esc or a click on an empty spot clears it.
- Day foot (Planner → Today and Week's days from today): one pill at the bottom of each day, on proximity. Days with times: Compact / Undo. Days as a list: ✨ Auto map (12px sparkle, "Mapping…" while it runs); a note it returns (Claude unreachable, some didn't fit) takes the pill's place for 6s, shown without hover.
- Type (details pane, after Length): label "TYPE" with a 20px sparkle button (ask Claude). Chips "Write ad · 1h"; a type set by Claude or by matching words carries a small ✦; a dashed 64px "New" pill field. Usual lengths live in the Task types window, not the pane.
- Past days show planned cards by default (the Planned pill in a past day's header hides them).
- Task details pane (v0.95): 360px, 26px padding. Title, then notes on a 4% fill (no border until focus, no resize handle). Then rows of 48px between hairlines: label left in 13px secondary, control right. Day (dropdown: the next seven days, Other date, No day) and Time (a 30px time field, then the end time in tertiary) plan the task. Controls: dropdown = 30px pill on a 5% fill, value + 12px chevron, opening a #161617 menu (10px radius, hairline, soft shadow, 32px options, check on the current one, separators, an input line where a new value can be typed); switch = 36×20 track, on = primary ink with a dark knob; segmented = 2px track on a 5% fill, the pressed one on 10%. Sub-rows (Usual for a type, custom repeat) indent 14px in tertiary. Actions pinned to the bottom on --bg above a hairline: Start now 40px filled in primary ink, the rest 36px on a 5% fill in a 2-column grid (an odd last one spans both), Delete as quiet tertiary text.
- Task types window (Settings → Planner → Task types): a 560px modal, 16px radius, 26/28px padding, 26px between sections. Two score cards (Claude, Title words): 30px light % kept, then "24 sorted · 3 corrected". CORRECTED: the last six as rows (title · from → to · who), with a quiet Reset. TYPES: per type a name you edit in place (15px), the task count, the usual-length dropdown and a delete × on hover; its words as removable chips with a dashed "+ word" pill; a "Notes for Claude" line. A dashed "New type" line ends the list. Esc or a click outside closes it.
- Compact (Today tab): a 28px hairline pill centred at the bottom of the Today card (sticky while the day scrolls), shown only with the pointer within 72px of that edge. Closes the gaps from now: blocks move up in order, whole, inside work windows and around breaks, fixed times, running and Stays put blocks; nothing moves later. Reads Undo for 10s after.

## Planner clock (v0.29)
- Top left of the Planner: the time (30px, weight 300, tabular; AM/PM small and tertiary) with the date beneath (12px, tertiary), a hairline, then Today / Week. The Today tab's date lives only in the clock. When the header is narrow the tools drop to a second row, right-aligned.

## Settings (v0.20)
- Cards on a grid (min 420px), each with a title, rows separated by hairlines: name, optional one-line description, control on the right (switch or segmented pill).
- Opens here or in the Planner window; there the gear sits in the bottom-right corner and appears only when the pointer is near.

## Light mode

- Hides the Plan menu item, Planner settings, items counts and reminders. Everything else looks the same.

## Hop off

- Shows with "All done for today" when nothing is left for today: tasks for later days never count, undated ones only while no task dated today got done.
- The left and right borders close in: two `--bg` panels grow from each side to the centre over 720ms (`cubic-bezier(0.7, 0, 0.2, 1)`), each with a 1px secondary-ink inner edge that fades as they meet. Then the app quits.

## Hold

- Hover pill **Hold** (next to Start / Done) opens the same 3 chips + search as categories, defaulting to Meeting, Call, Break.
- While on hold the task line reads "Hold: Meeting" in `--fg-date` ink, the time line shows time on hold, and one pill reads **Back to: <task>** (24ch max, ellipsis).
- In the Log, holds are listed in tertiary ink and totalled separately from task time ("hold 1h 10m").

## The blur (Still on this? / End of day)

- Every monitor gets a borderless window exactly its size (any orientation) showing a snapshot of that monitor, blurred 22px, with a 35% `--bg` tint. It fades in over 400ms. Nothing else is drawn on it. If a snapshot can't be taken, it's the tint over `--bg`.
- One Focus stays above it, sharp. Its pills become loud (primary ink, visible without hover): **Confirm** for Still on this?, **Done** / **Tomorrow** for end of day.
- The time line explains why: "Still on this? 2h 03m" or "End of day · wrap up? 6h 10m".

## Jolt (the one colour)

- `--jolt: #5B8CFF`. It is used for nothing else. (Work block accents are the one other, opt-in exception.)
- Every N minutes (Off / 30 / 60 / 90 / 120, set in Settings) the time and task turn blue for 0.3s, then fade back over 240ms. This is the one deliberate exception to "calm motion".

## Backlog mode (View, v0.38–0.40)
- Switch: View's bottom-left corner only, on pointer proximity: a hairline "Backlog" pill and a Manual / Auto segment, on a solid backing. View stops 40px above the bottom, a strip of its own for the switches, so they never cover a row.
- Sections: one Active section per group in Settings order (just "Active" with one group), then Queued, then Evergreen. The order never changes under the pointer. Headings are 11px uppercase tertiary with a tabular count ("2/3", holds included); + / − slots appear on hovering the heading or its list.
- Active rows: running = secondary title, tertiary "Running 34m" with a slow-pulsing 6px dot; your turn = primary title, a hollow ring and "Your turn · 5m" in primary ink, an optional request line ("↳ …", 12px secondary). Only the single oldest request anywhere gets the soft fill (`--fill`): the one thing to do now.
- Open slots: dashed hairline rows reading just "Open slot". A slot held for a started Claude session: solid hairline, pulsing dot, "Starting Claude · 2m".
- Queued titles are secondary ink (not yet actionable); the right side is the relative queued time. A group tag (hairline box) only when the title doesn't already say the group.
- Evergreen: when every slot is busy and nothing needs you, it moves above Queued and its titles go primary.
- Hover: a 6-dot grip in the left margin; text actions replace the time on the right. On narrow windows Link drops out and the state keeps just its dot, still clickable. Dragging: a lifted copy follows the pointer, a 2px secondary line marks the drop; a full group's count reads "· full".
- v0.41: each group is a project section: its active cards (soft fill, full-ink titles, the one-thing-now card with a hairline ring), its open slots, its queue right under them (secondary ink, thin rules), then a slim "Add to <group>" line on hover. Evergreen is one section at the end. Every row shares one left edge.
- One ⋯ button per row on hover opens a small menu (Prompt & trigger, Details, Deadline, Link, Start / Back to queue / Evergreen). Editors open as mini cards under the title.
- Details: a small card under the title (12px secondary on a 3.5% fill), two lines then an ellipsis; shown only in "Details" mode (corner switch). Deadlines take the time's place: "due Fri", primary ink when due within a day. A queued task with a trigger shows a tertiary ⏵.
- v0.44: projects (groups) get tabs when there's more than one — always shown (14px, tertiary; the open one primary with a 1px underline on the hairline rule). A 5px dot on a tab = something there waits on you. Drop a task on a tab to move it to that project's queue; a quiet + at the end adds one. Inside a tab: Active (count, slots), its queue, the add line, then Evergreen. Words in the UI say "project".
- Corner (on proximity): Backlog · a sliders icon (light settings) · Tidy. The light settings panel opens above the corner (#161617 card, hairline ring): Mode (Manual/Auto), Cards (Titles/Details), Claude (Off/On, Add to Desktop, Copy for Code), Groups (name, − n +, what a free slot starts, ×, New group) and "All settings" for folders, words and messages. Escape or a click outside closes it.
- v0.42: day tabs at the top of the list (All · Today · Tomorrow · Later, 12px tertiary, the picked one primary with a hairline underline) show on hover and stay while one is picked; on Today a quiet "→ Tomorrow" at the right. A queued task's work day takes the time's place ("today" secondary, "tomorrow", "Fri"). Work days never lie in the past: they roll to today. Right-click a row = the ⋯ menu at the pointer. "New group" is a slim hover line at the very end.
- **No helper text** anywhere: no explanations, empty-state sentences or hint lines. Labels and data only; tooltips at most.

## Flex (v0.57)

- Flex is the Now screen. With only **Time** on it is pixel-identical to Now; the window keeps its size.
- Containers sit in a split tree (rows and columns) with 8px gutters; the tree is inset 36px from the top (the menu bar) and 8px elsewhere. Every container, Time included, is the same #111112 surface with a 12px radius. The Map schedule is centred, up to 560px wide, with room either side.
- Header strip: 24px, hidden at rest, fades in on hover over the top of the box: a 6-dot grip, an 11px uppercase tertiary name, × on the right (not on Time). Map's name opens the Planner pop-up.
- Move: drag the grip; the nearest edge of the box under the pointer (diagonal quadrants) shows a 2px secondary line on that edge plus a 4% fill on that half. Drop = 50/50 of the target. Esc or a drop outside cancels.
- Resize: the gutter shows a hairline on hover; minimum 160 × 100 per box, 240 × 180 for Time. Double-click a gutter to even it out.
- Motion: add/remove fade over 240ms, the others glide to their new boxes (FLIP, transform only, 240ms, cubic-bezier(0.2,0,0,1)); resizing follows the pointer.
- Dock: centred at the bottom on proximity (400ms fade), a solid --bg pill with a hairline ring: Map · Tasks · Subtasks · Insights in 12px; on = primary ink, off = tertiary. Hidden on View, Log, Settings and in Light mode.
- Insights: a big focused number (clamp 22–34px), Idle and Hold small, the 6px split bar, the day line (12px tertiary), then the break line: "Break in 1h 12m" tertiary; at zero a loud "Take a break" pill and a quiet +15m; during a break "Break · 18m left"; after it "Break over" in primary ink with Back.
- Subtasks: 15px tick circles, 14px titles, the step's time on the right in tertiary, then "2/5 · 35m left". No running task or no steps: the box stays and is empty.
- Colour pill: 22 × 12px in each box's bottom-right corner, shown only with the pointer within 80 × 64px of that corner, filled with the colour a click moves to: default #111112 → black #0B0B0C (with a hairline ring) → grey #1A1A1B → light grey #262628 → white #F5F5F4 (ink flips dark inside it) → default.
- Flex settings: a 22px round sliders pill at the dock's right end opens a .bl-mini card above it, right-aligned: Active task, Up next (1–5), Auto-hide, then Stays (chips, 11.5px, pressed = primary ink with a ring). Esc or a click outside closes it.
- Auto-hide: after the chosen delay untouched (After: 30s · 1m · 2m · 5m · Custom, a 40px minutes field; default 1m) with a task running, non-kept boxes fade to 0 over 600ms, then fold out of the layout so Time and the kept ones take the room (FLIP glide). Movement unfolds at once: the returning boxes fade in while the rest glide back.
- Backlog mode belongs to a list (2026-12-27). Two switches, no setting: View's pill for its list, and the Tasks box's Backlog for every list it shows (and any it moves to). Switching the box off returns only the lists it switched on. Settings → Backlog lists slots and sessions, only for lists in the mode.
- Done acts on what's shown (2026-12-27): with a subtask leading, it ticks that one and the next takes its place; with none left it finishes the task.
- Subtasks options: Heading = the active step in 17px/500 primary above the list; Numbers = "3." in 12px tertiary after the tick, by the task's own order.
- Up next: rows of start (12px tertiary, tabular; orange once late) · title (14px) · length (12px tertiary), hairline between; Start replaces the length on hover.
- Focus: an SVG ring (3px stroke, hairline track, primary fill, red when over) sized min(78cqw, 70cqh); centre value clamp(16–40px) with "left" / "over" / "on task" in 11px tertiary.
- Bottom controls (the Subtasks wrap switch) appear only with the pointer within 64px of the box's bottom.
- Narrow Tasks box (under 340px): the time pill, the minutes and the priority number step aside so titles get the room.

## Adding something new

Before adding an element, ask: does it help the user know what to do *right now*? If not, it doesn't go on the main view.
