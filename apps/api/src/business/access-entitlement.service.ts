import { Injectable } from "@nestjs/common";
import type { BusinessPlan, PassGrant, Plan } from "../generated/prisma/client.js";
import { Prisma } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";
import {
  passConfigView,
  type PassConfiguration,
} from "../access-passes/pass-config.js";
import {
  isLocalSnapshotActive,
  isPlanActive,
  localPlanSnapshot,
} from "./business.rules.js";

export type EntitlementKind = "plan" | "pass" | "none";

export interface EffectiveEntitlement {
  kind: EntitlementKind;
  /** Where the effective access came from. */
  source: "local" | "membership" | "trial" | "access_pass" | "none";
  planName: string | null;
  variant: string;
  planId: string | null;
  expiresAt: Date | null;
  startsAt: Date | null;
  daysRemaining: number;
  quotas: Record<string, number>;
  featureFlags: Record<string, boolean>;
  disabledNavIds: string[];
  features: string[];
  passGrantId?: string;
  passPlanId?: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function daysRemaining(expiresAt: Date | null, now: Date): number {
  if (!expiresAt) return 0;
  return Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / DAY_MS));
}

function passSnapshot(grant: PassGrant) {
  return {
    grantId: grant.id,
    planId: grant.planId,
    planName: grant.planName,
    startsAt: grant.startsAt.toISOString(),
    expiresAt: grant.expiresAt.toISOString(),
    durationDays: grant.durationDays,
    priceMinor: grant.priceMinor,
    currency: grant.currency,
    features: grant.features,
    configuration: grant.configuration,
    source: grant.source,
  };
}

/**
 * Resolves the one entitlement that actually gates the business: an active
 * plan (local purchase, Central membership or trial) first, then an active
 * access pass. It also projects an effective pass onto the single
 * `BusinessPlan` row so every existing reader keeps working.
 */
