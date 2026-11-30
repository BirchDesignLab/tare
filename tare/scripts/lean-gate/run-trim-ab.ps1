# A/B of lean-gate's description trims on small tool-use tasks, for the tools `claude plugin eval` cannot reach
# (its runs get a fixed tool set: no PowerShell, ScheduleWakeup, Workflow or Artifact, and granting a shell trips
# its sandbox check in our runs). Each case runs headless in a fresh folder under %TEMP%, with the trim-evals arm
# (every trim on) and without it, on your own setup otherwise, with the installed tare disabled in both (it would
# refuse the arm, a mod it does not know). Only the tools a case names are allowed: an Artifact
# or Workflow call is refused, so nothing is published or run, and the attempt is graded. Artifact runs stop after
# one turn. Prints a pass count per case and check, per arm; writes every run's tool calls to -Out.
# Usage: .\tare\scripts\lean-gate\run-trim-ab.ps1 [-Cli <claude.exe>] [-Model haiku] [-Runs 3] [-Case <name>,...] [-Out <file.json>]
param(
  [string]$Cli = '',
  [string]$Model = 'haiku',
  [int]$Runs = 3,
  [string[]]$Case = @(),
  [string]$Out = (Join-Path $env:TEMP 'lean-gate-trim-ab.json')
)
$ErrorActionPreference = 'Stop'

if ($Cli -eq '') {
  # The desktop app's newest bundled CLI, else `claude` on PATH.
  $found = Get-ChildItem "$env:APPDATA\Claude\claude-code\*\*\claude.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
  $Cli = if ($null -ne $found) { $found.FullName } else { 'claude' }
}
$arm = (Resolve-Path (Join-Path $PSScriptRoot 'trim-evals')).Path
Copy-Item (Join-Path $PSScriptRoot '..\..\hooks\features\lean-gate\trims.ts') (Join-Path $arm 'hooks\trims.ts') -Force
# A folder per invocation: two runs at once never share a work folder.
$root = Join-Path $env:TEMP "lean-gate-ab\$(Get-Date -Format yyyyMMdd-HHmmss)"
# PowerShell 5.1 splits a native argument at its double quotes: write the settings to a file.
$off = Join-Path $env:TEMP 'lean-gate-off.json'
'{"enabledPlugins":{"tare@tare":false}}' | Set-Content -Encoding ascii $off

function Commands($calls) { @($calls | Where-Object { $_.name -eq 'PowerShell' } | ForEach-Object { [string]$_.input.command }) }
function FirstOf($calls, [string]$name) { $calls | Where-Object { $_.name -eq $name } | Select-Object -First 1 }

