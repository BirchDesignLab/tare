import { describe, expect, test } from 'claude-code/testing'

import { hasOptOut, isRunner, troubled } from '../../hooks/features/condense/patterns'

describe('runners', () => {
  const yes: [string, 'Bash' | 'PowerShell'][] = [
    ['npm test', 'Bash'],
    ['npm t', 'Bash'],
    ['npm run build', 'Bash'],
    ['npm run test:unit -- --coverage', 'Bash'],
    ['npm run lint', 'Bash'],
    ['npm run typecheck', 'Bash'],
    ['pnpm test', 'Bash'],
    ['pnpm build', 'Bash'],
    ['pnpm -r run build', 'Bash'],
    ['pnpm --filter web test', 'Bash'],
    ['pnpm exec vitest run', 'Bash'],
    ['yarn test', 'Bash'],
    ['yarn build', 'Bash'],
    ['yarn jest src', 'Bash'],
    ['bun test', 'Bash'],
    ['bun run build', 'Bash'],
    ['node --test', 'Bash'],
    ['node --test tests/', 'Bash'],
    ['npx vitest run', 'Bash'],
    ['vitest --run src/a.test.ts', 'Bash'],
    ['npx jest --ci', 'Bash'],
    ['./node_modules/.bin/jest', 'Bash'],
    ['pytest -q', 'Bash'],
    ['python -m pytest tests', 'Bash'],
    ['uv run pytest', 'Bash'],
    ['cargo test', 'Bash'],
    ['cargo build --release', 'Bash'],
    ['cargo clippy', 'Bash'],
    ['go test ./...', 'Bash'],
    ['dotnet test', 'Bash'],
    ['dotnet build -c Release', 'Bash'],
    ['tsc --noEmit', 'Bash'],
    ['npx tsc -p .', 'Bash'],
    ['eslint .', 'Bash'],
    ['claude plugin test tare', 'Bash'],
    ['cd web && npm test', 'Bash'],
    ['CI=1 npm test', 'Bash'],
    ['npm test 2>&1', 'Bash'],
    ['npm run build && npm test', 'Bash'],
    ['cd C:\\repo; npm test', 'PowerShell'],
    ['$env:CI = "1"; dotnet test', 'PowerShell'],
    ['npm.cmd test', 'PowerShell'],
    ['dotnet.exe build', 'PowerShell'],
  ]
  for (const [cmd, tool] of yes) test(`runner: ${cmd}`, () => expect(isRunner(cmd, tool)).toBe(true))

  const no: [string, 'Bash' | 'PowerShell'][] = [
    ['git log', 'Bash'],
    ['git diff', 'Bash'],
    ['ls -R', 'Bash'],
    ['cat out.log', 'Bash'],
    ['find . -name "*.ts"', 'Bash'],
    ['npm install', 'Bash'],
    ['npm run dev', 'Bash'],
    ['npm run start', 'Bash'],
    ['cargo run', 'Bash'],
    ['go run .', 'Bash'],
    ['dotnet run', 'Bash'],
    ['node script.js', 'Bash'],
    ['node --test-reporter=spec x.js', 'Bash'],
    ['pytest --collect-only', 'Bash'],
    ['jest --listTests', 'Bash'],
    ['jest --watch', 'Bash'],
    ['tsc --showConfig', 'Bash'],
    ['tsc --listFiles', 'Bash'],
    ['dotnet test --list-tests', 'Bash'],
    ['go test -list .', 'Bash'],
    ['eslint --print-config a.ts', 'Bash'],
    ['claude plugin validate tare', 'Bash'],
    ['npm test | tail -20', 'Bash'],
    ['npm test || true', 'Bash'],
    ['npm test; echo done', 'Bash'],
    ['npm test & wait', 'Bash'],
    ['npm test > out.txt', 'Bash'],
    ['echo $(npm test)', 'Bash'],
    ['npm run "build"', 'Bash'],
    ['npm test; git status', 'PowerShell'],
    ['dotnet test | Select-Object -Last 20', 'PowerShell'],
    ['& npm test', 'PowerShell'],
    ['', 'Bash'],
  ]
  for (const [cmd, tool] of no) test(`not a runner: ${cmd || '(empty)'}`, () => expect(isRunner(cmd, tool)).toBe(false))
})

test('opt-out marker', () => {
  expect(hasOptOut('npm test # condense-off')).toBe(true)
  expect(hasOptOut('npm test #condense-off')).toBe(true)
  expect(hasOptOut('npm test')).toBe(false)
})

test('troubled: failure and warning lines in a run that exited 0', () => {
  expect(troubled('FAIL src/a.test.ts')).toBe(true)
  expect(troubled('== 1 failed, 20 passed ==')).toBe(true)
  expect(troubled('warning: unused import')).toBe(true)
  expect(troubled('error[E0308]: mismatched types')).toBe(true)
  expect(troubled('\u2716 2 problems (0 errors, 2 warnings)')).toBe(true)
  expect(troubled(' \u00d7 adds (3 ms)')).toBe(true)
  expect(troubled('Build succeeded.\n    3 Warning(s)\n    0 Error(s)')).toBe(true)
  expect(troubled('Tests: 40 passed, 40 total')).toBe(false)
  expect(troubled('== 20 passed in 1.2s ==')).toBe(false)
  expect(troubled('Build succeeded.\n    0 Warning(s)\n    0 Error(s)')).toBe(false)
  expect(troubled('test result: ok. 12 passed; 0 failed; 0 ignored')).toBe(false)
  expect(troubled('\u2713 adds (3 ms)')).toBe(false)
})
