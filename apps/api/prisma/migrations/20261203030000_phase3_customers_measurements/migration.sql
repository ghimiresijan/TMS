-- Phase 3: customers, addresses, loyalty, design uploads, measurements (templates, profiles, immutable versions).

-- Generic atomic counters (customer codes now; order / invoice numbers later). scope = 'company' or a branch id.
CREATE TABLE "counters" (
  "company_id" UUID NOT NULL,
  "scope" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "value" BIGINT NOT NULL DEFAULT 0,
  CONSTRAINT "counters_pkey" PRIMARY KEY ("company_id","scope","key")
);
ALTER TABLE "counters" ADD CONSTRAINT "counters_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "customers" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "branch_id" UUID NOT NULL,                      -- branch where the customer was registered
  "customer_code" TEXT NOT NULL,
  "full_name" TEXT NOT NULL,
  "mobile" TEXT NOT NULL,                         -- normalised 10-digit Nepal mobile
  "whatsapp" TEXT,
  "gender" TEXT NOT NULL,
  "notes" TEXT,
  "loyalty_points" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "customers_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "customers_gender_chk" CHECK ("gender" IN ('MALE','FEMALE','OTHER')),
  CONSTRAINT "customers_loyalty_chk" CHECK ("loyalty_points" >= 0),
  CONSTRAINT "customers_mobile_chk" CHECK ("mobile" ~ '^9[6-8][0-9]{8}$')
);
CREATE UNIQUE INDEX "customers_company_id_customer_code_key" ON "customers"("company_id","customer_code");
CREATE UNIQUE INDEX "customers_company_id_mobile_key" ON "customers"("company_id","mobile");
CREATE INDEX "customers_company_id_full_name_idx" ON "customers"("company_id","full_name");
CREATE INDEX "customers_branch_id_idx" ON "customers"("branch_id");
ALTER TABLE "customers" ADD CONSTRAINT "customers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customers" ADD CONSTRAINT "customers_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customers" ADD CONSTRAINT "customers_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "customer_addresses" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "customer_id" UUID NOT NULL,
  "label" TEXT,
  "line1" TEXT NOT NULL,
  "city" TEXT,
  "district" TEXT,
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "customer_addresses_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "customer_addresses_customer_id_idx" ON "customer_addresses"("customer_id");
CREATE UNIQUE INDEX "customer_addresses_one_default" ON "customer_addresses"("customer_id") WHERE "is_default";
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "loyalty_transactions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "customer_id" UUID NOT NULL,
  "points" INTEGER NOT NULL,
  "balance_after" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "reference" TEXT,
  "created_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "loyalty_transactions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "loyalty_points_nonzero_chk" CHECK ("points" <> 0)
);
CREATE INDEX "loyalty_transactions_customer_id_created_at_idx" ON "loyalty_transactions"("customer_id","created_at");
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "customer_designs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "customer_id" UUID NOT NULL,
  "garment_type" TEXT,
  "title" TEXT NOT NULL,
  "notes" TEXT,
  "file_key" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  "uploaded_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_designs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "customer_designs_file_key_key" ON "customer_designs"("file_key");
CREATE INDEX "customer_designs_customer_id_idx" ON "customer_designs"("customer_id");
ALTER TABLE "customer_designs" ADD CONSTRAINT "customer_designs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_designs" ADD CONSTRAINT "customer_designs_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "customer_designs" ADD CONSTRAINT "customer_designs_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Measurements -------------------------------------------------------------------------------------------------------
CREATE TABLE "measurement_templates" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID,                              -- NULL = built-in system template
  "garment_type" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "fields" JSONB NOT NULL,                        -- [{ key, label, required }]
  "is_system" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "measurement_templates_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "measurement_templates_company_id_garment_type_idx" ON "measurement_templates"("company_id","garment_type");
ALTER TABLE "measurement_templates" ADD CONSTRAINT "measurement_templates_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "measurement_profiles" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "customer_id" UUID NOT NULL,
  "garment_type" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "current_version" INTEGER NOT NULL DEFAULT 0,   -- allocator for version numbers (atomic increment)
  "created_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "measurement_profiles_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "measurement_profiles_customer_id_garment_type_idx" ON "measurement_profiles"("customer_id","garment_type");
CREATE UNIQUE INDEX "measurement_profiles_one_default" ON "measurement_profiles"("customer_id","garment_type") WHERE "is_default";
ALTER TABLE "measurement_profiles" ADD CONSTRAINT "measurement_profiles_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "measurement_profiles" ADD CONSTRAINT "measurement_profiles_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "measurement_profiles" ADD CONSTRAINT "measurement_profiles_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "measurement_versions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "profile_id" UUID NOT NULL,
  "version_no" INTEGER NOT NULL,
  "unit" TEXT NOT NULL,
  "notes" TEXT,
  "created_by" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "measurement_versions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "measurement_versions_unit_chk" CHECK ("unit" IN ('INCH','CM')),
  CONSTRAINT "measurement_versions_no_chk" CHECK ("version_no" >= 1)
);
CREATE UNIQUE INDEX "measurement_versions_profile_id_version_no_key" ON "measurement_versions"("profile_id","version_no");
ALTER TABLE "measurement_versions" ADD CONSTRAINT "measurement_versions_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "measurement_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "measurement_versions" ADD CONSTRAINT "measurement_versions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "measurement_values" (
  "version_id" UUID NOT NULL,
  "field_key" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "value" DECIMAL(6,2) NOT NULL,
  "is_custom" BOOLEAN NOT NULL DEFAULT false,
  "position" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "measurement_values_pkey" PRIMARY KEY ("version_id","field_key"),
  CONSTRAINT "measurement_values_positive_chk" CHECK ("value" > 0)
);
ALTER TABLE "measurement_values" ADD CONSTRAINT "measurement_values_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "measurement_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A saved measurement version never changes: orders reference versions as historical snapshots.
CREATE OR REPLACE FUNCTION measurement_snapshot_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION '% is immutable (create a new version instead)', TG_TABLE_NAME; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER measurement_versions_immutable BEFORE UPDATE OR DELETE ON "measurement_versions"
  FOR EACH ROW EXECUTE FUNCTION measurement_snapshot_immutable();
CREATE TRIGGER measurement_values_immutable BEFORE UPDATE OR DELETE ON "measurement_values"
  FOR EACH ROW EXECUTE FUNCTION measurement_snapshot_immutable();