@Injectable()
export class AccessEntitlementService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Called after `BusinessContextService.findOrCreatePlan` has resolved the
   * plan/membership. Projects the latest live pass, or restores the local plan
   * when a pass has just ended.
   */
  async project(businessId: string, plan: BusinessPlan): Promise<BusinessPlan> {
    const now = new Date();
    const isPassProjection = plan.accessSource === "access_pass";

    // A live plan or membership always takes precedence over a pass.
    if (isPlanActive(plan, now.getTime()) && !isPassProjection) {
      if (plan.activePassGrantId || plan.passAccess) {
        return this.prisma.businessPlan.update({
          where: { businessId },
          data: {
            activePassGrantId: null,
            passAccess: Prisma.JsonNull,
          },
        });
      }
      return plan;
    }

    if (isPassProjection && plan.activePassGrantId) {
      const current = await this.prisma.passGrant.findUnique({
        where: { id: plan.activePassGrantId },
      });
      if (
        current &&
        current.status === "ACTIVE" &&
        current.expiresAt.getTime() > now.getTime()
      ) {
        // Pick up catalogue changes explicitly propagated to active grants.
        if (
          JSON.stringify(plan.passAccess ?? null) ===
          JSON.stringify(passSnapshot(current))
        ) {
          return plan;
        }
        return this.prisma.businessPlan.update({
          where: { businessId },
          data: this.passProjection(current, now),
        });
      }
    }

    const grant = await this.activeGrant(businessId, now);
    if (grant) {
      return this.prisma.businessPlan.update({
        where: { businessId },
        data: this.passProjection(grant, now),
      });
    }

    if (isPassProjection) {
      const local = localPlanSnapshot(plan);
      if (isLocalSnapshotActive(local, now.getTime()) && local) {
        return this.prisma.businessPlan.update({
          where: { businessId },
          data: {
            variant: local.variant,
            planId: local.planId,
            planName: local.planName,
            status: "Active",
            paid: local.paid,
            accessDays: local.accessDays,
            accessFeeMinor: local.accessFeeMinor,
            agreementAccepted: local.agreementAccepted,
            agreedAt: local.agreedAt ? new Date(local.agreedAt) : null,
            accessExpiresAt: local.accessExpiresAt
              ? new Date(local.accessExpiresAt)
              : null,
            accessSource: "local",
            externalPlanId: null,
            membershipName: null,
            accessReason: null,
            upgradeUrl: null,
            programmeTasks: Prisma.JsonNull,
            centralQuotas: Prisma.JsonNull,
            activePassGrantId: null,
            passAccess: Prisma.JsonNull,
          },
        });
      }

      return this.prisma.businessPlan.update({
        where: { businessId },
        data: {
          status: "Expired",
          paid: false,
          activePassGrantId: null,
          passAccess: Prisma.JsonNull,
        },
      });
    }

    return plan;
  }

  /** Derive the effective entitlement from the already-projected plan row. */
  async resolve(
    businessId: string,
    plan: BusinessPlan,
    now = new Date(),
  ): Promise<EffectiveEntitlement> {
    if (plan.accessSource === "access_pass" && isPlanActive(plan, now.getTime())) {
      const grant = plan.activePassGrantId
        ? await this.prisma.passGrant.findUnique({
            where: { id: plan.activePassGrantId },
          })
        : await this.activeGrant(businessId, now);

      if (
        grant &&
        grant.status === "ACTIVE" &&
        grant.startsAt.getTime() <= now.getTime() &&
        grant.expiresAt.getTime() > now.getTime()
      ) {
        const config = passConfigView(grant.configuration);
        return {
          kind: "pass",
          source: "access_pass",
          planName: grant.planName,
          variant: "Standard",
          planId: null,
          expiresAt: grant.expiresAt,
          startsAt: grant.startsAt,
          daysRemaining: daysRemaining(grant.expiresAt, now),
          quotas: config.quotas,
          featureFlags: config.featureFlags,
          disabledNavIds: config.disabledNavIds,
          features: grant.features,
          passGrantId: grant.id,
          passPlanId: grant.planId,
        };
      }
    }

    // An access-pass projection without a live grant is not a plan. This is
    // the revocation/expiry path: deny instead of falling through to the
    // `kind: "plan"` branch with empty pass quotas.
    if (plan.accessSource === "access_pass") {
      return {
        kind: "none",
        source: "none",
        planName: null,
        variant: "Standard",
        planId: null,
        expiresAt: plan.accessExpiresAt,
        startsAt: null,
        daysRemaining: 0,
        quotas: {},
        featureFlags: {},
        disabledNavIds: [],
        features: [],
      };
    }

    if (isPlanActive(plan, now.getTime())) {
      const source =
        plan.accessSource === "membership" || plan.accessSource === "trial"
          ? plan.accessSource
          : "local";
      return {
        kind: "plan",
        source,
        planName: plan.planName,
        variant: plan.variant,
        planId: plan.planId,
        expiresAt: plan.accessExpiresAt,
        startsAt: null,
        daysRemaining: daysRemaining(plan.accessExpiresAt, now),
        quotas: {},
        featureFlags: {},
        disabledNavIds: [],
        features: [],
      };
    }

    return {
      kind: "none",
      source: "none",
      planName: null,
      variant: "Standard",
      planId: null,
      expiresAt: plan.accessExpiresAt,
      startsAt: null,
      daysRemaining: 0,
      quotas: {},
      featureFlags: {},
      disabledNavIds: [],
      features: [],
    };
  }

  /** The live pass with the latest expiry, if any. */
  async activeGrant(businessId: string, now = new Date()): Promise<PassGrant | null> {
    return this.prisma.passGrant.findFirst({
      where: {
        businessId,
        status: "ACTIVE",
        startsAt: { lte: now },
        expiresAt: { gt: now },
      },
      orderBy: { expiresAt: "desc" },
    });
  }

  private passProjection(
    grant: PassGrant,
    now: Date,
  ): Prisma.BusinessPlanUpdateInput {
    const config: PassConfiguration = passConfigView(grant.configuration);
    return {
      variant: "Standard",
      planId: null,
      planName: grant.planName,
      status: "Active",
      paid: true,
      accessDays: daysRemaining(grant.expiresAt, now),
      accessFeeMinor: grant.priceMinor,
      // A pass is prepaid; the local plan agreement does not apply.
      agreementAccepted: true,
      agreedAt: now,
      accessExpiresAt: grant.expiresAt,
      accessSource: "access_pass",
      externalPlanId: grant.planId,
      membershipName: null,
      accessReason: null,
      upgradeUrl: null,
      programmeTasks: Prisma.JsonNull,
      centralQuotas: {
        quotas: config.quotas,
        limits: config.quotas,
        featureFlags: config.featureFlags,
        disabledNavIds: config.disabledNavIds,
        features: grant.features,
      } as Prisma.InputJsonValue,
      activePassGrantId: grant.id,
      passAccess: passSnapshot(grant) as Prisma.InputJsonValue,
    };
  }

  /**
   * Quota for a pass projection. Plan quotas keep their existing catalogue
   * logic so plan behaviour is unchanged.
   */
  async planCatalogue(plan: BusinessPlan): Promise<Plan | null> {
    if (!plan.planId) return null;
    return this.prisma.plan.findUnique({ where: { id: plan.planId } });
  }
}
