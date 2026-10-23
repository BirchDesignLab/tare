# Type-checks a mod folder (hooks, types, tests) against the engine's hooks API declarations.
# Why: an installed folder-marketplace mod never gets .claude-plugin/types/ laid beside it, so `tsc -p <mod>` has no
# base config there. This uses the laid types when present, else the newest claude-code.d.ts the plugin-authoring
# skill wrote (load that skill once in a session to get one).
# Usage: .\scripts\typecheck-mod.ps1 mods\lean-gate [-Tsc <path to tsc>]
param(
  [Parameter(Mandatory = $true)][string]$Mod,
  [string]$Tsc = 'C:\git\queryModule\node_modules\typescript\bin\tsc'
)
$ErrorActionPreference = 'Stop'

$dir = (Resolve-Path $Mod).Path
if (Test-Path (Join-Path $dir '.claude-plugin\types\tsconfig.json')) {
  node $Tsc -p $dir
  exit $LASTEXITCODE
}
$api = Get-ChildItem "$env:TEMP\claude\bundled-skills\*\*\plugin-authoring\types\claude-code.d.ts" -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime | Select-Object -Last 1
if ($null -eq $api) { throw 'No hooks API declarations found: load the plugin-authoring skill in a session first.' }

$config = Join-Path $env:TEMP "typecheck-$(Split-Path $dir -Leaf).json"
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
node $Tsc -p $config
exit $LASTEXITCODE
