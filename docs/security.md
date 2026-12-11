# Security model (v1)

## Accepted risk: no authentication

Version 1 has **no user accounts and no authentication**. The API is anonymous and
every visitor shares one dataset.

Anyone who has the Static Web App URL can:

- read all teams, player names, jersey numbers, games, and lineups;
- create, rename, and delete any team or player;
- create and run games, including roster and injury changes.

This is an intentional v1 decision to ship quickly, not an oversight. Treat the
data as public. Do not enter sensitive personal information (for example full
addresses, medical details, or contact information) into the app.

### Mitigations already in place

- **Transport**: Static Web Apps and Functions enforce HTTPS only.
- **No committed secrets**: the SQL connection string lives in Key Vault and is
  read through the Function's managed identity. The repo contains no
  credentials.
- **Network isolation**: Azure SQL has `publicNetworkAccess: Disabled` and is
  reachable only through a private endpoint from the Functions VNet. The
  migration endpoint is reachable only from inside the VNet (or by something
  that can reach the Function, which still needs `MIGRATE_KEY`).
- **Migration endpoint**: protected by a constant-time comparison against
  `MIGRATE_KEY` and returns `404` when the key is unset.
- **Headers**: `public/staticwebapp.config.json` sets CSP, `X-Frame-Options:
  DENY`, `X-Content-Type-Options: nosniff`, a strict referrer policy, and a
  restrictive permissions policy.
- **Validation**: all request bodies are validated with Zod before touching SQL.
  Queries use parameterised statements.
- **Least privilege**: the Function identity has `Key Vault Secrets User` and
  `Storage Blob Data Contributor` only.

### Residual risks

- Anyone with the URL can modify or delete shared data (no authorization).
- Last-write-wins concurrency means simultaneous edits can overwrite each other.
- No audit trail of who changed what.
- Public exposure means browsing the API directly is possible; there is no rate
  limiting beyond platform defaults.

## Boundary of v1

v1 ends at “shared, unauthenticated, online-only lineups.” It explicitly does
**not** include:

- per-user accounts or sign-in;
- per-team ownership or private teams;
- role-based permissions (coach vs. viewer);
- audit logs.

## Future path: `user-auth`

When authentication is added:

1. Enable Microsoft Entra External ID (or another OIDC provider) on the Static
   Web App / Functions.
2. Add `OwnerId` (or a `TeamMembers` join table) to `Teams` and filter every
   query by the caller's identity.
3. Put authorization checks in the API repos, not the client.
4. Add an `AuditLog` table for destructive actions.
5. Migrate existing shared data by assigning it to a bootstrap admin.
6. Replace the migration key with a managed-identity-only deployment path.
7. Revisit concurrency (optimistic version columns) once multiple owners can
   edit the same game.

The new capability is tracked separately so the v1 data model does not need to
be rewritten later: adding an owner column and a membership table is additive.
