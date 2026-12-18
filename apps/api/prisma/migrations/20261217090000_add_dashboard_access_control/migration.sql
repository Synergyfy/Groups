-- Admin-controlled dashboard navigation access.
-- All pages default to enabled, so no state backfill is required.

CREATE TABLE "dashboard_access_control" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_by" TEXT,
    "updated_by_name" TEXT,
    "updated_by_email" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dashboard_access_control_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dashboard_access_states" (
    "surface" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dashboard_access_states_pkey" PRIMARY KEY ("surface", "entity_type", "entity_key")
);

CREATE TABLE "dashboard_access_audit_logs" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "actor_id" TEXT NOT NULL,
    "actor_name" TEXT NOT NULL,
    "actor_email" TEXT,
    "catalog_version" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "effective_summary" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dashboard_access_audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "dashboard_access_audit_logs_version_idx" ON "dashboard_access_audit_logs"("version");
CREATE INDEX "dashboard_access_audit_logs_created_at_idx" ON "dashboard_access_audit_logs"("created_at");

INSERT INTO "dashboard_access_control" ("id", "version", "updated_at")
VALUES ('default', 1, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
