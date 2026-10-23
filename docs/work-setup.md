# Work setup checklist

Bring genericBuildTools' mods and plugins to the day-job machine (enterprise seat, TypeScript/React and C#, monthly limits). Config is copied in, probably not committed to work repos. Work through it top to bottom; each item says what to check and what a miss means.

## 1. Get the files there

1. Copy the folder `C:\git\genericBuildTools` (without `.git`) to the work machine, for example `C:\tools\genericBuildTools`. Only `.claude-plugin/`, `mods/`, `plugins/` are needed. (The repo has a private remote, `BirchDesignLab/genericBuildTools`; cloning it at work only with a go-ahead on whether that is allowed.)
2. Add it as a folder marketplace, then install at user scope. First wave (usage-meter and tiering-guard first, lean-gate to keep the prompt small):

```
claude plugin marketplace add C:\tools\genericBuildTools
claude plugin install usage-meter@generic-build-tools --scope user
claude plugin install tiering-guard@generic-build-tools --scope user
claude plugin install lean-gate@generic-build-tools --scope user
```

   Later, once the first wave holds: `papercut`, `radar`, `shadow-undo`, `coach`, `handoff`; `lean-sessions` and `sdd-kit` where you run managers or SDD; `inbox-batcher` only with managers. Each new mod needs `/lean on <name> all` while lean-gate is on.

3. Check `claude --version` is 2.1.308 or later. Older builds do not load hooks modules (mods); skills plugins still work.
4. Which client: mods draw in the terminal and the desktop app, not in VS Code (#99045). In VS Code they still act (guards, routing, the ledger) but show nothing.

## 2. Policy keys that can block it

Read the managed settings the organisation pushes (the managed settings file on the machine, or ask the admin). A miss means the step above fails or the mod silently does not load.

| Key | Needs | If it blocks |
|---|---|---|
| `strictKnownMarketplaces` | Your folder marketplace allowed (or the list absent) | `marketplace add` refused. Ask the admin to allow the path, or use a plugin source the policy lists |
| `allowManagedHooksOnly` | Absent or false | Mods and plugin hooks do not run; usage-meter, lean-gate and tiering-guard are dead. Skills-only lean-sessions still works |
| Mods allowed | Mods not disabled by policy | Same as above. Ask what setting turns mods off before assuming a bug |
| `disableWorkflows` | Absent or false | The Workflow tool is gone, so the SDD kit cannot run; it needs the skill-plus-Agent fallback |

If a key is set, stop and tell the admin which mod you need and why (it reads your own ledger, sends nothing out).

## 3. Confirm what the seat reports

1. Start a session, then run `/meter` (usage-meter). Look at the line that lists rate-limit kinds: it names the windows the engine reports on this seat. Confirm which are present (5-hour, weekly, spend) and write the result down. If none are reported, alerts for the windows cannot fire.
2. Set `monthlyBudgetUsd` in usage-meter's config to the monthly figure that matters (list price, a pace guide, not the bill). `0` means no budget and no pace alert. Set it where the plugin's options live (`claude plugin configure usage-meter`).
3. Leave `handoverTokens` at 150000 unless you have a reason.

## 4. Cache TTL check

The cost of an idle gap depends on the main thread's cache lifetime (1h or 5m). Run:

```
claude -p "hello" --output-format json
```

Read the usage block: cache creation under a 1-hour key means the 1h TTL; under a 5-minute key means 5m. Set usage-meter's `cacheTtl` to match (`auto` also learns it from the first idle gap over 5 minutes). On 5m, a break of six minutes costs a rebuild; on 1h, hand over before the break rather than keeping warm.

## 5. lean-gate for work

lean-gate keeps MCP servers, plugin and claude.ai skills and plugin agents out of the prompt until turned on, per repo or everywhere.

1. Open a work repo and run `/lean list`. See what is off before any request.
2. Turn on only what the repo uses: `/lean on <group>` for this repo, `/lean on <group> all` for everywhere. Typical for TS/React plus C#: the LSP plugins for both languages and the repo's own MCP servers, nothing else.
3. A classic plugin's own hooks still run (SessionStart contexts, say); disable the plugin in `/plugin` for that.

## 6. tiering-guard for work

Config (`claude plugin configure tiering-guard`):

| Option | Work value |
|---|---|
| `blockFable` | true, if Fable is not allowed for subagents at work |
| `noModel` | `default` (a dispatch with no model gets its type's model) or `refuse` |
| `typeModels` | JSON, agent type to `haiku`, `sonnet`, `opus`, a full id, or `keep`. Set only the models the seat allows; `*` is every other type |
| `highEffort` | `ask` (xhigh and max ask first) |

Check the allowed model list with the admin before filling `typeModels`; a type mapped to a model the seat cannot use fails at dispatch.

## 7. Verify

1. New session in a work repo: the band shows lean-gate's count (in the desktop, from the second prompt), the status entry shows usage-meter's figures (in the desktop, in the footer's popover).
2. Dispatch a subagent with no model: tiering-guard assigns its type's model (or refuses, per `noModel`).
3. `/meter` shows a ledger row for the session.
4. Three or more concurrent lanes: use the `lean-manager` skill's rules (one lean manager on Sonnet, thresholds in the manager's own notes).

## 8. What stays off the work repo

Ledgers and reports live outside every repo (`ledgerDir`, `reportDir`). Nothing here needs committing to a work repo; copy config, do not commit it. Ask first (open question 4 in `docs/discovery-10-22-26.md` section 6) before adding `.claude/` files to a shared repo.
