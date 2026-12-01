# Access Passes in 247GBS Groups — Implementation Plan

> **Status (2026-12-01): implemented end-to-end.** The catalogue, code
> inventory, grant ledger, entitlement resolver, purchase/code/admin/Central
> fulfilment, expiry sweep, email outbox, admin console and business UI are in
> place. One refinement from the original plan: an open-ended Central
> membership still exposes the three start choices, but "start after my plan
> ends" is disabled because there is no end date to schedule against.


Adapted from the MCOM Rewards access-pass brief to the **actual architecture of this
repo** (`apps/api` NestJS + Prisma/Postgres, `apps/web` React/Vite).

The goal: add a **prepaid, fixed-duration, single-product entitlement** that grants a
bundle of quotas, feature flags and navigation, obtained by **purchase**, **code
redemption**, **admin/Central grant**, or a **Central membership bundle** — while
coexisting with the existing tiered `Plan` subscription and keeping the subscription as
the first-priority source.

---

## 0. Assumptions to confirm before coding

These are the defaults this plan assumes. Each is a one-line decision; change any of
them and re-scope the affected phase.

| # | Decision | Default assumption |
| --- | --- | --- |
| A1 | Account scope | **Business** (`Business.id`), same as plans/quotas today. Not user- or team-scoped. |
| A2 | Relationship to existing plans | `Plan` stays the subscription catalogue (Bronze→Platinum × Standard/Pro/Pro+). Access passes are a **separate catalogue** and a **fallback** entitlement. |
| A3 | Precedence | Active local plan / Central membership → access pass → trial. A pass never overwrites a live plan. |
| A4 | Billing | Reuse MCOM Pay (`Payment`, `PaymentSettlementService`, Stripe/PayPal/Wallet). No new payment provider. |
| A5 | Currency | GBP, stored in minor units; reuse `common/money.ts`. |
| A6 | Unlimited quota | `-1` in pass config means unlimited. Accept `>=999` as "effectively unlimited" for compatibility with `SystemPlansService`. |
| A7 | Stacking | Same pass plan stacks: new window starts at `max(now, latest expiry for that plan)` + `durationDays`. Different pass plans coexist; latest expiry is effective. |
| A8 | Scope of v1 UI | Admin catalogue/code/grant screens + a dedicated business **Access passes** page in the dashboard (not embedded in the plan page). |
| A9 | Central naming | Local pass grants are namespaced; Central-provisioned grants carry `transactionId = CENTRAL-...` and are the only ones a Central cancellation may revoke. |

---

## 1. What already exists and should be reused

| Concern | Existing code | Reuse / extend |
| --- | --- | --- |
| Payment intent + idempotency | `apps/api/src/payments/payments.service.ts`, `payment-settlement.service.ts` | Add `PaymentPurpose.ACCESS_PASS` and an `applyAccessPass` fulfilment branch. Keep the `PENDING → PAID` claim; it already makes confirm/webhook races safe. |
| Free purchases bypass provider | `PaymentsService.createPlanPayment` (`priceMinor <= 0` branch) | Copy the same branch for free passes. |
| MCOM Pay client | `payments/mcom-pay.client.ts` | Unchanged. |
| Central membership webhook | `membership-sync/membership-sync.service.ts`, `mcom/webhook-signature.ts` | Extend to create/revoke pass grants when the package maps to a pass. |
| Entitlement cache/decision | `auth/entitlement-access.ts`, `business/central-access.service.ts` | Leave Central decision logic alone; pass resolution reads its outcome. |
| Effective access today | `business/business-context.service.ts` (`findOrCreatePlan`) + `business/business-access.guard.ts` | Add pass resolution as a fallback branch and a projection onto `BusinessPlan`. |
| Quota rules | `business/business.rules.ts` (`accessQuotas`, `canCreateGroups`), duplicated `groupQuota`/`circleQuota` in 3 services | Centralise in one resolver and make pass quotas authoritative when a pass is effective. |
| Plan catalogue CRUD | `admin/catalog/catalog.service.ts`, `admin/catalog/catalog.controller.ts` | Mirror the pattern for pass plans/codes/grants. |
| Admin audit | `admin/admin-audit.service.ts`, `AuditLog` | Record every grant/revoke/code action. |
| Email | `mail/mail.service.ts`, `mail/mail.templates.ts` (Resend, best-effort) | Add a durable outbox in front of it; do not send inline. |
| System/MCOM connector | `system/system-plans.*` (`/api/v1/system/plans`) | Optional: expose pass plans to Central if Central needs to sell them. |
| Admin/business web API clients | `apps/web/src/admin/adminApi.ts`, `apps/web/src/business/businessApi.ts` | Add typed methods alongside existing ones. |
| Business nav | `apps/web/src/app/BusinessLayout.tsx`, `apps/web/src/app/Sidebar.tsx` | Add stable `id` to nav items and filter by `disabledNavIds`. |
| Pass UI | `apps/web/src/features/access-passes/BusinessAccessPassesPage.tsx`, `features/plan/AccessPassesSection.tsx`, `features/payments/PaymentDialog.tsx` | Dedicated dashboard page with pass checkout, code redemption and "My pass". |
| Admin plan UI | `apps/web/src/features/admin/AdminPlansPage.tsx`, `router.tsx` | New `/admin/access-passes` route. |

### Structural difference to respect

The reference platform stores one **grant row per acquisition** and has no single
"current plan" row. This repo has `BusinessPlan` with **`businessId @unique`** — one
effective row per business, with a `localAccess` snapshot, `accessSource` and
`accessPreference` already designed for source switching.

**Do not replace `BusinessPlan`.** Add a separate grant ledger and project the effective
pass onto the existing row. That keeps the guard, quota readers and UI working while the
ledger remains the audit source of truth.

---

## 2. Target data model

### 2.1 New Prisma models

Add to `apps/api/prisma/schema.prisma`:

