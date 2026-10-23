# Dumps the built-in tool descriptions of one headless session to a JSON file, through the describe-dump mod.
# Why: lean-gate's trimmed descriptions are written against these texts; rerun after a CLI update to see what moved.
# Usage: .\mods\lean-gate\scripts\dump-descriptions.ps1 [-Cli <claude.exe>] [-Out <file.json>] [-PluginDir <dir>,...]
param(
  [string]$Cli = '',
  [string]$Out = (Join-Path $env:TEMP 'lean-gate-descriptions.json'),
  [string[]]$PluginDir = @()
)
$ErrorActionPreference = 'Stop'

if ($Cli -eq '') {
  $Cli = (Get-ChildItem "$env:APPDATA\Claude\claude-code\*\*\claude.exe" | Sort-Object LastWriteTime | Select-Object -Last 1).FullName
}
Remove-Item $Out -ErrorAction SilentlyContinue
$env:DESCRIBE_DUMP_OUT = $Out
$extra = @($PluginDir | ForEach-Object { '--plugin-dir'; (Resolve-Path $_).Path })
& $Cli -p --model haiku --plugin-dir (Join-Path $PSScriptRoot 'describe-dump') @extra 'Reply with the single word OK.' | Out-Null
$env:DESCRIBE_DUMP_OUT = ''
if (-not (Test-Path $Out)) { throw "No dump at ${Out}: the mod did not load." }
$data = Get-Content -Raw -Encoding utf8 $Out | ConvertFrom-Json
$data.PSObject.Properties | ForEach-Object {
  [pscustomobject]@{ Tool = $_.Name; Chars = $_.Value.description.Length; Provider = $_.Value.provider; Deferred = $_.Value.isDeferred }
} | Sort-Object Chars -Descending | Format-Table -AutoSize | Out-String -Width 160 | Write-Host
Write-Host "Full texts: $Out"
