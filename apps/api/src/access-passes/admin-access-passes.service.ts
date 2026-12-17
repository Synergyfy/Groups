import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { SessionUser } from "../auth/auth.types.js";
import { Prisma } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";
import {
  mapPassCode,
  mapPassGrant,
  mapPassPlan,
} from "./access-pass.mappers.js";
import {
  mapPassEmail,
} from "./access-pass.mappers.js";
import {
  parsePassConfiguration,
} from "./pass-config.js";
import {
  grantPassTx,
  issuePassCodeTx,
  revokePassGrantTx,
} from "./pass-grant.service.js";
import type {
  CreatePassPlanDto,
  GeneratePassCodesDto,
  GrantPassDto,
  PassListQueryDto,
  RevokePassGrantDto,
  UpdatePassCodeDto,
  UpdatePassPlanDto,
} from "./dto/access-pass.dto.js";

const MAX_ERROR = 500;

@Injectable()
export class AdminAccessPassesService {
  constructor(private readonly prisma: PrismaService) {}

  // ─── Plans ───────────────────────────────────────────────────────────────

  async listPlans() {
    const [plans, grantees, codes] = await Promise.all([
      this.prisma.passPlan.findMany({
        orderBy: [{ isActive: "desc" }, { createdAt: "desc" }],
      }),
      this.prisma.passGrant.groupBy({
        by: ["planId"],
        where: { status: "ACTIVE", expiresAt: { gt: new Date() } },
        _count: { _all: true },
      }),
      this.prisma.passCode.groupBy({
        by: ["planId"],
        _count: { _all: true },
      }),
    ]);
    const activeByPlan = new Map(
      grantees.map((row) => [row.planId, row._count._all]),
    );
    const codesByPlan = new Map(
      codes.map((row) => [row.planId, row._count._all]),
    );

    return plans.map((plan) => ({
      ...mapPassPlan(plan),
      activeGrants: activeByPlan.get(plan.id) ?? 0,
      codesIssued: codesByPlan.get(plan.id) ?? 0,
    }));
  }

