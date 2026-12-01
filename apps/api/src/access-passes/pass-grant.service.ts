import type { PassCode, PassGrant, PassPlan, Prisma } from "../generated/prisma/client.js";
import { addDays } from "../payments/payments.utils.js";
import { generatePassCode } from "./pass-code.generator.js";

export type PassActivation = "NOW" | "AFTER_PLAN" | "CODE";

export interface GrantPassInput {
  businessId: string;
  plan: Pick<
    PassPlan,
    | "id"
    | "name"
    | "durationDays"
    | "features"
    | "configuration"
    | "priceMinor"
    | "currency"
  >;
  source: "PURCHASE" | "CODE" | "ADMIN" | "CENTRAL";
  /** Override the computed start. Used by "start after my plan ends". */
  startsAt?: Date;
  /** Exact end (Central bundles expire with the membership). */
  expiresAt?: Date;
  codeId?: string | null;
  paymentId?: string | null;
  transactionId?: string | null;
  paymentProvider?: string | null;
  grantedByAdminId?: string | null;
  now?: Date;
}

/** Latest active expiry for the same business + pass plan. */
export async function latestExpiryForPlan(
  tx: Prisma.TransactionClient,
  businessId: string,
  planId: string,
  now = new Date(),
): Promise<Date | null> {
  const latest = await tx.passGrant.findFirst({
    where: {
      businessId,
      planId,
      status: "ACTIVE",
      expiresAt: { gt: now },
    },
    orderBy: { expiresAt: "desc" },
    select: { expiresAt: true },
  });
  return latest?.expiresAt ?? null;
}

/**
 * Create one grant in the ledger. Every acquisition path funnels through here
 * so stacking, idempotency and snapshotting can never diverge.
 */
export async function grantPassTx(
  tx: Prisma.TransactionClient,
  input: GrantPassInput,
): Promise<PassGrant> {
  const now = input.now ?? new Date();

  // Payment confirm and the provider webhook can both settle the same charge.
  if (input.paymentId) {
    const existing = await tx.passGrant.findUnique({
      where: { paymentId: input.paymentId },
    });
    if (existing) return existing;
  }

  // Central delivery is at-least-once and may retry an event.
  if (input.transactionId) {
    const existing = await tx.passGrant.findFirst({
      where: {
        businessId: input.businessId,
        planId: input.plan.id,
        transactionId: input.transactionId,
      },
    });
    if (existing) return existing;
  }

  const latest = await latestExpiryForPlan(
    tx,
    input.businessId,
    input.plan.id,
    now,
  );

  const requestedStart = input.startsAt ?? now;
  // Never start before now and never shorten an existing window.
  const startsAt =
    latest && latest.getTime() > requestedStart.getTime()
      ? latest
      : requestedStart < now
        ? now
        : requestedStart;
  const computedExpiry = addDays(startsAt, input.plan.durationDays);
  const expiresAt =
    input.expiresAt && input.expiresAt.getTime() > startsAt.getTime()
      ? input.expiresAt
      : computedExpiry;

  return tx.passGrant.create({
    data: {
      businessId: input.businessId,
      planId: input.plan.id,
      codeId: input.codeId ?? null,
      source: input.source,
      status: "ACTIVE",
      startsAt,
      expiresAt,
      planName: input.plan.name,
      durationDays: input.plan.durationDays,
      features: input.plan.features,
      configuration: input.plan.configuration as Prisma.InputJsonValue,
      priceMinor: input.plan.priceMinor,
      currency: input.plan.currency,
      paymentId: input.paymentId ?? null,
      transactionId: input.transactionId ?? null,
      paymentProvider: input.paymentProvider ?? null,
      grantedByAdminId: input.grantedByAdminId ?? null,
    },
  });
}

export interface UpsertCentralPassInput {
  businessId: string;
  plan: Pick<
    PassPlan,
    | "id"
    | "name"
    | "durationDays"
    | "features"
    | "priceMinor"
    | "currency"
  >;
  /** Stable namespace for this upstream pass: `CENTRAL-DIRECT:<externalId>`. */
  transactionId: string;
  /** Exact upstream expiry. Central is authoritative for its own window. */
  expiresAt: Date;
  configuration: Prisma.InputJsonValue;
  features: string[];
  now?: Date;
}

/**
 * Create or refresh a grant provisioned by a Central Hub access pass.
 *
 * Unlike `grantPassTx`, this never stacks: Central has already decided the
 * window (purchase date + published duration), and renewals extend the same row
 * through the stable `transactionId`. A local purchase of the same product keeps
 * its own grant and the resolver picks whichever expires later.
 */
