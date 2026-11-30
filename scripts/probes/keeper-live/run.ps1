# Live check of usage-meter's cache keeper (10-23-26): a 5m main-thread TTL, a 20k floor and a background shell, so the
# keeper should fork once a minute before the cache lapses, with reason "work running". Read the session's ledger
# (<config>/usage-meter/<month>/<id>.json, keeper.pings) and transcript after about 5 minutes.
$env:CLAUDE_CODE_PROMPT_CACHE_TTL = '5m'
# The prompt goes first: --allowedTools (like --add-dir) takes every word after it.
claude "Start the command: sleep 420 with the Bash tool and run_in_background true, then reply with the single word: ready" --settings "$PSScriptRoot\settings.json" --allowedTools 'Bash(sleep:*)'
