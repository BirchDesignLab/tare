# Runs one headless session with the prompt-probe mod and prints what its prompt is made of, largest first.
# Why: sizes the always-on prompt (skills, MCP, agents, tools, context) before lean-gate decides what to switch off.
# Needs a CLI new enough for hooks modules (2.1.308+); the default is the newest one the desktop app holds.
# -PluginDir loads more plugins beside the probe, e.g. -PluginDir mods\lean-gate to measure what the gate keeps out.
# Usage: .\scripts\probes\run-prompt-probe.ps1 [-Cli <claude.exe>] [-Model haiku] [-Out <file.json>] [-Top 30] [-PluginDir <dir>,...]
param(
  [string]$Cli = '',
  [string]$Model = 'haiku',
  [string]$Out = (Join-Path $env:TEMP "prompt-probe-$(Get-Date -Format yyyyMMdd-HHmmss).json"),
  [int]$Top = 30,
  [string[]]$PluginDir = @()
)
$ErrorActionPreference = 'Stop'

if ($Cli -eq '') {
  $Cli = (Get-ChildItem "$env:APPDATA\Claude\claude-code\*\*\claude.exe" | Sort-Object LastWriteTime | Select-Object -Last 1).FullName
}
$probe = Join-Path $PSScriptRoot 'prompt-probe'
$env:PROMPT_PROBE_OUT = $Out
Write-Host "CLI: $Cli ($(& $Cli --version))"
$extra = @($PluginDir | ForEach-Object { '--plugin-dir'; (Resolve-Path $_).Path })
& $Cli -p --model $Model --plugin-dir $probe @extra 'Reply with the single word OK.' | Out-Null
if (-not (Test-Path $Out)) { throw "No probe output at ${Out}: the probe did not load (run the CLI with --debug to see why)." }

$data = Get-Content -Raw -Encoding utf8 $Out | ConvertFrom-Json
$first = $data.calls | Select-Object -First 1
if ($null -ne $first -and $null -ne $first.usage) {
  $u = $first.usage
  $sent = $u.input_tokens + $u.cache_creation_input_tokens + $u.cache_read_input_tokens
  Write-Host "First call: $sent input tokens ($($u.cache_creation_input_tokens) written to cache, $($u.cache_read_input_tokens) read), model $($first.model)"
}

Write-Host "`nBy kind (tokens estimated at 4 characters each):"
$data.rows | Group-Object kind | ForEach-Object {
  $chars = ($_.Group | Measure-Object chars -Sum).Sum
  [pscustomobject]@{ Kind = $_.Name; Count = $_.Count; Chars = $chars; EstTokens = [math]::Round($chars / 4) }
} | Sort-Object Chars -Descending | Format-Table -AutoSize

Write-Host "Largest $Top parts:"
$data.rows | Where-Object { $_.kind -ne 'tool-list' } | Sort-Object chars -Descending | Select-Object -First $Top |
  Format-Table kind, id, chars, note -AutoSize | Out-String -Width 220 | Write-Host
Write-Host "Full rows: $Out"
