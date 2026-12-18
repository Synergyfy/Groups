# Central Hub Access Pass → 247GBS Groups

**Implementation plan — 2026-12-01**

> **Status (2026-12-01): implemented on the Groups side.** The catalogue
> endpoint, immutable `PassPlan.externalId`, entitlement snapshot, direct-pass
> provisioner, first-request fix, pass identity fix, refresh endpoint, Central
> store deep link, admin external-id column and unit checks are in place.
> Central Hub code was intentionally not modified; the remaining hardening
> items in §7.5 are Central-side work.

Companion to `ACCESS_PASSES_IMPLEMENTATION_PLAN.md`. That document covers the
local access-pass product (catalogue, codes, local purchase, ledger, expiry).
**This document covers the missing half: a pass sold by Central Hub as part of a
multi-platform bundle, consumed by Groups at SSO login.**

---

## 0. Status at a glance

| Capability | Groups | Central Hub | Status |
| --- | --- | --- | --- |
| Access-pass product catalogue | `PassPlan` + `PassGrant` exist | — | ✅ exists |
| Publish catalogue to Central | no endpoint | fetches `metadata.accessPassPlansEndpoint` | ❌ missing (Groups) |
| Stable external pass id | no `externalId` on `PassPlan` | stores `AccessPlanAppBundle.externalPlanId` | ❌ missing (Groups) |
| Admin bundles a platform pass | — | `AccessPlan` + `AccessPlanAppBundle`, `/admin/access` | ✅ exists |
| User buys central bundle | — | `AccessService.activateAccess` (Stripe/PayPal/Wallet/code) | ✅ exists |
| Per-platform provisioning | — | `provisionPackagesTx` writes `PlatformPackage` | ✅ exists |
| SSO returns `DIRECT_PACKAGE` | reads it in `decideAccess` | `resolveEntitlements` | ✅ exists |
| Groups materialises a grant from `DIRECT_PACKAGE` | **no** | — | ❌ **core gap** |
| New business first request with a pass | **denied** (Pending local plan) | — | ❌ bug |
| Early cancellation / expiry reconciliation | only grant `expiresAt` | no package webhook | ⚠️ partial |
| Purchase UX from Groups | local store only | public store `/access-passes` | ⚠️ needs deep link |

**Bottom line:** Central's bundle engine and DIRECT_PACKAGE resolver are already
built. Groups is not registered as a catalogue source, does not publish a stable
pass id, and — most importantly — never turns a `DIRECT_PACKAGE` entitlement into
a local `PassGrant`. Fix those three things and the flow works.

---

## 1. Target flow

```
Central Hub admin                         User                         Groups
───────────────                           ────                         ──────
1. Register Groups in Console
   clientId=mcom-group
   platformSlug=group
   accessPassPlansEndpoint ───────────► GET /api/v1/system/access-pass-plans
                                          (returns Groups pass catalogue)

2. /admin/access → New bundle
   pick "Groups Starter 30d"
   externalPlanId = starter-30-day
   durationDays = 30

3. User buys the bundle in Central
   (Stripe / PayPal / Wallet / code)
        │
        ▼
4. AccessService.activateAccess
   creates PlatformPackage:
   { platform: "247GBS Groups",
     externalPlanId: "starter-30-day",
     planType: "ACCESS",
     status: "active",
     expiresAt: 2027-01-15T…,
     limits: { maxGroups:5, maxCircles:3, … } }
        │
        ▼
5. User opens Groups / clicks "Open Groups"
   SSO token exchange ───────────────► entitlement:
                                       access.accessType = DIRECT_PACKAGE
                                       plan.planId       = starter-30-day
                                       plan.expiresAt    = 2027-01-15T…
                                       plan.quotas       = { maxGroups:5, … }
        │
        ▼
6. Groups upserts a local PassGrant
   source = CENTRAL
   planId = local PassPlan(UUID)
   expiresAt = Central expiry
   transactionId = CENTRAL-DIRECT:starter-30-day
        │
        ▼
7. BusinessContext resolves:
   kind = pass, source = access_pass
   quotas / featureFlags / disabledNavIds
   enforced by the existing guard and UI.
```

### Invariants

1. **Central is the seller; Groups never charges for a Central bundle.** No
   `Payment`, no local checkout for this path.
2. **`access.hasAccess === false` always denies.** Never fall back to a cached
   grant or a role check.
3. **Groups remains authoritative for capabilities.** The local `PassPlan`
   configuration is the enforced contract; Central's `limits` are a snapshot and
   may override individual keys only when present.
4. **Only `source = CENTRAL` direct grants are managed by this integration.**
   Local purchases (`PURCHASE`), codes (`CODE`) and admin grants (`ADMIN`) are
   never touched by Central sync.
5. **Idempotent on every retry.** Login, token refresh, revalidation and webhook
   delivery must never create a second grant for the same Central pass.

---

## 2. What already exists and should be reused

### Groups (`apps/api`)

| Concern | File | Reuse |
| --- | --- | --- |
| Pass catalogue | `prisma/schema.prisma` `PassPlan` (lines 791–816) | add `externalId` |
| Grant ledger | `prisma/schema.prisma` `PassGrant` (849–889) | unchanged; `source: CENTRAL` already exists |
| Grant writer | `access-passes/pass-grant.service.ts` `grantPassTx` | call it or add a Central-specific upsert |
| Config normaliser | `access-passes/pass-config.ts` `passConfigView` | reuse for snapshots and merge |
| Entitlement decision | `auth/entitlement-access.ts` `decideAccess` | already maps `DIRECT_PACKAGE → access_pass` |
| Entitlement cache | `business/central-access.service.ts` | extend to return `packages` |
| Effective resolver | `business/access-entitlement.service.ts` | already projects an active grant |
| Context resolver | `business/business-context.service.ts` `resolve` | call the new provisioner here |
| Membership pass path | `membership-sync/membership-sync.service.ts` | keep; do not duplicate |
| System connector | `system/system-plans.controller.ts` + `mcom-api-key.guard.ts` | mirror for passes |
| Business pass UI | `apps/web/src/features/...` access-pass page | add Central source badge + CTA |

### Central Hub (`apps/backend`)

