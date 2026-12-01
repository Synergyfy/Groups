import { config } from "dotenv";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import type { ConfigService } from "@nestjs/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "../src/generated/prisma/client.js";
import { AccessEntitlementService } from "../src/business/access-entitlement.service.js";
import { CentralPassProvisionerService } from "../src/business/central-pass-provisioner.service.js";
import type { AccessDecision } from "../src/auth/entitlement-access.js";
import { passConfigView } from "../src/access-passes/pass-config.js";
import {
  revokePassGrantTx,
  upsertCentralPassGrantTx,
} from "../src/access-passes/pass-grant.service.js";
import type { PrismaService } from "../src/prisma/prisma.service.js";

config({
  path: [
    resolve(import.meta.dirname, "../../../.env"),
    resolve(import.meta.dirname, "../.env"),
  ],
});

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
const entitlements = new AccessEntitlementService(
  prisma as unknown as PrismaService,
);
const provisioner = new CentralPassProvisionerService(
  prisma as unknown as PrismaService,
  {
    get: (key: string, fallback?: unknown) => {
      const values: Record<string, string> = {
        MCOM_PLATFORM_ALIASES: "group,mcom-group",
        MCOM_PLATFORM_SLUG: "group",
        MCOM_CLIENT_ID: "mcom-group",
      };
      return values[key] ?? fallback;
    },
  } as unknown as ConfigService,
);

const DAY_MS = 24 * 60 * 60 * 1000;

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