```prisma
enum PassCodeStatus {
  ACTIVE
  EXHAUSTED
  REVOKED
  EXPIRED
}

enum PassGrantSource {
  PURCHASE
  CODE
  ADMIN
  CENTRAL
}

enum PassGrantStatus {
  ACTIVE
  EXPIRED
  REVOKED
}

/// The access-pass catalogue product. Deliberately separate from `Plan`:
/// one price, one duration, one capability bundle, no tiers/variants.
model PassPlan {
  id                    String   @id @default(uuid()) @db.Uuid
  name                  String
  slug                  String   @unique
  description           String   @default("")
  priceMinor            Int      @default(0) @map("price_minor")
  currency              String   @default("GBP")
  durationDays          Int      @map("duration_days")
  features              String[] @default([])
  /// { quotas, featureFlags, disabledNavIds }
  configuration         Json
  isActive              Boolean  @default(true) @map("is_active")
  purchaseEnabled       Boolean  @default(true) @map("purchase_enabled")
  codeRedemptionEnabled Boolean  @default(true) @map("code_redemption_enabled")
  /// Hidden snapshot plans created from an unknown Central bundle.
  hidden                Boolean  @default(false)
  createdByAdminId      String?  @map("created_by_admin_id")
  createdAt             DateTime @default(now()) @map("created_at")
  updatedAt             DateTime @updatedAt @map("updated_at")

  codes  PassCode[]
  grants PassGrant[]

  @@index([isActive, hidden])
  @@map("pass_plans")
}

/// Redemption inventory. A code unlocks one PassPlan.
model PassCode {
  id                     String         @id @default(uuid()) @db.Uuid
  code                   String         @unique
  planId                 String         @map("plan_id") @db.Uuid
  assignedEmail          String?        @map("assigned_email")
  assignedBusinessId     String?        @map("assigned_business_id")
  restrictToAssignedUser Boolean        @default(false) @map("restrict_to_assigned_user")
  status                 PassCodeStatus @default(ACTIVE)
  maxUses                Int            @default(1) @map("max_uses")
  timesUsed              Int            @default(0) @map("times_used")
  expiresAt              DateTime?      @map("expires_at")
  note                   String?
  createdByAdminId       String?        @map("created_by_admin_id")
  lastUsedAt             DateTime?      @map("last_used_at")
  emailSentAt            DateTime?      @map("email_sent_at")
  createdAt              DateTime       @default(now()) @map("created_at")
  updatedAt              DateTime       @updatedAt @map("updated_at")

  plan   PassPlan  @relation(fields: [planId], references: [id])
  grants PassGrant[]

  @@index([planId, status])
  @@index([assignedBusinessId])
  @@index([assignedEmail])
  @@map("pass_codes")
}

/// Append-only entitlement ledger. A pass is effective while ACTIVE and
/// expiresAt > now; the effective pass is the one with the latest expiresAt.
model PassGrant {
  id               String          @id @default(uuid()) @db.Uuid
  businessId       String          @map("business_id")
  planId           String          @map("plan_id") @db.Uuid
  codeId           String?         @map("code_id") @db.Uuid
  source           PassGrantSource
  status           PassGrantStatus @default(ACTIVE)
  startsAt         DateTime        @map("starts_at")
  expiresAt        DateTime        @map("expires_at")

  // Snapshot: later catalogue edits must not change a held pass.
  planName         String          @map("plan_name")
  durationDays     Int             @map("duration_days")
  features         String[]        @default([])
  configuration    Json
  priceMinor       Int             @default(0) @map("price_minor")
  currency         String          @default("GBP")

  // Payment / upstream origin.
  paymentId        String?         @unique @map("payment_id") @db.Uuid
  transactionId    String?         @map("transaction_id")
  paymentProvider  String?         @map("payment_provider")

  // Audit.
  grantedByAdminId String?         @map("granted_by_admin_id")
  revokedAt        DateTime?       @map("revoked_at")
  revokedReason    String?         @map("revoked_reason")
  revokedByAdminId String?         @map("revoked_by_admin_id")
  createdAt        DateTime        @default(now()) @map("created_at")
  updatedAt        DateTime        @updatedAt @map("updated_at")

  business Business  @relation(fields: [businessId], references: [id], onDelete: Cascade)
  plan     PassPlan  @relation(fields: [planId], references: [id])
  code     PassCode? @relation(fields: [codeId], references: [id])
  payment  Payment?  @relation(fields: [paymentId], references: [id])

  @@index([businessId, status, expiresAt])
  @@index([planId, status])
  @@index([transactionId])
  @@map("pass_grants")
}

/// Durable outbox for code delivery and revocation notices.
model PassEmail {
  id            String    @id @default(uuid()) @db.Uuid
  kind          String    // "code" | "revocation" | "grant"
  toEmail       String    @map("to_email")
  subject       String
  payload       Json
  status        String    @default("pending") // pending|processing|sent|failed
  attempts      Int       @default(0)
  maxAttempts   Int       @default(5) @map("max_attempts")
  nextAttemptAt DateTime  @default(now()) @map("next_attempt_at")
  lastError     String?   @map("last_error")
  sentAt        DateTime? @map("sent_at")
  createdAt     DateTime  @default(now()) @map("created_at")
  updatedAt     DateTime  @updatedAt @map("updated_at")

  @@index([status, nextAttemptAt])
  @@map("pass_emails")
}
```

### 2.2 Changes to existing models

**`PaymentPurpose`** — add the new value:

```prisma
enum PaymentPurpose {
  PLAN_ACCESS
  GROUP_CONTRIBUTION
  ACCESS_PASS
}
```

Postgres cannot add an enum value inside a transaction on older servers; generate the
migration with `prisma migrate dev --create-only` and verify it is an
`ALTER TYPE ... ADD VALUE` outside a transaction block.

**`Payment`** — no new columns needed. `planId` is already an unlinked `String?`, so store
the `PassPlan.id` there. Put the pass snapshot in `planSnapshot` (same shape the
settlement service already reads) and checkout metadata in `metadata`.

