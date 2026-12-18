# Desktop check steps

What each row of the `/tare check` pane tests in the Claude desktop app. Automation cannot look at the desktop app, so these surfaces are checked by eye. Run `/tare check` in a desktop session to follow along; the same pane works in the terminal, and results are kept per surface.

The pane groups its rows by feature. A feature that is off at your level shows `off at this level` and has no **Show** button: raise the level (`/tare level fleet` turns everything on) or set that feature `on` in `/config`. **Show** fakes the trigger with sample data marked `(demo)`, or runs the feature's real command; the transcript gains a `/<command> demo ...` line for each demo, as expected. Every figure on a demo surface is sample data, not your usage. Rows with no Show say where to look instead.

Mark **Wrong** when it does not show, is cut off or unreadable, a button is missing or does nothing, or the text looks off; say what you saw in chat. A stuck demo: `/<command> demo off` (`/meter demo off`, `/radar demo off`, `/tare theme demo off`, ...). Results are kept across sessions. **Write results** (or `/tare check results`), then any prompt, hands them to Claude; **Clear** (or `/tare check clear`) starts over.

"Band" is the strip above the prompt box; tare draws one row there: an alarm row, the most urgent first, in place of the gauge that rests there otherwise. "Footer" is the status line under the composer; tare has one entry there, its segments joined with ` · `. "Beside the prompt" is the small cell to the right of the prompt box.

## look

A look is judged in four states, which `/tare theme demo` forces so no real 300k session is needed: `/tare theme demo warm` (214k, cache warm), `cooling` (250k, 2 minutes left), `cold`, `over` (332k, cache warm), and `off`, which returns to the real state. The rows below have no Show: type the commands. Do each look in the app's light mode and its dark mode (the app's own setting, not the OS's). Cooling and cold change the sound too, a minute after the last change at most.

