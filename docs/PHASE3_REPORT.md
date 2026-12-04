# Phase 3 Report — Customers and Measurements

## Delivered
- **Customers:** auto customer ID (`C-000001`, gapless, from an atomic counter reusable for order/invoice numbers), name, Nepal mobile (normalised; +977 / spaces / dashes accepted, duplicates caught across formats), WhatsApp, gender, notes, multiple addresses (one default, DB-enforced), registering branch (taken from the verified `X-Branch-Id`, not the body), search (name / code / mobile digits), filters, bounded pagination, deactivate/activate.
- **Loyalty points:** manual adjustment with a running-balance ledger; atomic conditional update so concurrent redemptions cannot overspend; DB `CHECK (loyalty_points >= 0)`.
- **Measurements:** 20 garment types (9 gents, 11 ladies), each with a built-in template of core fields (required flags); company templates override them; custom per-customer fields; inches/cm (stored as entered, converted for display only); multiple profiles per garment with one default; **immutable numbered versions** (history + optimistic-concurrency `baseVersion`); printable A5 HTML sheet.
- **Snapshots:** `measurement_versions` / `measurement_values` cannot be UPDATEd or DELETEd (DB trigger). Orders (Phase 4) will reference a version id, so confirmed orders keep their exact measurements.
- **Design images:** JPEG/PNG/WebP only, identified by content (magic bytes), 5 MB limit, random server-side file names, served only through an authenticated endpoint (`private, no-store`, `nosniff`).
- **Permissions:** `customer:read|create|update|loyalty_adjust`, `measurement:read|write|template_manage`, `design:read|write`. Sales staff and Branch Managers work with customers; Cashiers may register/read; Accountants read; Tailors/Cutting staff read measurements and designs only.
- **Platform:** all error bodies share one shape `{statusCode, error, message, ...}` (global filter).

## Design decision to confirm
Customers are **company-wide** (a customer can be served at any branch); the registering branch is recorded. Access requires belonging to at least one active branch. If you want customers hidden per branch, decide before Phase 4 — it changes the model.

## Verified (actually run)
- Type check, ESLint, production build: pass. **213/213 tests** (82 earlier + 131 new; unit + e2e on real PostgreSQL 16 and the real filesystem).
- Mutation checks: deliberately disabling HTML escaping and the version compare-and-swap made the relevant tests fail; code then restored.
- Live walkthrough of the built server: registration, duplicate, measurements, revision, stale edit, DB tamper attempt, upload/download, print, error shape.

## Bugs found and fixed
1. `+977` followed by too few digits was accepted as a valid number. Fixed; test added.
2. Error bodies from services that attached extra fields lacked `statusCode` (found in the live run; tests only checked HTTP status). Fixed centrally; assertions added.
3. Phase 1 test assuming Cashier has zero permissions updated (intended change).

## Not verified / limitations
- Migration `20261203030000` is hand-written SQL (Prisma engine download blocked in the sandbox). It adds **partial unique indexes** (single default address / profile) that Prisma's schema cannot express: run `prisma migrate diff` on a networked machine and confirm it does not try to drop them. Docker/Nginx still not executed.
- Customer **ledger, dues, payment history and previous orders** are not here: they depend on Orders (Phase 4), POS (6), Accounting (7).
- Tailors can read measurements of any customer in the company (least-privilege by order assignment arrives in Phase 4).
- Design files live on local disk (`UPLOAD_DIR`); include it in backups (Phase 11). No image re-encoding or virus scanning.
- Reads of measurements are not audit-logged (only changes are).
- Loyalty earning rules (points per rupee) are POS-phase work; only manual adjustment exists.
- Nepal-only mobile validation by design.
