# Operations runbook

Everything here assumes the repository is checked out and the Azure CLI is
signed in (`az login`) for manual operations. Pipelines use OIDC and never store
a service-principal password.

## One-time Azure and GitHub bootstrap

1. Create a resource group per environment (example `subs-prod`).
2. Register an Entra ID application (or use a managed identity) for GitHub
   Actions and add a **federated credential** trusted for this repository's
   `main` branch and the `production` environment. Use the `repo:<org>/<repo>:environment:production`
   subject for the production environment.
3. Assign the app the `Contributor` role on the resource group (and
   `User Access Administrator` if it must create role assignments).
4. Create a GitHub environment named `production` with required reviewers and
   these **environment secrets**:

   | Secret | Purpose |
   | --- | --- |
   | `AZURE_CLIENT_ID` | Federated app/client ID |
   | `AZURE_TENANT_ID` | Entra tenant ID |
   | `AZURE_SUBSCRIPTION_ID` | Target subscription |
   | `SQL_ADMIN_PASSWORD` | SQL administrator password (never committed) |
   | `MIGRATE_KEY` | Shared secret for the migration endpoint |
   | `ALERT_EMAIL` | Budget and alert recipient |

5. Create these **environment variables**: `AZURE_RESOURCE_GROUP` (for example
   `subs-prod`) and `AZURE_LOCATION` (for example `westus2`).

## Deployment

Merge to `main` (or run the `deploy` workflow manually). Stages are ordered:

1. **build** — install, lint, type-check, tests, client build, API bundle.
2. **infrastructure** — validate Bicep, deploy `infra/main.bicep`.
3. **deploy-api** — upload `api/deploy` to the Flex Consumption Function App.
4. **migrate** — `POST /api/admin/migrate` through the Function hostname.
5. **deploy-spa** — upload `dist` to the Static Web App.
6. **smoke** — `GET /api/health` and `GET /api/bootstrap` through the SWA URL.

A failed stage stops later stages (for example, a failed migration prevents the
SPA from deploying).

### Manual infrastructure deploy

```bash
export SQL_ADMIN_PASSWORD='...'
export MIGRATE_KEY="$(openssl rand -hex 32)"
export ALERT_EMAIL='ops@example.com'

az deployment group create \
  --resource-group subs-prod \
  --template-file infra/main.bicep \
  --parameters infra/environments/prod.bicepparam \
  --parameters location=westus2
```

The `.bicepparam` file reads `SQL_ADMIN_PASSWORD`, `MIGRATE_KEY`, and
`ALERT_EMAIL` from the environment and never stores them in source control.

Success signal: command exits 0 and prints outputs such as
`staticWebAppHostName` and `functionAppHostName`. `az deployment group show -g
subs-prod -n main --query properties.outputs` returns the same values.

### Manual migration

```bash
curl -fsS -X POST "https://<functionAppHostName>/api/admin/migrate" \
  -H "x-migrate-key: $MIGRATE_KEY"
```

Success signal: `{"applied":[...]}`. `{"applied":[]}` means already current.

## Smoke checks

```bash
curl -fsS https://<staticWebAppHostName>/api/health
# {"status":"ok","database":"ok"}

curl -fsS https://<staticWebAppHostName>/api/bootstrap
# {"teams":...
```

A deep link such as `https://<host>/teams/<id>` must load the SPA (the
`navigationFallback` excludes `/api/*`).

## Two-browser verification

1. Open the deployed app in two browsers (or one normal and one private window).
2. In browser A, create a team, add six players, create a game, and start it.
3. Refresh browser B; the team, roster, and game must appear.
4. In browser B, advance a shift and make an injury sub; refresh browser A and
   confirm it converges to the same state.
5. Confirm the PWA is installable and that stopping the API shows the offline
   banner and blocks saves.

Record the date, commit SHA, and result here:

- _Not yet performed against a deployed environment._

## Backup and restore

Azure SQL automatically takes backups. Serverless databases retain
point-in-time restore (PITR) for the configured retention period (default 7 days;
adjust with the `shortTermRetentionPolicy` if a longer window is required).

Restore to a new database (never overwrite production in place):

```bash
az sql db restore \
  --resource-group subs-prod \
  --server <sqlServerName> \
  --name subs \
  --dest-name subs-restore-$(date +%Y%m%d%H%M) \
  --time "2026-01-01T12:00:00Z"
```

Success signal: the new `subs-restore-*` database exists and `SELECT COUNT(*)`
on `Teams` matches expectations.

## Data reset (destructive)

Only for the dev environment or an explicit user request:

```bash
export SQL_CONNECTION_STRING="Server=tcp:<fqdn>,1433;Database=subs;User ID=subsadmin;Password=...;Encrypt=true"
npm run db:migrate   # ensures schema exists
```

Then delete teams through the app or run, in order, `DELETE FROM dbo.Teams`
(cascades to players, games, segments, shifts, splits). Do **not** drop
`SchemaVersions`; that re-runs migrations.

## Rollback

Use the `rollback` workflow with the deploy run ID whose artifacts you want to
restore. It downloads the retained `client-<run_id>` and `api-<run_id>`
artifacts, redeploys the API and SPA, and checks health.

```bash
gh workflow run rollback.yml -f run_id=<deploy-run-id> -f environment=production
```

Success signal: the `verify` job passes and `/api/health` returns `ok`.

Manual equivalent:

```bash
# API
az functionapp deployment source config-zip -g subs-prod -n <functionAppName> --src api.zip
# SPA: re-run Azure/static-web-apps-deploy with the previous dist artifact
```

### Rollback rehearsal

- _Not yet rehearsed. Rehearse in dev before relying on this in production and
  record the run ID and result here._

## Cost monitoring

- A resource-group budget (`infra/modules/budget.bicep`) alerts at 80% actual
  and 100% forecasted spend to `ALERT_EMAIL`.
- SQL serverless auto-pauses after 60 minutes idle (`autoPauseDelay: 60`,
  `minCapacity: 0.5`). Expect a short cold-start on the first request after
  idle.
- Static Web Apps Standard and Flex Consumption scale to zero when unused.

Record actual monthly spend and any SKU changes here:

- _Not yet measured._

## Logs

- Application Insights: function requests, failures, and dependencies.
- `az functionapp log tail -g subs-prod -n <functionAppName>` for live host logs.
- `az monitor app-insights query` for KQL over `requests` and `exceptions`.
