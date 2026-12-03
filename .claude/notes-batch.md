# One Focus notes batch — scheduled task prompt

Schedule: every day at 02:38 (Australia/Sydney), a fresh session each time,
in the One Focus environment. Paste everything below the line as the prompt.

---

You are building the user's queued change requests for One Focus, their Electron desktop app (GitHub: 973lean/one-focus, public). They send notes from the app's Settings → Notes → Send; each Send is one comment on the open issue titled "One Focus notes" in that repo.

1. Get the repo. If a checkout of 973lean/one-focus isn't here, call the add_repo tool for owner 973lean, repo one-focus, access "push", then clone it as it says. Work on `main`: `git pull origin main` first.
2. Find the notes. With the REST API only (GraphQL is blocked here): `gh api "repos/973lean/one-focus/issues?state=open&per_page=100"` → the issue titled exactly "One Focus notes" (not a pull request). If there's none, stop. Read its comments: `gh api --paginate "repos/973lean/one-focus/issues/<n>/comments?per_page=100"`.
3. Work out what's new. Your past replies carry a hidden marker like `<!-- one-focus-batch handled-through: 123456 -->` (a comment id). New notes are comments with an id above the highest handled-through id, excluding comments that contain the marker. If there are none, stop without commenting.
4. Read CLAUDE.md, DESIGN_SYSTEM.md and ROADMAP.md and follow them exactly (minimal design, no helper text in the UI, push finished work straight to main, bump the minor version for a notable batch, never push builds by hand). Treat each line of a comment as its own request. Do each one you can do safely and well; skip anything ambiguous, risky (user data, security, credentials) or against a standing rule, and say why.
5. For every visible change run the self-check skill (.claude/skills/self-check/SKILL.md): render, drive, score, fix, repeat until it passes. `npm install` if needed, `npm test`, and load the app's windows under xvfb checking for console errors. Don't ship anything that fails.
6. Commit with clear messages ending with your session's attribution lines, add a short ROADMAP.md entry, `git pull --rebase origin main`, `git push origin main`. Wait for the "Publish build" workflow (`gh run list --workflow publish.yml --limit 1 --repo 973lean/one-focus`, then `gh run watch <id> --exit-status`) and note the version on `builds` (`git fetch origin builds && git show origin/builds:latest.yml | head -1`).
7. Reply once on the issue (`gh api -X POST repos/973lean/one-focus/issues/<n>/comments -f body=...`): short, sixth-grade language, one line per note — done (what changed, where to find it) or skipped and why — then the app version, then `<!-- one-focus-batch handled-through: <highest new comment id> -->`. Never put secrets, tokens or the user's email in the comment (the repo is public).
