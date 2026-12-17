import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { config } from "dotenv";
import { NestFactory } from "@nestjs/core";
import { ValidationPipe } from "@nestjs/common";
import cookieParser from "cookie-parser";
import { PrismaPg } from "@prisma/adapter-pg";
import { JwtService } from "@nestjs/jwt";
import { ModulesContainer } from "@nestjs/core";
import {
  CATALOG_VERSION,
  getResolvedCatalogPage,
  getResolvedCatalogSection,
  getCatalogVersion,
} from "@247gbs/dashboard-access";
import { AppModule } from "../dist/app.module.js";
import { ApiExceptionFilter } from "../dist/common/api-exception.filter.js";
import {
  PrismaClient,
  UserRole,
} from "../src/generated/prisma/client.js";
import { REQUIRE_DASHBOARD_PAGE } from "../dist/dashboard-access/require-dashboard-page.decorator.js";
import type { INestApplication } from "@nestjs/common";

config({
  path: [
    resolve(import.meta.dirname, "../../../.env"),
    resolve(import.meta.dirname, "../.env"),
  ],
});

let app: INestApplication;
let baseUrl = "";
let prisma: PrismaClient;
let jwt: JwtService;

let adminToken = "";
let businessToken = "";
let consumerToken = "";

let initialControl: {
  id: string;
  version: number;
  updatedBy: string | null;
  updatedByName: string | null;
  updatedByEmail: string | null;
  updatedAt: Date;
} | null = null;
let initialStates: Array<{
  surface: string;
  entityType: string;
  entityKey: string;
  enabled: boolean;
  updatedBy: string | null;
  updatedAt: Date;
}> = [];
let initialAuditIds = new Set<string>();

async function api(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {},
): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const response = await fetch(`${baseUrl}/api${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await response.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: response.status, json };
}

async function adminSnapshot() {
  const response = await api("/admin/dashboard-access", { token: adminToken });
  assert.equal(response.status, 200, JSON.stringify(response.json));
  return response.json as {
    version: number;
    catalogVersion: string;
    updatedAt: string;
    updatedBy: { id: string; name: string; email?: string } | null;
    surfaces: Record<
      "business" | "consumer",
      { states: Array<{ entityType: string; entityKey: string; enabled: boolean }> }
    >;
  };
}

async function restoreInitialTables(): Promise<void> {
  await prisma.dashboardAccessState.deleteMany();
  if (initialStates.length > 0) {
    for (const state of initialStates) {
      await prisma.dashboardAccessState.create({ data: state });
    }
  }
  if (initialControl) {
    await prisma.dashboardAccessControl.update({
      where: { id: "default" },
      data: {
        version: initialControl.version,
        updatedBy: initialControl.updatedBy,
        updatedByName: initialControl.updatedByName,
        updatedByEmail: initialControl.updatedByEmail,
        updatedAt: initialControl.updatedAt,
      },
    });
  }
}

async function resetForTestBaseline(): Promise<void> {
  await prisma.dashboardAccessState.deleteMany();
  await prisma.dashboardAccessControl.update({
    where: { id: "default" },
    data: {
      version: 1,
      updatedBy: null,
      updatedByName: null,
      updatedByEmail: null,
    },
  });
}

before(async () => {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, "DATABASE_URL is required for API tests");
  prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  await prisma.$connect();
  initialControl = await prisma.dashboardAccessControl.findUnique({
    where: { id: "default" },
  });
  initialStates = await prisma.dashboardAccessState.findMany();
  const auditRows = await prisma.dashboardAccessAuditLog.findMany({
    select: { id: true },
  });
  initialAuditIds = new Set(auditRows.map((row) => row.id));

  // Run tests from a deterministic clean all-enabled baseline at version 1.
  await resetForTestBaseline();
  const adminUser = await prisma.user.findFirst({ where: { role: UserRole.ADMIN } });
  assert.ok(adminUser, "seeded admin user is required");
  const businessUser = await prisma.user.findFirst({
    where: {
      role: UserRole.BUSINESS,
      businessId: { not: null },
    },
    orderBy: { createdAt: "asc" },
  });
  assert.ok(businessUser, "a business user is required");
  // Prefer an active business plan so BusinessAccessGuard passes.
  const plans = await prisma.businessPlan.findMany({
    where: { status: "Active", paid: true },
  });
  const activeBusinessIds = new Set(plans.map((plan) => plan.businessId));
  const activeBusinessUser =
    (businessUser.businessId && activeBusinessIds.has(businessUser.businessId)
      ? businessUser
      : await prisma.user.findFirst({
          where: {
            role: UserRole.BUSINESS,
            businessId: { in: [...activeBusinessIds] },
          },
        })) ?? businessUser;
  const consumerUser = await prisma.user.findFirst({
    where: { role: UserRole.CUSTOMER },
    orderBy: { createdAt: "asc" },
  });
  assert.ok(consumerUser, "a consumer user is required");
  app = await NestFactory.create(AppModule, { logger: false, rawBody: true });
  app.use(cookieParser());
  app.setGlobalPrefix("api");
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter());
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address() as { port: number };
  baseUrl = `http://127.0.0.1:${address.port}`;
  jwt = app.get(JwtService);

  adminToken = await jwt.signAsync({
    sub: adminUser.id,
    email: adminUser.email,
    role: adminUser.role,
    name: adminUser.displayName ?? adminUser.fullName ?? "Admin",
    profileType: adminUser.profileType ?? null,
  });
  businessToken = await jwt.signAsync({
    sub: activeBusinessUser.id,
    email: activeBusinessUser.email,
    role: activeBusinessUser.role,
    name: activeBusinessUser.displayName ?? "Business",
    profileType: activeBusinessUser.profileType ?? null,
  });
  consumerToken = await jwt.signAsync({
    sub: consumerUser.id,
    email: consumerUser.email,
    role: consumerUser.role,
    name: consumerUser.displayName ?? "Consumer",
    profileType: consumerUser.profileType ?? null,
  });

  // Give the background LISTEN connection a moment to attach.
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 300));
});

