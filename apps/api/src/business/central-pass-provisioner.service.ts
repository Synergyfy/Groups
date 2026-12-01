import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import type { PassPlan } from "../generated/prisma/client.js";
import { Prisma } from "../generated/prisma/client.js";
import type { AccessDecision } from "../auth/entitlement-access.js";
import { mergePassConfiguration } from "../access-passes/pass-config.js";
import {
  revokePassGrantTx,
  upsertCentralPassGrantTx,
} from "../access-passes/pass-grant.service.js";
import { resolvePassPlanByExternalId } from "../access-passes/pass-plan-resolver.js";
import type { CentralPlatformPackage } from "../mcom/mcom.types.js";
import { PrismaService } from "../prisma/prisma.service.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const TRANSACTION_PREFIX = "CENTRAL-DIRECT:";

interface DirectPass {
  externalId: string;
  name: string | null;
  expiresAt: Date;
  limits: Record<string, unknown>;
  features: string[];
}

/**
 * Reconciles a Central Hub access pass into the local grant ledger.
 *
 * Central sells the bundle and creates one `PlatformPackage` for this app. The
 * entitlement (`DIRECT_PACKAGE`) supplies the plan id + expiry; the
 * introspection `packages` array supplies the exact package status. Only
 * `source = CENTRAL` direct grants are ever touched, so a locally purchased
 * pass, a code or an admin grant is never lost.
 */
