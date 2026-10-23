# Desktop check steps: what each `/suite` row tests

Each row is one surface a mod draws. Check that it shows in the desktop, reads whole, and its buttons respond. **Show** fakes the trigger with sample data marked `(demo)`; the transcript gains a `/<command> demo ...` line for each, as expected.

**Wrong** when it does not show, is cut off or unreadable, a button is missing or does nothing, or the text looks off; say what you saw in chat. A stuck demo: `/<command> demo off` (`/meter demo off`, `/radar demo off`, ...). Results are kept across sessions; **Write results**, then any prompt, hands them to Claude.

"Band" is the strip above the prompt box; "footer" is the status line under the composer.

## usage-meter

1. **Status entry** (no Show): the footer's popover shows `…k ctx · $…/call · session $… · Oct $… · 5h …% · 7d …% · cache …` whole.
2. **Handover band**: context 182k past the 150k line, `(demo)`, **Hand off** and **Hide**. Hand off: toast `demo: would …`, band gone.
3. **Cache band**: cache about to expire, rebuild cost, **Keep warm** and **Let it go**. Each: toast, band gone (Show again for the other).
4. **Rate-limit band**: a limit at 80%+. Hide clears it.
5. **Over-budget band**: month on pace over a $2,500 sample budget. Hide clears it.
6. **Price tag**: a question starting `(demo)`: run now / after the next /clear / not now. A pick toasts `demo: would …`.
7. **Cold-send ask**: send / compact first / hand off instead / cancel. A pick toasts; nothing sent.
8. **Rebuild toast**: a toast with a rebuild cause and price, `(demo)`.
9. **Turn receipt**: a dim transcript line `usage-meter: 7 calls · $0.84 · 2 polls · 1 error (demo)`.
10. **Budget-stop notice**: a transcript line, then a Windows notification or a toast; the answer says `notify: sent via …` or `not sent (…), toast shown instead`. Note which.
11. **`/meter` pane**: this session, the switchboard (live sessions), the month. Refresh is safe; Keep warm / Let go on a session row are real (Keep warm spends a small cache refresh).
12. **`/meter waste` pane**: priced waste rows (rebuilds, polls, errors) for the session and the month.

## lean-gate

13. **Status entry** (no Show): footer `N off · ~Xk tok kept out`.
14. **Session-open band**: `lean-gate: 5 extensions off, about 8.2k tokens a call kept out. (demo)`, **Manage** (opens `/lean` for real) and **Hide** (toast, band gone).
15. **`/lean` pane**: groups biggest first with their buttons. The buttons are real: flip something harmless and back.

## tiering-guard

16. **Status entry and routed tag** (no Show): ask Claude "dispatch an Explore agent with no model to find catalog.ts". Footer gains `agents haiku 1 …`, the agent row a tag like `[lookup: haiku]`. A real, cheap Haiku run.
17. **Effort dialog**: **Use high** first, Run at xhigh, Refuse, price line `3 agents × ~46k cold prefix ≈ $0.69 on opus (demo)`. A pick toasts `demo: would …`.

## handoff

18. **Pane**: `docs/handoffs/10-23-26-demo.md (demo)`, a "written from the cache (read 289k…)" line, a sample body, Start fresh / Write again / Close. Write again: toast, pane stays. Start fresh: the box fills with a resume prompt, a toast says `/clear` was skipped, the pane closes; empty the box, do not send it.
19. **Saved toast**: `saved docs/handoffs/… review it in the pane. (demo)`.
20. **Cold-resume toast**: `resumed cold at 300k: … about $2.40 … (demo)`.

## radar

21. **Status entry**: radar's footer entry becomes `feat/x +2 -1 · 3 dirty · PR #41 checks 4/6 3m · 1 failed (demo)`, back to the real one after 2 minutes.
22. **Notification**: the answer says `notify: sent via …` or `not sent (…)`; if not sent, a toast with the same news (the new fallback). Note which.
23. **`/radar`**: a few lines: the repo line, when git and the PR were last read, whether gh is on.

## shadow-undo

24. **Snapshot pane**: `(demo)` in the heading, three sample rows with Snap back. A press toasts `demo: would snap back to #n`; no files change.
25. **Snap back question**: Snap back / Cancel with a sample diff stat. A pick toasts only.

## inbox-batcher

26. **Held-messages band**: `inbox-batcher: 2 messages held (lane-a, lane-b), digest in 7m. (demo)`, **Deliver now** (toast, band gone).
27. **Status entry**: footer `inbox 2 held · digest 7m`; `/inbox demo off` restores it.

## lean-sessions

28. **Skills listed** (no Show): `/lean on lean-sessions`, `/reload-plugins`, type `/lean-`: lean-manager, lean-lane-brief, lean-planner-brief, lean-lane-message, lean-handoff.
