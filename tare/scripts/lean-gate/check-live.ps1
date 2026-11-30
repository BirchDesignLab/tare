# Live check of lean-gate v1 in fresh headless sessions, measured by prompt-probe (the first request).
# Why: v1's done criteria are checked in a real session, not only in `claude plugin test`. The deferral run uses an
# inline --plugin-dir copy with the installed one disabled, so it has a store of its own and the user's on-list stays as is.
# Runs: no gate (baseline), the installed gate (the user's store), the inline gate with Artifact deferred everywhere.
# Usage: .\tare\scripts\lean-gate\check-live.ps1 [-Cli <claude.exe>] [-Model haiku]
param(
  [string]$Cli = '',
  [string]$Model = 'haiku'
)
$ErrorActionPreference = 'Stop'

if ($Cli -eq '') {
  # The desktop app's newest bundled CLI, else `claude` on PATH.
  $found = Get-ChildItem "$env:APPDATA\Claude\claude-code\*\*\claude.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
  $Cli = if ($null -ne $found) { $found.FullName } else { 'claude' }
}
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$probe = Join-Path $repo 'scripts\probes\prompt-probe'
$gate = Join-Path $repo 'tare'
# PowerShell 5.1 splits a native argument at its double quotes: write the settings to a file.
$off = Join-Path $env:TEMP 'lean-gate-off.json'
'{"enabledPlugins":{"tare@tare":false}}' | Set-Content -Encoding ascii $off

function Probe([string]$Name, [string[]]$Extra) {
  $out = Join-Path $env:TEMP "lean-gate-check-$Name.json"
  Remove-Item $out -ErrorAction SilentlyContinue
  $env:PROMPT_PROBE_OUT = $out
  & $Cli -p --model $Model --plugin-dir $probe @Extra 'Reply with the single word OK.' | Out-Null
  if (-not (Test-Path $out)) { throw "No probe output for ${Name}" }
  $data = Get-Content -Raw -Encoding utf8 $out | ConvertFrom-Json
  $u = ($data.calls | Select-Object -First 1).usage
  $artifact = $data.rows | Where-Object { $_.kind -eq 'tool' -and $_.id -eq 'Artifact' } | Select-Object -First 1
  $hooks = $data.rows | Where-Object { $_.kind -eq 'attachment' -and $_.id -like 'hook_*' }
  $delta = $data.rows | Where-Object { $_.kind -eq 'attachment' -and $_.id -eq 'deferred_tools_delta' } | Select-Object -First 1
  [pscustomobject]@{
    Run          = $Name
    InputTokens  = $u.input_tokens + $u.cache_creation_input_tokens + $u.cache_read_input_tokens
    Artifact     = if ($null -eq $artifact) { 'absent' } else { "$($artifact.chars) $($artifact.note)" }
    # The probe keeps the engine's own text and the answered length: a deferred built-in named adds its line.
    DeltaChars   = if ($null -eq $delta) { '-' } else { $delta.chars }
    HookChars    = ($hooks | ForEach-Object { $_.chars }) -join ','
  }
}

Write-Host "CLI: $Cli ($(& $Cli --version))"
$rows = @()
$rows += Probe 'no-gate' @('--settings', $off)
$rows += Probe 'installed' @()
$env:PROMPT_PROBE_OUT = ''
& $Cli -p --model $Model --settings $off --plugin-dir $gate '/lean defer Artifact all' | Write-Host
$rows += Probe 'inline-deferred' @('--settings', $off, '--plugin-dir', $gate)
# The model must still reach a deferred built-in: it loads it through ToolSearch by the name the notice gives.
$ask = 'Is a tool named Artifact listed as deferred? If so, call ToolSearch with query select:Artifact. Reply LOADED if the Artifact schema came back, NOT-LISTED if it is not listed, else MISSING.'
# --allowedTools takes every word after it, so the prompt goes in on stdin.
Write-Host "Deferred Artifact through ToolSearch: $($ask | & $Cli -p --model $Model --settings $off --plugin-dir $gate --allowedTools ToolSearch)"
& $Cli -p --model $Model --settings $off --plugin-dir $gate '/lean front Artifact all' | Write-Host
$rows | Format-Table -AutoSize | Out-String -Width 200 | Write-Host