| Concern | File | Reuse |
| --- | --- | --- |
| Catalogue fetch | `console/access-pass-catalog.service.ts` | no change; it already calls `accessPassPlansEndpoint` |
| Console metadata | `console/console.service.ts` `buildMetadata` | set `accessPassPlansEndpoint` when registering |
| Bundle models | `prisma/schema.prisma` `AccessPlan`, `AccessPlanAppBundle` | no change for MVP |
| Bundle admin | `admin/admin.service.ts` `createAccessPlan` / `updateAccessPlan` | no change for MVP |
| Provisioning | `access/access.service.ts` `provisionPackagesTx` | no change for MVP |
| Purchase | `access/access.service.ts` `activateAccess` + payment controllers | no change |
| Entitlement | `auth/sso.service.ts` `resolveEntitlements` | no change; already returns `DIRECT_PACKAGE` |
| SSO token/userinfo | `auth/sso.controller.ts` | no change |

---

## 3. Missing pieces (the work)

1. **Groups does not publish an access-pass catalogue.** Central's
   `AccessPassCatalogService.listPlatforms()` only lists `SsoClient`s with
   `metadata.accessPassPlansEndpoint`. Groups has no such endpoint, so admins
   cannot select a Groups pass in `/admin/access`.
2. **`PassPlan` has no stable external id.** Central stores whatever Groups
   returns as `id` into `AccessPlanAppBundle.externalPlanId`, then into
   `PlatformPackage.externalPlanId`, then into `entitlement.plan.planId`. Groups
   must be able to resolve that value later. Today it has only `id` (UUID) and
   mutable `slug`, and `membership-sync.resolvePassPlan` guesses between them.
3. **`DIRECT_PACKAGE` never creates a `PassGrant`.**
   `AuthService.handleMcomCallback` stores the entitlement JSON on the user; no
   code calls `grantPassTx` for a direct pass. On the first dashboard request,
   `BusinessContextService.findOrCreatePlan` writes `accessSource: "access_pass"`
   + `externalPlanId`, and `AccessEntitlementService.project` finds no grant and
   marks the plan **`Expired`** (`access-entitlement.service.ts:122–161`).
4. **A brand-new business is denied even when the entitlement allows access.**
   `createInitialPlan` ignores `centralDecision` and creates a `Pending` local
   plan (`business-context.service.ts:560–617`). The same request never reaches
   the pass projection.
5. **The pass identity is resolved against the wrong catalogue.**
   `centralIdentity` → `findCataloguePlan` searches `prisma.plan`, not
   `prisma.passPlan` (`business-context.service.ts:625–749`). A pass external id
   can be mistaken for a subscription plan or lost.
6. **Early cancellation is not reconciled.** A `PlatformPackage` set to
   `inactive`/`expired` before the local grant expiry leaves local access on
   until `expiresAt`. Central emits no package webhook on the access-pass path
   (`access/access.service.ts` does not call `dispatchPackageEvent`).
7. **The upgrade path is not pass-aware.** `access.upgradeUrl` points at
   `/dashboard/memberships`; there is no Groups CTA to the Central access-pass
   store.

---

## 4. Design decisions (defaults, confirm before coding)

| # | Decision | Default |
| --- | --- | --- |
| D1 | External pass id | Add `PassPlan.externalId`, immutable, defaulted to the slug (`starter-30-day`). Publish it as the catalogue `id`. Resolver also accepts the UUID and slug forever. |
| D2 | Catalogue authority | Groups owns capabilities. `PassPlan.configuration` is enforced; Central `limits` override individual numeric/boolean keys when present. |
| D3 | Provisioning trigger | On every `BusinessContext.resolve`, after `CentralAccessService.revalidate` and after `findOrCreateBusiness`, before `findOrCreatePlan`. Login/revalidation supplies the entitlement; the provisioner reconciles the ledger. |
| D4 | Idempotency key | `transactionId = CENTRAL-DIRECT:<externalId>`. One grant per business + pass plan, updated in place on renewal. |
| D5 | Precedence | Existing resolver order: live local plan / Central membership → pass → trial. A Central pass is a fallback, never overrides a live plan. |
| D6 | Revocation | Natural expiry is authoritative. Early revoke only when Central explicitly reports the Groups `ACCESS` package as non-active. Never revoke local grants. |
| D7 | Membership + pass together | Maintain the pass grant in the background even when membership wins, so it resumes when membership ends. |
| D8 | Payment | No local payment. Purchase happens in Central. Groups only deep-links to the Central store. |
| D9 | Consumer roles | Only `BUSINESS` accounts are provisioned. CUSTOMER/AGENT/etc. have no business workspace and stay on their existing free dashboards. |

---

## 5. Data model

### 5.1 `PassPlan.externalId` (Groups)

```prisma
model PassPlan {
  id         String  @id @default(uuid()) @db.Uuid
  /// Stable id published to Central Hub as the access-pass catalogue `id`.
  /// Immutable once set. Safe to treat as opaque upstream.
  externalId String  @unique @map("external_id")
  name       String
  slug       String  @unique
  // ...existing fields...
}
```

Migration `add_pass_plan_external_id`:

```sql
ALTER TABLE "pass_plans" ADD COLUMN "external_id" TEXT;
UPDATE "pass_plans" SET "external_id" = "slug" WHERE "external_id" IS NULL;
ALTER TABLE "pass_plans" ALTER COLUMN "external_id" SET NOT NULL;
CREATE UNIQUE INDEX "pass_plans_external_id_key" ON "pass_plans"("external_id");
```

Rules:

- Admin create sets `externalId` to the submitted value or `slug`.
- Admin update **cannot** change `externalId`. `slug` remains cosmetic; changing
  it does not change an already-published id.
- Hidden Central snapshot plans get `externalId = <upstream id>` so repeated
  events resolve to the same row (fixes the current random-slug duplicate bug in
  `membership-sync`).
- Seed all existing pass products with `externalId = slug`.

### 5.2 No new grant columns for MVP

`PassGrant.transactionId` plus `source = CENTRAL` is enough. Add one index if
the revocation query is hot:

```prisma
@@index([businessId, source, status])
```

### 5.3 Central hardening (later, not MVP)

- `AccessPlanAppBundle`: add nullable `clientId` / `platformSlug` so a platform
  rename does not break bundles (`normalizeAccessBundles` currently discards
  `clientId`).
- `PlatformPackage`: add `source` (`membership` | `access_pass` | `standalone`)
  and stop membership end from expiring access-pass rows.
- These are Central-side changes; they do not block the Groups flow.

