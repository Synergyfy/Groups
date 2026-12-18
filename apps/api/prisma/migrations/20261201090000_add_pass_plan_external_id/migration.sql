-- Stable external id published to Central Hub's access-pass catalogue.
-- Existing products keep their slug so already-configured bundles continue to
-- resolve without an admin edit.
ALTER TABLE "pass_plans" ADD COLUMN "external_id" TEXT;

UPDATE "pass_plans"
SET "external_id" = "slug"
WHERE "external_id" IS NULL;

ALTER TABLE "pass_plans" ALTER COLUMN "external_id" SET NOT NULL;

CREATE UNIQUE INDEX "pass_plans_external_id_key" ON "pass_plans"("external_id");
