import {
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { SessionUser } from "../auth/auth.types.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { BusinessContextService } from "../business/business-context.service.js";
import { PaymentsService } from "../payments/payments.service.js";
import { mapBusinessPlan } from "../business/business.mappers.js";
import { toPlanAccess, accessQuotas } from "../business/business.rules.js";
import {
  mapPassCode,
  mapPassGrant,
  mapPassPlan,
} from "./access-pass.mappers.js";
import { normalizePassCode } from "./pass-code.generator.js";
import { PASS_CONFIG_SCHEMA } from "./pass-config.js";
import { grantPassTx } from "./pass-grant.service.js";
import type { PurchasePassDto, RedeemPassCodeDto } from "./dto/access-pass.dto.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface PassStartOption {
  id: "NOW" | "AFTER_PLAN" | "CODE";
  title: string;
  description: string;
  startsAt?: string;
  expiresAt?: string;
  recommended?: boolean;
  available?: boolean;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

function startOptions(
  plan: { durationDays: number },
  planEndsAt: Date | null,
  now: Date,
  hasActivePlan = Boolean(planEndsAt),
): PassStartOption[] {
  const nowStart = now;
  const nowExpiry = addDays(nowStart, plan.durationDays);
  const afterStart = planEndsAt && planEndsAt > now ? planEndsAt : now;
  const afterExpiry = addDays(afterStart, plan.durationDays);

  return [
    {
      id: "NOW",
      title: "Activate immediately",
      description: planEndsAt
        ? `On standby now. It runs from today to ${nowExpiry.toISOString().slice(0, 10)}; your plan covers you until ${planEndsAt.toISOString().slice(0, 10)}.`
        : `Starts now and runs until ${nowExpiry.toISOString().slice(0, 10)}.`,
      startsAt: nowStart.toISOString(),
      expiresAt: nowExpiry.toISOString(),
      recommended: true,
    },
    {
      id: "AFTER_PLAN",
      title: "Start after my plan ends",
      description: planEndsAt
        ? `Your full ${plan.durationDays} days begin when your plan ends on ${planEndsAt.toISOString().slice(0, 10)} and run to ${afterExpiry.toISOString().slice(0, 10)}.`
        : hasActivePlan
          ? "Your current plan has no fixed end date, so we cannot schedule this pass for later. Choose immediate activation or keep it as a code."
          : `Starts now and runs until ${afterExpiry.toISOString().slice(0, 10)}.`,
      startsAt: afterStart.toISOString(),
      expiresAt: afterExpiry.toISOString(),
      recommended: false,
      available: Boolean(planEndsAt) || !hasActivePlan,
    },
    {
      id: "CODE",
      title: "Send me a code",
      description:
        "No pass is activated now. We email a single-use code, and it also appears on this page so you can redeem it whenever you like.",
      recommended: false,
    },
  ];
}

@Injectable()
export class AccessPassesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: BusinessContextService,
    private readonly payments: PaymentsService,
    private readonly config: ConfigService,
  ) {}

  schema() {
    return PASS_CONFIG_SCHEMA;
  }

  /** Catalogue with per-plan activation options and purchase eligibility. */
  async listPlans(user: SessionUser) {
    const ctx = await this.context.resolve(user);
    const now = new Date();
    const [plans, grants, codes] = await Promise.all([
      this.prisma.passPlan.findMany({
        where: { isActive: true, hidden: false },
        orderBy: [{ priceMinor: "asc" }, { durationDays: "asc" }],
      }),
      this.activeAndUpcomingGrants(ctx.business.id, now),
      this.prisma.passCode.findMany({
        where: {
          assignedBusinessId: ctx.business.id,
          status: "ACTIVE",
        },
        include: { plan: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);

    const hasActivePlan = ctx.entitlement.kind === "plan";
    const planEndsAt =
      hasActivePlan && ctx.plan.accessExpiresAt
        ? ctx.plan.accessExpiresAt
        : null;

    return {
      centralStoreUrl:
        this.config.get<string>("MCOM_ACCESS_PASS_STORE_URL", "").trim() ||
        null,
      plans: plans
        .filter((plan) => plan.purchaseEnabled)
        .map((plan) => ({
          ...mapPassPlan(plan),
          alreadyActive: grants.some(
            (grant) =>
              grant.planId === plan.id &&
              grant.status === "ACTIVE" &&
              grant.expiresAt.getTime() > now.getTime(),
          ),
          startOptions: startOptions(plan, planEndsAt, now, hasActivePlan),
        })),
      accessPassPlans: plans.map(mapPassPlan),
      activePlan: hasActivePlan
        ? {
            name: ctx.plan.planName,
            source: ctx.plan.accessSource,
            expiresAt: planEndsAt?.toISOString() ?? null,
            daysRemaining: ctx.entitlement.daysRemaining,
            openEnded: !planEndsAt,
          }
        : null,
      activeGrants: grants.map(mapPassGrant),
      codes: codes.map(mapPassCode),
    };
  }

  /** Current entitlement plus the pass ledger the business can see. */
  async me(user: SessionUser) {
    const ctx = await this.context.resolve(user);
    const now = new Date();
    const [grants, codes] = await Promise.all([
      this.activeAndUpcomingGrants(ctx.business.id, now),
      this.prisma.passCode.findMany({
        where: {
          OR: [
            { assignedBusinessId: ctx.business.id },
            { assignedEmail: ctx.user.email.trim().toLowerCase() },
          ],
        },
        include: { plan: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);

    return {
      plan: mapBusinessPlan(ctx.plan),
      access: toPlanAccess(ctx.plan),
      entitlement: {
        ...ctx.entitlement,
        expiresAt: ctx.entitlement.expiresAt?.toISOString() ?? null,
        startsAt: ctx.entitlement.startsAt?.toISOString() ?? null,
      },
      grants: grants.map(mapPassGrant),
      codes: codes.map(mapPassCode),
    };
  }

  /**
   * Force a Central Hub re-introspection. Used after a user buys a bundle in
   * Central and returns, so access does not wait for the 5-minute cache.
   */
  async refresh(user: SessionUser) {
    await this.context.resolve(user, { forceCentral: true });
    return this.me(user);
  }

  /** Live quota usage for the dashboard. */
  async usage(user: SessionUser) {
    const ctx = await this.context.resolve(user);
    const [groups, circles] = await Promise.all([
      this.prisma.group.count({ where: { ownerId: ctx.business.id } }),
      this.prisma.circle.count({ where: { businessId: ctx.business.id } }),
    ]);

    const quotas =
      ctx.entitlement.kind === "pass"
        ? {
            maxGroups: Number(ctx.entitlement.quotas.maxGroups ?? 0),
            maxCircles: Number(ctx.entitlement.quotas.maxCircles ?? 0),
          }
        : (() => {
            const fallback = accessQuotas(ctx.config, ctx.plan);
            return {
              maxGroups: fallback.groups,
              maxCircles: fallback.circles,
            };
          })();

    const entry = (limit: number, used: number) => ({
      limit,
      used,
      remaining: limit < 0 ? -1 : Math.max(0, limit - used),
      unlimited: limit < 0,
    });

    return {
      source: ctx.entitlement.source,
      groups: entry(quotas.maxGroups, groups),
      circles: entry(quotas.maxCircles, circles),
    };
  }

  initiatePurchase(user: SessionUser, dto: PurchasePassDto) {
    return this.payments.createAccessPassPayment(user, dto);
  }

  confirmPurchase(user: SessionUser, paymentId: string) {
    return this.payments.confirmPayment(user, paymentId, {});
  }

  /** Redeem one code atomically, locking the row for the whole operation. */
  async redeem(user: SessionUser, dto: RedeemPassCodeDto) {
    const ctx = await this.context.resolve(user);
    const code = normalizePassCode(dto.code);
    const email = ctx.user.email.trim().toLowerCase();

    return this.prisma.$transaction(async (tx) => {
      // Serialises two users redeeming the same single-use code.
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM pass_codes WHERE code = ${code} FOR UPDATE
      `;
      if (rows.length === 0) {
        throw new NotFoundException({
          code: "CODE_NOT_FOUND",
          message: "That code does not exist. Check it and try again.",
        });
      }

      const passCode = await tx.passCode.findUniqueOrThrow({
        where: { code },
        include: { plan: true },
      });
      const now = new Date();

      if (passCode.status === "REVOKED") {
        throw new ConflictException({
          code: "CODE_REVOKED",
          message: "That code has been revoked.",
        });
      }
      if (passCode.status === "EXPIRED") {
        throw new ConflictException({
          code: "CODE_EXPIRED",
          message: "That code has expired.",
        });
      }
      if (
        passCode.status === "EXHAUSTED" ||
        passCode.timesUsed >= passCode.maxUses
      ) {
        throw new ConflictException({
          code: "CODE_EXHAUSTED",
          message: "That code has already been used.",
        });
      }
      if (passCode.expiresAt && passCode.expiresAt.getTime() <= now.getTime()) {
        throw new ConflictException({
          code: "CODE_EXPIRED",
          message: "That code has expired.",
        });
      }
      if (!passCode.plan.isActive) {
        throw new ConflictException({
          code: "PLAN_INACTIVE",
          message: "The pass behind this code is not available.",
        });
      }
      if (!passCode.plan.codeRedemptionEnabled) {
        throw new ConflictException({
          code: "PLAN_NOT_REDEEMABLE",
          message: "This pass cannot be redeemed with a code.",
        });
      }
      if (
        passCode.restrictToAssignedUser &&
        passCode.assignedBusinessId !== ctx.business.id &&
        passCode.assignedEmail?.trim().toLowerCase() !== email
      ) {
        throw new ConflictException({
          code: "CODE_RESTRICTED",
          message: "That code is assigned to another account.",
        });
      }

      const grant = await grantPassTx(tx, {
        businessId: ctx.business.id,
        plan: passCode.plan,
        source: "CODE",
        codeId: passCode.id,
      });

      const consumed = passCode.timesUsed + 1;
      await tx.passCode.update({
        where: { id: passCode.id },
        data: {
          timesUsed: { increment: 1 },
          lastUsedAt: now,
          ...(consumed >= passCode.maxUses ? { status: "EXHAUSTED" } : {}),
        },
      });

      await tx.auditLog.create({
        data: {
          action: "pass-code-redeemed",
          actorId: ctx.user.id,
          actorName: ctx.business.name,
          targetType: "pass-code",
          targetId: passCode.id,
          targetName: passCode.code,
          detail: `Redeemed code for ${passCode.plan.name} (${passCode.plan.durationDays} days)`,
        },
      });

      return {
        grant: mapPassGrant(grant),
        plan: mapPassPlan(passCode.plan),
      };
    });
  }

  private async activeAndUpcomingGrants(businessId: string, now: Date) {
    return this.prisma.passGrant.findMany({
      where: {
        businessId,
        status: "ACTIVE",
        expiresAt: { gt: now },
      },
      include: {
        plan: { select: { slug: true } },
        code: { select: { code: true } },
      },
      orderBy: [{ expiresAt: "desc" }, { createdAt: "desc" }],
    });
  }
}