after(async () => {
  try {
    await restoreInitialTables();
    const current = await prisma.dashboardAccessAuditLog.findMany({
      select: { id: true },
    });
    const created = current
      .map((row) => row.id)
      .filter((id) => !initialAuditIds.has(id));
    if (created.length > 0) {
      await prisma.dashboardAccessAuditLog.deleteMany({
        where: { id: { in: created } },
      });
    }
  } finally {
    if (app) await app.close();
    if (prisma) await prisma.$disconnect();
  }
});

test("GET /dashboard-access/me derives audience from role and rejects admin/unsupported roles", async () => {
  const anon = await api("/dashboard-access/me");
  assert.equal(anon.status, 401);

  const business = await api("/dashboard-access/me", { token: businessToken });
  assert.equal(business.status, 200, JSON.stringify(business.json));
  assert.equal(business.json.surface, "business");
  assert.equal(business.json.catalogVersion, CATALOG_VERSION);
  assert.ok(Number.isInteger(business.json.version));
  assert.ok(Array.isArray(business.json.states));
  assert.ok(
    business.json.states.every(
      (state: { surface: string }) => state.surface === "business",
    ),
  );

  const consumer = await api("/dashboard-access/me", { token: consumerToken });
  assert.equal(consumer.status, 200, JSON.stringify(consumer.json));
  assert.equal(consumer.json.surface, "consumer");
  assert.ok(
    consumer.json.states.every(
      (state: { surface: string }) => state.surface === "consumer",
    ),
  );

  const admin = await api("/dashboard-access/me", { token: adminToken });
  assert.equal(admin.status, 403);
  assert.equal(admin.json.code, "UNSUPPORTED_ROLE");
});

