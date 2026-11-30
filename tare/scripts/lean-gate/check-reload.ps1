# Live check that /reload-plugins changes no prompt: one headless multi-turn session (stream-json) with an inline
# lean-gate (the installed one disabled, so the user's on-list stays as is) turns a group on mid-session, reloads, and
# prompts again. Each request's cache figures come from prompt-probe: compare the request after the reload with the
# controls' to tell lean-gate's part from the engine's own.
# -Mode toggle: turn a group on, reload (the case v1 fixes); gate: reload, nothing turned on; nogate: reload with no
# lean-gate at all; noreload: two prompts, no reload (the normal second request).
# Usage: .\tare\scripts\lean-gate\check-reload.ps1 [-Mode toggle|gate|nogate|noreload] [-Cli <claude.exe>] [-Model haiku] [-Group skills:user]
param(
  [ValidateSet('toggle', 'gate', 'nogate', 'noreload')][string]$Mode = 'toggle',
  [string]$Cli = '',
  [string]$Model = 'haiku',
  [string]$Group = 'skills:user',
  # Another lean-gate folder to measure, such as an older version's.
  [string]$Gate = ''
)
$ErrorActionPreference = 'Stop'

if ($Cli -eq '') {
  # The desktop app's newest bundled CLI, else `claude` on PATH.
  $found = Get-ChildItem "$env:APPDATA\Claude\claude-code\*\*\claude.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
  $Cli = if ($null -ne $found) { $found.FullName } else { 'claude' }
}
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$probe = Join-Path $repo 'scripts\probes\prompt-probe'
$gate = if ($Gate -ne '') { (Resolve-Path $Gate).Path } else { Join-Path $repo 'tare' }
$off = Join-Path $env:TEMP 'lean-gate-off.json'
'{"enabledPlugins":{"tare@tare":false}}' | Set-Content -Encoding ascii $off
$out = Join-Path $env:TEMP "lean-gate-check-reload-$Mode.json"
Remove-Item $out -ErrorAction SilentlyContinue
$env:PROMPT_PROBE_OUT = $out

$turns = @('Reply with the single word OK.')
if ($Mode -eq 'toggle') { $turns += "/lean on $Group all" }
if ($Mode -ne 'noreload') { $turns += '/reload-plugins' }
$turns += 'Reply with the single word OK again.'
$gateArgs = if ($Mode -eq 'nogate') { @() } else { @('--plugin-dir', $gate) }
$lines = $turns | ForEach-Object { @{ type = 'user'; message = @{ role = 'user'; content = $_ } } | ConvertTo-Json -Compress -Depth 4 }
$events = $lines | & $Cli -p --model $Model --settings $off --plugin-dir $probe @gateArgs --input-format stream-json --output-format stream-json --verbose
if ($Mode -eq 'toggle') { & $Cli -p --model $Model --settings $off --plugin-dir $gate "/lean off $Group all" | Out-Null }

$events | ForEach-Object { try { $_ | ConvertFrom-Json } catch { $null } } | Where-Object { $null -ne $_ -and $_.type -eq 'result' } |
  ForEach-Object { Write-Host "result: $("$($_.result)".Split("`n")[0])" }
$data = Get-Content -Raw -Encoding utf8 $out | ConvertFrom-Json
Write-Host "Composed: $(@($data.rows | Where-Object { $_.kind -eq 'compose' } | ForEach-Object { $_.note }) -join ' / ')"
Write-Host "Attachments: $(@($data.rows | Where-Object { $_.kind -eq 'attachment' } | ForEach-Object { "$($_.id)=$($_.chars)" }) -join ', ')"
$data.calls | ForEach-Object {
  [pscustomobject]@{ Model = $_.model; Uncached = $_.usage.input_tokens; Written = $_.usage.cache_creation_input_tokens; Read = $_.usage.cache_read_input_tokens }
} | Format-Table -AutoSize | Out-String | Write-Host
