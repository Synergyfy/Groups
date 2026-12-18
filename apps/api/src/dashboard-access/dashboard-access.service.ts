import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { createHmac } from "node:crypto";
import { Client } from "pg";
import {
  CATALOG_VERSION,
  DASHBOARD_SURFACE_KEYS,
  applyChanges,
  computeEffectiveImpact,
  mapRoleToSurface,
  validateChanges,
  type DashboardChangeInput,
  type DashboardAccessSnapshot,
  type DashboardAccessValidationError,
  type DashboardAdminSnapshot,
  type DashboardAuditPage,
  type DashboardPreviewResponse,
  type DashboardPreviewTokenResponse,
  type DashboardRawChange,
  type DashboardSaveResponse,
  type DashboardStateRecord,
  type DashboardSurface,
} from "@247gbs/dashboard-access";
import type { SessionUser } from "../auth/auth.types.js";
import { Prisma } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";
import type {
  DashboardAccessAuditQueryDto,
  DashboardAccessSaveDto,
} from "./dto/dashboard-access.dto.js";

const CONTROL_ID = "default";
const NOTIFY_CHANNEL = "dashboard_access_changed";
const PREVIEW_AUDIENCE = "dashboard-access-preview";
const PREVIEW_ISSUER = "247gbs-groups";
const PREVIEW_TOKEN_TYPE = "dashboard_access_preview";

interface GlobalSnapshot {
  version: number;
  updatedAt: Date;
  updatedBy: string | null;
  updatedByName: string | null;
  updatedByEmail: string | null;
  states: DashboardStateRecord[];
}

interface SaveTransactionResult extends GlobalSnapshot {
  noop: boolean;
  rawChanges: DashboardRawChange[];
  effectiveImpact: DashboardPreviewResponse["effectiveImpact"];
  auditId: string | null;
}

