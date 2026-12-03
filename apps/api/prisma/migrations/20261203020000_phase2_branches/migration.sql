-- Phase 2: branches, per-user branch access, branch-aware audit logs.
ALTER TABLE "roles" ADD COLUMN "all_branches" BOOLEAN NOT NULL DEFAULT false;
-- Head-office roles may operate on every branch of the company.
UPDATE "roles" SET "all_branches" = true WHERE "code" IN ('SUPER_ADMIN', 'HEAD_OFFICE_ADMIN');

CREATE TABLE "branches" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "address" TEXT,
  "phone" TEXT,
  "email" TEXT,
  "manager_user_id" UUID,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "branches_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "branches_code_format_chk" CHECK ("code" ~ '^[A-Z0-9-]{2,10}$')
);
CREATE UNIQUE INDEX "branches_company_id_code_key" ON "branches"("company_id","code");
CREATE UNIQUE INDEX "branches_company_id_name_key" ON "branches"("company_id","name");
CREATE INDEX "branches_manager_user_id_idx" ON "branches"("manager_user_id");
ALTER TABLE "branches" ADD CONSTRAINT "branches_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "branches" ADD CONSTRAINT "branches_manager_user_id_fkey" FOREIGN KEY ("manager_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "user_branch_access" (
  "user_id" UUID NOT NULL,
  "branch_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_branch_access_pkey" PRIMARY KEY ("user_id","branch_id")
);
CREATE INDEX "user_branch_access_branch_id_idx" ON "user_branch_access"("branch_id");
ALTER TABLE "user_branch_access" ADD CONSTRAINT "user_branch_access_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_branch_access" ADD CONSTRAINT "user_branch_access_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Audit rows may reference a branch. RESTRICT (not SET NULL): audit_logs is append-only, and branches are deactivated, never deleted.
ALTER TABLE "audit_logs" ADD COLUMN "branch_id" UUID;
CREATE INDEX "audit_logs_branch_id_created_at_idx" ON "audit_logs"("branch_id","created_at");
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