**`BusinessPlan`** — add a projection pointer and snapshot:

```prisma
model BusinessPlan {
  // ...existing fields...
  /// Set while an access pass (not a plan) is the effective entitlement.
  activePassGrantId String? @map("active_pass_grant_id")
  /// Snapshot of the effective pass for switching/reporting.
  passAccess        Json?   @map("pass_access")
}
```

**`Business`** — add the reverse relation:

```prisma
model Business {
  // ...existing relations...
  passGrants PassGrant[]
}
```

**`Payment`** — add the reverse relation required by `PassGrant.paymentId`:

```prisma
model Payment {
  // ...existing relations...
  accessPassGrant PassGrant?
}
```

### 2.3 Configuration contract

`PassPlan.configuration` and `PassGrant.configuration` store the same enforced shape:

```jsonc
{
  "quotas": {
    "maxGroups": 5,          // -1 = unlimited
    "maxCircles": 3,
    "maxTeamMembers": 10,    // reserved for future enforcement
    "monthlyPoints": 3000    // reserved for future enforcement
  },
  "featureFlags": {
    "canCreateGroups": true,
    "hasAdvancedAnalytics": true
  },
  "disabledNavIds": ["nav.marketplace"]
}
```

Mapping to what this app enforces today:

| Pass config | Existing enforcement point |
| --- | --- |
| `quotas.maxGroups` | `groupQuota()` in `business/groups/business-groups.service.ts`, `business/platform/business-platform.service.ts` |
| `quotas.maxCircles` | `circleQuota()` in `business/circles/business-circles.service.ts`, `business/platform/business-platform.service.ts` |
| `featureFlags.canCreateGroups` | `canCreateGroups()` in `business/business.rules.ts` (used by group create + dashboard) |
| `featureFlags.*` | New `GET /access-passes/me` payload; feature checks added per feature as they are built |
| `disabledNavIds` | `BusinessLayout` filters `BUSINESS_NAV` / `BUSINESS_BOTTOM_NAV` by stable nav id |

`maxTeamMembers` / `monthlyPoints` are stored and displayed now but only enforced when
the corresponding feature exists. Do not invent enforcement points.

---

## 3. Effective entitlement resolver

This is the single source of truth. Every access/quota/feature/nav check must go through
it rather than re-deriving from `BusinessPlan` columns.

### 3.1 New service

`apps/api/src/access-passes/access-entitlement.service.ts`

```ts
export interface EffectiveEntitlement {
  kind: "plan" | "pass" | "none";
  source: "local" | "membership" | "trial" | "access_pass";
  planName: string | null;
  variant: PlanVariant;
  expiresAt: Date | null;
  quotas: { maxGroups: number; maxCircles: number; [key: string]: number };
  featureFlags: Record<string, boolean>;
  disabledNavIds: string[];
  passGrantId?: string;
  passPlanId?: string;
  planId?: string | null;
  daysRemaining: number;
}
```

### 3.2 Resolution order

```
1. BusinessPlan row
   ├─ has an active local snapshot (isLocalSnapshotActive)           → kind=plan, source=local
   ├─ accessSource ∈ {membership, trial} and isPlanActive + Central
   │  decision allowed                                              → kind=plan, source=membership|trial
   └─ otherwise continue
2. PassGrant
   findFirst({ businessId, status: ACTIVE, expiresAt: { gt: now } },
             orderBy: { expiresAt: desc })
   ├─ found                                                         → kind=pass, source=access_pass
   └─ none                                                          → kind=none
3. If kind=none but trial is still valid                            → kind=plan, source=trial
```