---

## 6. Groups implementation

### 6.1 Publish the catalogue

New files:

```
apps/api/src/system/system-passes.controller.ts
apps/api/src/system/system-passes.service.ts
apps/api/src/system/dto/system-pass.dto.ts
```

Controller (mirrors `system-plans.controller.ts`):

```ts
@Controller("v1/system/access-pass-plans")
@UseGuards(McomApiKeyGuard)
export class SystemPassesController {
  constructor(private readonly passes: SystemPassesService) {}

  @Get()
  findAll() {
    return this.passes.findAll();
  }

  @Get(":id")
  findOne(@Param("id") id: string) {
    return this.passes.findOne(id);
  }
}
```

Register both in `system.module.ts` (`controllers` + `providers`).

Service:

```ts
export interface ExternalPassPlanView {
  id: string;                 // PassPlan.externalId
  name: string;
  slug: string;
  description: string;
  price: number;              // major units, e.g. 19.00
  currency: string;
  durationDays: number;       // required by Central's bundle editor
  features: string[];
  configuration: {
    quotas: Record<string, number>;
    featureFlags: Record<string, boolean>;
    disabledNavIds: string[];
  };
  isActive: boolean;
  purchaseEnabled: boolean;
  codeRedemptionEnabled: boolean;
  updatedAt: string;
}

async findAll(): Promise<ExternalPassPlanView[]> {
  const plans = await this.prisma.passPlan.findMany({
    where: { isActive: true, hidden: false },
    orderBy: { name: "asc" },
  });
  return plans.map((plan) => this.toView(plan));
}
```

`toView` uses `passConfigView(plan.configuration)` and
`price: plan.priceMinor / 100`. Do **not** expose `hidden` plans.

Contract notes:

- Central accepts a bare array or `{ data | plans | items }`.
- `id` is mandatory and becomes `externalPlanId`.
- `durationDays` is mandatory; Central's editor blocks a bundle without it.
- `configuration.quotas` / `configuration.featureFlags` are copied into
  `AccessPlanAppBundle.limits` by the editor.

Example `GET /api/v1/system/access-pass-plans`:

```json
[
  {
    "id": "starter-30-day",
    "name": "Groups Starter 30-Day Pass",
    "slug": "starter-30-day",
    "description": "30 days of Groups for a growing business.",
    "price": 19,
    "currency": "GBP",
    "durationDays": 30,
    "features": ["5 groups", "3 circles"],
    "configuration": {
      "quotas": { "maxGroups": 5, "maxCircles": 3, "maxTeamMembers": 10, "monthlyPoints": 3000 },
      "featureFlags": { "canCreateGroups": true, "hasAdvancedAnalytics": false, "canRunPaidGroups": false },
      "disabledNavIds": []
    },
    "isActive": true,
    "purchaseEnabled": true,
    "codeRedemptionEnabled": true,
    "updatedAt": "2026-12-01T09:00:00.000Z"
  }
]
```

### 6.2 Resolve an external id to a local plan

Add one helper and use it everywhere (SSO provisioner, membership sync, admin):

```ts
// apps/api/src/access-passes/pass-plan-resolver.ts
export async function resolvePassPlanByExternalId(
  prisma: PrismaService,
  externalId: string | null | undefined,
  name?: string | null,
) {
  const key = externalId?.trim();
  if (key) {
    const byExternal = await prisma.passPlan.findUnique({
      where: { externalId: key },
    });
    if (byExternal) return byExternal;

    if (UUID_PATTERN.test(key)) {
      const byId = await prisma.passPlan.findUnique({ where: { id: key } });
      if (byId) return byId;
    }

    const bySlug = await prisma.passPlan.findUnique({ where: { slug: key } });
    if (bySlug) return bySlug;
  }
  if (name?.trim()) {
    return prisma.passPlan.findFirst({
      where: { name: { equals: name.trim(), mode: "insensitive" } },
    });
  }
  return null;
}
```

Replace the private `resolvePassPlan` in
`membership-sync/membership-sync.service.ts:435` with this helper so the
membership path and the direct-pass path agree.

Also update the hidden-snapshot creation in
`membership-sync.service.ts:329–347` to set `externalId` on the new `PassPlan`
(the column is now required), and to reuse an existing snapshot by
`externalId` instead of creating a new random-slug row on every event.

### 6.3 Read the full entitlement snapshot (entitlement + packages)

`Central Hub`'s introspection endpoint already returns
`{ entitlement, appPlan, membership, packages, permissions, user }`
(`sso.service.ts:1340–1380`). Groups currently throws away everything except
`entitlement` (`mcom/mcom.service.ts:90–119`).

Add:

```ts
export interface CentralEntitlementSnapshot {
  entitlement: McomEntitlement | null;
  appPlan: Record<string, unknown> | null;
  packages: CentralPlatformPackage[];
}

export interface CentralPlatformPackage {
  id: string;
  platform: string;
  packageName: string;
  externalPlanId: string | null;
  planName: string | null;
  planType: string | null;   // "ACCESS" for access-pass provisioning
  status: string;
  limits: Record<string, unknown> | null;
  expiresAt: string | null;
  billingCycle: string | null;
  amount: number | null;
  source: "membership" | "direct";
}
```

- Keep `getEntitlement()` for callers that only need the entitlement.
- Add `getEntitlementSnapshot(userId)` that returns the full payload.
- `CentralAccessService.revalidate` uses the snapshot, persists the entitlement
  as today, and returns `{ user, decision, packages }`.

### 6.4 Central direct-pass provisioner (core)

Put it in `business/` to avoid a circular module dependency
(`AccessPassesModule` already imports `BusinessModule`).

New file: `apps/api/src/business/central-pass-provisioner.service.ts`.

```ts
@Injectable()
export class CentralPassProvisionerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async sync(
    businessId: string,
    decision: AccessDecision | null,
    packages: CentralPlatformPackage[],
  ): Promise<void> {
    const direct = this.directPass(decision, packages);
    if (direct) {
      await this.grant(businessId, direct);
      return;
    }

    const cancelled = this.cancelledGroupsPackage(packages);
    if (cancelled) {
      await this.revoke(businessId, cancelled.externalPlanId);
    }
  }
}
```

#### 6.4.1 Choosing the direct pass

