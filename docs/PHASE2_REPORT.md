# Phase 2 Report — Branches and Multi-Branch Security

## Delivered
- **Branches:** create, edit, activate/deactivate (never deleted), unique code + name per company, permanent code (2-10 chars A-Z/0-9/-), optional manager.
- **Branch access model:** `user_branch_access` (user ↔ branch). Head-office roles (`SUPER_ADMIN`, `HEAD_OFFICE_ADMIN`, flag `roles.all_branches`) act on every branch; everyone else only on assigned, active branches. Loaded from the DB on every request, so changes apply immediately.
- **Branch context for later phases:** decorate an endpoint with `@BranchScoped()`; the client sends `X-Branch-Id`; the server verifies access and exposes `@CurrentBranch()`. Single-branch staff need no header. Inactive / foreign / unknown branches all give the same 403.
- **Scoping helpers:** `branchScopeWhere(me)` and `userScopeWhere(me)` for every future query. **Always combine with `AND: [...]`, never object-spread then override a key** (this caused a real bug, below).
- **Users:** branch managers only see (and may only assign) people/branches within their own scope; assignments outside their scope are preserved when they edit. Users can be created with branch access.
- **Audit:** `audit_logs.branch_id`; branch users only see events of their own branches; the FK is `RESTRICT` so audit history can never be orphaned.
- **Startup RBAC sync:** roles/permissions are upserted on every start so upgrades never leave installations without new permissions.
- New permissions: `branch:read|create|update|activate`, `user:assign_branch`. Branch Manager gets `branch:read` and `user:assign_branch`.
- New endpoints: `GET/POST /branches`, `GET /branches/mine`, `GET/PATCH /branches/:id`, `POST /branches/:id/activate|deactivate`, `PUT /users/:id/branches`; `GET /users?branchId=`, `GET /audit-logs?branchId=`. `/auth/me` now returns `allBranches` and `branches`.

## Verified (actually run)
- Type check, ESLint, production build: pass.
- **82/82 tests pass** (45 Phase 1 regression + 37 new, real PostgreSQL 16).
- Live run of the built server on an already-populated Phase 1 database (upgrade path): permissions synced, branch isolation confirmed over HTTP.

## Bugs found by the tests and fixed
1. **Critical — branch isolation bypass:** `{ ...branchScopeWhere(me), id }` overwrote the scope's `id IN (...)` filter, so a Branch Manager could read/edit/deactivate any branch by ID. Fixed with `AND`. Caught by the isolation tests before anything shipped.
2. A staff member whose only branch was deactivated got a misleading 400; now 403.
(Also a test-fixture bug — mixed-case seeded emails — fixed in the test data, not the product.)

## Not verified / limitations
- Migration `20261203020000` is hand-written SQL (Prisma engine download blocked in the sandbox). Run `prisma migrate deploy` and the `migrate diff` check described in PHASE1_REPORT on a networked machine. Docker/Nginx still not executed.
- The "2-5 branches" figure in the brief is not enforced; there is no hard limit.
- Head office replacing a user's branches drops any assignments to *inactive* branches not re-listed.
- Branch users do not see untagged (company-level) audit events by design.
- No business tables are branch-scoped yet; from Phase 3 on, every transaction table gets `branch_id` and must use the helpers above. Branch-transfer and consolidated-report tests belong to Phases 5 and 7/10.
- RBAC startup sync assumes a single API instance.