@Injectable()
export class CentralPassProvisionerService {
  private readonly logger = new Logger(CentralPassProvisionerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async sync(
    businessId: string,
    decision: AccessDecision | null,
    packages: CentralPlatformPackage[],
  ): Promise<void> {
    if (!decision) return;

    const direct = await this.directPass(decision, packages);
    if (direct) {
      await this.grant(businessId, direct);
      return;
    }

    const cancelled = await this.cancelledGroupsPackage(packages);
    if (cancelled) {
      await this.revoke(businessId, cancelled.externalPlanId);
      return;
    }

    // `access.hasAccess === false` is authoritative. Expire only the grants
    // this integration owns; a local purchase keeps its own source.
    if (!decision.allowed) {
      await this.revoke(businessId, decision.planId ?? null);
    }
  }

  private async directPass(
    decision: AccessDecision,
    packages: CentralPlatformPackage[],
  ): Promise<DirectPass | null> {
    if (!decision.allowed) return null;

    // 1. Central explicitly resolved a direct pass for this client.
    if (decision.source === "access_pass") {
      if (!decision.planId) return null;
      const pkg = packages.find(
        (entry) =>
          entry.planType === "ACCESS" &&
          entry.externalPlanId === decision.planId,
      );
      const expiresAt = decision.expiresAt ?? pkg?.expiresAt ?? null;
      if (!expiresAt) return null;
      return {
        externalId: decision.planId,
        name: decision.planName ?? pkg?.planName ?? pkg?.packageName ?? null,
        expiresAt: new Date(expiresAt),
        limits: {
          ...decision.quotas,
          ...decision.limits,
          ...(pkg?.limits ?? {}),
        },
        features: decision.features,
      };
    }

    // 2. A membership or trial won the entitlement, but a live Groups access
    // pass still exists. Keep it in the ledger so it resumes when the
    // membership/trial ends; the resolver still prefers the plan.
    const pkg = await this.activeGroupsPackage(packages);
    if (!pkg?.externalPlanId || !pkg.expiresAt) return null;
    return {
      externalId: pkg.externalPlanId,
      name: pkg.planName ?? pkg.packageName,
      expiresAt: new Date(pkg.expiresAt),
      limits: pkg.limits ?? {},
      features: [],
    };
  }

  private async activeGroupsPackage(
    packages: CentralPlatformPackage[],
  ): Promise<CentralPlatformPackage | null> {
    for (const pkg of packages) {
      if (pkg.planType !== "ACCESS" || pkg.status !== "active") continue;
      if (!pkg.expiresAt || new Date(pkg.expiresAt).getTime() <= Date.now()) {
        continue;
      }
      if (await this.isGroupsPackage(pkg)) return pkg;
    }
    return null;
  }

  private async cancelledGroupsPackage(
    packages: CentralPlatformPackage[],
  ): Promise<CentralPlatformPackage | null> {
    for (const pkg of packages) {
      if (pkg.planType !== "ACCESS" || !pkg.externalPlanId) continue;
      if (!(await this.isGroupsPackage(pkg))) continue;
      const expired =
        pkg.expiresAt && new Date(pkg.expiresAt).getTime() <= Date.now();
      if (pkg.status !== "active" || expired) return pkg;
    }
    return null;
  }

  private async isGroupsPackage(
    pkg: CentralPlatformPackage,
  ): Promise<boolean> {
    if (this.matchesPlatform(pkg.platform)) return true;
    if (!pkg.externalPlanId) return false;
    return (
      (await resolvePassPlanByExternalId(
        this.prisma,
        pkg.externalPlanId,
        null,
      )) !== null
    );
  }

  private matchesPlatform(value: string): boolean {
    const normalise = (entry: string) => entry.trim().toLowerCase();
    const aliases = new Set(
      [
        this.config.get<string>("MCOM_PLATFORM_ALIASES", ""),
        this.config.get<string>("MCOM_PLATFORM_SLUG", "group"),
        this.config.get<string>("MCOM_CLIENT_ID", "mcom-group"),
      ]
        .join(",")
        .split(",")
        .map(normalise)
        .filter(Boolean),
    );
    return aliases.has(normalise(value));
  }

  private async grant(businessId: string, direct: DirectPass): Promise<void> {
    const plan = await this.resolvePlan(direct);
    const configuration = mergePassConfiguration(plan.configuration, direct.limits);
    const transactionId = `${TRANSACTION_PREFIX}${plan.externalId}`;

    await this.prisma.$transaction((tx) =>
      upsertCentralPassGrantTx(tx, {
        businessId,
        plan,
        transactionId,
        expiresAt: direct.expiresAt,
        configuration: configuration as unknown as Prisma.InputJsonValue,
        features: direct.features.length > 0 ? direct.features : plan.features,
      }),
    );
  }

  private async resolvePlan(direct: DirectPass): Promise<PassPlan> {
    const found = await resolvePassPlanByExternalId(
      this.prisma,
      direct.externalId,
      direct.name,
    );
    if (found) return found;
    return this.createHiddenSnapshot(direct);
  }

  /**
   * Honour a paid upstream pass even when the local catalogue no longer knows
   * the product. The unique `externalId` makes repeated events idempotent.
   */
  private async createHiddenSnapshot(direct: DirectPass): Promise<PassPlan> {
    const days = Math.max(
      1,
      Math.ceil((direct.expiresAt.getTime() - Date.now()) / DAY_MS),
    );
    const name = direct.name?.trim() || "Central Hub Access Pass";
    const configuration = mergePassConfiguration({}, direct.limits);

    return this.prisma.passPlan.upsert({
      where: { externalId: direct.externalId },
      create: {
        externalId: direct.externalId,
        name,
        slug: `central-${slugify(name)}-${randomUUID().slice(0, 8)}`,
        description: `Provisioned by Central Hub (${direct.externalId}).`,
        durationDays: days,
        configuration: configuration as unknown as Prisma.InputJsonValue,
        features: direct.features,
        priceMinor: 0,
        currency: "GBP",
        isActive: false,
        purchaseEnabled: false,
        codeRedemptionEnabled: false,
        hidden: true,
      },
      update: {},
    });
  }

  private async revoke(
    businessId: string,
    externalPlanId: string | null,
  ): Promise<void> {
    const plan = externalPlanId
      ? await resolvePassPlanByExternalId(this.prisma, externalPlanId, null)
      : null;

    const grants = await this.prisma.passGrant.findMany({
      where: {
        businessId,
        source: "CENTRAL",
        status: "ACTIVE",
        transactionId: { startsWith: TRANSACTION_PREFIX },
        ...(plan ? { planId: plan.id } : {}),
      },
      select: { id: true },
    });
    if (grants.length === 0) return;

    await this.prisma.$transaction(async (tx) => {
      for (const grant of grants) {
        await revokePassGrantTx(tx, {
          grantId: grant.id,
          reason: "Central Hub access pass ended or was cancelled.",
          revokedByAdminId: "central",
          email: null,
        });
      }
      await tx.businessPlan.updateMany({
        where: {
          businessId,
          activePassGrantId: { in: grants.map((grant) => grant.id) },
        },
        data: {
          activePassGrantId: null,
          passAccess: Prisma.JsonNull,
        },
      });
    });

    this.logger.log(
      `Revoked ${grants.length} Central direct pass grant(s) for ${businessId}.`,
    );
  }
}

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "access-pass"
  );
}
