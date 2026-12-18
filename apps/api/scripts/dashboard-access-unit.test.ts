import test from "node:test";
import assert from "node:assert/strict";
import {
  ExecutionContext,
  ForbiddenException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { DashboardPageAccessGuard } from "../src/dashboard-access/dashboard-access.guard.js";
import { DashboardAccessService } from "../src/dashboard-access/dashboard-access.service.js";
import { REQUIRE_DASHBOARD_PAGE } from "../src/dashboard-access/require-dashboard-page.decorator.js";
import { GUARDS_METADATA } from "@nestjs/common/constants.js";
import { BusinessNetworkController } from "../src/business/network/business-network.controller.js";
import { ConsumerController } from "../src/consumer/consumer.controller.js";
import { JwtAuthGuard } from "../src/auth/jwt-auth.guard.js";
import { BusinessRoleGuard } from "../src/business/business-role.guard.js";
import { BusinessAccessGuard } from "../src/business/business-access.guard.js";
import { ConsumerRoleGuard } from "../src/consumer/consumer-role.guard.js";
import { validateChanges } from "@247gbs/dashboard-access";

function configStub(values: Record<string, string>) {
  return {
    get: (key: string, fallback?: string) => values[key] ?? fallback,
    getOrThrow: (key: string) => {
      const value = values[key];
      if (!value) throw new Error(`missing ${key}`);
      return value;
    },
  };
}

function jwtStub() {
  return {
    signAsync: async () => "signed",
    verifyAsync: async () => ({}),
  };
}

test("dashboard access cache coalesces misses, caches successes and never caches errors", async () => {
  let calls = 0;
  let shouldFail = true;
  const control = {
    version: 3,
    updatedAt: new Date(),
    updatedBy: "admin",
    updatedByName: "Admin",
    updatedByEmail: "admin@example.com",
  };
  const states = [
    {
      surface: "business",
      entityType: "page",
      entityKey: "business.contacts",
      enabled: false,
    },
  ];

  const prisma = {
    $transaction: async (
      callback: (tx: unknown) => Promise<unknown>,
    ) => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (shouldFail) throw new Error("db down");
      return callback({
        dashboardAccessControl: {
          findUnique: async () => control,
        },
        dashboardAccessState: {
          findMany: async () => states,
        },
      });
    },
  };

  const service = new DashboardAccessService(
    configStub({
      DATABASE_URL: "postgresql://unused",
      AUTH_JWT_SECRET: "test-secret",
      DASHBOARD_ACCESS_LISTENER_ENABLED: "false",
      DASHBOARD_ACCESS_CACHE_TTL_MS: "60000",
    }) as never,
    prisma as never,
    jwtStub() as never,
  );

  // Failure fails closed with 503 and is not cached.
  await assert.rejects(
    () => service.getSurfaceSnapshot("business"),
    (error: unknown) =>
      error instanceof ServiceUnavailableException &&
      (error.getResponse() as { code?: string }).code ===
        "DASHBOARD_ACCESS_UNAVAILABLE",
  );
  assert.equal(calls, 1);

  // Concurrent misses coalesce into a single load.
  shouldFail = false;
  const [a, b, c] = await Promise.all([
    service.getSurfaceSnapshot("business"),
    service.getSurfaceSnapshot("business"),
    service.getSurfaceSnapshot("business"),
  ]);
  assert.equal(calls, 2);
  assert.equal(a.version, 3);
  assert.equal(b.states.length, 1);
  assert.equal(c.surface, "business");

  // Cached snapshot is reused until TTL/invalidation.
  await service.getSurfaceSnapshot("business");
  assert.equal(calls, 2);
});

