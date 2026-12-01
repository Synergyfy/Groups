-- CreateEnum
CREATE TYPE "PassCodeStatus" AS ENUM ('ACTIVE', 'EXHAUSTED', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "PassGrantSource" AS ENUM ('PURCHASE', 'CODE', 'ADMIN', 'CENTRAL');

-- CreateEnum
CREATE TYPE "PassGrantStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'REVOKED');

-- AlterEnum
ALTER TYPE "PaymentPurpose" ADD VALUE 'ACCESS_PASS';

-- DropIndex
DROP INDEX "circles_chat_conversation_id_idx";

-- AlterTable
ALTER TABLE "business_plans" ADD COLUMN     "active_pass_grant_id" TEXT,
ADD COLUMN     "pass_access" JSONB;

-- AlterTable
ALTER TABLE "group_linked_circles" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "network_list_memberships" ALTER COLUMN "id" DROP DEFAULT;

-- CreateTable
CREATE TABLE "pass_plans" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "price_minor" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'GBP',
    "duration_days" INTEGER NOT NULL,
    "features" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "configuration" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "purchase_enabled" BOOLEAN NOT NULL DEFAULT true,
    "code_redemption_enabled" BOOLEAN NOT NULL DEFAULT true,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "created_by_admin_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pass_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pass_codes" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "plan_id" UUID NOT NULL,
    "assigned_email" TEXT,
    "assigned_business_id" TEXT,
    "restrict_to_assigned_user" BOOLEAN NOT NULL DEFAULT false,
    "status" "PassCodeStatus" NOT NULL DEFAULT 'ACTIVE',
    "max_uses" INTEGER NOT NULL DEFAULT 1,
    "times_used" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3),
    "note" TEXT,
    "created_by_admin_id" TEXT,
    "last_used_at" TIMESTAMP(3),
    "email_sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pass_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pass_grants" (
    "id" UUID NOT NULL,
    "business_id" TEXT NOT NULL,
    "plan_id" UUID NOT NULL,
    "code_id" UUID,
    "source" "PassGrantSource" NOT NULL,
    "status" "PassGrantStatus" NOT NULL DEFAULT 'ACTIVE',
    "starts_at" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "plan_name" TEXT NOT NULL,
    "duration_days" INTEGER NOT NULL,
    "features" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "configuration" JSONB NOT NULL,
    "price_minor" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'GBP',
    "payment_id" UUID,
    "transaction_id" TEXT,
    "payment_provider" TEXT,
    "granted_by_admin_id" TEXT,
    "revoked_at" TIMESTAMP(3),
    "revoked_reason" TEXT,
    "revoked_by_admin_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pass_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pass_emails" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "to_email" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_error" TEXT,
    "sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pass_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pass_plans_slug_key" ON "pass_plans"("slug");

-- CreateIndex
CREATE INDEX "pass_plans_is_active_hidden_idx" ON "pass_plans"("is_active", "hidden");

-- CreateIndex
CREATE UNIQUE INDEX "pass_codes_code_key" ON "pass_codes"("code");

-- CreateIndex
CREATE INDEX "pass_codes_plan_id_status_idx" ON "pass_codes"("plan_id", "status");

-- CreateIndex
CREATE INDEX "pass_codes_assigned_business_id_idx" ON "pass_codes"("assigned_business_id");

-- CreateIndex
CREATE INDEX "pass_codes_assigned_email_idx" ON "pass_codes"("assigned_email");

-- CreateIndex
CREATE UNIQUE INDEX "pass_grants_payment_id_key" ON "pass_grants"("payment_id");

-- CreateIndex
CREATE INDEX "pass_grants_business_id_status_expires_at_idx" ON "pass_grants"("business_id", "status", "expires_at");

-- CreateIndex
CREATE INDEX "pass_grants_plan_id_status_idx" ON "pass_grants"("plan_id", "status");

-- CreateIndex
CREATE INDEX "pass_grants_transaction_id_idx" ON "pass_grants"("transaction_id");

-- CreateIndex
CREATE INDEX "pass_emails_status_next_attempt_at_idx" ON "pass_emails"("status", "next_attempt_at");

-- AddForeignKey
ALTER TABLE "pass_codes" ADD CONSTRAINT "pass_codes_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "pass_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pass_grants" ADD CONSTRAINT "pass_grants_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pass_grants" ADD CONSTRAINT "pass_grants_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "pass_plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pass_grants" ADD CONSTRAINT "pass_grants_code_id_fkey" FOREIGN KEY ("code_id") REFERENCES "pass_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pass_grants" ADD CONSTRAINT "pass_grants_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