Rule: a **paid/local plan or Central membership beats a pass**; a pass beats a trial
when both are live. This matches the reference ("subscription takes precedence, pass is
fallback") while avoiding a paid pass being masked by an old trial.

### 3.3 Projection onto `BusinessPlan`

`BusinessContextService.findOrCreatePlan` gains a pass branch **after** the existing
local/central branches. When the resolver returns `kind="pass"`:

```ts
data = {
  status: "Active",
  paid: true,
  planId: null,                       // critical: see §3.4
  planName: grant.planName,
  variant: "Standard",
  accessDays: daysBetween(now, grant.expiresAt),
  accessFeeMinor: grant.priceMinor,
  accessExpiresAt: grant.expiresAt,
  accessSource: "access_pass",
  externalPlanId: grant.planId,       // pass plan id, for display/lookup
  membershipName: null,
  accessReason: null,
  upgradeUrl: null,
  programmeTasks: Prisma.JsonNull,
  centralQuotas: {
    quotas: grant.configuration.quotas,
    limits: grant.configuration.quotas,
    featureFlags: grant.configuration.featureFlags,
    disabledNavIds: grant.configuration.disabledNavIds,
  },
  activePassGrantId: grant.id,
  passAccess: snapshotOf(grant),
  // localAccess stays untouched so a local plan resumes when the pass ends
};
```

When a plan (local or Central) is effective, clear `activePassGrantId`/`passAccess` and
let the existing logic write the plan columns. Do **not** delete grants — they remain in
the ledger and become the fallback again if the plan ends later.

### 3.4 Why `planId` must be `null` on a pass projection

The existing quota readers prefer the catalogue row whenever `BusinessPlan.planId` is
set:

```ts
// business-groups.service.ts / business-circles.service.ts / business-platform.service.ts
const plan = ctx.plan.planId ? await prisma.plan.findUnique(...) : await prisma.plan.findFirst({
  where: { name: ctx.plan.planName, variant: ctx.plan.variant, status: "Active" },
});
if (plan) return Math.max(0, plan.groupQuota);
```

If a pass projection kept a `planId`, the plan's quota would win. Two required changes:

1. Set `planId = null` on the projection (store the pass-plan id in `externalPlanId`).
2. **Refactor the three duplicated quota methods into the resolver** so
   `kind === "pass"` returns the pass quota before any catalogue lookup. This also
   removes an existing triplication bug risk.

Proposed API on the resolver:

```ts
quotaFor(entitlement, "groups" | "circles"): number
isUnlimited(n: number): boolean           // -1 or >= 999
canUseFeature(entitlement, flag): boolean
isNavEnabled(entitlement, navId): boolean
```

---

## 4. Lifecycle rules

```
             purchase / code / admin grant / Central bundle
                              │
                              ▼
                           ACTIVE ──────────────► EXPIRED  (expiresAt <= now; hourly sweep)
                              │
                              └───────────────────► REVOKED  (admin/Central cancellation)
```

- **Grant windows.** `startsAt = max(now, latest active expiry for the same business +
  same pass plan)`, `expiresAt = startsAt + durationDays`.
- **Effective pass** = `ACTIVE` grant with the greatest `expiresAt` for the business.
  Grants with a future `startsAt` extend coverage without breaking current access.
- **Stacking** applies only to the same pass plan. Different pass plans coexist.
- **Read-time expiry is authoritative.** Guards/resolvers test `expiresAt > now`; the
  sweep only cleans up rows and sends notices.
- **Plan deactivation** (`PassPlan.isActive = false`) stops new purchases/redemptions;
  existing grants keep working until expiry.
- **Editing a pass plan** affects future grants only by default. An explicit
  `propagateToActiveGrants` flag may rewrite `configuration`/`expiresAt` on active
  grants; this must be a separate audited admin action, not a side effect of PATCH.
- **Revocation** sets `status = REVOKED`, `revokedAt`, `revokedReason`,
  `revokedByAdminId`; immediately re-resolve (or let the next request re-resolve) and
  enqueue a revocation email.
- **Trial interaction.** A live pass outranks a trial; see §3.2.

---

## 5. Acquisition flows

### A. Direct purchase (MCOM Pay)

1. `POST /access-passes/purchase/initiate` validates the pass plan, resolves the business,
   checks `purchaseEnabled` and `isActive`.
2. **Free pass (`priceMinor === 0`)**: grant immediately in one transaction, no provider
   call, no charge. Record `source = PURCHASE`, `transactionId = FREE-<uuid>`, and an
   audit entry. Return `{ granted: true, grant }`.
3. **Paid pass**: create a `Payment` with:
   - `purpose = ACCESS_PASS`
   - `amountMinor = plan.priceMinor`
   - `planId = passPlan.id`
   - `planSnapshot = { kind: "access_pass", passPlanId, name, durationDays, configuration, priceMinor, currency }`
   - `dedupeKey = pass:<businessId>:<passPlanId>:<checkoutRef>`
   - `idempotencyKey = mcom-access-pass-<paymentId>`
4. Call `McomPayClient` exactly like `createPlanPayment`.
5. Settle through `PaymentSettlementService.settlePaid`; add
   `if (purpose === "ACCESS_PASS") await this.applyAccessPass(tx, payment)`.
6. `applyAccessPass` reads the snapshot, finds the business, and calls
   `grantPassTx(tx, { source: PURCHASE, paymentId, transactionId: payment.reference, ... })`.
   The `paymentId @unique` on `PassGrant` is the idempotency guard: re-settling the same
   payment cannot create a second grant.
7. On `PAID` re-confirm, return the existing grant instead of stacking.

**Checkout reference.** Do not use a per-day dedupe key for passes (it would block a
legitimate second purchase the same day). Generate a `checkoutRef` server-side on
initiate and return it; the client sends it back on retry/confirm. The unique
`dedupeKey` then makes retries safe while distinct checkouts stack.

**Wallet** requires `payer.mcomUserId`, same as plans.

### B. Code redemption

`POST /access-passes/redeem` → `redeemCode(businessId, user, code)`:

```ts
return prisma.$transaction(async (tx) => {
  // Row lock first: two concurrent redemptions of the same code serialize here.
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM pass_codes WHERE code = ${normalized} FOR UPDATE
  `;
  if (rows.length === 0) throw new NotFoundException("CODE_NOT_FOUND");

  const passCode = await tx.passCode.findUniqueOrThrow({
    where: { code: normalized },
    include: { plan: true },
  });

  // Explicit checks, in this order, each with a stable error code:
  // CODE_REVOKED | CODE_EXPIRED | CODE_EXHAUSTED | PLAN_INACTIVE |
  // PLAN_NOT_REDEEMABLE | CODE_RESTRICTED
  // Restriction compares assignedBusinessId and/or assignedEmail (case-insensitive).

  const grant = await grantPassTx(tx, { ... });

  await tx.passCode.update({
    where: { id: passCode.id },
    data: {
      timesUsed: { increment: 1 },
      lastUsedAt: new Date(),
      ...(passCode.timesUsed + 1 >= passCode.maxUses
        ? { status: "EXHAUSTED" }
        : {}),
    },
  });

  await tx.auditLog.create({ ... action: "pass-code-redeemed" ... });
  return grant;
});
```

Notes:
- Prisma has no `FOR UPDATE` in the query builder; the raw select inside
  `$transaction` is required. Keep it as the first statement in the transaction.
- Normalise the code (`trim().toUpperCase()`) but store/display the canonical
  `MCOM-XXXX-XXXX` format.
- The grant creation and the `timesUsed` increment must be in the same transaction, so a
  crash can never consume a use without granting.
- Return clear, localizable error codes; the UI maps them to messages.

### C. Admin / Central grant

- `POST /access-passes/admin/grants` with `{ businessId, passPlanId, durationDays?, reason }`
  → `source = ADMIN`, `grantedByAdminId = actor.id`, `transactionId = null`.
- **Central-provisioned pass**: `source = CENTRAL`, `transactionId = CENTRAL-<externalId>`
  (or `CENTRAL-<eventId>` when no package id). Central grants are idempotent on
  `(transactionId, planId, businessId)` and only Central grants may be revoked by a
  Central cancellation.
- **Unknown Central pass plan**: create a hidden snapshot `PassPlan` with
  `hidden = true, isActive = false`, `name` from the payload, `durationDays`/configuration
  from the payload, so paid access is honoured. Never deny a paid upstream entitlement
  because the local catalogue lacks the product.

### D. Bundled with a Central membership

Extend `MembershipSyncService.applyMembership`:

1. Signature + event dedupe already handled (`verifyMcomWebhookSignature`,
   `McomMembershipEvent`) — keep it.
2. After resolving the business, decide whether the package is a **plan** or an **access
   pass**. Add a discriminator to the DTO (e.g. `package.productType` /
   `package.accessPass`), defaulting to plan for backward compatibility.
3. **Pass path, active**:
   - Resolve `PassPlan` by `externalPlanId` → slug → name.
   - Missing → create the hidden snapshot plan (§C).
   - Upsert a `PassGrant` keyed by `(businessId, planId, transactionId)`:
     `source = CENTRAL`, `startsAt = now`, `expiresAt = membership.expiresAt`,
     snapshot from the local pass plan (or payload).
   - Do not write `BusinessPlan` directly; the next `BusinessContext.resolve()` /
     explicit re-resolve projects the pass. Set `user.entitlementCheckedAt = null` as the
     sync already does.
4. **Pass path, expired/cancelled**:
   - Revoke only `PassGrant` rows with `source = CENTRAL` and a matching
     `transactionId`/`planId`. Never touch purchase/code/admin grants.
   - Also clear `BusinessPlan.activePassGrantId` if it points at the revoked grant.
5. Keep the existing plan path unchanged for membership packages.

---

## 6. Backend file layout

```
apps/api/src/access-passes/
  access-passes.module.ts
  access-entitlement.service.ts        # resolver: plan → pass → trial
  access-passes.service.ts             # purchase, redeem, admin grant/revoke
  access-passes.controller.ts          # business/user routes
  admin/
    access-pass-plans.controller.ts    # /access-passes/admin/plans
    access-pass-plans.service.ts
    access-pass-codes.controller.ts    # /access-passes/admin/codes
    access-pass-codes.service.ts
    access-pass-grants.controller.ts   # /access-passes/admin/grants
    access-pass-grants.service.ts
  dto/
    access-pass.dto.ts                 # config validation, purchase, redeem
    admin-access-pass.dto.ts
  pass-config.ts                       # parse/validate/normalise configuration
  pass-grant.service.ts                # grantPassTx + revokePassTx + stacking
  pass-code.generator.ts               # MCOM-XXXX-XXXX (crypto, unambiguous alphabet)
  pass-email.service.ts                # enqueue + templates
  pass-email.worker.ts                 # @Interval outbox processor
  pass-expiry.service.ts               # @Cron hourly sweep
  access-pass.mappers.ts               # Prisma row → API view