test("dashboard page guard fails closed, returns typed 403 with pageKey and respects admin/exempt routes", async () => {
  const reflector = new Reflector();

  class SampleController {
    contacts() {
      return true;
    }

    plan() {
      return true;
    }

    shared() {
      return true;
    }

    noMetadata() {
      return true;
    }
  }

  Reflect.defineMetadata(
    REQUIRE_DASHBOARD_PAGE,
    "business.contacts",
    SampleController.prototype.contacts,
  );
  Reflect.defineMetadata(
    REQUIRE_DASHBOARD_PAGE,
    "business.plan",
    SampleController.prototype.plan,
  );
  Reflect.defineMetadata(
    REQUIRE_DASHBOARD_PAGE,
    "consumer.my-groups",
    SampleController.prototype.shared,
  );

  const handler = (name: keyof SampleController) =>
    SampleController.prototype[name];

  const contextFor = (
    method: keyof SampleController,
    user: { id: string; role: string } | undefined,
  ): ExecutionContext =>
    ({
      getHandler: () => handler(method),
      getClass: () => SampleController,
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    }) as unknown as ExecutionContext;

  // 503 fail closed when the snapshot cannot be loaded.
  const failingService = {
    getSurfaceSnapshot: async () => {
      throw new ServiceUnavailableException({
        code: "DASHBOARD_ACCESS_UNAVAILABLE",
        message: "unavailable",
      });
    },
  };
  const failingGuard = new DashboardPageAccessGuard(
    reflector,
    failingService as never,
  );
  await assert.rejects(
    () =>
      failingGuard.canActivate(
        contextFor("contacts", { id: "biz", role: "BUSINESS" }),
      ),
    (error: unknown) =>
      error instanceof ServiceUnavailableException &&
      error.getStatus() === 503,
  );

  // Typed 403 with details.pageKey when disabled.
  let calls = 0;
  const disabledService = {
    getSurfaceSnapshot: async () => {
      calls += 1;
      return {
        surface: "business",
        version: 1,
        catalogVersion: "test",
        states: [
          {
            surface: "business",
            entityType: "page",
            entityKey: "business.contacts",
            enabled: false,
          },
        ],
      };
    },
  };
  const disabledGuard = new DashboardPageAccessGuard(
    reflector,
    disabledService as never,
  );
  await assert.rejects(
    () =>
      disabledGuard.canActivate(
        contextFor("contacts", { id: "biz", role: "BUSINESS" }),
      ),
    (error: unknown) => {
      if (!(error instanceof ForbiddenException)) return false;
      const response = error.getResponse() as {
        code?: string;
        details?: { pageKey?: string };
      };
      return (
        error.getStatus() === 403 &&
        response.code === "DASHBOARD_PAGE_DISABLED" &&
        response.details?.pageKey === "business.contacts"
      );
    },
  );
  assert.equal(calls, 1);

  // Core page always allowed when state is valid.
  assert.equal(
    await disabledGuard.canActivate(
      contextFor("plan", { id: "biz", role: "BUSINESS" }),
    ),
    true,
  );

  // Admin bypasses audience gates without loading a snapshot.
  const before = calls;
  assert.equal(
    await disabledGuard.canActivate(
      contextFor("contacts", { id: "admin", role: "ADMIN" }),
    ),
    true,
  );
  assert.equal(calls, before);

  // Page key not present for this audience is skipped (shared endpoint safety).
  assert.equal(
    await disabledGuard.canActivate(
      contextFor("shared", { id: "biz", role: "BUSINESS" }),
    ),
    true,
  );
  assert.equal(calls, before);

  // Undecorated/public route skipped.
  assert.equal(
    await disabledGuard.canActivate(contextFor("noMetadata", undefined)),
    true,
  );
  assert.equal(calls, before);
});

test("guard order: authenticate, role/entitlement, then navigation access", () => {
  const businessGuards = Reflect.getMetadata(
    GUARDS_METADATA,
    BusinessNetworkController,
  ) as unknown[];
  assert.deepEqual(businessGuards, [
    JwtAuthGuard,
    BusinessRoleGuard,
    BusinessAccessGuard,
    DashboardPageAccessGuard,
  ]);

  const consumerGuards = Reflect.getMetadata(
    GUARDS_METADATA,
    ConsumerController,
  ) as unknown[];
  assert.deepEqual(consumerGuards, [
    JwtAuthGuard,
    ConsumerRoleGuard,
    DashboardPageAccessGuard,
  ]);
});

test("preview-token guards reject normal session token shapes and normal guard rejects preview tokens", async () => {
  const service = new DashboardAccessService(
    configStub({
      DATABASE_URL: "postgresql://unused",
      AUTH_JWT_SECRET: "test-secret",
      DASHBOARD_ACCESS_LISTENER_ENABLED: "false",
    }) as never,
    {} as never,
    {
      signAsync: async (payload: unknown, options: unknown) => {
        const p = payload as { typ?: string };
        const o = options as { audience?: string; issuer?: string };
        assert.equal(p.typ, "dashboard_access_preview");
        assert.equal(o.audience, "dashboard-access-preview");
        assert.equal(o.issuer, "247gbs-groups");
        return "preview-token";
      },
      verifyAsync: async (token: string) => {
        if (token !== "preview-token") throw new Error("bad token");
        return {
          typ: "dashboard_access_preview",
          scope: "dashboard_access_preview",
          exp: Math.floor(Date.now() / 1000) + 300,
        };
      },
    } as never,
  );

  const minted = await service.mintPreviewToken({
    id: "admin",
    email: "admin@example.com",
    role: "ADMIN",
    name: "Admin",
  });
  assert.equal(minted.token, "preview-token");
  assert.ok(minted.ttlSeconds >= 30 && minted.ttlSeconds <= 900);
  const verified = await service.verifyPreviewToken("preview-token");
  assert.equal(verified.valid, true);
  await assert.rejects(
    () => service.verifyPreviewToken("normal-token"),
    (error: unknown) => error instanceof Error,
  );

  // Validation helper rejects malformed payloads early.
  const validation = validateChanges([
    {
      surface: "business",
      entityType: "page",
      entityKey: "business.contacts",
      enabled: "no" as unknown as boolean,
    },
  ]);
  assert.equal(validation.valid, false);
  assert.equal(validation.errors[0]?.code, "INVALID_CHANGE");
});
