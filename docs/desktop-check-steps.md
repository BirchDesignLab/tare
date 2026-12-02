# Desktop check steps

What each row of the `/tare check` pane tests in the Claude desktop app. Automation cannot look at the desktop app, so these surfaces are checked by eye. Run `/tare check` in a desktop session to follow along; the same pane works in the terminal, and results are kept per surface.

The pane groups its rows by feature. A feature that is off at your level shows `off at this level` and has no **Show** button: raise the level (`/tare level fleet` turns everything on) or set that feature `on` in `/config`. **Show** fakes the trigger with sample data marked `(demo)`, or runs the feature's real command; the transcript gains a `/<command> demo ...` line for each demo, as expected. Every figure on a demo surface is sample data, not your usage. Rows with no Show say where to look instead.

Mark **Wrong** when it does not show, is cut off or unreadable, a button is missing or does nothing, or the text looks off; say what you saw in chat. A stuck demo: `/<command> demo off` (`/meter demo off`, `/radar demo off`, ...). Results are kept across sessions. **Write results** (or `/tare check results`), then any prompt, hands them to Claude; **Clear** (or `/tare check clear`) starts over.

"Band" is the strip above the prompt box; tare draws one row there, the most urgent first. "Footer" is the status line under the composer; tare has one entry there, its segments joined with ` | `.

## usage-meter

1. **Status segment** (no Show): first in tare's footer entry, `…k ctx · $…/call · session $… · <month> $… · 5h …% · 7d …% · cache …`, whole, with your own figures (for example `44k ctx · $0.02/call · session $0.05 · Nov $4.10 · 5h 22% · 7d 13% · cache 1h`).
2. **Handover band, Hand off**: context 182k past the 150k line, `(demo)`, **Hand off** and **Hide**. Hand off: toast `demo: would …`, band gone.
3. **Cache band, Keep warm and Let it go**: cache about to expire, rebuild cost, both buttons. Each: toast, band gone (Show again for the other).
4. **Rate-limit band**: a limit at 80% or more. Hide clears it.
5. **Rate-limit band from the forecast**: a limit that fills within 30 minutes at this pace, with the fill time and the reset, `(demo)`. Hide clears it.
6. **Over-budget band**: month on pace over budget (your budget if set, else a sample). Hide clears it.
7. **Price tag before a rebuild**: a question starting `(demo)`: run now / after the next /clear / not now. A pick toasts `demo: would …`.
8. **Cold-send ask, Hand off instead**: send / compact first / hand off instead / cancel. A pick toasts; nothing is sent.
9. **Rebuild toast**: a toast with a rebuild cause and price, `(demo)`.
10. **Turn receipt line**: a dim transcript line like `usage-meter: 7 calls · $0.84 · 2 polls · 1 error (demo)`.
11. **Budget-stop notice**: a transcript line, then a native notification or a toast; the answer says `notify: sent via …` or `not sent (…), toast shown instead`. Note which.
12. **`/meter` pane and switchboard buttons**: this session, the switchboard (live sessions), the month. Refresh is safe; Keep warm and Let go on a session row are real (Keep warm spends a small cache refresh).
13. **`/meter waste` pane**: priced waste rows (rebuilds, polls, errors) for the session and the month.

## lean-gate

14. **Status segment** (no Show): last in tare's footer entry, `N off · ~Xk tok kept out`.
15. **Session-open band, Manage and Hide**: `lean-gate: 5 extensions off, about 8.2k tokens a call kept out. (demo)`. **Manage** opens `/lean` for real; **Hide** toasts and the band goes.
16. **`/lean` pane and its buttons**: groups, biggest first, with their buttons. The buttons are real: flip something harmless and back.
17. **Instruction audit pane, sample files** (`/lean demo audit`): files biggest first, with findings beneath each and a total, `(demo)`.
18. **`/lean audit` pane, your files**: your own instruction files, biggest first, with findings and a total. It reads and changes nothing.

## tiering-guard

19. **Status segment and routed tag** (no Show): ask Claude to dispatch an Explore agent with no model (to find any file). The footer entry gains `agents haiku 1`, the agent row a tag like `[lookup: haiku]`. A real, cheap Haiku run.
20. **Effort dialog with the price line**: **Use high** first, Run at xhigh, Refuse, and a price line ending `(demo)`. A pick toasts `demo: would …`.

## sessions