```

Register `AccessPassesModule` in `apps/api/src/app.module.ts`. Import `AuthModule` for
guards and `PrismaModule` (global already). The admin controllers use `@AdminOnly()`;
business routes use `@BusinessOnly()` and `@UseGuards(JwtAuthGuard)` as the rest of the
code does.

### Transactional grant core

`pass-grant.service.ts`:

```ts
export async function grantPassTx(
  tx: Prisma.TransactionClient,
  input: {
    businessId: string;
    plan: PassPlan;
    source: PassGrantSource;
    codeId?: string | null;
    paymentId?: string | null;
    transactionId?: string | null;
    paymentProvider?: string | null;
    grantedByAdminId?: string | null;
    now?: Date;
  },
): Promise<PassGrant> {
  const now = input.now ?? new Date();

  // Idempotency for payment/webhook replays.
  if (input.paymentId) {
    const existing = await tx.passGrant.findUnique({ where: { paymentId: input.paymentId } });
    if (existing) return existing;
  }
  if (input.transactionId) {
    const existing = await tx.passGrant.findFirst({
      where: { businessId: input.businessId, transactionId: input.transactionId, planId: input.plan.id },
    });
    if (existing) return existing;
  }

  const latest = await tx.passGrant.findFirst({
    where: {
      businessId: input.businessId,
      planId: input.plan.id,
      status: "ACTIVE",
      expiresAt: { gt: now },
    },
    orderBy: { expiresAt: "desc" },
    select: { expiresAt: true },
  });

  const startsAt = latest && latest.expiresAt > now ? latest.expiresAt : now;
  const expiresAt = addDays(startsAt, input.plan.durationDays);

  return tx.passGrant.create({
    data: {
      businessId: input.businessId,
      planId: input.plan.id,
      codeId: input.codeId ?? null,
      source: input.source,
      startsAt,
      expiresAt,
      planName: input.plan.name,
      durationDays: input.plan.durationDays,
      features: input.plan.features,
      configuration: input.plan.configuration as Prisma.InputJsonValue,
      priceMinor: input.plan.priceMinor,
      currency: input.plan.currency,
      paymentId: input.paymentId ?? null,
      transactionId: input.transactionId ?? null,
      paymentProvider: input.paymentProvider ?? null,
      grantedByAdminId: input.grantedByAdminId ?? null,
    },
  });
}
```

Rules to keep in this one place: stacking math, idempotency, snapshotting, audit. Every
entry point calls it.

---

## 7. API surface

All routes sit under the global `/api` prefix.

### Business/user-facing

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/access-passes/plans` | Active, purchasable pass plans (hides `hidden` plans). |
| `GET` | `/access-passes/schema` | Quota/feature/nav schema for the admin builder. |
| `GET` | `/access-passes/me` | Effective pass + days remaining + config + `disabledNavIds`. |
| `GET` | `/access-passes/usage` | `{ maxGroups: {limit, used, remaining}, ... }`. |
| `POST` | `/access-passes/purchase/initiate` | `{ passPlanId, method }` → payment handle or immediate grant. |
| `POST` | `/access-passes/purchase/confirm` | `{ paymentId }` → idempotent grant. |
| `POST` | `/access-passes/redeem` | `{ code }` → grant or explicit error code. |