test("admin endpoints are admin-only and return fresh snapshots for both audiences", async () => {
  const endpoints: Array<[string, string, unknown?]> = [
    ["GET", "/admin/dashboard-access"],
    [
      "POST",
      "/admin/dashboard-access/preview",
      { changes: [] },
    ],
    [
      "PUT",
      "/admin/dashboard-access",
      { expectedVersion: 1, catalogVersion: CATALOG_VERSION, changes: [] },
    ],
    ["GET", "/admin/dashboard-access/audit"],
    ["POST", "/admin/dashboard-access/preview-token"],
  ];
  for (const [method, path, body] of endpoints) {
    const anon = await api(path, { method, body });
    assert.equal(anon.status, 401, `${method} ${path} anonymous`);
    const nonAdmin = await api(path, {
      method,
      token: businessToken,
      body,
    });
    assert.equal(nonAdmin.status, 403, `${method} ${path} non-admin`);
  }

  const snapshot = await adminSnapshot();
  assert.equal(snapshot.catalogVersion, getCatalogVersion());
  assert.ok(snapshot.surfaces.business);
  assert.ok(snapshot.surfaces.consumer);
  assert.equal(snapshot.version, 1);
});

test("preview validates changes, computes impact server-side and never mutates", async () => {
  const before = await adminSnapshot();

  const surfaceMismatch = await api("/admin/dashboard-access/preview", {
    method: "POST",
    token: adminToken,
    body: {
      changes: [
        {
          surface: "consumer",
          entityType: "page",
          entityKey: "business.plan",
          enabled: false,
        },
      ],
    },
  });
  assert.equal(surfaceMismatch.status, 400);
  assert.equal(surfaceMismatch.json.code, "SURFACE_MISMATCH");
  assert.equal(surfaceMismatch.json.details.entityKey, "business.plan");

  const unknown = await api("/admin/dashboard-access/preview", {
    method: "POST",
    token: adminToken,
    body: {
      changes: [
        {
          surface: "business",
          entityType: "page",
          entityKey: "business.unknown",
          enabled: false,
        },
      ],
    },
  });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.json.code, "UNKNOWN_ACCESS_KEY");

  const core = await api("/admin/dashboard-access/preview", {
    method: "POST",
    token: adminToken,
    body: {
      changes: [
        {
          surface: "business",
          entityType: "page",
          entityKey: "business.plan",
          enabled: false,
        },
      ],
    },
  });
  assert.equal(core.status, 400);
  assert.equal(core.json.code, "CORE_PAGE_LOCKED");
  assert.equal(core.json.details.pageKey, "business.plan");

  const sectionCore = await api("/admin/dashboard-access/preview", {
    method: "POST",
    token: adminToken,
    body: {
      changes: [
        {
          surface: "consumer",
          entityType: "section",
          entityKey: "consumer.home",
          enabled: false,
        },
      ],
    },
  });
  assert.equal(sectionCore.status, 400);
  assert.equal(sectionCore.json.code, "CORE_SECTION_LOCKED");

  const duplicate = await api("/admin/dashboard-access/preview", {
    method: "POST",
    token: adminToken,
    body: {
      changes: [
        {
          surface: "consumer",
          entityType: "page",
          entityKey: "consumer.discover",
          enabled: false,
        },
        {
          surface: "consumer",
          entityType: "page",
          entityKey: "consumer.discover",
          enabled: true,
        },
      ],
    },
  });
  assert.equal(duplicate.status, 400);
  assert.equal(duplicate.json.code, "DUPLICATE_CHANGE");

  const valid = await api("/admin/dashboard-access/preview", {
    method: "POST",
    token: adminToken,
    body: {
      changes: [
        {
          surface: "business",
          entityType: "section",
          entityKey: "business.central",
          enabled: false,
        },
      ],
    },
  });
  assert.equal(valid.status, 200, JSON.stringify(valid.json));
  assert.equal(valid.json.valid, true);
  assert.equal(valid.json.rawChanges.length, 1);
  const businessImpact = valid.json.effectiveImpact.surfaces.find(
    (entry: { surface: string }) => entry.surface === "business",
  );
  assert.equal(businessImpact.counts.newlyHidden, 3);
  assert.equal(businessImpact.counts.hiddenInherited, 3);
  assert.equal(
    valid.json.effectiveImpact.surfaces.find(
      (entry: { surface: string }) => entry.surface === "consumer",
    ).counts.newlyHidden,
    0,
  );

  const after = await adminSnapshot();
  assert.equal(after.version, before.version);
  assert.deepEqual(after.surfaces, before.surfaces);
});

