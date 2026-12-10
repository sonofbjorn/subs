# Subs

Lineup planning for youth basketball. Coaches create a team and roster, configure a
game, and Subs generates fair playing-time shifts. During games you can advance
shifts, make emergency injury substitutions, and rebalance the roster while
completed shifts stay untouched.

This version is **cloud-hosted and multi-user**: every team, roster, and game is
shared through a central API. There are no user accounts in v1, so anyone with the
URL can view and edit the shared data. See `docs/security.md`.

## Architecture

| Layer | Technology |
| --- | --- |
| Web app | React 19 + Vite 8 + Tailwind v4, hosted on Azure Static Web Apps (Standard) |
| API | Azure Functions v4 (Node 20, Flex Consumption) linked to the Static Web App |
| Data | Azure SQL Database serverless, reached through a private endpoint |
| Secrets | Azure Key Vault referenced by the Function's managed identity |
| Shared code | npm workspace `shared/` (types, Zod schemas, lineup algorithm) |
| Monitoring | Application Insights + Log Analytics |
| Infrastructure | Bicep in `infra/`, deployed by GitHub Actions with OIDC |

Data lives only on the server. The app is **online-only for edits**: reads are
fetched from the API and writes require connectivity. The PWA still installs and
precaches its shell, but it never serves stale API data.

Repository layout:

```
src/            React client
shared/         @subs/shared domain types, schemas, lineup algorithm
api/            Azure Functions HTTP API (@subs/api)
db/             SQL migrations and migration runner
infra/          Bicep modules and environment parameters
.github/        CI, deploy, and rollback workflows
docs/           API reference, runbook, security, topology notes
openspec/       Change proposal, design, specs, and tasks
```

## Prerequisites

- Node.js 20
- npm 10+
- Docker Desktop (optional, for local SQL Server)
- Azure Functions Core Tools v4 (`func`) for running the API locally
- An Azure subscription for deployment

## Local development

Install dependencies once from the repository root:

```bash
npm install
```

Start SQL Server, apply migrations, then run the API and client in separate
terminals.

```bash
# 1. Local SQL Server
docker compose up -d

# 2. Connection string for local work
#    PowerShell
$env:SQL_CONNECTION_STRING = "Server=localhost,1433;Database=subs;User Id=sa;Password=Your_password123;TrustServerCertificate=true;Encrypt=false"

# 3. Apply migrations
npm run db:migrate

# 4. API (http://localhost:7071)
cp api/local.settings.example.json api/local.settings.json   # first time only
npm run dev:api

# 5. Client (http://localhost:5173)
npm run dev
```

The Vite dev server proxies `/api` to `http://localhost:7071`, so no CORS
configuration is needed.

Useful commands:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Vite client dev server |
| `npm run dev:api` | Azure Functions host |
| `npm test` | Client + shared unit tests |
| `npm run test:api` | API and migration tests |
| `npm run lint` | ESLint |
| `npx tsc -b` | Client/shared type-check |
| `npx tsc -p api/tsconfig.json` | API type-check |
| `npm run build` | Production client build |
| `npm run build:api` | Bundle the API into `api/deploy` |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:dry-run` | List pending migrations without applying |

### Integration tests

API integration tests need a disposable SQL database. They are skipped when no
connection string is present.

```bash
$env:TEST_SQL_CONNECTION_STRING = "Server=localhost,1433;Database=subs_test;User Id=sa;Password=Your_password123;TrustServerCertificate=true;Encrypt=false"
npm run test:api
```

## Configuration

| Variable | Where | Purpose |
| --- | --- | --- |
| `SQL_CONNECTION_STRING` | API app settings / `api/local.settings.json` | SQL connection. In Azure this is a Key Vault reference. |
| `MIGRATE_KEY` | API app settings / pipeline secret | Shared secret for the in-VNet migration endpoint. |
| `VITE_API_BASE_URL` | Client build (optional) | Overrides the API base URL. Leave unset when the API is linked to the Static Web App. |

Never commit `api/local.settings.json` or real secrets.

## Deployment

Deployment runs from `.github/workflows/deploy.yml` on pushes to `main` (or
manually). Stages are ordered with `needs:`: build → infrastructure → API →
migrations → SPA → smoke checks. Production uses a protected GitHub environment,
so it waits for reviewer approval.

One-time setup (federated credential, environment secrets, resource-group
bootstrap) and rollback steps are documented in `docs/runbook.md`.

## More documentation

- `docs/api.md` — HTTP endpoints and payloads
- `docs/runbook.md` — deploy, smoke checks, backup/restore, rollback, cost
- `docs/security.md` — accepted v1 risks and the future auth path
- `docs/azure-topology.md` — hosting topology and regional notes