@Injectable()
export class DashboardAccessService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DashboardAccessService.name);
  private cache: { snapshot: GlobalSnapshot; loadedAt: number } | null = null;
  private inFlight: Promise<GlobalSnapshot> | null = null;
  private listener: Client | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private listenerStopped = false;
  private retryDelayMs = 1_000;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  onModuleInit(): void {
    if (!this.isListenerEnabled()) {
      this.logger.warn(
        "Dashboard access Postgres listener disabled; relying on the bounded cache TTL.",
      );
      return;
    }
    // Startup must never fail if LISTEN is unavailable. Reconnect in the
    // background and keep serving with the bounded TTL fallback.
    void this.connectListener();
  }

  async onModuleDestroy(): Promise<void> {
    this.listenerStopped = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const client = this.listener;
    this.listener = null;
    if (client) {
      try {
        await client.end();
      } catch {
        // ignore shutdown errors
      }
    }
  }

  private get cacheTtlMs(): number {
    const configured = Number(
      this.config.get<string>("DASHBOARD_ACCESS_CACHE_TTL_MS", "30000"),
    );
    return Number.isFinite(configured) && configured >= 0 ? configured : 30_000;
  }

  private isListenerEnabled(): boolean {
    return (
      this.config.get<string>("DASHBOARD_ACCESS_LISTENER_ENABLED", "true")
        .trim()
        .toLowerCase() !== "false"
    );
  }

  getPreviewAllowedOrigins(): string[] {
    const configured = this.config.get<string>(
      "DASHBOARD_ACCESS_PREVIEW_ALLOWED_ORIGINS",
      "",
    );
    const cors = this.config.get<string>("CORS_ORIGIN", "");
    return `${configured},${cors}`
      .split(",")
      .map((origin) => origin.trim().replace(/\/+$/, ""))
      .filter(Boolean);
  }

  private previewSecret(): string {
    const configured = this.config
      .get<string>("DASHBOARD_ACCESS_PREVIEW_JWT_SECRET", "")
      .trim();
    if (configured) return configured;
    const base = this.config.getOrThrow<string>("AUTH_JWT_SECRET");
    return createHmac("sha256", base)
      .update("247gbs-groups:dashboard-access-preview:v1")
      .digest("hex");
  }

  private previewTtlSeconds(): number {
    const configured = Number(
      this.config.get<string>(
        "DASHBOARD_ACCESS_PREVIEW_TOKEN_TTL_SECONDS",
        "300",
      ),
    );
    if (!Number.isFinite(configured) || configured <= 0) return 300;
    return Math.min(Math.max(Math.trunc(configured), 30), 900);
  }

  private unavailable(cause?: unknown): ServiceUnavailableException {
    if (cause !== undefined) {
      this.logger.error(
        `Dashboard access state could not be loaded: ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
      );
    }
    return new ServiceUnavailableException({
      code: "DASHBOARD_ACCESS_UNAVAILABLE",
      message:
        "Dashboard access settings are temporarily unavailable. Please try again shortly.",
    });
  }

  private async loadFreshGlobalSnapshot(): Promise<GlobalSnapshot> {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const control = await tx.dashboardAccessControl.findUnique({
            where: { id: CONTROL_ID },
          });
          if (!control) {
            throw new Error("Dashboard access control singleton is missing");
          }
          const states = await tx.dashboardAccessState.findMany({
            orderBy: [
              { surface: "asc" },
              { entityType: "asc" },
              { entityKey: "asc" },
            ],
          });
          return {
            version: control.version,
            updatedAt: control.updatedAt,
            updatedBy: control.updatedBy,
            updatedByName: control.updatedByName,
            updatedByEmail: control.updatedByEmail,
            states: states.map((state) => ({
              surface: state.surface as DashboardSurface,
              entityType: state.entityType as "section" | "page",
              entityKey: state.entityKey,
              enabled: state.enabled,
            })),
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
      );
    } catch (cause) {
      throw this.unavailable(cause);
    }
  }

  /**
   * Cached snapshot shared across guarded requests. Concurrent misses are
   * coalesced into one read, errors are never cached, and the TTL is a bounded
   * fallback when LISTEN/NOTIFY is unavailable.
   */
  async getGlobalSnapshot(): Promise<GlobalSnapshot> {
    const ttl = this.cacheTtlMs;
    if (this.cache && Date.now() - this.cache.loadedAt < ttl) {
      return this.cache.snapshot;
    }
    if (this.inFlight) return this.inFlight;

    this.inFlight = this.loadFreshGlobalSnapshot()
      .then((snapshot) => {
        this.cache = { snapshot, loadedAt: Date.now() };
        return snapshot;
      })
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }

  async getSurfaceSnapshot(
    surface: DashboardSurface,
  ): Promise<DashboardAccessSnapshot> {
    const snapshot = await this.getGlobalSnapshot();
    return {
      surface,
      version: snapshot.version,
      catalogVersion: CATALOG_VERSION,
      states: snapshot.states.filter((state) => state.surface === surface),
    };
  }

  async getSurfaceSnapshotForUser(
    user: SessionUser,
  ): Promise<DashboardAccessSnapshot> {
    const surface = mapRoleToSurface(user.role);
    if (!surface) {
      throw new ForbiddenException({
        code: "UNSUPPORTED_ROLE",
        message: "Dashboard navigation access is not defined for this role.",
      });
    }
    return this.getSurfaceSnapshot(surface);
  }

  async getAdminSnapshot(): Promise<DashboardAdminSnapshot> {
    const snapshot = await this.loadFreshGlobalSnapshot();
    const surfaces = {} as DashboardAdminSnapshot["surfaces"];
    for (const surface of DASHBOARD_SURFACE_KEYS) {
      surfaces[surface] = {
        states: snapshot.states.filter((state) => state.surface === surface),
      };
    }
    return {
      version: snapshot.version,
      catalogVersion: CATALOG_VERSION,
      updatedAt: snapshot.updatedAt.toISOString(),
      updatedBy:
        snapshot.updatedBy || snapshot.updatedByName || snapshot.updatedByEmail
          ? {
              id: snapshot.updatedBy ?? "",
              name: snapshot.updatedByName ?? "Administrator",
              email: snapshot.updatedByEmail,
            }
          : null,
      surfaces,
    };
  }

  private validationException(
    errors: DashboardAccessValidationError[],
  ): BadRequestException {
    const first = errors[0]!;
    return new BadRequestException({
      code: first.code,
      message: first.message,
      details: first.details,
      errors,
    });
  }

  async preview(
    changes: DashboardChangeInput[],
  ): Promise<DashboardPreviewResponse> {
    const validation = validateChanges(changes);
    if (!validation.valid) {
      throw this.validationException(validation.errors);
    }
    const snapshot = await this.loadFreshGlobalSnapshot();
    const apply = applyChanges(snapshot.states, validation.normalizedChanges);
    const effectiveImpact = computeEffectiveImpact(
      snapshot.states,
      apply.proposedStates,
    );
    return {
      valid: true,
      version: snapshot.version,
      catalogVersion: CATALOG_VERSION,
      normalizedChanges: validation.normalizedChanges,
      rawChanges: apply.rawChanges,
      proposedStates: apply.proposedStates,
      effectiveImpact,
      hasRawChanges: apply.rawChanges.length > 0,
      hasImmediateVisibleChange: effectiveImpact.hasImmediateVisibleChange,
    };
  }

  async save(
    dto: DashboardAccessSaveDto,
    actor: SessionUser,
  ): Promise<DashboardSaveResponse> {
    if (dto.catalogVersion !== CATALOG_VERSION) {
      throw new ConflictException({
        code: "CATALOG_VERSION_MISMATCH",
        message:
          "The dashboard catalog has changed since this editor was loaded. Reload the page and review your changes again.",
        details: {
          currentCatalogVersion: CATALOG_VERSION,
          providedCatalogVersion: dto.catalogVersion,
        },
      });
    }

    const validation = validateChanges(dto.changes);
    if (!validation.valid) {
      throw this.validationException(validation.errors);
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          version: number;
          updated_by: string | null;
          updated_by_name: string | null;
          updated_by_email: string | null;
        }>
      >`SELECT id, version, updated_by, updated_by_name, updated_by_email
        FROM dashboard_access_control
        WHERE id = ${CONTROL_ID}
        FOR UPDATE`;

      const control = locked[0];
      if (!control) {
        throw this.unavailable();
      }

      if (control.version !== dto.expectedVersion) {
        throw new ConflictException({
          code: "VERSION_CONFLICT",
          message:
            "Dashboard access settings were changed by another administrator. Reload the latest settings and review your changes.",
          details: {
            currentVersion: control.version,
            expectedVersion: dto.expectedVersion,
          },
          currentVersion: control.version,
        });
      }

      const existingRows = await tx.dashboardAccessState.findMany({
        orderBy: [
          { surface: "asc" },
          { entityType: "asc" },
          { entityKey: "asc" },
        ],
      });
      const existingStates: DashboardStateRecord[] = existingRows.map(
        (row) => ({
          surface: row.surface as DashboardSurface,
          entityType: row.entityType as "section" | "page",
          entityKey: row.entityKey,
          enabled: row.enabled,
        }),
      );

      // Re-validate and recompute diffs server-side inside the transaction.
      const transactionValidation = validateChanges(dto.changes);
      if (!transactionValidation.valid) {
        throw this.validationException(transactionValidation.errors);
      }
      const apply = applyChanges(
        existingStates,
        transactionValidation.normalizedChanges,
      );

      if (apply.rawChanges.length === 0) {
        const updatedAt = await this.readControlUpdatedAt(tx);
        return {
          noop: true,
          version: control.version,
          updatedAt,
          updatedBy: control.updated_by,
          updatedByName: control.updated_by_name,
          updatedByEmail: control.updated_by_email,
          states: existingStates,
          rawChanges: [],
          effectiveImpact: computeEffectiveImpact(
            existingStates,
            existingStates,
          ),
          auditId: null,
        } satisfies SaveTransactionResult;
      }

      const now = new Date();
      for (const change of apply.rawChanges) {
        await tx.dashboardAccessState.upsert({
          where: {
            surface_entityType_entityKey: {
              surface: change.surface,
              entityType: change.entityType,
              entityKey: change.entityKey,
            },
          },
          update: {
            enabled: change.enabled,
            updatedBy: actor.id,
            updatedAt: now,
          },
          create: {
            surface: change.surface,
            entityType: change.entityType,
            entityKey: change.entityKey,
            enabled: change.enabled,
            updatedBy: actor.id,
            updatedAt: now,
          },
        });
      }

      const newVersion = control.version + 1;
      const updatedControl = await tx.dashboardAccessControl.update({
        where: { id: CONTROL_ID },
        data: {
          version: newVersion,
          updatedBy: actor.id,
          updatedByName: actor.name,
          updatedByEmail: actor.email,
          updatedAt: now,
        },
      });

      const effectiveImpact = computeEffectiveImpact(
        existingStates,
        apply.proposedStates,
      );
      const audit = await tx.dashboardAccessAuditLog.create({
        data: {
          version: newVersion,
          actorId: actor.id,
          actorName: actor.name,
          actorEmail: actor.email,
          catalogVersion: CATALOG_VERSION,
          changes: apply.rawChanges as unknown as Prisma.InputJsonValue,
          effectiveSummary: effectiveImpact as unknown as Prisma.InputJsonValue,
        },
      });

      // Emitted inside the transaction so it delivers on commit.
      const payload = JSON.stringify({ version: newVersion });
      await tx.$executeRaw`SELECT pg_notify(${NOTIFY_CHANNEL}, ${payload})`;

      return {
        noop: false,
        version: newVersion,
        updatedAt: updatedControl.updatedAt,
        updatedBy: actor.id,
        updatedByName: actor.name,
        updatedByEmail: actor.email,
        states: apply.proposedStates,
        rawChanges: apply.rawChanges,
        effectiveImpact,
        auditId: audit.id,
      } satisfies SaveTransactionResult;
    });

    // Prime this process's cache immediately after the commit.
    this.cache = {
      snapshot: {
        version: result.version,
        updatedAt: new Date(result.updatedAt),
        updatedBy: result.updatedBy,
        updatedByName: result.updatedByName,
        updatedByEmail: result.updatedByEmail,
        states: result.states,
      },
      loadedAt: Date.now(),
    };

    const surfaces = {} as DashboardSaveResponse["surfaces"];
    for (const surface of DASHBOARD_SURFACE_KEYS) {
      surfaces[surface] = {
        states: result.states.filter((state) => state.surface === surface),
      };
    }

    return {
      version: result.version,
      catalogVersion: CATALOG_VERSION,
      updatedAt: new Date(result.updatedAt).toISOString(),
      noop: result.noop,
      auditId: result.auditId,
      rawChanges: result.rawChanges,
      effectiveImpact: result.effectiveImpact,
      surfaces,
    };
  }

  private async readControlUpdatedAt(
    tx: Prisma.TransactionClient,
  ): Promise<Date> {
    const rows = await tx.dashboardAccessControl.findUnique({
      where: { id: CONTROL_ID },
      select: { updatedAt: true },
    });
    return rows?.updatedAt ?? new Date();
  }

  async getAudit(query: DashboardAccessAuditQueryDto): Promise<DashboardAuditPage> {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 100);
    const [total, rows] = await Promise.all([
      this.prisma.dashboardAccessAuditLog.count(),
      this.prisma.dashboardAccessAuditLog.findMany({
        orderBy: [{ createdAt: "desc" }, { version: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return {
      page,
      limit,
      total,
      items: rows.map((row) => ({
        id: row.id,
        version: row.version,
        actorId: row.actorId,
        actorName: row.actorName,
        actorEmail: row.actorEmail,
        catalogVersion: row.catalogVersion,
        changes: row.changes as DashboardRawChange[] | Record<string, unknown>,
        effectiveSummary: row.effectiveSummary as
          | DashboardPreviewResponse["effectiveImpact"]
          | Record<string, unknown>,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async mintPreviewToken(
    actor: SessionUser,
  ): Promise<DashboardPreviewTokenResponse> {
    const ttlSeconds = this.previewTtlSeconds();
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const token = await this.jwt.signAsync(
      {
        typ: PREVIEW_TOKEN_TYPE,
        scope: PREVIEW_TOKEN_TYPE,
        actorId: actor.id,
      },
      {
        secret: this.previewSecret(),
        expiresIn: ttlSeconds,
        audience: PREVIEW_AUDIENCE,
        issuer: PREVIEW_ISSUER,
        subject: actor.id,
      },
    );
    return {
      token,
      expiresAt: expiresAt.toISOString(),
      ttlSeconds,
    };
  }

  async verifyPreviewToken(token: string): Promise<{
    valid: true;
    expiresAt: string;
    scope: "preview";
  }> {
    try {
      const payload = await this.jwt.verifyAsync<{
        typ?: string;
        scope?: string;
        exp?: number;
      }>(token, {
        secret: this.previewSecret(),
        audience: PREVIEW_AUDIENCE,
        issuer: PREVIEW_ISSUER,
      });
      if (
        payload.typ !== PREVIEW_TOKEN_TYPE ||
        payload.scope !== PREVIEW_TOKEN_TYPE
      ) {
        throw new Error("Not a preview token");
      }
      return {
        valid: true,
        expiresAt: payload.exp
          ? new Date(payload.exp * 1000).toISOString()
          : new Date().toISOString(),
        scope: "preview",
      };
    } catch {
      throw new UnauthorizedException({
        code: "INVALID_PREVIEW_TOKEN",
        message: "Preview token is invalid or expired.",
      });
    }
  }

  private async connectListener(): Promise<void> {
    if (this.listenerStopped) return;
    const connectionString = this.config.get<string>("DATABASE_URL");
    if (!connectionString) {
      this.logger.warn(
        "DATABASE_URL missing; dashboard access Postgres listener disabled.",
      );
      return;
    }
    const client = new Client({ connectionString });
    this.listener = client;

    client.on("notification", (message) => {
      if (message.channel === NOTIFY_CHANNEL) {
        this.invalidateCache();
      }
    });
    client.on("error", (error) => {
      this.logger.warn(
        `Dashboard access Postgres listener error: ${error.message}`,
      );
      this.handleListenerClosed(client);
    });
    client.on("end", () => {
      this.handleListenerClosed(client);
    });

    try {
      await client.connect();
      await client.query(`LISTEN ${NOTIFY_CHANNEL}`);
      this.retryDelayMs = 1_000;
      this.logger.log("Dashboard access Postgres listener connected.");
    } catch (error) {
      this.logger.warn(
        `Dashboard access Postgres listener unavailable: ${
          error instanceof Error ? error.message : String(error)
        }. Falling back to ${this.cacheTtlMs}ms cache TTL.`,
      );
      this.handleListenerClosed(client);
    }
  }

  private handleListenerClosed(client: Client): void {
    if (this.listener === client) {
      this.listener = null;
    }
    try {
      void client.end();
    } catch {
      // ignore
    }
    if (this.listenerStopped || this.retryTimer) return;
    const delay = this.retryDelayMs;
    this.retryDelayMs = Math.min(this.retryDelayMs * 2, 30_000);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connectListener();
    }, delay);
    this.retryTimer.unref?.();
  }

  private invalidateCache(): void {
    this.cache = null;
  }
}