21. **Sessions pane, Live and Recent with resume lines** (`/sessions demo pane`): sample sessions under Live (this one first), and under Recent a line like `cd C:/git/demo; claude --resume <id>`, `(demo)`. Refresh is safe.
22. **`/sessions` pane with this session and its peers**: this session under Live, with its folder, branch and context; any other live session on the machine. Recent lists up to 12.

## radar

23. **Native notification**: the answer says whether it showed (`notify: sent via …` or `not sent (…)`); if not sent, a toast with the same news. Note which.
24. **Status entry with a PR and CI**: radar's segment becomes `feat/x +2 -1 · 3 dirty · PR #41 checks 4/6 3m · 1 failed (demo)`, back to the real one after 2 minutes.
25. **`/radar`**: a few lines: the repo, when git and the PR were last read, whether gh is on.

## turf

26. **Path note** (no Show): start a second session in the same work tree and edit a file there; then ask Claude here to edit that file. The result carries one `turf:` line naming the session and how long ago, and the footer entry gains `1 peer here`. Not seen on a lone session.

## fanout

27. **Report-size note** (no Show): ask Claude to dispatch an agent that returns a report over 6,000 tokens. The Agent result carries one `fanout:` line asking for a summary plus a file path. In the desktop app agents run in the background and fanout skips background agents, so this note does not show there; the pre-spawn warning does.

## papercut

28. **Waste hint line** (no Show): ask Claude to run `sleep 1` three times in a row. The third result carries one hint line.

## checks

29. **Failure note on an edit** (no Show): set `checksEdit` to `{"*.txt": ["node", "-e", "process.exit(1)"]}` and ask Claude to edit a `.txt` file. The result carries a `checks:` note with exit 1. Clear the setting after.

## shadow-undo

30. **Snapshot list pane**: `(demo)` in the heading, sample rows with Snap back. A press toasts `demo: would snap back to #n`; no files change.
31. **Snap back question**: Snap back / Cancel with a sample diff stat. A pick toasts only.

## condense

32. **Condensed passing run** (no Show): set `condenseMode` to `on`, then ask Claude to run `node --test many.test.js` in a folder holding that file of 80 empty tests (make it with `node -e "let q=String.fromCharCode(39),s='const t=require('+q+'node:test'+q+')\n';for(let i=0;i<80;i++)s+='t('+q+'t'+i+q+',()=>{})\n';require('fs').writeFileSync('many.test.js',s)"`). `claude plugin test tare` prints about 63 KB, which core saves to its own file first, so condense leaves it alone; this run is over 60 lines and under core's size cap. The result keeps the first 5 and last 20 lines with a "lines left out" line between, and names the file under `tare/condense/` that holds the whole output. Set `condenseMode` back to `off` after.

## handoff

33. **Handoff pane, Start fresh fills the box**: `docs/handoffs/10-23-26-demo.md (demo)`, a "written from the cache (read …)" line, a sample body, Start fresh / Write again / Close. Write again: toast, pane stays. Start fresh: the box fills with a resume prompt, a toast says `/clear` was skipped, the pane closes; empty the box, do not send it.
34. **Saved toast**: `saved docs/handoffs/… review it in the pane. (demo)`.
35. **Cold-resume toast**: `resumed cold at 300k: … (demo)`, with the rebuild's price.

## inbox-batcher

36. **Held-messages band, Deliver now**: `inbox-batcher: 2 messages held (lane-a, lane-b), digest in 7m. (demo)`. **Deliver now** toasts and the band goes.
37. **Manager status entry**: inbox-batcher's segment reads `inbox 2 held · digest 7m`; `/inbox demo off` restores it.

## board

38. **Board pane, newest first, a button per kind** (`/board demo pane`): sample posts with a button each for status, ask, ruling, done and note; a button shows only that kind, `(demo)`.
39. **`/board` pane with this repository's posts**: the real posts from every session on this repository, newest first. With none yet, `/board post note hello` adds one.

## fleet-skills

40. **Skills listed** (no Show): type `/tare:lean-`. While fleet-skills is on, the typeahead lists five skills: lean-manager, lean-lane-brief, lean-lane-message, lean-planner-brief, lean-handoff. While it is off, none.

## sdd

41. **`/sdd help`**: Show runs `/sdd`: the three workflows (sdd-task, sdd-wave, branch-review), `/sdd install [profile]` and `/sdd status`, and how to launch them after an install.
