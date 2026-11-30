# Live check of the description trims: the first request's input tokens with the trims off and on, measured by
# prompt-probe in fresh headless sessions. The gate runs as an inline --plugin-dir copy with the installed one disabled,
# so it has a store of its own and the user's on-list stays as is. It turns the trims off again at the end.
# Usage: .\tare\scripts\lean-gate\check-trims.ps1 [-Cli <claude.exe>] [-Model haiku] [-Gate <tare folder>] [-Runs 2] [-Repo <genericBuildTools>]
param(
  [string]$Cli = '',
  [string]$Model = 'haiku',
  [string]$Gate = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path,
  [int]$Runs = 2,
  [string]$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
)
$ErrorActionPreference = 'Stop'

if ($Cli -eq '') {
  # The desktop app's newest bundled CLI, else `claude` on PATH.
  $found = Get-ChildItem "$env:APPDATA\Claude\claude-code\*\*\claude.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
  $Cli = if ($null -ne $found) { $found.FullName } else { 'claude' }
}
$probe = Join-Path $Repo 'scripts\probes\prompt-probe'
# PowerShell 5.1 splits a native argument at its double quotes: write the settings to a file.
$off = Join-Path $env:TEMP 'lean-gate-off.json'
'{"enabledPlugins":{"tare@tare":false}}' | Set-Content -Encoding ascii $off
$common = @('--settings', $off, '--plugin-dir', $Gate)

function Probe([string]$Name) {
  $out = Join-Path $env:TEMP "lean-gate-trims-$Name.json"
  Remove-Item $out -ErrorAction SilentlyContinue
  $env:PROMPT_PROBE_OUT = $out
  & $Cli -p --model $Model --plugin-dir $probe @common 'Reply with the single word OK.' | Out-Null
  $env:PROMPT_PROBE_OUT = ''
  if (-not (Test-Path $out)) { throw "No probe output for ${Name}" }
  $data = Get-Content -Raw -Encoding utf8 $out | ConvertFrom-Json
  $u = ($data.calls | Select-Object -First 1).usage
  $tools = $data.rows | Where-Object { $_.kind -eq 'tool' -and $_.id -in @('Artifact', 'PowerShell', 'Agent', 'Workflow', 'ScheduleWakeup') }
  [pscustomobject]@{
    Run         = $Name
    InputTokens = $u.input_tokens + $u.cache_creation_input_tokens + $u.cache_read_input_tokens
    ToolChars   = ($tools | Measure-Object chars -Sum).Sum
  }
}

Write-Host "CLI: $Cli ($(& $Cli --version)); gate: $Gate"
$rows = @()
# The inline copy's own store has every mod off: the probe must be on to load beside it.
& $Cli -p --model $Model @common '/lean on mod:prompt-probe all' | Write-Host
& $Cli -p --model $Model @common '/lean untrim all' | Write-Host
for ($i = 1; $i -le $Runs; $i++) { $rows += Probe "full-$i" }
& $Cli -p --model $Model @common '/lean trim all' | Write-Host
for ($i = 1; $i -le $Runs; $i++) { $rows += Probe "trimmed-$i" }
& $Cli -p --model $Model @common '/lean untrim all' | Write-Host
$rows | Format-Table -AutoSize | Out-String -Width 200 | Write-Host
