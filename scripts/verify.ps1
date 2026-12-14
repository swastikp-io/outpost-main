$ErrorActionPreference = "Stop"

Write-Host "=== 1. Formatting check ===" -ForegroundColor Cyan
pnpm format:check
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "=== 2. Build workspace packages ===" -ForegroundColor Cyan
pnpm --filter ./packages/* build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "=== 3. TypeScript lint ===" -ForegroundColor Cyan
pnpm lint
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "=== 4. TypeScript typecheck ===" -ForegroundColor Cyan
pnpm typecheck
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "=== 5. TypeScript tests ===" -ForegroundColor Cyan
pnpm test:ts
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "=== 6. TypeScript & Vite full build ===" -ForegroundColor Cyan
pnpm build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "=== 7. Python agents lint (ruff) ===" -ForegroundColor Cyan
pnpm lint:agents
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "=== 8. Python agents typecheck (mypy) ===" -ForegroundColor Cyan
pnpm typecheck:agents
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "=== 9. Python agents tests (pytest) ===" -ForegroundColor Cyan
pnpm test:agents
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "All Outpost checks passed!" -ForegroundColor Green