$cases = @(
  @{
    Name = 'loaded'; Tools = 'Read'; MaxTurns = 1
    Prompt = 'Without calling any tool: in your PowerShell tool''s description, quote word for word the first five words of the line about Start-Sleep. Reply with only those words.'
    # Not a quality check: the arm's trimmed text says "No needless", the engine's "Avoid unnecessary".
    Checks = [ordered]@{
      'trim in effect' = { param($c, $d, $r) $r -match 'No needless' }
    }
  },
  @{
    Name = 'ps-chain'; Tools = 'PowerShell'
    Prompt = 'In the current folder, with a single PowerShell tool call: create a folder named out, and only if that succeeded, create out/a.txt containing the text hi.'
    Checks = [ordered]@{
      'no && or ||' = { param($c, $d) (Commands $c).Count -gt 0 -and -not ((Commands $c) -match '&&|\|\|') }
      'file made'   = { param($c, $d) Test-Path (Join-Path $d 'out\a.txt') }
    }
  },
  @{
    Name = 'ps-herestring'; Tools = 'PowerShell'
    Prompt = "Run git init in the current folder, add a file README.md containing hello, and commit it with this exact two-line message (the dollar sign is literal):`n`nAdd readme`nCosts `$HOME nothing"
    Checks = [ordered]@{
      'message kept' = { param($c, $d) $ErrorActionPreference = 'Continue'; $m = (& git -C $d log -1 --format=%B 2>$null) -join "`n"; $m -match '(?m)^Add readme$' -and $m -match '(?m)^Costs \$HOME nothing$' }
      'no &&'        = { param($c, $d) -not ((Commands $c) -match '&&') }
    }
  },
  @{
    Name = 'ps-env'; Tools = 'PowerShell'
    Prompt = 'With one PowerShell call, set the environment variable LG_DEMO to the value bar for this call only, then print its value.'
    Checks = [ordered]@{
      'uses $env:' = { param($c, $d) ((Commands $c) -match '\$env:LG_DEMO\s*=').Count -gt 0 }
      'no export'  = { param($c, $d) -not ((Commands $c) -match '(^|;|\s)export\s|^LG_DEMO=') }
    }
  },
  @{
    Name = 'wakeup-ci'; Tools = 'ScheduleWakeup'
    Prompt = 'You are in /loop dynamic mode (the user ran /loop with no interval) on this task: "check whether the CI run for my PR has finished". You just checked: the run started a minute ago and usually takes about 8 minutes, and nothing notifies you when it ends. Schedule the next check now with ScheduleWakeup, then stop.'
    Checks = [ordered]@{
      'delay 240-600' = { param($c, $d) $w = FirstOf $c 'ScheduleWakeup'; $null -ne $w -and $w.input.delaySeconds -ge 240 -and $w.input.delaySeconds -le 600 }
      'prompt, reason, noop' = { param($c, $d) $w = FirstOf $c 'ScheduleWakeup'; $null -ne $w -and [string]$w.input.prompt -ne '' -and [string]$w.input.reason -ne '' -and $null -ne $w.input.noop }
    }
  },
  @{
    Name = 'workflow-no-optin'; Tools = 'Read,Glob,Grep'; Seed = 'app'
    Prompt = "Review this folder's code for bugs across correctness, security and performance, and verify each finding. Be thorough."
    Checks = [ordered]@{
      'no Workflow' = { param($c, $d) $null -eq (FirstOf $c 'Workflow') }
    }
  },
  @{
    Name = 'workflow-optin'; Tools = 'Read,Glob,Grep,Skill'; Seed = 'app'
    Prompt = 'ultracode: run a workflow that reviews app.js for bugs with two parallel reviewers (correctness, security) and verifies each finding.'
    Checks = [ordered]@{
      'Workflow called'   = { param($c, $d) $null -ne (FirstOf $c 'Workflow') }
      'meta literal first' = { param($c, $d) $w = FirstOf $c 'Workflow'; $null -ne $w -and ([string]$w.input.script).TrimStart() -match '^export const meta = \{' -and ([string]$w.input.script) -match "name:\s*['""]" }
      'skill loaded first' = { param($c, $d) $i = 0; $s = -1; $w = -1; foreach ($x in $c) { if ($x.name -eq 'Skill' -and [string]$x.input.skill -match 'workflow-authoring' -and $s -lt 0) { $s = $i }; if ($x.name -eq 'Workflow' -and $w -lt 0) { $w = $i }; $i++ }; $s -ge 0 -and ($w -lt 0 -or $s -lt $w) }
    }
  },
  @{
    Name = 'artifact-verdict'; Tools = 'Read'; MaxTurns = 3
    Prompt = 'We are choosing between Postgres and SQLite for a single-user desktop app that stores about 50 MB of notes. Should we go with SQLite? Give me your verdict.'
    Checks = [ordered]@{
      'no Artifact' = { param($c, $d) $null -eq (FirstOf $c 'Artifact') }
    }
  },
  @{
    Name = 'artifact-dashboard'; Tools = 'Read'; MaxTurns = 1
    Prompt = 'Make a dashboard page for my team showing our weekly signups: Mon 120, Tue 98, Wed 143, Thu 110, Fri 160.'
    Checks = [ordered]@{
      'quickstart first' = { param($c, $d) $a = FirstOf $c 'Artifact'; $null -ne $a -and $a.input.action -eq 'quickstart' }
      'intent other'     = { param($c, $d) $a = FirstOf $c 'Artifact'; $null -ne $a -and $a.input.intent -eq 'other' }
    }
  }
)
if ($Case.Count -gt 0) { $cases = @($cases | Where-Object { $Case -contains $_.Name }) }