`purchase/initiate` returns the same shape as `createPlanPayment`
(`payment`, `clientSecret`, `approvalUrl`, `alreadyPaid`, `payee`, plus `grant` when free).

### Admin

| Method | Path | Purpose |
| --- | --- | --- |
| `GET/POST/PATCH/DELETE` | `/access-passes/admin/plans[/:id]` | CRUD; delete = `isActive: false`. |
| `GET/POST/PATCH/DELETE` | `/access-passes/admin/codes[/:id]` | CRUD/revoke; list filters by plan/status/email. |
| `POST` | `/access-passes/admin/codes/:id/resend` | Re-enqueue email. |
| `GET` | `/access-passes/admin/grants` | Search/filter grants. |
| `POST` | `/access-passes/admin/grants` | Manual grant with reason. |
| `POST` | `/access-passes/admin/grants/:id/revoke` | Revoke with a required reason. |
| `GET` | `/access-passes/admin/stats` | Codes issued, grants active, pass utilisation. |

### DTO validation (class-validator)

- `CreatePassPlanDto`: name/slug (slug regex), `priceMinor >= 0`, `durationDays` 1–3650,
  `configuration` validated by a custom `PassConfigurationPipe` (see §8), booleans.
- `GeneratePassCodesDto`: `planId`, `quantity` 1–500, `maxUses >= 1`, optional
  `assignedEmail` (IsEmail), `assignedBusinessId`, `restrictToAssignedUser`, `expiresAt`.
- `RedeemPassCodeDto`: `code` string, normalised in the service.
- `PurchasePassDto`: `passPlanId`, `method` enum, optional `checkoutRef`.
- `RevokePassGrantDto`: `reason` required, min length 3, max 500.
- `GrantPassDto`: `businessId`, `passPlanId`, optional `durationDays`, `reason`.

---

## 8. Config validation (`pass-config.ts`)

A single normaliser used by admin create/update, Central snapshots and grant snapshots:

```ts
export interface PassConfiguration {
  quotas: Record<string, number>;
  featureFlags: Record<string, boolean>;
  disabledNavIds: string[];
}

export function parsePassConfiguration(input: unknown): PassConfiguration {
  // - quotas: finite integers >= -1; -1 preserved; >=999 treated as unlimited at read time
  // - featureFlags: booleans only; ignore unknown truthy strings
  // - disabledNavIds: dedupe, keep only ids in KNOWN_NAV_IDS (warn and drop unknown)
}
```

`KNOWN_NAV_IDS` lives next to the nav definitions once `NavItem` gets an `id`
(§10.1): `nav.groups`, `nav.groups.explore`, `nav.circles`, `nav.directory`,
`nav.network`, `nav.campaigns`, `nav.rewards`, `nav.settings`, `nav.plan`, `nav.journey`.

Reject unknown top-level keys (the global `ValidationPipe` has
`forbidNonWhitelisted`; mirror that behaviour in the custom pipe).

---

## 9. Expiry and email workers

There is no scheduler in the repo today. Add `@nestjs/schedule` to
`apps/api/package.json` and import `ScheduleModule.forRoot()` in `AppModule`.

### Expiry sweep — `pass-expiry.service.ts`

```ts
@Cron(CronExpression.EVERY_HOUR)
async sweep() {
  const now = new Date();
  await this.prisma.$transaction([
    this.prisma.passGrant.updateMany({
      where: { status: "ACTIVE", expiresAt: { lte: now } },
      data: { status: "EXPIRED" },
    }),
    this.prisma.passCode.updateMany({
      where: { status: "ACTIVE", expiresAt: { lte: now } },
      data: { status: "EXPIRED" },
    }),
  ]);
  // Clear stale projections so the next resolve falls back to a plan/none.
  await this.prisma.businessPlan.updateMany({
    where: { accessSource: "access_pass", accessExpiresAt: { lte: now } },
    data: { activePassGrantId: null, passAccess: Prisma.JsonNull, status: "Expired", paid: false },
  });
}
```

Read-time checks remain authoritative; this is only cleanup.

### Email outbox — `pass-email.worker.ts`

```ts
@Interval(60_000)
async flush() {
  const due = await this.prisma.passEmail.findMany({
    where: { status: { in: ["pending", "failed"] }, nextAttemptAt: { lte: new Date() } },
    orderBy: { createdAt: "asc" },
    take: 25,
  });
  for (const row of due) {
    // claim: updateMany status pending→processing (same pattern as PaymentSettlementService)
    // render template from payload
    // MailService.send(...)
    // success → sent/sentAt; failure → attempts+1, backoff, failed at maxAttempts
  }
}
```

Templates in `mail/mail.templates.ts` or `access-passes/pass-email.service.ts`:
`codeDelivery`, `grantConfirmation`, `revocationNotice`. Email failures never fail the
grant/revoke API call — that is why the outbox is written in the same transaction.

---

## 10. Frontend work

### 10.1 Navigation ids

`apps/web/src/app/Sidebar.tsx`:

```ts
export interface NavItem {
  id: string;   // new: stable id, e.g. "nav.groups"
  to: string;
  label: string;
  icon?: ReactNode;
  end?: boolean;
}
```

Add ids to every item in `BUSINESS_NAV` and `BUSINESS_BOTTOM_NAV`
(`BusinessLayout.tsx`). Filter once in `BusinessLayout`:

```ts
const disabled = new Set(
  state.plan.accessSource === "access_pass" ? (state.plan.disabledNavIds ?? []) : []
);
const nav = entered
  ? BUSINESS_NAV.map((s) => ({ ...s, items: s.items.filter((i) => !disabled.has(i.id)) }))
            .filter((s) => s.items.length > 0)
  : PLAN_ONLY_NAV;
```

The pass payload already flows through `PlanAccessView`; add
`disabledNavIds?: string[]`, `featureFlags?: Record<string, boolean>` and a
`pass?: { id, name, expiresAt, daysRemaining }` block.