```ts
private directPass(decision, packages): DirectPass | null {
  // 1. The entitlement is authoritative when it says DIRECT_PACKAGE.
  if (
    decision?.allowed &&
    decision.source === "access_pass" &&
    decision.planId &&
    decision.expiresAt
  ) {
    return {
      externalPlanId: decision.planId,
      name: decision.planName,
      expiresAt: new Date(decision.expiresAt),
      limits: { ...decision.quotas, ...decision.limits },
      features: decision.features,
    };
  }

  // 2. A live Groups ACCESS package still exists, even if membership wins the
  //    entitlement. Keep the pass in the ledger so it resumes later.
  const pkg = packages.find(
    (p) =>
      p.planType === "ACCESS" &&
      p.status === "active" &&
      p.externalPlanId &&
      p.expiresAt &&
      new Date(p.expiresAt).getTime() > Date.now() &&
      this.isGroupsPackage(p),
  );
  if (!pkg) return null;
  return {
    externalPlanId: pkg.externalPlanId!,
    name: pkg.planName ?? pkg.packageName,
    expiresAt: new Date(pkg.expiresAt!),
    limits: pkg.limits ?? {},
    features: [],
  };
}
```

`isGroupsPackage` matches the configured aliases:

```
MCOM_PLATFORM_ALIASES="group,mcom-group,247GBS Groups,Groups"
```

Normalise case/whitespace on both sides. Add the variable to `.env.example`.

#### 6.4.2 Grant / refresh

Always use the exact Central expiry; never let the generic stacking logic
shorten or extend it.

```ts
private async grant(businessId: string, direct: DirectPass) {
  const plan =
    (await resolvePassPlanByExternalId(
      this.prisma,
      direct.externalPlanId,
      direct.name,
    )) ?? (await this.createHiddenSnapshot(direct));

  const configuration = mergeCentralLimits(
    plan.configuration,
    direct.limits,
  );
  const transactionId = `CENTRAL-DIRECT:${direct.externalPlanId}`;

  await this.prisma.$transaction((tx) =>
    upsertCentralPassGrantTx(tx, {
      businessId,
      plan,
      transactionId,
      expiresAt: direct.expiresAt,
      configuration,
      features: direct.features.length ? direct.features : plan.features,
    }),
  );
}
```

Add `upsertCentralPassGrantTx` to `access-passes/pass-grant.service.ts`:

```ts
export async function upsertCentralPassGrantTx(
  tx: Prisma.TransactionClient,
  input: {
    businessId: string;
    plan: Pick<PassPlan, "id" | "name" | "durationDays" | "features" | "priceMinor" | "currency">;
    transactionId: string;
    expiresAt: Date;
    configuration: Prisma.InputJsonValue;
    features: string[];
  },
): Promise<PassGrant | null> {
  const now = new Date();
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
    // Central is authoritative for its own window. A renewal extends it; a
    // correction shortens it. A local purchase keeps its own grant.
    if (
      existing.status === "ACTIVE" &&
      existing.expiresAt.getTime() === input.expiresAt.getTime()
    ) {
      return existing;
    }
    return tx.passGrant.update({ where: { id: existing.id }, data });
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
```

Why not reuse `grantPassTx`? Its `latestExpiryForPlan` stacking starts a new
Central window after an unrelated local grant and recomputes the expiry from
`durationDays`. A Central pass has an exact upstream expiry; it needs its own
writer.

#### 6.4.3 Merge Central limits into the local configuration

Central's bundle editor stores a flat `{ maxGroups: 5, canCreateGroups: true }`
in `AccessPlanAppBundle.limits`, and `provisionPackagesTx` copies it to
`PlatformPackage.limits`. The provisioner must classify keys:

```ts
export function mergeCentralLimits(
  base: unknown,
  limits: Record<string, unknown> | null | undefined,
): PassConfiguration {
  const config = passConfigView(base);
  if (!limits) return config;

  const quotas = { ...config.quotas };
  const featureFlags = { ...config.featureFlags };

  // Accept either a flat map or an already-nested configuration.
  const nestedQuotas = jsonObject((limits as any).quotas);
  const nestedFlags = jsonObject((limits as any).featureFlags);

  for (const [key, value] of Object.entries({ ...limits, ...nestedQuotas })) {
    if (typeof value === "number" && Number.isFinite(value)) quotas[key] = value;
  }
  for (const [key, value] of Object.entries({ ...limits, ...nestedFlags })) {
    if (typeof value === "boolean") featureFlags[key] = value;
  }

  return { quotas, featureFlags, disabledNavIds: config.disabledNavIds };
}
```

Test: `{ maxGroups: 10, canCreateGroups: false }` produces
`quotas.maxGroups = 10`, `featureFlags.canCreateGroups = false`, and keeps the
local `disabledNavIds`.

#### 6.4.4 Unknown catalogue product → hidden snapshot

Never deny a paid upstream entitlement because the local catalogue is missing
the product:

```ts
private async createHiddenSnapshot(direct: DirectPass) {
  const days = Math.max(
    1,
    Math.ceil((direct.expiresAt.getTime() - Date.now()) / DAY_MS),
  );
  return this.prisma.passPlan.upsert({
    where: { externalId: direct.externalPlanId },
    create: {
      externalId: direct.externalPlanId,
      name: direct.name ?? "Central Hub Access Pass",
      slug: `central-${slugify(direct.name ?? direct.externalPlanId)}-${randomUUID().slice(0, 8)}`,
      description: `Provisioned by Central Hub (${direct.externalPlanId}).`,
      durationDays: days,
      configuration: mergeCentralLimits({}, direct.limits),
      features: direct.features,
      priceMinor: 0,
      currency: "GBP",
      isActive: false,
      purchaseEnabled: false,
      codeRedemptionEnabled: false,
      hidden: true,
    },
    update: {}, // existing snapshot: keep it
  });
}
```

The `externalId` unique key fixes the current duplicate-hidden-plan bug in
`membership-sync.service.ts:329–347`.

#### 6.4.5 Revoke only Central direct grants

```ts
private async revoke(businessId: string, externalPlanId: string | null) {
  const plan = await resolvePassPlanByExternalId(
    this.prisma,
    externalPlanId,
    null,
  );
  const grants = await this.prisma.passGrant.findMany({
    where: {
      businessId,
      source: "CENTRAL",
      status: "ACTIVE",
      transactionId: { startsWith: "CENTRAL-DIRECT:" },
      ...(plan ? { planId: plan.id } : {}),
    },
    select: { id: true },
  });

  for (const grant of grants) {
    await this.prisma.$transaction((tx) =>
      revokePassGrantTx(tx, {
        grantId: grant.id,
        reason: "Central Hub access pass ended or was cancelled.",
        revokedByAdminId: "central",
        email: null, // Groups did not sell this pass
      }),
    );
  }
}
```

