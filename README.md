# Tailor ERP Pro

Phase 1 (auth, RBAC, audit), Phase 2 (branches, multi-branch security) and Phase 3 (customers, measurements, design images) complete.
See `docs/PHASE*_REPORT.md` for verified status and limitations.

## Run locally
```bash
cd apps/api
cp .env.example .env          # edit secrets
npm ci
npx prisma generate
npx prisma migrate deploy     # applies prisma/migrations/*
npm run build && npm start
# first run only:
curl -X POST localhost:4000/api/v1/company/setup -H 'content-type: application/json' -H 'x-setup-token: <SETUP_TOKEN>' \
  -d '{"company":{"name":"My Tailors"},"admin":{"email":"admin@example.com","fullName":"Admin","password":"Str0ngPassw0rd!"}}'
```
## Test
Needs a PostgreSQL where the `tailor` role has CREATEDB (the suite drops/recreates `tailor_erp_test`).
`npm run typecheck && npm run lint && npm test`

## API (all under `/api/v1`)
POST `/company/setup` · GET/PATCH `/company` · POST `/auth/login|refresh|logout|logout-all|change-password|forgot-password|reset-password` · GET `/auth/me`
GET/POST `/branches` · GET `/branches/mine` · GET/PATCH `/branches/:id` · POST `/branches/:id/activate|deactivate` · PUT `/users/:id/branches`
GET/POST `/customers` (needs `X-Branch-Id`) · GET/PATCH `/customers/:id` · `/customers/:id/addresses|loyalty|designs|measurements`
GET/POST `/measurement-templates` · GET/PATCH `/measurement-profiles/:id` · PUT `/measurement-profiles/:id/versions` · GET `.../print` · GET/DELETE `/designs/:id[/file]`
GET/POST `/users` · GET/PATCH `/users/:id` · POST `/users/:id/activate|deactivate` · PUT `/users/:id/roles` · GET `/roles` · GET `/audit-logs` · GET `/health`
