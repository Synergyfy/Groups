import type { PassPlan } from "../src/generated/prisma/client.js";
import { mergePassConfiguration } from "../src/access-passes/pass-config.js";
import { resolvePassPlanByExternalId } from "../src/access-passes/pass-plan-resolver.js";
import type { PrismaService } from "../src/prisma/prisma.service.js";

const UUID = "11111111-1111-1111-1111-111111111111";

const plans = [
  {
    id: UUID,
    externalId: "starter-30-day",
    slug: "starter-slug",
    name: "Starter Pass",
  },
  {
    id: "22222222-2222-2222-2222-222222222222",
    externalId: "growth-90-day",
    slug: "growth-90-day",
    name: "Growth Pass",
  },
] as unknown as PassPlan[];

const fakePrisma = {
  passPlan: {
    async findUnique({ where }: { where: Record<string, string> }) {
      return (
        plans.find((plan) => {
          if ("externalId" in where) return plan.externalId === where.externalId;
          if ("id" in where) return plan.id === where.id;
          if ("slug" in where) return plan.slug === where.slug;
          return false;
        }) ?? null
      );
    },
    async findFirst({
      where,
    }: {
      where: { name?: { equals?: string } };
    }) {
      const name = where.name?.equals?.toLowerCase();
      return (
        plans.find((plan) => plan.name.toLowerCase() === name) ?? null
      );
    },
  },
} as unknown as PrismaService;

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const base = {
  quotas: { maxGroups: 5, maxCircles: 3, monthlyPoints: 1000 },
  featureFlags: { canCreateGroups: true, hasAdvancedAnalytics: false },
  disabledNavIds: ["nav.messages"],
};

try {
  assert(
    (await resolvePassPlanByExternalId(fakePrisma, "starter-30-day"))?.id ===
      UUID,
    "external id should resolve",
  );
  assert(
    (await resolvePassPlanByExternalId(fakePrisma, UUID))?.externalId ===
      "starter-30-day",
    "UUID fallback should resolve",
  );
  assert(
    (await resolvePassPlanByExternalId(fakePrisma, "starter-slug"))?.externalId ===
      "starter-30-day",
    "slug fallback should resolve",
  );
  assert(
    (await resolvePassPlanByExternalId(fakePrisma, null, "Growth Pass"))
      ?.externalId === "growth-90-day",
    "name fallback should resolve",
  );
  assert(
    (await resolvePassPlanByExternalId(fakePrisma, "missing")) === null,
    "unknown id should miss",
  );

  const flat = mergePassConfiguration(base, {
    maxGroups: 10,
    canCreateGroups: false,
    hasAdvancedAnalytics: true,
    unknownQuota: "not-a-number",
    unknownFlag: "yes",
  });
  assert(flat.quotas.maxGroups === 10, "numeric override should win");
  assert(flat.quotas.maxCircles === 3, "untouched quota should stay");
  assert(
    flat.featureFlags.canCreateGroups === false,
    "boolean override should win",
  );
  assert(
    flat.featureFlags.hasAdvancedAnalytics === true,
    "boolean override should enable",
  );
  assert(
    flat.disabledNavIds.includes("nav.messages"),
    "navigation policy should be preserved",
  );
  assert(
    !("unknownQuota" in flat.quotas) && !("unknownFlag" in flat.featureFlags),
    "invalid values should be ignored",
  );

  const nested = mergePassConfiguration(base, {
    quotas: { maxCircles: 7 },
    featureFlags: { canRunPaidGroups: true },
  });
  assert(nested.quotas.maxCircles === 7, "nested quota override should win");
  assert(
    nested.featureFlags.canRunPaidGroups === true,
    "nested flag override should win",
  );

  console.log("central-pass unit checks passed");
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "central-pass unit check failed",
  );
  process.exitCode = 1;
}