test("save is atomic across audiences, handles no-op, conflicts, core API rejection and audit", async () => {
  const before = await adminSnapshot();
  const save = await api("/admin/dashboard-access", {
    method: "PUT",
    token: adminToken,
    body: {
      expectedVersion: before.version,
      catalogVersion: before.catalogVersion,
      changes: [
        {
          surface: "business",
          entityType: "page",
          entityKey: "business.contacts",
          enabled: false,
        },
        {
          surface: "consumer",
          entityType: "page",
          entityKey: "consumer.my-groups",
          enabled: false,
        },
      ],
    },
  });
  assert.equal(save.status, 200, JSON.stringify(save.json));
  assert.equal(save.json.version, before.version + 1);
  assert.equal(save.json.noop, false);
  assert.equal(save.json.rawChanges.length, 2);
  assert.ok(save.json.auditId);
  assert.equal(
    save.json.surfaces.business.states.find(
      (state: { entityKey: string }) => state.entityKey === "business.contacts",
    ).enabled,
    false,
  );
  assert.equal(
    save.json.surfaces.consumer.states.find(
      (state: { entityKey: string }) => state.entityKey === "consumer.my-groups",
    ).enabled,
    false,
  );

  // Both audiences are reflected in /me immediately (local cache primed).
  const businessMe = await api("/dashboard-access/me", { token: businessToken });
  assert.equal(businessMe.status, 200);
  assert.equal(businessMe.json.surface, "business");
  assert.equal(
    businessMe.json.states.find(
      (state: { entityKey: string }) => state.entityKey === "business.contacts",
    ).enabled,
    false,
  );
  assert.equal(
    businessMe.json.states.some(
      (state: { entityKey: string }) => state.entityKey === "consumer.my-groups",
    ),
    false,
  );
  const consumerMe = await api("/dashboard-access/me", { token: consumerToken });
  assert.equal(consumerMe.status, 200);
  assert.equal(
    consumerMe.json.states.find(
      (state: { entityKey: string }) => state.entityKey === "consumer.my-groups",
    ).enabled,
    false,
  );

  // No-op save keeps the same version and does not write a new audit row.
  const auditBeforeNoop = await api("/admin/dashboard-access/audit", {
    token: adminToken,
  });
  const noop = await api("/admin/dashboard-access", {
    method: "PUT",
    token: adminToken,
    body: {
      expectedVersion: save.json.version,
      catalogVersion: save.json.catalogVersion,
      changes: [
        {
          surface: "business",
          entityType: "page",
          entityKey: "business.contacts",
          enabled: false,
        },
      ],
    },
  });
  assert.equal(noop.status, 200, JSON.stringify(noop.json));
  assert.equal(noop.json.noop, true);
  assert.equal(noop.json.version, save.json.version);
  const auditAfterNoop = await api("/admin/dashboard-access/audit", {
    token: adminToken,
  });
  assert.equal(auditAfterNoop.json.total, auditBeforeNoop.json.total);

  // Optimistic concurrency conflict returns 409 with current version and no partial write.
  const conflict = await api("/admin/dashboard-access", {
    method: "PUT",
    token: adminToken,
    body: {
      expectedVersion: before.version,
      catalogVersion: before.catalogVersion,
      changes: [
        {
          surface: "business",
          entityType: "page",
          entityKey: "business.community",
          enabled: false,
        },
      ],
    },
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.json.code, "VERSION_CONFLICT");
  assert.equal(conflict.json.details.currentVersion, save.json.version);
  const snapshotAfterConflict = await adminSnapshot();
  assert.equal(snapshotAfterConflict.version, save.json.version);
  const communityState = snapshotAfterConflict.surfaces.business.states.find(
    (state) => state.entityKey === "business.community",
  );
  assert.notEqual(communityState?.enabled, false);

  // Catalog mismatch is rejected with 409.
  const catalogConflict = await api("/admin/dashboard-access", {
    method: "PUT",
    token: adminToken,
    body: {
      expectedVersion: save.json.version,
      catalogVersion: "v1-stale",
      changes: [],
    },
  });
  assert.equal(catalogConflict.status, 409);
  assert.equal(catalogConflict.json.code, "CATALOG_VERSION_MISMATCH");

  // Crafted core disable is rejected and leaves state unchanged.
  const coreSave = await api("/admin/dashboard-access", {
    method: "PUT",
    token: adminToken,
    body: {
      expectedVersion: save.json.version,
      catalogVersion: save.json.catalogVersion,
      changes: [
        {
          surface: "business",
          entityType: "page",
          entityKey: "business.groups.overview",
          enabled: false,
        },
      ],
    },
  });
  assert.equal(coreSave.status, 400);
  assert.equal(coreSave.json.code, "CORE_PAGE_LOCKED");
  assert.equal(coreSave.json.details.pageKey, "business.groups.overview");

  // Audit records version, actor, changes and impact counts.
  const audit = await api("/admin/dashboard-access/audit?page=1&limit=5", {
    token: adminToken,
  });
  assert.equal(audit.status, 200);
  assert.equal(audit.json.page, 1);
  assert.equal(audit.json.limit, 5);
  const entry = audit.json.items.find(
    (item: { version: number }) => item.version === save.json.version,
  );
  assert.ok(entry);
  assert.equal(entry.actorName.length > 0, true);
  assert.equal(entry.catalogVersion, CATALOG_VERSION);
  assert.equal(entry.changes.length, 2);
  assert.equal(entry.effectiveSummary.counts.newlyHidden, 2);
});

test("disabled page APIs return typed 403 with details.pageKey while shared/public APIs stay available", async () => {
  const businessDenied = await api("/business/network/contacts?limit=1", {
    token: businessToken,
  });
  assert.equal(businessDenied.status, 403, JSON.stringify(businessDenied.json));
  assert.equal(businessDenied.json.code, "DASHBOARD_PAGE_DISABLED");
  assert.equal(businessDenied.json.details.pageKey, "business.contacts");
  assert.match(businessDenied.json.message, /Contacts is currently unavailable/);

  const consumerDenied = await api("/consumer/groups", {
    token: consumerToken,
  });
  assert.equal(consumerDenied.status, 403, JSON.stringify(consumerDenied.json));
  assert.equal(consumerDenied.json.code, "DASHBOARD_PAGE_DISABLED");
  assert.equal(consumerDenied.json.details.pageKey, "consumer.my-groups");

  // Shared/public/core endpoints remain workable.
  const health = await api("/health");
  assert.equal(health.status, 200);

  const businessAuthMe = await api("/auth/me", { token: businessToken });
  assert.equal(businessAuthMe.status, 200);

  const businessConfig = await api("/business/config", { token: businessToken });
  assert.equal(businessConfig.status, 200);

  const businessProfile = await api("/business/profile", { token: businessToken });
  assert.equal(businessProfile.status, 200);

  const businessLists = await api("/business/network/lists", {
    token: businessToken,
  });
  assert.equal(businessLists.status, 200);

  const consumerDashboard = await api("/consumer/dashboard", {
    token: consumerToken,
  });
  assert.equal(consumerDashboard.status, 200);

  const consumerProfile = await api("/consumer/profile", {
    token: consumerToken,
  });
  assert.equal(consumerProfile.status, 200);

  const consumerExplore = await api("/consumer/groups/explore", {
    token: consumerToken,
  });
  assert.equal(consumerExplore.status, 200);

  // Other audience unaffected: business cannot see consumer gates, and
  // business pages are not blocked by consumer changes.
  const businessCommunity = await api("/business/community", {
    token: businessToken,
  });
  assert.equal(businessCommunity.status, 200);

  // Admin endpoints stay exempt from audience gates.
  const admin = await adminSnapshot();
  assert.ok(admin.version >= 2);
});

test("cross-instance invalidation via PostgreSQL LISTEN/NOTIFY updates cached /me", async () => {
  const before = await api("/dashboard-access/me", { token: businessToken });
  assert.equal(before.status, 200);
  const control = await prisma.dashboardAccessControl.findUniqueOrThrow({
    where: { id: "default" },
  });
  const nextVersion = control.version + 1;
  await prisma.dashboardAccessState.upsert({
    where: {
      surface_entityType_entityKey: {
        surface: "business",
        entityType: "page",
        entityKey: "business.community",
      },
    },
    update: { enabled: false, updatedBy: "test-listener" },
    create: {
      surface: "business",
      entityType: "page",
      entityKey: "business.community",
      enabled: false,
      updatedBy: "test-listener",
    },
  });
  await prisma.dashboardAccessControl.update({
    where: { id: "default" },
    data: { version: nextVersion, updatedBy: "test-listener" },
  });
  const payload = JSON.stringify({ version: nextVersion });
  await prisma.$executeRawUnsafe(
    `SELECT pg_notify('dashboard_access_changed', '${payload.replace(/'/g, "''")}')`,
  );

  let observed = false;
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const me = await api("/dashboard-access/me", { token: businessToken });
    if (
      me.status === 200 &&
      me.json.version === nextVersion &&
      me.json.states.some(
        (state: { entityKey: string; enabled: boolean }) =>
          state.entityKey === "business.community" && state.enabled === false,
      )
    ) {
      observed = true;
      break;
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 75));
  }
  assert.equal(
    observed,
    true,
    "LISTEN/NOTIFY should invalidate the cached snapshot in another instance",
  );
});