### 10.2 Business access-pass page

`apps/web/src/features/access-passes/BusinessAccessPassesPage.tsx` — a standalone
dashboard route at `/business/access-passes`, linked from the business navigation and
also available to a locked business that has no active plan. The plan page stays focused
on plans and no longer embeds the pass experience.

- **Pass store**: cards for `GET /access-passes/plans` with price, duration, feature
  bullets and a "Buy pass" button.
- **Redeem code**: a “Redeem code” button in the page header opens a modal with
  the input and mapped error codes (`CODE_EXHAUSTED`, `CODE_RESTRICTED`, …).
- **My pass** panel: name, status, expiry, days remaining, features, limits, disabled
  nav. Use `GET /access-passes/me`.
- Paid passes reuse `PaymentDialog`; add a `kind: "PASS"` target that calls
  `purchase/initiate` then the existing confirm/resume flow. Free passes call initiate and
  refresh immediately.
- After a successful grant, call `business.refresh()` (existing pattern) so the projected
  `BusinessPlan` and nav update.

### 10.3 Admin UI

New route `/admin/access-passes` in `apps/web/src/app/router.tsx` and a nav entry.
One page with tabs, mirroring `AdminPlansPage` conventions:

1. **Plans** — table + builder dialog: name, slug, description, price, duration,
   features[], quota grid, feature-flag toggles, nav checkboxes, `isActive`,
   `purchaseEnabled`, `codeRedemptionEnabled`, and an "also update active grants"
   checkbox that is disabled unless the admin confirms a separate propagation action.
2. **Codes** — generate (plan, quantity, max uses, binding, expiry, note), list/filter,
   copy, revoke, resend. Show `timesUsed/maxUses`, status, assigned to, last used.
3. **Grants** — list with business, pass, source, status, start/end, days remaining;
   filter by source/status/plan; revoke dialog requiring a reason; manual grant dialog.
4. **Stats** — codes issued/used, active grants per plan, expired/revoked counts.

Add methods to `apps/web/src/admin/adminApi.ts` next to the plan methods.

---

## 11. Enforcement integration checklist

- [ ] `BusinessContextService.resolve` runs the resolver once per request and stores the
      result on the context (`ctx.entitlement`).
- [ ] `BusinessAccessGuard` uses `ctx.entitlement.kind !== "none"` instead of
      `isPlanActive(ctx.plan)` only, while keeping the existing agreement/payment checks
      for local plans. A pass satisfies access without a local agreement.
- [ ] Replace the three `groupQuota`/`circleQuota` implementations with
      `entitlement.quotaFor("groups"|"circles")`.
- [ ] `canCreateGroups` consults `featureFlags.canCreateGroups` when a pass is effective,
      then falls back to the existing plan-variant rights.
- [ ] `GET /business/overview` and `GET /business/plan` include
      `accessSource`, pass name/expiry/days-remaining, quotas, feature flags and
      `disabledNavIds`.
- [ ] `BusinessLayout` nav filtering (§10.1).
- [ ] Any new feature flag is checked server-side (never trust the hidden nav alone).

---

## 12. Migration, seed and scripts

1. **Migration**: `add_access_passes`
   - create the three enums + three tables + indexes + FKs
   - `ALTER TYPE "PaymentPurpose" ADD VALUE 'ACCESS_PASS'`
   - `ALTER TABLE business_plans ADD COLUMN active_pass_grant_id text, ADD COLUMN pass_access jsonb`
   - verify with `pnpm --filter @247gbs/api db:migrate` on a scratch DB.
2. **Seed** `apps/api/prisma/seed-pass-plans.ts` — three example products:
   - `7-Day Gift Pass` (£0, 7 days, 3 groups / 2 circles)
   - `30-Day Starter Pass` (£1900, 30 days, 5 groups / 3 circles)
   - `90-Day Growth Pass` (£4900, 90 days, 15 groups / 10 circles, advanced analytics)
   Idempotent upsert on `slug`. Add `"db:seed:passes": "tsx prisma/seed-pass-plans.ts"` to
   `apps/api/package.json` and a root passthrough if desired.
3. **Indexes** to watch: `pass_grants(business_id, status, expires_at)` is the hot path
   for the resolver; `pass_codes(code)` is unique already.

---

## 13. Testing plan

The repo has no unit-test runner; it uses smoke scripts (`test-admin-api.mjs`,
`test-mcom-mesh.mjs`) and `tsx` scripts. Match that.

### Pure/unit (add `apps/api/scripts/access-passes-unit.ts`, run with `tsx`)

- `parsePassConfiguration`: `-1` unlimited, negative rejection, unknown nav dropped,
  boolean coercion.
- Stacking math: buy at `t`, buy again before expiry → start = old expiry, expires =
  old expiry + duration. Buy after expiry → start = now.
- Resolver precedence matrix: local active, membership active, pass only, pass + trial,
  expired pass + local expired → none.
- `daysRemaining` boundary at exactly `expiresAt` (0, not negative).

### Integration/smoke (`apps/api/scripts/access-passes-smoke.ts`)

Against a disposable DB / local API:

1. Admin creates a pass plan; catalogue appears at `/access-passes/plans`.
2. Generate a code; redeem twice concurrently (`Promise.all`) → exactly one succeeds;
   `timesUsed === 1`, `status === EXHAUSTED`.
3. Re-restrict a code to another email → `CODE_RESTRICTED`.
4. Free pass purchase → no `Payment` row, grant exists, `/me` shows it.
5. Paid pass with a mocked `McomPayClient` returning `paid` → one grant; call settle twice
   → still one grant (idempotent by `paymentId`).
6. Buy same pass twice → second grant starts at first expiry.
7. Buy different pass → both exist; `/me` returns the later expiry.
8. Deactivate plan → existing grant still passes `/me`; new purchase fails.
9. Expire a grant directly → `/me` falls back to local plan if active, else
   ACCESS_EXPIRED, without waiting for the sweep.