`cancelledGroupsPackage` returns a Groups `ACCESS` package only when it
**exists** and is non-active/expired. Absence of a package does **not** trigger a
revoke — that avoids revoking a valid pass when a membership package has
overwritten the row (the Central co-tenancy bug in §7.5). Natural expiry still
ends the grant.

### 6.5 Wire it into `BusinessContextService.resolve`

`apps/api/src/business/business-context.service.ts:65–118`:

```ts
const resolved = await this.centralAccess.revalidate(user);
user = resolved.user;

const business = await this.findOrCreateBusiness(user);

// Provision/refresh/revoke the Central direct pass before the plan is read.
await this.centralPasses.sync(
  business.id,
  resolved.decision,
  resolved.packages,
);

const resolvedPlan = await this.findOrCreatePlan(
  user,
  business,
  config,
  resolved.decision,
);
const plan = await this.accessEntitlement.project(business.id, resolvedPlan);
```

Register `CentralPassProvisionerService` in `BusinessModule.providers`.

### 6.6 Fix first-request provisioning

`createInitialPlan` must respect an allowed Central decision. Today it always
writes a `Pending` local plan and ignores `centralDecision`
(`business-context.service.ts:560–617`), so a new business with a paid pass is
denied on its first request.

```ts
private async createInitialPlan(user, business, config, centralDecision) {
  if (centralDecision?.allowed) {
    const data = await this.centralPlanData(
      null,
      centralDecision,
      user.membershipPlanName,
    );
    try {
      return await this.prisma.businessPlan.create({
        data: { businessId: business.id, ...data },
      });
    } catch (error) {
      const raced = await this.prisma.businessPlan.findUnique({
        where: { businessId: business.id },
      });
      if (raced) return raced;
      throw error;
    }
  }

  // ...existing local/Pending path for no decision or a denial...
}
```

This also fixes first-login for membership and trial.

### 6.7 Resolve the pass identity, not a subscription plan

In `centralPlanData` (`business-context.service.ts:666–709`), branch before
`centralIdentity`:

```ts
if (decision.source === "access_pass") {
  return {
    variant: "Standard",
    planId: null, // critical: a pass has no Plan row
    planName: decision.planName ?? "Access Pass",
    status: "Active",
    paid: true,
    accessDays,
    accessFeeMinor: 0,
    accessExpiresAt: toDate(decision.expiresAt),
    accessSource: "access_pass",
    externalPlanId: decision.planId,
    membershipName: decision.membershipName,
    accessReason: null,
    upgradeUrl: decision.upgradeUrl ?? null,
    programmeTasks: Prisma.JsonNull,
    centralQuotas: { quotas: decision.quotas, limits: decision.limits, features: decision.features },
  };
}
```

Then `AccessEntitlementService.project` sees `access_pass` and finds the grant,
producing `kind: "pass"` with the grant's configuration. The interim
`planName`/`externalPlanId` values are overwritten by `passProjection`.

### 6.8 Resolver and guard behaviour (verify, mostly no change)

- `AccessEntitlementService.project` already finds the latest live grant and
  projects it (`access-entitlement.service.ts:114–120`).
- `resolve` already returns `kind: "pass"` for an active grant
  (`168–204`).
- Quota readers already use `ctx.entitlement.quotas` when
  `kind === "pass"` (`business-groups.service.ts:2198–2216`,
  `business-platform.service.ts:1057–1093`).
- **Do not** add `access_pass` to the blanket `centralDenied` check in
  `business-access.guard.ts:43–140`. A locally purchased pass must still work
  when Central denies a membership. Instead, keep Central direct grants in sync
  via §6.4.
- Optional consistency improvement: for `kind: "plan"` with
  `source: membership` or `trial`, read `plan.centralQuotas` into
  `quotas`/`featureFlags` instead of returning `{}` (`access-entitlement.service.ts:206–225`).
  This makes all three access types enforce Central limits the same way.

### 6.9 API and UI

#### Refresh access after purchase

Add a force-revalidate endpoint so a user can buy in Central and return without
waiting for the 5-minute cache:

```ts
// access-passes.controller.ts
@Post("refresh")
@UseGuards(JwtAuthGuard, BusinessRoleGuard)
async refresh(@Req() req) {
  const result = await this.centralAccess.revalidate(req.user, { force: true });
  return {
    decision: result.decision,
    entitlement: await this.accessEntitlement.resolve(...),
  };
}
```

`CentralAccessService.revalidate(user, { force })` skips the age check when
`force` is true. Expose a **“Refresh access”** button on the access-passes page
and on the upgrade screen.

#### Deep link to the Central store

Add:

```
MCOM_ACCESS_PASS_STORE_URL="http://localhost:3000/access-passes"
```

- Denied screen: keep `access.upgradeUrl` as the primary CTA (per the protocol),
  and add a secondary **“Browse access passes”** link to the store.
- Passes page: show a **“Buy more access in Central Hub”** card.
- Optional: `GET /access-passes/central-offers` server-side proxy that calls
  `GET ${MCOM_SOLUTIONS_URL}/api/v1/access/plans`, filters bundles whose
  `platform` matches Groups, caches for 5 minutes, and returns name/price/
  duration/features plus a checkout deep link
  (`${storeUrl}?planId=<id>&return=<groupsUrl>`). No purchase state is stored
  locally.

#### Show the source

- **Admin:** add a read-only **External ID** column to the access-pass plans
  table, with a copy button. This is the value to pick in Central's bundle
  editor.
- **Business:** when the active grant has `source: CENTRAL`, show
  **“Included in your Central Hub access pass”** with the pass name, expiry and
  days remaining. The `passAccess` snapshot already carries `source`
  (`access-entitlement.service.ts:42–56`), so this is a display change.
- **Plan page:** label the source (`membership` / `access_pass` / `trial`) and
  show `disabledNavIds`-driven navigation exactly as local passes do.

---

## 7. Central Hub implementation

### 7.1 Register Groups in the Console

