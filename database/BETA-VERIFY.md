# Beta database verification (non-destructive)

Do not test mutations against the original user's singleton. Check database and end-to-end isolation before wider
beta sharing. Record only counts,
booleans and error status in audit output; never dump the production document,
server credential, user identities or Gmail token.

## Before and after migration

- Record the original singleton row count, whether its document exists, its
  revision/etag, and the reporting view definitions/grants. Compare after
  migration. The migration does not update or relocate that row.
- Confirm that `ww_private.user_workspaces` exists with the owner UUID primary
  key, validated document-owner constraint and RLS enabled; expected initial
  count is zero on a fresh migration.
- Confirm the new table has `beta_server_read`, `beta_server_create` and
  `beta_server_update` policies for `anon` only. Verify the anonymous role
  cannot update owner_id or delete/truncate; authenticated has no column
  privileges or RPC execute privileges; neither role may read the private
  reporting views.
- After the migration, run the Supabase security advisor. Confirm private
  schemas remain absent from exposed API settings.

## Runtime checks

Use the actual deployed Netlify functions for authenticated integration tests;
use local mocks for deliberate stale-write and tampered-session tests. Only use
two new test identities you control or have permission to use/empty workspaces, not the owner's
data. No test should delete existing data.

- An unauthenticated browser cannot access financial APIs, and the direct
  Supabase public RPC with absent/incorrect server header is denied. Authenticated
  Supabase user JWTs must not have RPC execute permission.
- A new verified Google identity sees an empty workspace, rather than the owner's
  records, without being separately added to a WealthWise email allowlist. A
  second verified identity also starts empty; unverified or malformed Google
  identities are rejected. Confirm Google OAuth consent settings permit each
  account to sign in and grant optional Gmail access. A's writes must never appear for B or the owner.
- For an isolated test tenant, create-only writes create etag 1, repeated create
  leaves data unchanged, matching-etag writes update and advance etag, stale
  writes return conflict, owner mismatch fails, and deletion is unsupported.
  Use synthetic data and test IDs only, not production records.
- Login and Gmail OAuth callback must always bind to the authenticated identity.
  A public workspace uses the verified Google subject ID, not a submitted email
  address; confirm sessions cannot be reinterpreted by an older deployment. Verify no callback
  uses the original owner's stored pending state and no request parameter,
  header or JSON body can select another tenant ID.
- Verify the existing owner can still log in and read existing assets/transactions;
  reporting metadata remains available through existing authorized reporting
  access and is still scoped to the original singleton.
- Ensure production private data is neither returned by the browser cache nor
  shown after signing out and switching accounts.

If any check fails, set BETA_SELF_REGISTRATION=false and redeploy to pause self-registration, fix and retest; there is no
need to roll back the additive table merely to keep the existing single-owner
application running.
