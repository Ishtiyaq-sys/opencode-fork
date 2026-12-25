# Backend & APIs (`backend`)

Static snapshot. Live provider status: `keel playbook backend` or `keel capabilities --domain backend`.

## Procedure
1. Define the contract first (routes, auth, errors, idempotency).
2. Implement; test with real requests: `keel check http_contract URL --opt expect_status=200 --opt idempotent=true --opt expect_unauth=[401,403]` (set KEEL_ALLOW_LOCAL=1 for localhost).
3. Payments/webhooks: verify signatures, idempotency keys, replay safety. Never log secrets.

## Providers
- `skill/supabase`: hosted postgres/auth
- `skill/supabase-postgres-best-practices`: SQL/RLS/indexes
- `skill/stripe-best-practices`: payments integration
- `skill/cloudflare`: edge/workers
- `skill/workers-best-practices`: workers rules
- `sqlite3`: local DB
- `httpie/curl`: HTTP checks

## Verify with
`keel check http_contract`, `keel check data`, `keel check stubs`

## Needs the user's go-ahead
live payments, production database writes, sending webhooks to real endpoints