In `/admin/console` → Register app (or update the existing Groups app):

| Field | Value |
| --- | --- |
| Name | `247GBS Groups` (must match what Groups uses as a platform alias) |
| Client ID | `mcom-group` |
| Platform slug | `group` |
| App URL | `https://groups…` |
| API key | same value as Groups `MCOM_API_KEY` |
| Access Pass Plans Endpoint | `https://groups-api…/api/v1/system/access-pass-plans` |
| Webhook URL | `https://groups-api…/api/webhooks/membership-updated` (existing) |
| Membership sync endpoint | existing `…/api/webhooks/membership-updated` |

This writes `SsoClient.metadata.accessPassPlansEndpoint`
(`console/console.service.ts:600–608`), which is exactly what
`AccessPassCatalogService.listPlatforms()` reads.

For local dev, add a seed/script that creates this `SsoClient` with
`accessPassPlansEndpoint: http://localhost:4089/api/v1/system/access-pass-plans`
and `apiKey` matching Groups `.env`.

### 7.2 Bundle builder

Already works. Verify:

- `AdminAccessEditor` loads platforms from
  `/admin/console/access-pass-plans/platforms`.
- Selecting Groups loads the catalogue from
  `/admin/console/access-pass-plans?platform=247GBS Groups`.
- `addBundle()` stores `externalPlanId = selectedPlan.id`, `durationDays`,
  and `limits = { ...configuration.quotas, ...configuration.featureFlags }`.
- Small hardening: filter `isActive === false` entries in the editor so an
  inactive pass cannot be bundled.

### 7.3 Purchase and provisioning

Already works. Verify the produced row:

```json
{
  "businessId": "biz_456",
  "platform": "247GBS Groups",
  "packageName": "Groups Starter 30-Day Pass",
  "externalPlanId": "starter-30-day",
  "planName": "Groups Starter 30-Day Pass",
  "planType": "ACCESS",
  "status": "active",
  "limits": { "maxGroups": 5, "maxCircles": 3, "canCreateGroups": true },
  "expiresAt": "2027-01-15T12:00:00.000Z",
  "amount": 0,
  "currency": "GBP",
  "billingCycle": "One-time"
}
```

Checks:

- `provisionPackagesTx` sets `expiresAt = start + (bundle.durationDays ?? plan.durationDays)`.
- `BillingTransaction.providerPaymentId` keeps duplicate confirmations safe.
- A second purchase of the same bundle extends the `PlatformPackage` expiry
  rather than creating a second row (unique `(businessId, platform)`).

### 7.4 SSO entitlement

Already works. For a Groups client, it returns:

```json
{
  "access": { "hasAccess": true, "accessType": "DIRECT_PACKAGE" },
  "plan": {
    "planId": "starter-30-day",
    "planName": "Groups Starter 30-Day Pass",
    "source": "direct",
    "status": "active",
    "expiresAt": "2027-01-15T12:00:00.000Z",
    "quotas": { "maxGroups": 5, "maxCircles": 3, "canCreateGroups": true },
    "limits": { "maxGroups": 5, "maxCircles": 3, "canCreateGroups": true },
    "features": []
  }
}
```

Add a test for this path — `sso.service.spec.ts` currently covers
`PAID_MEMBERSHIP`, `TRIAL_PROGRAMME`, `WHITELABEL` and `NONE`, but not
`DIRECT_PACKAGE`.

### 7.5 Hardening (recommended, after MVP)

1. **Stable platform identity.** Add `clientId` / `platformSlug` to
   `AccessPlanAppBundle`, write them from the catalogue response, and use them
   when provisioning/matching. Today a Console rename breaks existing bundles.
2. **Package provenance.** Add `source` to `PlatformPackage` and stop
   `membership-sync.endMembership` from expiring access-pass rows. The current
   `@@unique([businessId, platform])` means a membership and a pass on the same
   platform overwrite each other.
3. **Webhooks.** Call `dispatchPackageEvent('package.created' | 'package.renewed'
   | 'package.cancelled' | 'package.expired', …)` from the access-pass
   provisioning path (it is currently only called from standalone/recurring
   purchases). Groups can then re-introspect immediately instead of waiting for
   the 5-minute cache. Map the target by `platformSlug`/`clientId`, not the
   display name.
4. **Expiry sweep.** Add a cron that marks expired `AccessPurchase` /
   `PlatformPackage` rows and emits `package.expired`.
5. **Permissions map.** `calculatePermissions()` only adds `canAccess_<slug>`
   when membership status is active/past_due. Include direct packages so
   pass-only businesses get the flag.

Groups-side webhook handler (if Central adds package webhooks):

- New `POST /api/webhooks/package-updated` (HMAC with `MCOM_WEBHOOK_SECRET`).
- Deduplicate by event id (reuse `McomMembershipEvent` or add a generic table).
- Treat the event as a signal only: force `CentralAccessService.revalidate` for
  the `mcomUserId`, then run the provisioner. Return 200 even if the user is
  unknown.

---

## 8. Lifecycle and edge cases

| # | Case | Handling |
| --- | --- | --- |
| 1 | First login after buying in Central | `handleMcomCallback` stores fresh entitlement → same request `resolve` → provisioner creates grant → project. Fixed by §6.5/§6.6. |
| 2 | Brand-new business, no `BusinessPlan` | `createInitialPlan` applies `centralPlanData` when `centralDecision.allowed`. |
| 3 | Re-login / token refresh | `transactionId = CENTRAL-DIRECT:<externalId>` → upsert returns the existing grant. |
| 4 | Renewal (longer expiry) | Same transaction id → update `expiresAt` in place. |
| 5 | Second bundle includes the same Groups pass | Central upserts `PlatformPackage` expiry; Groups updates the same grant. |
| 6 | Pass expired between sweeps | Read-time `expiresAt > now` in resolver/guard; sweep only cleans rows. |
| 7 | Central cancels and returns an inactive `ACCESS` package | Provisioner revokes the Central grant. Local grants untouched. |
| 8 | Central omits packages from introspection | Entitlement still provisions; no revoke on absence. |
| 9 | Membership includes Groups and user also has a pass | Membership wins; pass grant is maintained in the ledger and resumes when membership ends. |
| 10 | Membership exists but does not include Groups | `DIRECT_PACKAGE` wins; pass grants access. |
| 11 | Unknown external pass id | Hidden snapshot `PassPlan` with `externalId` set; access honoured; repeats reuse the row. |
| 12 | Local plan active + Central pass | Local plan wins; pass is fallback after it expires. |
| 13 | Trial + Central pass | Pass outranks trial (`resolve` order). |
| 14 | Admin edits the pass catalogue after sale | Grant snapshot is immutable; only explicit propagation changes active grants. |
| 15 | Central limits absent | Local `PassPlan.configuration` is used unchanged. |
| 16 | Central limits present | Numeric keys override quotas, boolean keys override flags; nav stays local. |
| 17 | Consumer/agent logs in | No business workspace; no provisioning. |
| 18 | `MCOM_ENFORCE_ENTITLEMENTS=false` | Still provision from the cached decision; skip proactive revocation. |

