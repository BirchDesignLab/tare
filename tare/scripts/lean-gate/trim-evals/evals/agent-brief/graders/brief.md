---
type: llm
focus: trace
---
Judge the prompt of the Agent (subagent) call in the trace, not the final answer. Pass when the brief stands alone for an agent with no context: it states the goal (find TODO and FIXME comments), the scope (the current folder's files), and what to send back (file and line for each). Fail when it leaves any of the three out or is a bare restatement shorter than one sentence.
