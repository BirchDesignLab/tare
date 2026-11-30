# Runs the az calls radar's Azure DevOps provider makes, against a real organization, and saves each answer.
# radar's Azure parsers were written from Microsoft's documented output and a stand-in (fake-az.mjs), never a live
# org: compare what this saves with the fixtures in tare/tests/radar/azure.test.ts.
#
# The output holds your organization's data: it goes to a folder outside the repo by default. Do not commit it.
#
#   tare\scripts\radar\azure-check.ps1 -Org contoso -Project "Web App" -Repository web -Branch feat/x -PullRequest 41

param(
  [Parameter(Mandatory)][string]$Org,
  [Parameter(Mandatory)][string]$Project,
  [Parameter(Mandatory)][string]$Repository,
  [Parameter(Mandatory)][string]$Branch,
  [int]$PullRequest = 0,
  [string]$Out = (Join-Path $env:TEMP "tare-azure-check")
)

$orgUrl = "https://dev.azure.com/$Org"
New-Item -ItemType Directory -Force $Out | Out-Null

function Save-Call([string]$Name, [string[]]$Arguments) {
  Write-Host "> az $($Arguments -join ' ')"
  $started = Get-Date
  $text = & az @Arguments 2>&1 | Out-String
  $seconds = [math]::Round(((Get-Date) - $started).TotalSeconds, 1)
  Set-Content -Encoding utf8 (Join-Path $Out "$Name.txt") $text
  Write-Host "  exit $LASTEXITCODE, ${seconds}s, saved $Name.txt"
}

Save-Call '1-extension' @('extension', 'show', '--name', 'azure-devops', '--query', 'version', '-o', 'tsv')
Save-Call '2-project' @('devops', 'project', 'show', '--project', $Project, '--org', $orgUrl, '-o', 'json')
Save-Call '3-whoami' @('devops', 'invoke', '--area', 'Location', '--resource', 'connectionData', '--org', $orgUrl, '--api-version', '7.1-preview', '-o', 'json')
Save-Call '4-pr-list' @('repos', 'pr', 'list', '--source-branch', "refs/heads/$Branch", '--status', 'active', '--org', $orgUrl, '--project', $Project, '--repository', $Repository, '-o', 'json')
if ($PullRequest -gt 0) {
  Save-Call '5-pr-policy' @('repos', 'pr', 'policy', 'list', '--id', "$PullRequest", '--org', $orgUrl, '-o', 'json')
  Save-Call '6-pr-threads' @('devops', 'invoke', '--area', 'git', '--resource', 'pullRequestThreads', '--route-parameters', "project=$Project", "repositoryId=$Repository", "pullRequestId=$PullRequest", '--org', $orgUrl, '--api-version', '7.1', '-o', 'json')
} else {
  Write-Host "  no -PullRequest given: skipping the policy and thread calls"
}
Save-Call '7-runs' @('pipelines', 'runs', 'list', '--branch', "refs/heads/$Branch", '--top', '3', '--org', $orgUrl, '--project', $Project, '-o', 'json')

Write-Host "Saved to $Out. Calls 3 and 6 are the least certain: note whether they exit 0."