export async function upsertCentralPassGrantTx(
  tx: Prisma.TransactionClient,
  input: UpsertCentralPassInput,
): Promise<PassGrant | null> {
  const now = input.now ?? new Date();
  if (input.expiresAt.getTime() <= now.getTime()) return null;

  const existing = await tx.passGrant.findFirst({
    where: {
      businessId: input.businessId,
      planId: input.plan.id,
      transactionId: input.transactionId,
    },
  });

  const data = {
    source: "CENTRAL" as const,
    status: "ACTIVE" as const,
    startsAt: existing?.startsAt ?? now,
    expiresAt: input.expiresAt,
    planName: input.plan.name,
    durationDays: input.plan.durationDays,
    features: input.features,
    configuration: input.configuration,
    priceMinor: input.plan.priceMinor,
    currency: input.plan.currency,
    paymentProvider: "central",
    revokedAt: null,
    revokedReason: null,
    revokedByAdminId: null,
  };

  if (existing) {
    const unchanged =
      existing.status === "ACTIVE" &&
      existing.expiresAt.getTime() === input.expiresAt.getTime() &&
      existing.planName === data.planName &&
      existing.revokedAt === null &&
      JSON.stringify(existing.features) === JSON.stringify(data.features) &&
      JSON.stringify(existing.configuration) ===
        JSON.stringify(data.configuration);
    if (unchanged) return existing;
    return tx.passGrant.update({
      where: { id: existing.id },
      data,
    });
  }

  return tx.passGrant.create({
    data: {
      businessId: input.businessId,
      planId: input.plan.id,
      transactionId: input.transactionId,
      ...data,
    },
  });
}

export interface IssuePassCodeInput {
  plan: Pick<
    PassPlan,
    "id" | "name" | "durationDays" | "priceMinor" | "currency"
  >;
  businessId?: string | null;
  email?: string | null;
  maxUses?: number;
  expiresAt?: Date | null;
  note?: string | null;
  createdByAdminId?: string | null;
  assignedEmail?: string | null;
  restrictToAssignedUser?: boolean;
}

/**
 * Issue a code and queue the delivery email in the same transaction. The
 * unique code column is the final guard against a generated duplicate.
 */
export async function issuePassCodeTx(
  tx: Prisma.TransactionClient,
  input: IssuePassCodeInput,
): Promise<PassCode> {
  let code = generatePassCode();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const taken = await tx.passCode.findUnique({
      where: { code },
      select: { id: true },
    });
    if (!taken) break;
    code = generatePassCode();
  }

  const email = (input.email ?? input.assignedEmail ?? "")
    .trim()
    .toLowerCase() || null;

  const created = await tx.passCode.create({
    data: {
      code,
      planId: input.plan.id,
      assignedEmail: email,
      assignedBusinessId: input.businessId ?? null,
      restrictToAssignedUser: input.restrictToAssignedUser === true,
      maxUses: Math.max(1, input.maxUses ?? 1),
      expiresAt: input.expiresAt ?? null,
      note: input.note ?? null,
      createdByAdminId: input.createdByAdminId ?? null,
      emailSentAt: null,
    },
  });

  if (email) {
    await enqueuePassEmailTx(tx, {
      kind: "code",
      toEmail: email,
      subject: `Your ${input.plan.name} access pass code`,
      payload: {
        code: created.code,
        planName: input.plan.name,
        durationDays: input.plan.durationDays,
        priceMinor: input.plan.priceMinor,
        currency: input.plan.currency,
      },
    });
  }

  return created;
}

export interface EnqueuePassEmailInput {
  kind: "code" | "grant" | "revocation";
  toEmail: string;
  subject: string;
  payload: Record<string, unknown>;
}

/** Write one durable outbox row. Sending happens in the worker. */
export async function enqueuePassEmailTx(
  tx: Prisma.TransactionClient,
  input: EnqueuePassEmailInput,
): Promise<void> {
  const toEmail = input.toEmail.trim().toLowerCase();
  if (!toEmail) return;

  await tx.passEmail.create({
    data: {
      kind: input.kind,
      toEmail,
      subject: input.subject,
      payload: input.payload as Prisma.InputJsonValue,
      status: "pending",
      nextAttemptAt: new Date(),
    },
  });
}

export interface RevokePassGrantInput {
  grantId: string;
  reason: string;
  revokedByAdminId: string;
  email?: string | null;
}

/** Revoke one grant and queue the explanation email. */
export async function revokePassGrantTx(
  tx: Prisma.TransactionClient,
  input: RevokePassGrantInput,
): Promise<PassGrant> {
  const grant = await tx.passGrant.update({
    where: { id: input.grantId },
    data: {
      status: "REVOKED",
      revokedAt: new Date(),
      revokedReason: input.reason,
      revokedByAdminId: input.revokedByAdminId,
    },
  });

  if (input.email) {
    await enqueuePassEmailTx(tx, {
      kind: "revocation",
      toEmail: input.email,
      subject: `Your ${grant.planName} access pass was revoked`,
      payload: {
        planName: grant.planName,
        reason: input.reason,
        expiresAt: grant.expiresAt.toISOString(),
      },
    });
  }

  return grant;
}
