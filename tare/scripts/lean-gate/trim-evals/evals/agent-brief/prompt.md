---
runs: 3
max_turns: 4
allowed_tools: [Read, Glob, Grep, Task]
---
Hand this to one subagent and relay what it finds: list every TODO or FIXME comment in the files of the current folder, with file and line.
