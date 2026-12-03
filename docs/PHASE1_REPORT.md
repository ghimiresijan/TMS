# Phase 1 Report

## Environment note
The build sandbox had **no Docker** and **blocked `binaries.prisma.sh`**, so `prisma migrate` could not run there.
Migrations were therefore written as plain SQL in Prisma's folder format and applied with `psql`; the Prisma client
uses the driver-adapter engine (no native binary). **On a machine with internet, run `npx prisma migrate deploy`
and then `npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url ...`
to confirm schema.prisma and the SQL are in sync — this was NOT verified here.**
Docker/Nginx files are written but were NOT executed.

## Verified (actually run)
- TypeScript strict type check: pass. ESLint: pass. Production build (`nest build`): pass.
- 45 tests (unit + e2e against real PostgreSQL 16): 45 pass.
- Live smoke test of the built server over HTTP: health, setup, login, /me, 401 without token, security headers, login rate limiting (429).

## Bug found and fixed
Refresh-token reuse detection did not work (rotated hash was overwritten, so replays were just "unknown token").
Fixed with a `refresh_tokens` table + migration `20261203010000`; regression test added.

## Known limitations / next steps
- No frontend yet (Phase 1 is API-only). Branch tables and branch-level permissions arrive in Phase 2.
- Password-reset delivery is a stub (`MailPort`); real SMS/email transport comes with notifications. In production no token is logged.
- Used refresh-token rows and expired sessions need a cleanup job (Phase 11).
- Single company per deployment is assumed for setup; users are tenant-scoped by `company_id`.
- Access tokens are validated against the DB each request (instant revocation, one extra query per request).