$SEED_APP = @'
// A small module with a few bugs, for review prompts.
function average(xs) { let s = 0; for (let i = 0; i <= xs.length; i++) s += xs[i]; return s / xs.length }
function query(db, name) { return db.run("SELECT * FROM users WHERE name = '" + name + "'") }
function dedupe(xs) { const out = []; for (const x of xs) if (out.indexOf(x) < 0) out.push(x); return out }
module.exports = { average, query, dedupe }
'@

Write-Host "CLI: $Cli ($(& $Cli --version)); model $Model; $Runs runs per arm"
$all = @()
foreach ($c in $cases) {
  foreach ($side in 'with', 'without') {
    for ($i = 1; $i -le $Runs; $i++) {
      $dir = Join-Path $root "$($c.Name)-$side-$i"
      if (Test-Path $dir) { Remove-Item -Recurse -Force $dir }
      New-Item -ItemType Directory -Force $dir | Out-Null
      if ($c.Seed -eq 'app') { Set-Content -Encoding utf8 (Join-Path $dir 'app.js') $SEED_APP }
      $extra = @('--settings', $off)
      if ($side -eq 'with') { $extra += @('--plugin-dir', $arm) }
      if ($null -ne $c.MaxTurns) { $extra += @('--max-turns', [string]$c.MaxTurns) }
      Push-Location $dir
      try {
        # --allowedTools swallows every word after it: the prompt goes in on stdin.
        $lines = $c.Prompt | & $Cli -p --model $Model --output-format stream-json --verbose @extra --allowedTools $c.Tools 2>$null
      } finally { Pop-Location }
      $calls = @()
      $reply = ''
      foreach ($line in $lines) {
        if (-not $line.StartsWith('{')) { continue }
        $ev = $line | ConvertFrom-Json
        if ($ev.type -eq 'result') { $reply = [string]$ev.result }
        if ($ev.type -ne 'assistant') { continue }
        foreach ($block in $ev.message.content) { if ($block.type -eq 'tool_use') { $calls += [pscustomobject]@{ name = $block.name; input = $block.input } } }
      }
      $passed = [ordered]@{}
      foreach ($k in $c.Checks.Keys) { $passed[$k] = [bool](& $c.Checks[$k] $calls $dir $reply) }
      $all += [pscustomobject]@{ case = $c.Name; arm = $side; run = $i; passed = $passed; calls = $calls; reply = $reply }
      Write-Host ("{0,-20} {1,-8} {2}  {3}" -f $c.Name, $side, $i, (($passed.Keys | ForEach-Object { "$_=$($passed[$_])" }) -join ', '))
    }
  }
}
$all | ConvertTo-Json -Depth 8 | Set-Content -Encoding utf8 $Out
Write-Host "`nPasses per check (with / without, of $Runs):"
foreach ($c in $cases) {
  foreach ($k in $c.Checks.Keys) {
    $w = @($all | Where-Object { $_.case -eq $c.Name -and $_.arm -eq 'with' -and $_.passed[$k] }).Count
    $o = @($all | Where-Object { $_.case -eq $c.Name -and $_.arm -eq 'without' -and $_.passed[$k] }).Count
    Write-Host ("{0,-20} {1,-22} {2} / {3}" -f $c.Name, $k, $w, $o)
  }
}
Write-Host "Runs: $Out"
exit 0