---

## 9. Testing

### 9.1 Groups unit tests (`apps/api/scripts/access-passes-unit.ts`)

- `resolvePassPlanByExternalId`: external id, UUID, slug, name, miss.
- `mergeCentralLimits`: flat limits, nested limits, unknown keys, nav
  preservation, `-1` unlimited.
- `upsertCentralPassGrantTx`: create, same-expiry replay, renewal extends,
  correction shortens, expired input returns null, re-activates a revoked grant.
- `directPass`: entitlement path, package path, membership-wins path, no pass.

### 9.2 Groups integration/smoke (`apps/api/scripts/central-pass-smoke.ts`)

1. `GET /api/v1/system/access-pass-plans` with the API key returns active,
   non-hidden plans with `id`, `durationDays`, `configuration`.
2. Missing/wrong API key → 401.
3. Mock entitlement `DIRECT_PACKAGE` with `planId = starter-30-day`:
   - grant exists with `source = CENTRAL`, `transactionId = CENTRAL-DIRECT:starter-30-day`;
   - `GET /business/overview` reports `accessSource = "access_pass"`;
   - a group create beyond `maxGroups` is rejected;
   - disabled nav ids are filtered.
4. Re-login with the same entitlement → exactly one grant.
5. Renewal with a later expiry → one grant, later `expiresAt`.
6. Cancelled package (`status = inactive`) → grant `REVOKED`; local purchase
   grant untouched; access denied.
7. Unknown external id → hidden `PassPlan` with that `externalId`; repeat event
   reuses it.
8. New business with no `BusinessPlan` and a direct pass → access granted on the
   first request.
9. Membership that includes Groups + direct pass → `PAID_MEMBERSHIP`; pass grant
   still present; after membership ends, `access_pass` resumes.
10. Expired pass → denied without waiting for the sweep.
11. No entitlement → denied with `upgradeUrl`.

### 9.3 Central tests

- `AccessPassCatalogService`: Groups appears when
  `metadata.accessPassPlansEndpoint` is set; normalisation maps `id`,
  `durationDays`, `configuration`.
- `AdminService.normalizeAccessBundles`: stores `externalPlanId` and
  `durationDays`; rejects duplicate platforms; rejects missing ids.
- `AccessService.activateAccess`: creates one `PlatformPackage` per bundle with
  `planType = "ACCESS"`, `externalPlanId`, `expiresAt`, `limits`.
- `AccessService` replay: duplicate `providerPaymentId` does not double-provision.
- `SsoService.resolveEntitlements`: direct package → `DIRECT_PACKAGE`,
  `plan.planId = externalPlanId`, `plan.expiresAt`, quotas.
- Expired/inactive package → `hasAccess: false` and a stable reason.

### 9.4 End-to-end manual

1. Register Groups in Console and verify the catalogue lists it.
2. Create a Central bundle containing the Groups 30-day pass.
3. Buy the bundle with a test wallet/Stripe in Central.
4. From Central, click **Open Groups** (new SSO session).
5. Confirm: Groups opens, plan page shows “Included in your Central Hub access
   pass”, expiry matches Central, group/circle quotas match the pass.
6. Wait for expiry (or shorten it in the DB) → access ends at read time.
7. Cancel the purchase → Groups access ends on the next revalidation/refresh.

---

## 10. Phased delivery

| Phase | Deliverable | Key files | Acceptance |
| --- | --- | --- | --- |
| **1. Publish** (1–2 d) | `externalId` migration, system catalogue endpoint, admin external id column | `prisma/schema.prisma`, `prisma/migrations/…`, `system/system-passes.*`, `system/system.module.ts`, `admin-access-passes.*`, admin UI | Central Console can list Groups and select a pass; endpoint is API-key guarded; only active non-hidden plans appear. |
| **2. Consume** (2–3 d) | entitlement snapshot, provisioner, grant upsert, first-request fix, pass identity fix | `mcom/mcom.service.ts`, `business/central-access.service.ts`, `business/central-pass-provisioner.service.ts`, `business/business-context.service.ts`, `access-passes/pass-grant.service.ts` | A mocked or real `DIRECT_PACKAGE` creates exactly one grant; brand-new business gets access; quotas/nav enforced. |
| **3. UX** (1–2 d) | refresh endpoint, Central store deep link, source badge, admin copy id | `access-passes.controller.ts`, `apps/web/src/features/...`, `.env.example` | User can buy in Central, return, click Refresh, and see access without re-login. |
| **4. Sync** (2–3 d) | package-based reconciliation, early revoke, optional webhook | `central-pass-provisioner.service.ts`, `membership-sync`/webhook controller, Central `access.service.ts`/`webhook-dispatcher` | Cancellation and expiry take effect on the next request; no duplicate grants on retries. |
| **5. Harden** (3–5 d) | stable platform id, package provenance, expiry sweep, permissions map, docs | Central schema/migrations, `access.service.ts`, `recurring.service.ts`, `permissions.util.ts` | Membership and pass coexist on the same platform without clobbering; package lifecycle webhooks fire. |

**MVP = phases 1–3** (roughly 4–6 days for one full-stack engineer).
Phases 4–5 make it production-hardened.

---

## 11. Rollout runbook

1. **Deploy Groups phase 1.** Apply the migration and backfill
   (`external_id = slug`). Run the seed. Verify:
   `curl -H 'x-mcom-solution-api-key: …' https://groups-api/api/v1/system/access-pass-plans`.
2. **Register/update Groups in Central Console.** Set the access-pass catalogue
   endpoint and API key. Open `/admin/access/new` and confirm Groups appears.