async function main() {
  const plan = await prisma.passPlan.findUnique({
    where: { externalId: "starter-30-day" },
  });
  if (!plan) {
    throw new Error("Run db:seed:passes before this smoke test.");
  }

  const suffix = randomUUID();
  const business = await prisma.business.create({
    data: {
      id: `smoke-${suffix}`,
      name: "Central Pass Smoke",
      contactName: "Smoke Test",
      email: `central-pass-${suffix}@example.test`,
      city: "London",
      category: "Test",
    },
  });

  try {
    const now = Date.now();
    const firstExpiry = new Date(now + 30 * DAY_MS);
    const secondExpiry = new Date(now + 60 * DAY_MS);
    const configuration = passConfigView(plan.configuration);

    await prisma.businessPlan.create({
      data: {
        businessId: business.id,
        variant: "Standard",
        planName: plan.name,
        status: "Active",
        paid: true,
        accessDays: 30,
        accessFeeMinor: 0,
        agreementAccepted: true,
        accessExpiresAt: firstExpiry,
        accessSource: "access_pass",
        externalPlanId: plan.externalId,
      },
    });

    const first = await prisma.$transaction((tx) =>
      upsertCentralPassGrantTx(tx, {
        businessId: business.id,
        plan,
        transactionId: `CENTRAL-DIRECT:${plan.externalId}`,
        expiresAt: firstExpiry,
        configuration: configuration as unknown as Prisma.InputJsonValue,
        features: plan.features,
      }),
    );
    assert(first?.source === "CENTRAL", "grant should be CENTRAL sourced");

    const projected = await prisma.businessPlan.findUniqueOrThrow({
      where: { businessId: business.id },
    });
    const resolved = await entitlements.resolve(business.id, projected);
    assert(resolved.kind === "pass", "resolved entitlement should be a pass");
    assert(
      resolved.quotas.maxGroups === configuration.quotas.maxGroups,
      "pass quota should come from the grant snapshot",
    );

    const renewed = await prisma.$transaction((tx) =>
      upsertCentralPassGrantTx(tx, {
        businessId: business.id,
        plan,
        transactionId: `CENTRAL-DIRECT:${plan.externalId}`,
        expiresAt: secondExpiry,
        configuration: configuration as unknown as Prisma.InputJsonValue,
        features: plan.features,
      }),
    );
    assert(renewed?.id === first?.id, "renewal should reuse the same grant");
    assert(
      renewed?.expiresAt.getTime() === secondExpiry.getTime(),
      "renewal should extend the expiry",
    );

    const count = await prisma.passGrant.count({
      where: {
        businessId: business.id,
        source: "CENTRAL",
        transactionId: `CENTRAL-DIRECT:${plan.externalId}`,
      },
    });
    assert(count === 1, "renewal should not duplicate the grant");

    await prisma.$transaction((tx) =>
      revokePassGrantTx(tx, {
        grantId: first!.id,
        reason: "smoke test",
        revokedByAdminId: "central",
        email: null,
      }),
    );
    await prisma.businessPlan.updateMany({
      where: { businessId: business.id, activePassGrantId: first!.id },
      data: { activePassGrantId: null, passAccess: Prisma.JsonNull },
    });
    const afterRevoke = await prisma.businessPlan.findUniqueOrThrow({
      where: { businessId: business.id },
    });
    const denied = await entitlements.resolve(business.id, afterRevoke);
    assert(denied.kind === "none", "revoked pass should deny access");

    // ── Provisioner: entitlement path, membership coexistence, revocation ──
    const growth = await prisma.passPlan.findUniqueOrThrow({
      where: { externalId: "growth-90-day" },
    });
    const directDecision: AccessDecision = {
      allowed: true,
      source: "access_pass",
      planId: growth.externalId,
      planName: growth.name,
      membershipName: null,
      expiresAt: new Date(now + 20 * DAY_MS).toISOString(),
      quotas: { maxGroups: 20 },
      limits: { canCreateGroups: false },
      features: [],
      trialDaysRemaining: 0,
      tasks: [],
    };

    await provisioner.sync(business.id, directDecision, []);
    const directGrant = await prisma.passGrant.findFirstOrThrow({
      where: {
        businessId: business.id,
        source: "CENTRAL",
        transactionId: `CENTRAL-DIRECT:${growth.externalId}`,
      },
    });
    assert(directGrant.status === "ACTIVE", "provisioner should grant access");
    const directConfig = passConfigView(directGrant.configuration);
    assert(
      directConfig.quotas.maxGroups === 20,
      "Central quota should override the catalogue",
    );
    assert(
      directConfig.featureFlags.canCreateGroups === false,
      "Central flag should override the catalogue",
    );

    // A membership wins the entitlement, but the direct pass stays in the
    // ledger with the package's exact expiry so it resumes later.
    const membershipDecision: AccessDecision = {
      ...directDecision,
      source: "membership",
      planId: null,
      planName: "Gold",
      membershipName: "Gold",
      expiresAt: null,
    };
    await provisioner.sync(business.id, membershipDecision, [
      {
        id: "pkg-growth",
        platform: "group",
        packageName: growth.name,
        externalPlanId: growth.externalId,
        planName: growth.name,
        planType: "ACCESS",
        status: "active",
        limits: { maxGroups: 12 },
        expiresAt: new Date(now + 40 * DAY_MS).toISOString(),
        billingCycle: "One-time",
        amount: 0,
        source: "direct",
      },
    ]);
    const refreshed = await prisma.passGrant.findUniqueOrThrow({
      where: { id: directGrant.id },
    });
    assert(
      refreshed.expiresAt.getTime() === (now + 40 * DAY_MS),
      "package expiry should refresh the pass",
    );
    assert(
      passConfigView(refreshed.configuration).quotas.maxGroups === 12,
      "package limits should refresh the pass",
    );

    await provisioner.sync(business.id, membershipDecision, [
      {
        id: "pkg-growth",
        platform: "group",
        packageName: growth.name,
        externalPlanId: growth.externalId,
        planName: growth.name,
        planType: "ACCESS",
        status: "inactive",
        limits: { maxGroups: 12 },
        expiresAt: new Date(now + 40 * DAY_MS).toISOString(),
        billingCycle: "One-time",
        amount: 0,
        source: "direct",
      },
    ]);
    const cancelled = await prisma.passGrant.findUniqueOrThrow({
      where: { id: directGrant.id },
    });
    assert(
      cancelled.status === "REVOKED",
      "an inactive ACCESS package should revoke the pass",
    );

    // Unknown catalogue product: honour the paid upstream pass with a hidden
    // snapshot that can be resolved on the next event.
    await provisioner.sync(
      business.id,
      {
        ...directDecision,
        planId: "ghost-99-day",
        planName: "Ghost Pass",
        expiresAt: new Date(now + 10 * DAY_MS).toISOString(),
      },
      [],
    );
    const ghostPlan = await prisma.passPlan.findUniqueOrThrow({
      where: { externalId: "ghost-99-day" },
    });
    assert(ghostPlan.hidden, "unknown pass should create a hidden snapshot");
    const ghostGrant = await prisma.passGrant.findFirstOrThrow({
      where: {
        businessId: business.id,
        planId: ghostPlan.id,
        source: "CENTRAL",
      },
    });
    assert(ghostGrant.status === "ACTIVE", "unknown pass should be honoured");

    // Plans/memberships supersede access passes: a live membership is the
    // entitlement, but the pass stays in the ledger and resumes when the
    // membership ends.
    await provisioner.sync(
      business.id,
      {
        ...directDecision,
        planId: plan.externalId,
        planName: plan.name,
        expiresAt: new Date(now + 30 * DAY_MS).toISOString(),
      },
      [],
    );
    const membershipStart = new Date(now + 30 * DAY_MS);
    await prisma.businessPlan.update({
      where: { businessId: business.id },
      data: {
        accessSource: "membership",
        status: "Active",
        paid: true,
        planId: null,
        planName: "Gold",
        variant: "Standard",
        accessDays: 30,
        accessExpiresAt: membershipStart,
        activePassGrantId: null,
        passAccess: Prisma.JsonNull,
      },
    });
    const membershipPlan = await prisma.businessPlan.findUniqueOrThrow({
      where: { businessId: business.id },
    });
    const projectedMembership = await entitlements.project(
      business.id,
      membershipPlan,
    );
    const membershipResolved = await entitlements.resolve(
      business.id,
      projectedMembership,
    );
    assert(
      membershipResolved.kind === "plan" &&
        membershipResolved.source === "membership",
      "membership should supersede the access pass",
    );

    await prisma.businessPlan.update({
      where: { businessId: business.id },
      data: { accessExpiresAt: new Date(now - DAY_MS) },
    });
    const expiredMembership = await prisma.businessPlan.findUniqueOrThrow({
      where: { businessId: business.id },
    });
    const projectedPass = await entitlements.project(
      business.id,
      expiredMembership,
    );
    const passResolved = await entitlements.resolve(
      business.id,
      projectedPass,
    );
    assert(
      passResolved.kind === "pass",
      "the access pass should resume when the membership ends",
    );

    console.log("central-pass smoke checks passed");
  } finally {
    await prisma.business
      .delete({ where: { id: business.id } })
      .catch(() => undefined);
    await prisma.passPlan
      .deleteMany({ where: { externalId: "ghost-99-day", hidden: true } })
      .catch(() => undefined);
    await prisma.$disconnect();
  }
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await prisma.$disconnect();
  process.exitCode = 1;
});