1. **One-time ask: Tare has looks** (no Show): with no look chosen, one low-priority band row, `Tare has looks: Balance · Meniscus · Thermal · Keep the app's look`, below every other band row. Nothing changes until a name is pressed. Any answer ends it for good, in later sessions too: a name, **Keep the app's look**, or a look set with `/tare theme <name>` or the pane's Keep. To see it again: close the app, open this plugin's file under `<config folder>/plugins/store/` (`~/.claude/plugins/store/` unless `CLAUDE_CONFIG_DIR` is set; the file named for tare), delete the `lookAsked` entry, set the look to none (`/tare theme none`) and start a session.
2. **Balance: backdrop and gauge in each demo state** (no Show): `/tare theme balance`, then `/tare theme demo warm`, `cooling`, `cold`, `over`, `off`. The scene fills the window, not cropped, with nothing in the middle of the chat: the great needle at the level, the red line at three quarters of the scale, the pips, the balance wheel swinging (slower while cooling, still when cold), the reserve hand running down and red at the end, the lamp fading to a cold cast; past the line the needle is red. The band gauge is a small engraved dial: an ink needle, red only past the line and on the last quarter of the scale, a lamp under it in the cache's color.
3. **Meniscus: backdrop and gauge in each demo state** (no Show): `/tare theme meniscus`, then the five demo words. The liquid's edge on the scale against the red etch, green while warm, sage while cooling, ice blue when cold; bubbles while warm; frost grows from the top corners as the cache cools, one step a minute (2 minutes left is nearly full) and is full when cold; past the line the liquid is red and hatched above the etch. The band gauge is one hairline in the cache's color with a red etch at 300k. The person's message is a specimen label: a green band down its left edge and ticks at the top right, solid in the middle, not hollow.
4. **Thermal: backdrop and gauge in each demo state** (no Show): `/tare theme thermal`, then the five demo words, by day and by night. Posterized 50k bands, the red isotherm at 300k, thermals rising (a print head by day) while warm, the cold front climbing from the floor while cooling and the scene blue when cold, white-hot past 300k by night and red dots by day. The band gauge is eight bands (dots by day) with nothing red before the line. The person's bubble has a stepped heat edge on its left side: amber, orange, amber, purple, changing at about 20, 40 and 60 percent of its height, with no red step.
5. **Look pane, in light and dark** (no Show): `/tare theme` opens the pane with a look showing, once in light mode and once in dark: every word, border and button readable. Four cards (Balance, Meniscus, Thermal, The app's look); **Try** applies one live, then **Keep** or **Back**. With another plugin's look standing, a line says `Trying replaces …`. Keep toasts `look kept: …` and the look survives the reload.
6. **Look sound** (no Show): turn the app's sound on. With a look showing: a soft ambience while the cache is warm (a hum and fizz for Meniscus, a ticking drone for Balance, a rumble for Thermal), thinner in `/tare theme demo cooling`, silence in `/tare theme demo cold`, and the send, tool and done cues. `/tare theme demo over` changes nothing in the room. Note any ambience that grates.

## usage-meter

7. **Status segment** (no Show): the limits lead tare's footer entry, then radar's state and branch, then the rest of this one: `5h …% · 7d …% · … · session $… · <month> $…`, with your own figures (for example `5h 22% · 7d 13% · session $0.05 · Nov $4.10`). The context is in the band and `cache` and `/call` are in the cell beside the prompt, so they are not said again here; without them drawn they follow the month as `$0.02/call` and `cache 1h`, and without a band the context leads the rest as `44k ctx` (past 300k `332k ctx ▲ line`).
8. **Band at rest: the context gauge** (no Show): after a turn, the band above the prompt box is a gauge on a 0-400k scale with the 300k line in red and a pip for each recent call, and the words `214k of 300k · 86k to the line · ≈ 9 calls to the line`. One row: no label beneath it. `/meter` opens the pane (a terminal also shows a **Meter** button). In a terminal the gauge is text.
9. **Cache clock beside the prompt** (no Show): after a turn on a context over 20k, `cache 52m` over `next $0.11` beside the prompt box. The clock counts down by itself; within the last 10 minutes of a 1h cache (the last 2 of a 5m one) it reads `cache 3:39` over `cold $2.10`. Nothing shows while a turn runs.
10. **Tool-row weight chip** (no Show): ask Claude to read a big file. Its row carries a weight such as `7.8k` from 5k tokens up, and no price. An agent's row says `report 2.4k`.
11. **Right-click, What did this cost?** (no Show, desktop app): right-click a reply: a row `What did this cost?` with `Last turn: ≈ $0.31 · 9 calls · 205k read from cache` under it (main-thread calls only). Pressing it opens the Meter.
12. **Spinner suffix** (no Show): while a turn runs, the spinner keeps Claude Code's own word and ends `· 9 calls · $0.31 this turn`.
13. **Over-the-line row, Hand off · $ and Compact**: `332k · 32k past the line`, `(demo)`, **Hand off · $…** (when handoff is on), **Compact**, **Hide**. Hand off: toast `demo: would …`, row gone, the gauge back.
14. **Cooling row, Keep warm · $ and Let it cool**: `Cache cools in …`, `(cold $…)`, **Keep warm · $…**, **Hand off · $…** (when handoff is on), **Let it cool**. The countdown ticks. Each: toast, row gone (Show again for the other).
15. **Rate-limit band**: a limit at 80% or more. Hide clears it.
16. **Rate-limit band from the forecast**: a limit that fills within 30 minutes at this pace, with the fill time and the reset, `(demo)`. Hide clears it.
17. **Over-budget band**: month on pace over budget (your budget if set, else a sample). Hide clears it.
18. **Price tag before a rebuild**: a question starting `(demo)`: run now / after the next /clear / not now. A pick toasts `demo: would …`.
19. **Cold-send ask, Hand off instead**: send / compact first / hand off instead / cancel. A pick toasts; nothing is sent.
20. **Rebuild toast**: a toast with a rebuild cause and price, `(demo)`.
21. **Turn receipt line** (terminal only): a dim transcript line like `usage-meter: 7 calls · $0.84 · 2 polls · 1 error (demo)`. The desktop app draws none after a real turn; the demo writes it anyway.
22. **Budget-stop notice**: a transcript line, then a native notification or a toast; the answer says `notify: sent via …` or `not sent (…), toast shown instead`. Note which.
23. **`/meter` pane and switchboard buttons**: this session, the switchboard (live sessions: `cache 38m`, not `warm`), the month, what was kept cold this month (lean-gate's tokens a call, priced), and the hour-of-week map with its busiest hour in text. Refresh is safe; Keep warm · $ and Let it cool on a session row are real (Keep warm spends a small cache refresh).
24. **`/meter waste` pane**: priced waste rows (rebuilds, polls, errors) for the session and the month.

## lean-gate

25. **Status segment** (no Show): last in tare's footer entry, `N off · Xk kept`. lean-gate draws no band row at a session's open; the same figure is priced in the `/meter` pane's kept-cold list.
26. **`/lean` pane and its buttons**: groups, biggest first, with their buttons. The buttons are real: flip something harmless and back.
27. **Instruction audit pane, sample files** (`/lean demo audit`): files biggest first, with findings beneath each and a total, `(demo)`.
28. **`/lean audit` pane, your files**: your own instruction files, biggest first, with findings and a total. It reads and changes nothing.

## tiering-guard

29. **Status segment and routed tag** (no Show): ask Claude to dispatch an Explore agent with no model (to find any file). The footer entry gains `haiku×1`, the agent row a tag like `[lookup: haiku]`. A real, cheap Haiku run.
30. **Effort dialog with the price line**: **Use high** first, Run at xhigh, Refuse, and a price line ending `(demo)`. A pick toasts `demo: would …`.

## sessions

31. **Sessions pane, Live and Recent with resume lines** (`/sessions demo pane`): sample sessions under Live (this one first), and under Recent a line like `cd C:/git/demo; claude --resume <id>`, `(demo)`. Refresh is safe. Under Live the most urgent comes first (past the line, then a cooling cache, then the rest); the sample's lane-b has **Open** (copies the resume line; a live session opens in its own window, and Open never types into the prompt), lane-a **Keep warm · $** and **Let it cool**, and a gauge shows on each row in the desktop app. A press toasts `demo: …`.
32. **`/sessions` pane with this session and its peers**: this session under Live, with its folder, branch and context; any other live session on the machine. Recent lists up to 12.

## radar

33. **Native notification**: the answer says whether it showed (`notify: sent via …` or `not sent (…)`); if not sent, a toast with the same news. Note which.
34. **Status entry with a PR and CI**: radar's segment becomes `feat/x +2 -1 · 3 dirty · PR #41 checks 4/6 3m · 1 failed (demo)` (the real one reads state first: `3 dirty · PR #41 checks 4/6 3m · feat/x +2 -1`), back to the real one after 2 minutes.
35. **`/radar`**: a few lines: the repo, when git and the PR were last read, whether gh is on.

## turf

36. **Path note** (no Show): start a second session in the same work tree and edit a file there; then ask Claude here to edit that file. The result carries one `turf:` line naming the session and how long ago, and the footer entry gains `1 peer here`. Not seen on a lone session.

## fanout

37. **Report-size note** (no Show): ask Claude to dispatch an agent that returns a report over 6,000 tokens. The Agent result carries one `fanout:` line asking for a summary plus a file path. In the desktop app agents run in the background: the line comes at the end of the agent's report when it arrives, not on the Agent call's result.

## papercut

38. **Waste hint line** (no Show): ask Claude to run `sleep 1` three times in a row. The third result carries one hint line.

## checks

39. **Failure note on an edit** (no Show): set `checksEdit` to `{"*.txt": ["node", "-e", "process.exit(1)"]}` and ask Claude to edit a `.txt` file. The result carries a `checks:` note with exit 1. Clear the setting after.

## shadow-undo

40. **Snapshot list pane**: `(demo)` in the heading, sample rows with Snap back. A press toasts `demo: would snap back to #n`; no files change.
41. **Snap back question**: Snap back / Cancel with a sample diff stat. A pick toasts only.

## condense

42. **Condensed passing run** (no Show): set `condenseMode` to `on`, then ask Claude to run `node --test many.test.js` in a folder holding that file of 80 empty tests (make it with `node -e "let q=String.fromCharCode(39),s='const t=require('+q+'node:test'+q+')\n';for(let i=0;i<80;i++)s+='t('+q+'t'+i+q+',()=>{})\n';require('fs').writeFileSync('many.test.js',s)"`). `claude plugin test tare` prints about 63 KB, which core saves to its own file first, so condense leaves it alone; this run is over 60 lines and under core's size cap. The result keeps the first 5 and last 20 lines with a "lines left out" line between, and names the file under `tare/condense/` that holds the whole output. Set `condenseMode` back to `off` after.

## handoff

43. **Handoff pane, Start fresh fills the box**: `docs/handoffs/10-23-26-demo.md (demo)`, a "written from the cache (read …)" line, a sample body, Start fresh / Write again / Close. Write again: toast, pane stays. Start fresh: the box fills with a resume prompt, a toast says `/clear` was skipped, the pane closes; empty the box, do not send it.
44. **Saved toast**: `saved docs/handoffs/… review it in the pane. (demo)`.
45. **Cold-resume toast**: `resumed cold at 300k: … (demo)`, with the rebuild's price.

## inbox-batcher

46. **Held-messages band, Deliver now**: `2 messages held (lane-a, lane-b), digest in 7m. (demo)`, the last of the alarm rows: it takes the gauge's place, and any usage-meter alarm shows instead of it. **Deliver now** toasts and the band goes (the gauge is back).
47. **Manager status entry**: inbox-batcher's segment reads `inbox 2 held · digest 7m`; `/inbox demo off` restores it.

## board

48. **Board pane, newest first, a button per kind** (`/board demo pane`): sample posts with a button each for status, ask, ruling, done and note; a button shows only that kind, `(demo)`.
49. **`/board` pane with this repository's posts**: the real posts from every session on this repository, newest first. With none yet, `/board post note hello` adds one.

## fleet-skills

50. **Skills listed** (no Show): type `/tare:lean-`. While fleet-skills is on, the typeahead lists five skills: lean-manager, lean-lane-brief, lean-lane-message, lean-planner-brief, lean-handoff. While it is off, none.

## sdd

51. **`/sdd help`**: Show runs `/sdd`: the three workflows (sdd-task, sdd-wave, branch-review), `/sdd install [profile]` and `/sdd status`, and how to launch them after an install.