  async createPlan(dto: CreatePassPlanDto, actor?: SessionUser) {
    const configuration = parsePassConfiguration(dto.configuration, {
      strict: true,
    });
    try {
      const plan = await this.prisma.passPlan.create({
        data: {
          name: dto.name.trim(),
          slug: dto.slug.trim().toLowerCase(),
          externalId:
            dto.externalId?.trim().toLowerCase() ||
            dto.slug.trim().toLowerCase(),
          description: dto.description?.trim() ?? "",
          priceMinor: dto.priceMinor,
          currency: dto.currency ?? "GBP",
          durationDays: dto.durationDays,
          features: (dto.features ?? []).map((entry) => entry.trim()).filter(Boolean),
          configuration: configuration as unknown as Prisma.InputJsonValue,
          isActive: dto.isActive !== false,
          purchaseEnabled: dto.purchaseEnabled !== false,
          codeRedemptionEnabled: dto.codeRedemptionEnabled !== false,
          createdByAdminId: actor?.id ?? null,
        },
      });
      await this.audit(actor, {
        action: "config-updated",
        targetType: "pass-plan",
        targetId: plan.id,
        targetName: plan.name,
        detail: `Access pass created (${plan.durationDays} days, ${plan.priceMinor} minor)`,
      });
      return mapPassPlan(plan);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          "A pass with that slug or Central Hub ID already exists.",
        );
      }
      throw error;
    }
  }

  async updatePlan(id: string, dto: UpdatePassPlanDto, actor?: SessionUser) {
    await this.requirePlan(id);
    const configuration =
      dto.configuration !== undefined
        ? parsePassConfiguration(dto.configuration, { strict: true })
        : undefined;

    try {
      const plan = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.passPlan.update({
          where: { id },
          data: {
            name: dto.name?.trim(),
            slug: dto.slug?.trim().toLowerCase(),
            description: dto.description?.trim(),
            priceMinor: dto.priceMinor,
            currency: dto.currency,
            durationDays: dto.durationDays,
            features: dto.features
              ? dto.features.map((entry) => entry.trim()).filter(Boolean)
              : undefined,
            configuration: configuration
              ? (configuration as unknown as Prisma.InputJsonValue)
              : undefined,
            isActive: dto.isActive,
            purchaseEnabled: dto.purchaseEnabled,
            codeRedemptionEnabled: dto.codeRedemptionEnabled,
          },
        });

        if (dto.propagateToActiveGrants) {
          await tx.passGrant.updateMany({
            where: { planId: id, status: "ACTIVE" },
            data: {
              planName: updated.name,
              features: updated.features,
              configuration: updated.configuration as Prisma.InputJsonValue,
              ...(dto.durationDays !== undefined
                ? {}
                : {}),
            },
          });
        }

        return updated;
      });

      await this.audit(actor, {
        action: "config-updated",
        targetType: "pass-plan",
        targetId: plan.id,
        targetName: plan.name,
        detail: dto.propagateToActiveGrants
          ? "Access pass updated and propagated to active grants"
          : "Access pass updated (future grants only)",
      });
      return mapPassPlan(plan);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException("A pass with that slug already exists.");
      }
      throw error;
    }
  }

  async deactivatePlan(id: string, actor?: SessionUser) {
    const plan = await this.requirePlan(id);
    await this.prisma.passPlan.update({
      where: { id },
      data: { isActive: false },
    });
    await this.audit(actor, {
      action: "config-updated",
      targetType: "pass-plan",
      targetId: plan.id,
      targetName: plan.name,
      detail: "Access pass deactivated (existing grants keep working)",
    });
    return { ok: true };
  }

  // ─── Codes ───────────────────────────────────────────────────────────────

  async listCodes(query: PassListQueryDto) {
    const { page, pageSize } = this.pagination(query);
    const search = query.search?.trim();
    const where: Prisma.PassCodeWhereInput = {
      ...(query.planId ? { planId: query.planId } : {}),
      ...(query.status && query.status !== "all"
        ? { status: query.status as Prisma.EnumPassCodeStatusFilter["equals"] }
        : {}),
      ...(search
        ? {
            OR: [
              { code: { contains: search, mode: "insensitive" } },
              { assignedEmail: { contains: search, mode: "insensitive" } },
              { note: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.passCode.findMany({
        where,
        include: { plan: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.passCode.count({ where }),
    ]);

    return {
      items: items.map(mapPassCode),
      total,
      page,
      pageSize,
    };
  }

  async generateCodes(dto: GeneratePassCodesDto, actor?: SessionUser) {
    const plan = await this.requirePlan(dto.planId);
    if (dto.restrictToAssignedUser && !dto.assignedEmail && !dto.assignedBusinessId) {
      throw new BadRequestException(
        "Choose an email or business before restricting a code.",
      );
    }
    const quantity = Math.min(500, Math.max(1, dto.quantity ?? 1));

    const codes = await this.prisma.$transaction(async (tx) => {
      const created = [];
      for (let index = 0; index < quantity; index += 1) {
        created.push(
          await issuePassCodeTx(tx, {
            plan,
            email: dto.assignedEmail ?? null,
            assignedEmail: dto.assignedEmail ?? null,
            businessId: dto.assignedBusinessId ?? null,
            restrictToAssignedUser: dto.restrictToAssignedUser === true,
            maxUses: dto.maxUses ?? 1,
            expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
            note: dto.note ?? null,
            createdByAdminId: actor?.id ?? null,
          }),
        );
      }
      await tx.auditLog.create({
        data: this.auditData(actor, {
          action: "config-updated",
          targetType: "pass-code",
          targetId: plan.id,
          targetName: plan.name,
          detail: `Generated ${quantity} access pass code(s)`,
        }),
      });
      return created;
    });

    return codes.map((code) => mapPassCode(code));
  }

  async updateCode(id: string, dto: UpdatePassCodeDto, actor?: SessionUser) {
    const existing = await this.prisma.passCode.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("Pass code not found");

    const updated = await this.prisma.passCode.update({
      where: { id },
      data: {
        status: dto.status as never,
        assignedEmail: dto.assignedEmail?.trim().toLowerCase(),
        assignedBusinessId: dto.assignedBusinessId,
        restrictToAssignedUser: dto.restrictToAssignedUser,
        maxUses: dto.maxUses,
        expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
        note: dto.note,
      },
      include: { plan: { select: { name: true } } },
    });
    await this.audit(actor, {
      action: "config-updated",
      targetType: "pass-code",
      targetId: updated.id,
      targetName: updated.code,
      detail: `Access pass code updated (${updated.status})`,
    });
    return mapPassCode(updated);
  }

  async revokeCode(id: string, actor?: SessionUser) {
    const updated = await this.prisma.passCode.update({
      where: { id },
      data: { status: "REVOKED" },
      include: { plan: { select: { name: true } } },
    });
    await this.audit(actor, {
      action: "config-updated",
      targetType: "pass-code",
      targetId: updated.id,
      targetName: updated.code,
      detail: "Access pass code revoked",
    });
    return mapPassCode(updated);
  }

  async resendCode(id: string, actor?: SessionUser) {
    const code = await this.prisma.passCode.findUnique({
      where: { id },
      include: { plan: true },
    });
    if (!code) throw new NotFoundException("Pass code not found");
    if (!code.assignedEmail) {
      throw new BadRequestException("This code has no recipient email.");
    }

    await this.prisma.passEmail.create({
      data: {
        kind: "code",
        toEmail: code.assignedEmail,
        subject: `Your ${code.plan.name} access pass code`,
        payload: {
          code: code.code,
          planName: code.plan.name,
          durationDays: code.plan.durationDays,
          priceMinor: code.plan.priceMinor,
          currency: code.plan.currency,
        } as Prisma.InputJsonValue,
        status: "pending",
        nextAttemptAt: new Date(),
      },
    });
    await this.audit(actor, {
      action: "config-updated",
      targetType: "pass-code",
      targetId: code.id,
      targetName: code.code,
      detail: `Access pass code re-queued for ${code.assignedEmail}`,
    });
    return { ok: true };
  }

  // ─── Grants ──────────────────────────────────────────────────────────────

  async listGrants(query: PassListQueryDto) {
    const { page, pageSize } = this.pagination(query);
    const search = query.search?.trim();
    const where: Prisma.PassGrantWhereInput = {
      ...(query.planId ? { planId: query.planId } : {}),
      ...(query.status && query.status !== "all"
        ? { status: query.status as Prisma.EnumPassGrantStatusFilter["equals"] }
        : {}),
      ...(query.source && query.source !== "all"
        ? { source: query.source as Prisma.EnumPassGrantSourceFilter["equals"] }
        : {}),
      ...(search
        ? {
            OR: [
              { planName: { contains: search, mode: "insensitive" } },
              { business: { name: { contains: search, mode: "insensitive" } } },
              { business: { email: { contains: search, mode: "insensitive" } } },
              { transactionId: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.passGrant.findMany({
        where,
        include: {
          business: { select: { id: true, name: true, email: true } },
          plan: { select: { slug: true } },
          code: { select: { code: true } },
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.passGrant.count({ where }),
    ]);

    return {
      items: items.map(mapPassGrant),
      total,
      page,
      pageSize,
    };
  }

  async grant(dto: GrantPassDto, actor?: SessionUser) {
    const [plan, business] = await Promise.all([
      this.requirePlan(dto.passPlanId),
      this.prisma.business.findUnique({ where: { id: dto.businessId } }),
    ]);
    if (!business) throw new NotFoundException("Business not found");

    const durationDays = dto.durationDays ?? plan.durationDays;
    const grant = await this.prisma.$transaction(async (tx) => {
      const created = await grantPassTx(tx, {
        businessId: business.id,
        plan: { ...plan, durationDays },
        source: "ADMIN",
        startsAt: dto.startsAt ? new Date(dto.startsAt) : undefined,
        grantedByAdminId: actor?.id ?? null,
        transactionId: actor ? `ADMIN-${actor.id}-${Date.now()}` : null,
      });
      await tx.auditLog.create({
        data: this.auditData(actor, {
          action: "business-updated",
          targetType: "pass-grant",
          targetId: created.id,
          targetName: business.name,
          detail: `Granted ${plan.name} access pass for ${durationDays} days${
            dto.reason ? `: ${dto.reason}` : ""
          }`,
        }),
      });
      return created;
    });

    return mapPassGrant(grant);
  }

  async revokeGrant(id: string, dto: RevokePassGrantDto, actor?: SessionUser) {
    const existing = await this.prisma.passGrant.findUnique({
      where: { id },
      include: { business: { select: { name: true, email: true } } },
    });
    if (!existing) throw new NotFoundException("Pass grant not found");
    if (existing.status !== "ACTIVE") {
      throw new ConflictException("Only an active pass can be revoked.");
    }

    const revoked = await this.prisma.$transaction(async (tx) => {
      const updated = await revokePassGrantTx(tx, {
        grantId: id,
        reason: dto.reason.trim(),
        revokedByAdminId: actor?.id ?? "system",
        email: existing.business.email,
      });
      await tx.businessPlan.updateMany({
        where: {
          businessId: existing.businessId,
          activePassGrantId: id,
        },
        data: {
          activePassGrantId: null,
          passAccess: Prisma.JsonNull,
        },
      });
      await tx.auditLog.create({
        data: this.auditData(actor, {
          action: "business-updated",
          targetType: "pass-grant",
          targetId: id,
          targetName: existing.business.name,
          detail: `Revoked ${existing.planName} access pass: ${dto.reason}`,
        }),
      });
      return updated;
    });

    return mapPassGrant(revoked);
  }

  async stats() {
    const now = new Date();
    const [plans, codes, grants, emails] = await Promise.all([
      this.prisma.passPlan.count({ where: { isActive: true, hidden: false } }),
      this.prisma.passCode.groupBy({
        by: ["status"],
        _count: { _all: true },
      }),
      this.prisma.passGrant.groupBy({
        by: ["status"],
        _count: { _all: true },
        where: { expiresAt: { gt: now } },
      }),
      this.prisma.passEmail.groupBy({
        by: ["status"],
        _count: { _all: true },
      }),
    ]);

    const count = (rows: Array<{ status: string; _count: { _all: number } }>, status: string) =>
      rows.find((row) => row.status === status)?._count._all ?? 0;

    return {
      activePlans: plans,
      codes: {
        active: count(codes, "ACTIVE"),
        exhausted: count(codes, "EXHAUSTED"),
        revoked: count(codes, "REVOKED"),
        expired: count(codes, "EXPIRED"),
        total: codes.reduce((sum, row) => sum + row._count._all, 0),
      },
      grants: {
        active: count(grants, "ACTIVE"),
        expired: count(grants, "EXPIRED"),
        revoked: count(grants, "REVOKED"),
        total: grants.reduce((sum, row) => sum + row._count._all, 0),
      },
      emails: {
        pending: count(emails, "pending"),
        sent: count(emails, "sent"),
        failed: count(emails, "failed"),
      },
    };
  }

  /** Type-ahead lookup for the manual grant dialog. */
  async searchBusinesses(search?: string) {
    const value = search?.trim();
    return this.prisma.business.findMany({
      where: value
        ? {
            OR: [
              { name: { contains: value, mode: "insensitive" } },
              { email: { contains: value, mode: "insensitive" } },
            ],
          }
        : undefined,
      select: { id: true, name: true, email: true },
      orderBy: { name: "asc" },
      take: 20,
    });
  }

  async listEmails() {
    const rows = await this.prisma.passEmail.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return rows.map(mapPassEmail);
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  private async requirePlan(id: string) {
    const plan = await this.prisma.passPlan.findUnique({ where: { id } });
    if (!plan) throw new NotFoundException("Access pass not found");
    return plan;
  }

  private pagination(query: PassListQueryDto) {
    const page = Math.max(1, Number(query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(query.limit ?? 25)));
    return { page, pageSize };
  }

  private async audit(actor: SessionUser | undefined, input: AuditInput) {
    await this.prisma.auditLog
      .create({ data: this.auditData(actor, input) })
      .catch(() => undefined);
  }

  private auditData(actor: SessionUser | undefined, input: AuditInput) {
    return {
      action: input.action,
      actorId: actor?.id ?? "system",
      actorName: actor?.name ?? "System",
      targetType: input.targetType,
      targetId: input.targetId,
      targetName: input.targetName,
      detail: input.detail.slice(0, MAX_ERROR),
    };
  }
}

interface AuditInput {
  action: string;
  targetType: string;
  targetId: string;
  targetName: string;
  detail: string;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}