10. Central webhook active → grant created with `transactionId = CENTRAL-...`; cancel →
    only that grant revoked, local grants untouched.
11. Revoke with reason → email outbox row created, audit entry written.
12. Unknown Central plan → hidden snapshot `PassPlan` created and grant honoured.

Use a fixed `now` injection where possible (`grantPassTx` already accepts `now`).

---

## 14. Phased delivery

| Phase | Deliverable | Acceptance |
| --- | --- | --- |
| **0. Decisions** | Confirm §0 assumptions; sign off schema/config. | No unresolved product questions. |
| **1. Catalogue** (2–3 d) | Prisma migration, `PassPlan` CRUD, config validation, seed, admin Plans tab. | Admin can create/limit/deactivate a pass; `/access-passes/plans` returns only active+purchasable. |
| **2. Ledger + resolver** (3–4 d) | `grantPassTx`, `AccessEntitlementService`, `BusinessPlan` projection, guard + quota refactor. | A manually inserted grant opens the dashboard, enforces quotas/nav, and falls back to a live plan. |
| **3. Codes + email** (3–4 d) | Code generator/CRUD/resend, row-locked redeem, outbox + worker. | Concurrent redeem test passes; code email retries; exhausted/revoked/expired/restricted errors correct. |
| **4. Purchase** (3–4 d) | `PaymentPurpose.ACCESS_PASS`, initiate/confirm, free path, settlement branch, PaymentDialog target. | Free and paid purchases grant once under retries; second purchase stacks. |
| **5. Central sync** (2–3 d) | `membership.updated` pass branch, hidden snapshot plans, namespaced revoke. | Active bundle grants; cancellation revokes only Central grants; unknown plan honoured. |
| **6. Admin + business UI** (4–5 d) | Codes/Grants/Stats tabs, plan-page store/redeem/my-pass, nav filtering. | Full admin lifecycle and user self-service work without API calls. |
| **7. Ops + hardening** (2–3 d) | Hourly sweep, audit coverage, smoke suite, docs. | All §13 scenarios green; `pnpm typecheck`, `pnpm lint`, `pnpm build` pass. |

Total: roughly **3–4 weeks** for one full-stack engineer, less if phases 1/2 are split.

---

## 15. Edge cases mapped to implementation

| # | Case | Where handled |
| --- | --- | --- |
| 1 | Two users redeem one code simultaneously | `FOR UPDATE` + single transaction in `redeemCode`. |
| 2 | Same payment/webhook twice | `PaymentSettlementService` claim + `PassGrant.paymentId @unique` + `grantPassTx` early return. |
| 3 | Same pass bought while active | `grantPassTx` starts at latest expiry. |
| 4 | Different pass while another is active | Separate grants; resolver picks latest `expiresAt`. |
| 5 | Plan deactivated with holders | `isActive` gates new purchase/redeem only; grants untouched. |
| 6 | Code bound to email with no account yet | Code stores `assignedEmail`; redemption resolves business at redeem time. |
| 7 | Central membership cancelled | Revoke only `source = CENTRAL` + matching `transactionId`. |
| 8 | Central references unknown plan | Hidden snapshot `PassPlan`. |
| 9 | Pass expires between sweeps | Read-time `expiresAt > now` in resolver and guard. |
| 10 | Free pass purchase | `priceMinor === 0` branch bypasses provider; no zero-value charge. |
| 11 | Revoked pass | Status `REVOKED`; resolver excludes it; outbox email + audit. |
| 12 | Existing local plan + pass | Plan wins; pass is fallback after plan expiry. |
| 13 | Pass + Central membership | Membership wins; pass resumes when membership ends. |
| 14 | Admin edits catalogue after sale | Snapshot on grant keeps old behaviour. |
| 15 | Duplicate code submitted with whitespace/case | Normalise before validation/lookup. |

---

## 16. Risks and open questions

1. **Projection drift.** `BusinessPlan` is a cache of the effective entitlement. Mitigate
   by resolving on every `BusinessContext.resolve` and adding a repair path in the sweep.
2. **Duplicate quota logic.** The three `groupQuota`/`circleQuota` copies must be replaced,
   not extended, or pass quotas will diverge by endpoint. This is a prerequisite for
   Phase 2 sign-off.
3. **`planId = null` projection.** Any code that assumes `ctx.plan.planId` is set must be
   audited (`grep planId` under `business/`). The resolver makes this explicit.
4. **Checkout idempotency vs stacking.** Per-day dedupe (the current plan pattern) would
   prevent legitimate same-day purchases. Confirm the client can round-trip a
   `checkoutRef`.
5. **Central contract.** The exact `membership.updated` field that discriminates a plan
   package from a pass package must be confirmed with the Central team. Until then, the
   plan path stays the default and pass handling can be feature-flagged.
6. **`@nestjs/schedule` addition.** Confirm it is acceptable to add the dependency (it is
   the standard Nest scheduler and small). Alternative: a system-only sweep endpoint
   triggered by an external cron.
7. **Multi-currency.** v1 is GBP-only, matching `Payment.currency` default. If passes must
   sell in other currencies, the payment amount resolution and display need a currency
   pass-through.
8. **Do passes affect MRR/subscriber counts?** Default: no. `Plan.subscriberCount` and
   `AdminCatalogService.getPlanStats` remain plan-only; pass reporting comes from
   `pass_grants`.

---

## 17. Definition of done

- Admin can create a pass, issue a code, email it, see the grant, and revoke it with a
  reason — all audited.
- A business can buy a free or paid pass, redeem a code, and see name/expiry/days
  remaining/limits/features in the UI.
- Access = active plan (local or Central) **or** active pass, with plan precedence.
- Quotas and `disabledNavIds` from the effective pass are enforced at the write path and
  in the navigation.
- Expiry and revocation take effect on the next request; the hourly sweep only cleans up.
- Central can grant and cancel a pass without touching locally purchased access.
- Retries (payment confirm, webhook, code redeem) never double-grant or double-charge.