test("preview tokens are short-lived, isolated from normal auth, and rejected by normal guards", async () => {
  const mint = await api("/admin/dashboard-access/preview-token", {
    method: "POST",
    token: adminToken,
  });
  assert.equal(mint.status, 200, JSON.stringify(mint.json));
  assert.ok(typeof mint.json.token === "string" && mint.json.token.length > 20);
  assert.ok(mint.json.ttlSeconds >= 30 && mint.json.ttlSeconds <= 900);

  const verify = await api("/dashboard-access/preview/verify", {
    method: "POST",
    body: { token: mint.json.token },
  });
  assert.equal(verify.status, 200, JSON.stringify(verify.json));
  assert.equal(verify.json.valid, true);
  assert.equal(verify.json.scope, "preview");

  // Normal auth tokens are not accepted as preview tokens.
  const normalAsPreview = await api("/dashboard-access/preview/verify", {
    method: "POST",
    body: { token: adminToken },
  });
  assert.equal(normalAsPreview.status, 401);
  assert.equal(normalAsPreview.json.code, "INVALID_PREVIEW_TOKEN");

  // Preview tokens cannot authenticate normal APIs.
  for (const path of [
    "/auth/me",
    "/dashboard-access/me",
    "/admin/dashboard-access",
  ]) {
    const denied = await api(path, { token: mint.json.token });
    assert.equal(denied.status, 401, `${path} must reject preview token`);
  }

  // Tampered token rejected.
  const tampered = await api("/dashboard-access/preview/verify", {
    method: "POST",
    body: { token: `${mint.json.token.slice(0, -2)}xx` },
  });
  assert.equal(tampered.status, 401);

  const nonAdminMint = await api("/admin/dashboard-access/preview-token", {
    method: "POST",
    token: businessToken,
  });
  assert.equal(nonAdminMint.status, 403);
});

