# Type-checks a plugin folder with a hooks module (a "mod" in the engine's words: hooks, types, tests) against the
# engine's hooks API declarations. The file keeps its name; the argument is the plugin folder, here `tare`.
# Why: an installed folder-marketplace plugin never gets .claude-plugin/types/ laid beside it, so `tsc -p <plugin folder>` has no
# base config there. This uses the laid types when present, else the newest claude-code.d.ts the plugin-authoring
# skill wrote (load that skill once in a session to get one).
# Usage: .\scripts\typecheck-mod.ps1 tare [-Tsc <path to tsc.js, tsc.cmd or tsc>]
# tsc is found via -Tsc, else `npx --no-install tsc` (a local typescript), else `tsc` on PATH.
param(
  [Parameter(Mandatory = $true)][string]$Mod,
  [string]$Tsc
)
$ErrorActionPreference = 'Stop'

# Returns a script block that runs tsc with the given args; throws if none is found.
function Resolve-Tsc {
  if ($Tsc) {
    if (-not (Test-Path $Tsc)) { throw "-Tsc path not found: $Tsc" }
    $full = (Resolve-Path $Tsc).Path
    if ($full -match '\.[cm]?js$') { return { node $full @args }.GetNewClosure() }
    return { & $full @args }.GetNewClosure()
  }
  $npx = Get-Command npx -ErrorAction SilentlyContinue
  if ($npx) {
    & $npx.Source --no-install tsc --version *> $null
    if ($LASTEXITCODE -eq 0) { return { & $npx.Source --no-install tsc @args }.GetNewClosure() }
  }
  $onPath = Get-Command tsc -ErrorAction SilentlyContinue
  if ($onPath) { return { & $onPath.Source @args }.GetNewClosure() }
  throw 'tsc not found: pass -Tsc <path to tsc>, install typescript locally (npm i -D typescript), or put tsc on PATH.'
}
$runTsc = Resolve-Tsc
$tmp = [IO.Path]::GetTempPath()

$dir = (Resolve-Path $Mod).Path
if (Test-Path (Join-Path $dir '.claude-plugin\types\tsconfig.json')) {
  & $runTsc -p $dir
  exit $LASTEXITCODE
}
$api = Get-ChildItem (Join-Path $tmp 'claude\bundled-skills\*\*\plugin-authoring\types\claude-code.d.ts') -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime | Select-Object -Last 1
if ($null -eq $api) { throw 'No hooks API declarations found: load the plugin-authoring skill in a session first.' }

$config = Join-Path $tmp "typecheck-$(Split-Path $dir -Leaf).json"
$include = @($api.FullName) + @('hooks', 'types', 'tests' | ForEach-Object { Join-Path $dir $_ } | Where-Object { Test-Path $_ })
@{
  compilerOptions = @{
    target = 'es2023'; lib = @('es2023'); module = 'esnext'; moduleResolution = 'bundler'; strict = $true
    noUncheckedIndexedAccess = $true; noEmit = $true; skipLibCheck = $true; jsx = 'react'; jsxFactory = 'h'
    jsxFragmentFactory = 'Fragment'; types = @()
  }
  include = @($include | ForEach-Object { $_ -replace '\\', '/' })
} | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 $config
Write-Host "API: $($api.FullName)"
& $runTsc -p $config
exit $LASTEXITCODE
