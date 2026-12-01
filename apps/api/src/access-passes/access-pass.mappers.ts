import type { PassCode, PassGrant, PassPlan } from "../generated/prisma/client.js";
import { iso } from "../admin/admin.mappers.js";
import { fromMinorPence } from "../common/money.js";
import { passConfigView } from "./pass-config.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export function daysRemaining(expiresAt: Date, now = new Date()): number {
  return Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / DAY_MS));
}

export function mapPassPlan(plan: PassPlan) {
  return {
    id: plan.id,
    externalId: plan.externalId,
    name: plan.name,
    slug: plan.slug,
    description: plan.description,
    price: fromMinorPence(plan.priceMinor),
    priceMinor: plan.priceMinor,
    currency: plan.currency,
    durationDays: plan.durationDays,
    features: plan.features,
    configuration: passConfigView(plan.configuration),
    isActive: plan.isActive,
    purchaseEnabled: plan.purchaseEnabled,
    codeRedemptionEnabled: plan.codeRedemptionEnabled,
    hidden: plan.hidden,
    createdAt: iso(plan.createdAt),
    updatedAt: iso(plan.updatedAt),
  };
}

export function mapPassCode(
  code: PassCode & { plan?: Pick<PassPlan, "name"> | null },
) {
  return {
    id: code.id,
    code: code.code,
    planId: code.planId,
    planName: code.plan?.name,
    assignedEmail: code.assignedEmail ?? undefined,
    assignedBusinessId: code.assignedBusinessId ?? undefined,
    restrictToAssignedUser: code.restrictToAssignedUser,
    status: code.status,
    maxUses: code.maxUses,
    timesUsed: code.timesUsed,
    remainingUses: Math.max(0, code.maxUses - code.timesUsed),
    expiresAt: iso(code.expiresAt),
    note: code.note ?? undefined,
    lastUsedAt: iso(code.lastUsedAt),
    emailSentAt: iso(code.emailSentAt),
    createdAt: iso(code.createdAt),
  };
}

export function mapPassGrant(
  grant: PassGrant & {
    business?: { id: string; name: string; email: string } | null;
    plan?: Pick<PassPlan, "slug"> | null;
    code?: Pick<PassCode, "code"> | null;
  },
) {
  return {
    id: grant.id,
    businessId: grant.businessId,
    businessName: grant.business?.name,
    businessEmail: grant.business?.email,
    planId: grant.planId,
    planSlug: grant.plan?.slug,
    planName: grant.planName,
    source: grant.source,
    status: grant.status,
    startsAt: iso(grant.startsAt),
    expiresAt: grant.expiresAt.toISOString(),
    daysRemaining:
      grant.status === "ACTIVE" ? daysRemaining(grant.expiresAt) : 0,
    durationDays: grant.durationDays,
    price: fromMinorPence(grant.priceMinor),
    priceMinor: grant.priceMinor,
    currency: grant.currency,
    features: grant.features,
    configuration: passConfigView(grant.configuration),
    code: grant.code?.code,
    codeId: grant.codeId ?? undefined,
    paymentId: grant.paymentId ?? undefined,
    transactionId: grant.transactionId ?? undefined,
    paymentProvider: grant.paymentProvider ?? undefined,
    grantedByAdminId: grant.grantedByAdminId ?? undefined,
    revokedAt: iso(grant.revokedAt),
    revokedReason: grant.revokedReason ?? undefined,
    revokedByAdminId: grant.revokedByAdminId ?? undefined,
    createdAt: iso(grant.createdAt),
  };
}

export function mapPassEmail(row: {
  id: string;
  kind: string;
  toEmail: string;
  subject: string;
  status: string;
  attempts: number;
  lastError: string | null;
  sentAt: Date | null;
  createdAt: Date;
}) {
  return {
    id: row.id,
    kind: row.kind,
    toEmail: row.toEmail,
    subject: row.subject,
    status: row.status,
    attempts: row.attempts,
    lastError: row.lastError ?? undefined,
    sentAt: iso(row.sentAt),
    createdAt: iso(row.createdAt),
  };
}
