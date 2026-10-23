# Starts an interactive session with radar answered by scripts/fake-gh.mjs, to see a wake-up turn without pushing.
# Why: a real wake-up needs CI to finish on a pushed branch. Here the PR's checks come from a state file: start the
# session, send one prompt, let it go idle, then flip the pending check to COMPLETED in the state file. Within a
# minute or so radar should start a turn of its own ("radar: CI on PR #841 ... finished").
# Usage: .\mods\radar\scripts\live-wake.ps1 -State <state json> [-Repo C:\git\queryModule] [-Model haiku]
# The repo needs a branch with an upstream (radar reads gh only then); nothing in it is changed.
param(
  [Parameter(Mandatory = $true)][string]$State,
  [string]$Repo = 'C:\git\queryModule',
  [string]$Model = 'haiku',
  [string]$Prompt = 'Say hi in one word.'
)
$ErrorActionPreference = 'Stop'
$mod = Split-Path $PSScriptRoot -Parent
$env:RADAR_GH = "node $(Join-Path $PSScriptRoot 'fake-gh.mjs')"
$env:FAKE_GH_STATE = (Resolve-Path $State).Path
Set-Location $Repo
claude --plugin-dir $mod --model $Model $Prompt