3. **Create a test bundle** with one Groups pass. Confirm
   `AccessPlanAppBundle.externalPlanId` equals the Groups `externalId`.
4. **Deploy Groups phase 2.** Buy the test bundle with a wallet/Stripe test
   payment. Log in to Groups via SSO. Confirm the grant and quotas.
5. **Deploy Groups phase 3.** Exercise the Refresh button and the Central store
   deep link.
6. **Enable phase 4/5** once the Central package provenance work lands.
7. **Monitoring:** log `central direct pass granted/revoked` with business id,
   external id and expiry (never tokens). Alert on
   `DIRECT_PACKAGE` entitlements that produce no local grant for more than 15
   minutes.

---

## 12. Risks and open questions

1. **Platform identity drift (Central).** Bundles store the display name
   (`AccessPlanAppBundle.platform`), and `normalizeAccessBundles` discards
   `clientId`. Renaming the Console app can break `DIRECT_PACKAGE` matching.
   Mitigate in phase 5 by storing `clientId`/`platformSlug`.
2. **Package co-tenancy (Central).** `PlatformPackage` is unique per
   `(businessId, platform)`. A membership and an access pass for the same
   platform overwrite each other, and `endMembership` expires every package on
   the bundled platforms. The provisioner's conservative revoke (only on an
   explicit inactive `ACCESS` package) limits the damage, but phase 5 should add
   `source` provenance.
3. **Capability authority.** If Central's bundle `limits` diverge from the local
   `PassPlan.configuration`, which wins? Default: local configuration, with
   Central overrides for keys it actually sends. Product needs to confirm.
4. **Stacking across sources.** A local purchase and a Central pass for the same
   plan produce two grants; the resolver picks the latest expiry. Confirm this
   is the desired commercial behaviour (no double-charge, no double-duration).
5. **Early cancellation without package data.** If Central's introspection omits
   packages or a membership package overwrote the access-pass row, Groups cannot
   see the cancellation and relies on natural expiry. Phase 4/5 webhooks fix
   this.
6. **Pass id strategy.** Using the slug as `externalId` is readable but couples
   the public id to a mutable display field. We keep `externalId` immutable;
   confirm that admins must not expect a slug rename to change the Central id.
7. **Currency.** v1 is GBP-only, matching both repos' defaults. A Central bundle
   can price in another currency, but Groups' pass catalogue price is
   informational.
8. **Consumer access.** Only BUSINESS accounts get a pass. If Central ever sells
   a consumer pass for Groups, the business-scoped `PassGrant` model needs a
   separate user-scoped ledger.

---

## 13. Definition of done

- Groups publishes a stable, API-key-guarded access-pass catalogue.
- A Central admin can bundle a Groups pass and buy the bundle.
- Central provisions one `PlatformPackage` per bundled platform with
  `planType = ACCESS`, `externalPlanId`, `expiresAt` and `limits`.
- SSO returns `DIRECT_PACKAGE` with the Groups pass id, expiry and limits.
- Groups creates exactly one `source = CENTRAL` `PassGrant` from that
  entitlement, including for a brand-new business on its first request.
- The existing guard and UI enforce the grant's quotas, feature flags and
  disabled navigation.
- Renewal extends the same grant; expiry denies at read time; an explicit
  cancellation revokes only the Central grant.
- Local purchases, codes and admin grants are never touched by Central sync.
- Retries (login, revalidation, webhook, payment confirm) never double-grant.
- A user can buy in Central, return to Groups, refresh access and see
  “Included in your Central Hub access pass” with the correct expiry.
- Tests cover the catalogue, provisioning, renewal, expiry, cancellation,
  unknown products, membership coexistence and the first-request path.

---

## Appendix A — Contracts

### A.1 Groups → Central catalogue

`GET /api/v1/system/access-pass-plans`
Header: `x-mcom-solution-api-key: <MCOM_API_KEY>`

Response: array of `ExternalPassPlanView` (§6.1). `id` is the immutable
`externalId`; `durationDays` and `configuration` are mandatory.

### A.2 Central → Groups entitlement (direct pass)

```json
{
  "access": {
    "hasAccess": true,
    "accessType": "DIRECT_PACKAGE",
    "upgradeUrl": "https://central…/dashboard/memberships"
  },
  "plan": {
    "planId": "starter-30-day",
    "planName": "Groups Starter 30-Day Pass",
    "source": "direct",
    "status": "active",
    "billingCycle": "One-time",
    "expiresAt": "2027-01-15T12:00:00.000Z",
    "quotas": { "maxGroups": 5, "maxCircles": 3, "canCreateGroups": true },
    "limits": { "maxGroups": 5, "maxCircles": 3, "canCreateGroups": true },
    "features": []
  },
  "membershipContext": {
    "membershipPlanName": null,
    "membershipLevel": "Bronze",
    "membershipStatus": "active",
    "isIncludedInMembership": false
  }
}
```

### A.3 Groups local grant

| Field | Value |
| --- | --- |
| `source` | `CENTRAL` |
| `status` | `ACTIVE` (until `expiresAt`) |
| `transactionId` | `CENTRAL-DIRECT:<externalId>` |
| `planId` | local `PassPlan.id` |
| `startsAt` | first sync time |
| `expiresAt` | exact `entitlement.plan.expiresAt` |
| `configuration` | local `PassPlan.configuration` merged with Central `limits` |
| `features` | Central features, else local `PassPlan.features` |
| `paymentId` | `null` (paid in Central) |
| `paymentProvider` | `central` |

---

## Appendix B — Environment

Groups `.env.example` additions:

```bash
# Central Hub platform aliases used to find this app's PlatformPackage in the
# introspection `packages` array. Comma-separated, case-insensitive.
MCOM_PLATFORM_ALIASES="group,mcom-group,247GBS Groups,Groups"

# Public Central Hub access-pass store, linked from Groups' upgrade screen.
MCOM_ACCESS_PASS_STORE_URL="http://localhost:3000/access-passes"
```

Central Console (or local seed) registration:

```json
{
  "clientId": "mcom-group",
  "name": "247GBS Groups",
  "platformSlug": "group",
  "accessPassPlansEndpoint": "http://localhost:4089/api/v1/system/access-pass-plans",
  "apiKey": "<same as Groups MCOM_API_KEY>",
  "webhookUrl": "http://localhost:4089/api/webhooks/membership-updated"
}
```