test("controller @RequireDashboardPage metadata only references valid catalog keys", () => {
  const modules = app.get(ModulesContainer);
  const keys: string[] = [];
  for (const moduleRef of modules.values()) {
    for (const controller of moduleRef.controllers.values()) {
      const metatype = controller.metatype as
        | (new (...args: unknown[]) => unknown)
        | undefined;
      if (!metatype) continue;
      const classKey = Reflect.getMetadata(REQUIRE_DASHBOARD_PAGE, metatype);
      if (typeof classKey === "string") keys.push(classKey);
      const prototype = metatype.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(prototype)) {
        if (name === "constructor") continue;
        const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
        if (!descriptor || typeof descriptor.value !== "function") continue;
        const key = Reflect.getMetadata(
          REQUIRE_DASHBOARD_PAGE,
          descriptor.value,
        );
        if (typeof key === "string") keys.push(key);
      }
    }
  }
  assert.ok(keys.length > 0, "expected decorated controllers/handlers");
  for (const key of keys) {
    const valid =
      Boolean(getResolvedCatalogPage("business", key)) ||
      Boolean(getResolvedCatalogPage("consumer", key)) ||
      Boolean(getResolvedCatalogSection("business", key)) ||
      Boolean(getResolvedCatalogSection("consumer", key));
    assert.equal(valid, true, `invalid dashboard page metadata key: ${key}`);
  }
});
