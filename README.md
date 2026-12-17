# 247GBS Groups

Monorepo for the 247 GBS Groups product, managed with **pnpm workspaces** and **Turborepo**.

## Workspace layout

```
apps/
  api/   NestJS + Prisma API (PostgreSQL)
  web/   React + Vite front end
```

## Requirements

- Node.js >= 22.12
- pnpm 12+
- PostgreSQL running locally

## Setup

```bash
pnpm install
```

### Environment

Copy the example env file and point it at your local PostgreSQL instance:

```bash
cp .env.example .env
```

The file configures both apps:

```dotenv
DATABASE_URL="postgresql://postgres:password@localhost:5432/247gbs_groups?schema=public"

API_PORT=4089
CORS_ORIGIN="http://localhost:4088"

WEB_PORT=4088
# Optional: override the API target used by the Vite dev proxy.
# API_TARGET="http://localhost:4089"

AUTH_JWT_SECRET="replace-with-a-long-random-secret"
ADMIN_EMAIL="admin@centralhubsolution.com"
ADMIN_PASSWORD="change-this-admin-password"

MCOM_SOLUTIONS_URL="http://localhost:3010"
MCOM_CLIENT_ID="mcom-group"
MCOM_CLIENT_SECRET="..."
MCOM_HMAC_SECRET="..."
MCOM_WEBHOOK_SECRET="..."
MCOM_PAY_ENABLED="true"
MCOM_REDIRECT_URI="http://localhost:4088/auth/callback"
MCOM_SCOPES="profile email business membership packages"
MCOM_CENTRAL_AUDIENCE="mcom-central"
MCOM_CENTRAL_READ_SCOPE="central:read"

# Profile edits happen in Central Hub.
MCOM_PROFILE_EDIT_URL="http://localhost:3000/dashboard/profile"
VITE_MCOM_PROFILE_URL="http://localhost:3000/dashboard/profile"

WEB_PUBLIC_URL="http://localhost:4088"
VITE_STRIPE_PUBLISHABLE_KEY="pk_test_..."
VITE_MCOM_WALLET_TOPUP_URL="http://localhost:3000/dashboard/wallet"

# Transactional email — Resend
RESEND_API_KEY="re_..."
SMTP_FROM="Central Hub Solution <no-reply@centralhubsolution.com>"
```

### Contact onboarding email

When a business adds a contact whose email is not on the platform yet, the API
sends an HTML invitation (through Resend) asking the contact to create a
Central Hub account. The link lands on the Central Hub registration page with
their name and email pre-filled, and returns them to
`/consumer/invitations` once they sign in.

When they sign in, the API reconciles the contact record with the profile they
signed up with (name, category, location, phone), marks the contact as
confirmed, adds them to every circle built from their network list and claims
their pending invitations for the new account.

- `RESEND_API_KEY` — required to send mail. Without it the contact is still
  created and the API logs that the invitation was skipped.
- `SMTP_FROM` — the sender address. `RESEND_FROM` overrides it when a
  different Resend domain should be used.
- `API_PUBLIC_URL` — optional. The API is reached at `WEB_PUBLIC_URL/api` by
  default; set this when the API is served from another origin.

Run `pnpm --filter @247gbs/api run smoke:contacts` to assert the
reconciliation behaviour.

### MCOM Pay

Plan access and paid-group contributions are collected through **MCOM Pay**
(Stripe, PayPal or the MCOM Wallet) using the partner API on Central Hub.

- `MCOM_HMAC_SECRET` and `MCOM_WEBHOOK_SECRET` come from the app's entry in
  **MCOM Console**.
- Register the webhook URL in the Console:
  `http://localhost:4089/api/payments/webhook/mcom` (use a tunnel outside
  localhost).
- `VITE_STRIPE_PUBLISHABLE_KEY` must belong to the same Stripe account as
  Central Hub's secret key. Card payments cannot load without it.
- `MCOM_PAY_ENABLED=false` keeps the legacy free plan activation path for local
  development only.
- Plan prices, group contributions and payment amounts are stored as integer
  pence. The admin plan form accepts pounds and the API converts to pence.
- Every charge is attributed to a Central Hub payer. The API sends the
  signed-in account's `User.mcomUserId` and repeats it on `confirm`, because
  MCOM refuses a charge whose payer does not match. Accounts without an SSO
  link cannot create an MCOM charge.

#### Payee splits (paid groups)

Paid group contributions belong to the group owner, so the API creates the
charge with a **single payee split** for the full amount:

- an owner linked to Central Hub (`Business.mcomUserId`) is paid to their
  **MCOM wallet** (`payeeType: "mcom_user"`);
- an owner without a Central Hub identity parks the money on their **external
  payee payable** (`payeeType: "external"`), ready for an MCOM-approved payout;
- platform-owned groups (`admin`/`system` owners) keep the old behaviour and
  accrue to the app payable.

The buyer always pays the full `amountMinor`. The owner receives `netMinor`
after MCOM's fee (default 2.9% + 20p). Card/PayPal splits settle on the provider
webhook; the payment return page polls `GET /api/payments/:id/splits` until the
payee is credited. Failed payee credits never roll back the buyer's payment and
are retried by MCOM.

#### Admin settlement and refunds

- `GET /api/admin/payments/overview` — app payable balance, local totals and
  recent payments.
- `GET /api/admin/payments/charges` — filterable local payment ledger.
- `GET /api/admin/payments/charges/:id/splits` — payee settlement state.
- `POST /api/admin/payments/charges/:id/refund` — full or partial refund through
  MCOM (`amountMinor` optional). Refunds are never applied by editing the ledger.

#### Recurring contributions

MCOM Pay charges are one-time. Recurring group contributions are still paid by
the member once per cycle; the API uses a stable per-period idempotency key so a
retry never double-charges. Automatic unattended renewal is intentionally not
enabled because MCOM does not store a partner wallet/card mandate and the app has
no stored consent for background debits. If auto-renew is added later it must be
wallet-only, opt-in, and scheduled server-side with a new key per period.

Create the database if it does not exist:

```bash
createdb -h localhost -U postgres 247gbs_groups
```

Then apply the schema and create only the administrator configured by
`ADMIN_EMAIL` and `ADMIN_PASSWORD`:

```bash
pnpm db:migrate
pnpm db:seed
```

## Development

Run both apps:

```bash
pnpm dev
```

Or run them individually:

```bash
pnpm dev:web
pnpm dev:api
```

- Web: http://localhost:4088
- API: http://localhost:4089/api
- Health check: http://localhost:4089/api/health

Vite proxies `/api` requests to the API on port 4089. Both ports come from the
root `.env` file (`WEB_PORT` and `API_PORT`).

## Authentication & dashboard roles

- **Business, consumer, agent, consultant, account-manager and partner accounts** sign in through MCOM Solutions Central Hub SSO at `/login`.
- **Administrators** use the separate local login at `/admin/login`. Administrator accounts are stored in the database and seeded from `ADMIN_EMAIL` / `ADMIN_PASSWORD` by `pnpm db:seed`. After changing either value, run `pnpm db:seed` again. Administrators do not use Central Hub SSO.
- Dashboard routes are role-gated:
  - `/admin/*` → `ADMIN`
  - `/business/*` → `BUSINESS`
  - `/consumer/*` → `CUSTOMER` (and Central Hub agent/partner roles)
  - `/participant/*` → invited-business participant sessions
- Opening another role's dashboard redirects the user back to their own dashboard. Unauthenticated visitors are sent to the matching login page.

The SSO callback is handled by `/auth/callback` in the web app, which exchanges the code with the API at `POST /api/auth/mcom/callback`.

### Entitlement enforcement

Consumer, agent, consultant, account-manager and partner accounts use the free
consumer dashboard. They still sign in through Central Hub, but they do **not**
need a membership, access pass or trial. Central Hub entitlement is enforced
only for `BUSINESS` workspaces.

`MCOM_ENFORCE_ENTITLEMENTS` controls whether the API enforces Central Hub's
`entitlement.access.hasAccess` verdict for business accounts.

```dotenv
# Strict (production): reject users Central Hub says are not entitled
MCOM_ENFORCE_ENTITLEMENTS=true

# Development: allow any successfully authenticated Central Hub user
MCOM_ENFORCE_ENTITLEMENTS=false
```

When set to `false`, the entitlement and white-label gates are skipped, but
Central Hub administrators are still required to use `/admin/login`.
`.env.example` defaults to `true`; keep it `true` in production.

### Central Hub membership, access pass and trial access

A business can reach this dashboard in exactly three ways, in this priority
order:

1. A plan purchased directly in this app (`local`).
2. A Central Hub membership that bundles a Groups plan (`membership`) or an
   access pass (`access_pass`).
3. An active Central Hub trial (`trial`).

A locally purchased plan is **superior** to Central Hub access. Central Hub can
still notify this app that a membership includes a Groups plan, but while the
local plan is active it remains the entitlement in force. When the local plan
expires, the cached Central Hub verdict is revalidated and automatically takes
over if the membership/pass/trial is still active.

| Access model | `accessSource` | Local plan treatment |
| --- | --- | --- |
| Membership bundling a Groups plan | `membership` | Active, paid; expiry follows the membership |
| Central Hub access pass | `access_pass` | Active, paid; `accessExpiresAt` = pass expiry |
| Dashboard access / trial | `trial` | Active, unpaid; `accessExpiresAt` = trial expiry |
| Locally purchased plan | `local` | Outranks the three Central Hub models while active |

- The SSO token response and `GET /api/v1/auth/sso/entitlement` are read through
  `decideAccess()` (`apps/api/src/auth/entitlement-access.ts`), which applies
  the published priority order and rejects expired plans even when
  `access.hasAccess` is still cached as true.
- `BusinessContextService.resolve()` provisions or revokes the local
  `BusinessPlan` row (`accessSource`, `externalPlanId`, `membershipName`,
  `accessExpiresAt`, `programmeTasks`, `centralQuotas`). `plan.planId` is mapped
  to a published local plan when the IDs match, otherwise to the plan name.
- `CentralPassProvisionerService` runs before the plan is read. A
  `DIRECT_PACKAGE` entitlement (or an active Groups `PlatformPackage` in the
  introspection `packages` array) creates or refreshes a `PassGrant` with
  `source = CENTRAL` and `transactionId = CENTRAL-DIRECT:<externalId>`. Plans
  and memberships still win in the resolver; the pass remains in the ledger as
  the fallback and resumes when the plan/membership ends.
- The access-pass catalogue is published to Central Hub at
  `GET /api/v1/system/access-pass-plans` (API-key guarded). Each plan's
  `externalId` is the immutable id Central stores as `externalPlanId`; it
  defaults to the slug. Configure the URL in Console as
  `metadata.accessPassPlansEndpoint`.
- The entitlement is revalidated at most every five minutes using
  `MCOM_API_KEY` (`GET /api/v1/auth/sso/entitlement`). Set the key or background
  revalidation is skipped.
- `BusinessAccessGuard` and `BusinessLayout` treat a Central Hub grant as
  covering the local access fee and agreement. Denials carry the Central Hub
  `reason` and `upgradeUrl` so the UI can send the business back to
  Central Hub.
- Trial programme tasks returned in `trialContext.programmeTasks` are shown on
  the plan page with the remaining days.
- A business can buy or renew a local plan even while a Central Hub grant is
  active. The local plan takes priority until it expires; the Central Hub grant
  is kept in the cached entitlement and resumes automatically afterwards.
  Sign-in enforcement also accepts a valid local plan when Central Hub reports
  no active entitlement.
- The access-passes page has a **Refresh access** button
  (`POST /api/access-passes/refresh`) and a deep link to the Central Hub store
  (`MCOM_ACCESS_PASS_STORE_URL`). `MCOM_PLATFORM_ALIASES` lists the names Central
  may use for this app in the introspection `packages` array.

Plan IDs should be stable and published in the local `Plan` catalogue
(`/admin/plans`). A Central Hub plan whose ID matches a local plan inherits that
plan's name, variant, quotas and group-creation rights. Access-pass IDs are
published from `/admin/access-passes`; the `externalId` is immutable once a pass
has been bundled upstream.

### Plan limits and capabilities

Plan values are enforced on the server, not only hidden in the UI:

| Plan configuration | Where it is enforced |
| --- | --- |
| `groupQuota` / `circleQuota` | Creating groups and circles; automatic mandatory circles also stop at the quota. |
| Plan creation rights (`planCreationRights`) | `POST /api/business/groups` rejects plans that may not create groups. |
| Recruitment targets | Group activation thresholds are derived from the plan/variant matrix. |
| `requiredPlanIds` on a group | Business joins, consumer joins/acceptance, group-contribution payments, business invitation acceptance and platform-group auto-placement. |
| `revenueSharePercent` | Applied when a plan payment is settled. |
| `features` | Descriptive copy shown on plan cards; these strings are not capability flags. |

Quotas and capabilities are evaluated against the effective plan (local
purchase while valid, otherwise the Central Hub membership/pass/trial).

### Central Hub profile ownership

Consumer and business profiles are **owned by Central Hub**. Local apps mirror
the canonical record and cannot edit identity data:

- `PATCH /api/consumer/profile` and `PATCH /api/business/profile` return `409`
  with `code: "PROFILE_MANAGED_CENTRALLY"` and an `editUrl` pointing at Central
  Hub.
- Local-only consumer communication preferences remain editable through
  `PATCH /api/consumer/preferences`.
- The UI links every "edit profile" action to `VITE_MCOM_PROFILE_URL`
  (`MCOM_PROFILE_EDIT_URL` on the API) instead of local forms.

Central Hub pushes a signed `profile.updated` signal, and this app pulls the
canonical profile over the M2M service mesh:

```http
POST http://localhost:4089/api/webhooks/profile-updated
Content-Type: application/json
X-Mcom-Webhook-Signature: sha256=<hex>

{
  "event": "profile.updated",
  "platform": "mcom-group",
  "timestamp": "2026-11-20T10:15:00.000Z",
  "data": {
    "eventId": "4f1c2e8a-8f2b-4a1e-9c3d-2b7e6a1d9f40",
    "occurredAt": "2026-11-20T10:15:00.000Z",
    "userId": "usr_123"
  }
}
```

The handler verifies the HMAC with `MCOM_WEBHOOK_SECRET` (falling back to
`MCOM_HMAC_SECRET`), dedupes `data.eventId`, mints an RS256 service token for
`mcom-central` with `central:read`, calls
`GET /api/v1/ecosystem/profiles/:userId`, and upserts the local `User`,
`Business`, group-member and invitation snapshots keyed on the immutable
Central Hub user id. Delivery is at-least-once; failed pulls return `503` so
Central Hub retries.

Register the endpoint in **MCOM Console**:

| Setting | Value |
| --- | --- |
| Roles | `BUSINESS`, `CUSTOMER` (roles this app serves) |
| Profile Update Endpoint | `https://<this-app>/api/webhooks/profile-updated` |
| Service Scopes | includes `central:read` |
| Allowed Audiences | includes `mcom-central` |
| Service Mesh Policy | Central allows this app as a caller |

Saving the endpoint in Console provisions the B2B scope, audience and ingress
grant automatically.

### Central Hub geography hierarchy

Cities, boroughs, high streets and local malls are **owned by Central Hub**
(the same ONS/OSM/postcode-resolved hierarchy used by the main platform).
Groups does not import or edit geography data:

- `GET /api/v1/data/geography` on Central Hub returns a flat, read-only
  snapshot of the four levels. It uses the same HMAC service identity as the
  other server-to-server APIs.
- The Groups API caches the snapshot in memory for
  `GEOGRAPHY_CACHE_TTL_MS` (default 15 minutes) and validates every group
  location against it.
- Groups stores only the resolved ids plus display-name snapshots
  (`city`, `localArea`/borough, `highStreet`, `localMallName`) on groups and
  businesses, so filtering and list views never need a network call.
- `GET /api/admin/geography` returns the cached tree; `POST
  /api/admin/geography/sync` forces a refresh. The admin **Locations** page
  (`/admin/locations`) is read-only.
- Canonical profile payloads from Central Hub include a `location` block
  (`cityId/city/boroughId/borough/highStreetId/highStreet/localMallId/localMall`
  plus `postcode`); the profile sync stores it on the local `Business`.

Manage cities, boroughs, high streets and local malls in the **Central Hub
admin console**, then run **Sync now** on the Groups Locations page.

### Central Hub membership synchronization

When a business buys a Central Hub membership that bundles Groups & Circles,
Central Hub provisions the matching platform package and pushes a signed
`membership.updated` event. This app activates the local plan that grants
dashboard access until the membership expires.

```http
POST http://localhost:4089/api/webhooks/membership-updated
Content-Type: application/json
X-Mcom-Webhook-Signature: sha256=<hex>

{
  "event": "membership.updated",
  "platform": "mcom-group",
  "timestamp": "2026-11-22T10:15:00.000Z",
  "data": {
    "eventId": "8f2c1e9a-3b4d-4c5e-9f6a-1d2b3c4e5f60",
    "occurredAt": "2026-11-22T10:15:00.000Z",
    "userId": "usr_123",
    "businessId": "biz_123",
    "membership": {
      "planId": "plan_gold",
      "planName": "Gold",
      "tier": "Pro+",
      "level": "Gold",
      "status": "active",
      "billingCycle": "Annually",
      "amount": 249,
      "currency": "GBP",
      "startsAt": null,
      "expiresAt": "2027-11-22T00:00:00.000Z"
    },
    "package": {
      "platform": "Groups & Circles",
      "packageName": "Groups Pro+",
      "externalPlanId": "gold-pro-plus",
      "status": "active",
      "limits": { "groups": 100, "circles": 40 },
      "expiresAt": "2027-11-22T00:00:00.000Z"
    }
  }
}
```

How it is applied:

1. The HMAC is verified with `MCOM_WEBHOOK_SECRET` (falling back to
   `MCOM_HMAC_SECRET`). Unsigned or mis-signed calls are rejected.
2. The event is deduped on `data.eventId` in `mcom_membership_events`.
3. The local user is resolved by the immutable Central Hub user id. If the
   business has never signed in, the canonical profile is pulled over the
   service mesh and provisioned first.
4. `package.externalPlanId` is matched to the local plan catalogue
   (`Plan.id`). If it does not match, `package.packageName` then
   `membership.planName` are matched by name and variant.
5. `active` activates the business's `BusinessPlan` with
   `accessSource = "membership"`, `paid = true` and
   `accessExpiresAt = membership.expiresAt || package.expiresAt` **unless the
   business already has an active locally purchased plan**. In that case the
   local plan stays in force and the membership is recorded on the user mirror;
   revalidation applies it automatically when the local plan expires.
   `expired`, `cancelled` and `inactive` revoke the Central Hub-sourced plan,
   never a locally purchased one.
6. `package.limits` is stored as the Central quota override, so group/circle
   caps published by Central Hub are honoured.

**Important:** set the package's **External Plan ID** in Central Hub Console to
the exact `Plan.id` published in **Admin → Plans** here. That is what makes
plan-gated groups (`requiredPlanIds`) unlock automatically.

Register the endpoint in **MCOM Console → this app → Configuration**:

| Setting | Value |
| --- | --- |
| Membership Synchronization | Enabled |
| Membership Update Endpoint | `https://<this-app>/api/webhooks/membership-updated` |
| Roles | `BUSINESS` |
| Webhook Secret | same value as `MCOM_WEBHOOK_SECRET` |

For local development the endpoint is
`http://localhost:4089/api/webhooks/membership-updated` (or
`http://localhost:4088/api/webhooks/membership-updated` through the Vite
proxy).

### Central Hub mesh smoke test

```bash
node --env-file=.env test-mcom-mesh.mjs
```

Outbound mesh access is deny-by-default. If the service-token request returns
`403`, configure the app's allowed audiences/scopes in **MCOM Console → Service
Mesh Policy** first.

### Central Hub chat (circle messaging)

Members of a circle can be messaged straight from the circles workspace: click a
member, press **Message**, and the conversation opens as a drawer inside Groups
& Circles. The conversation itself is not stored here — **Central Hub runs the
single messaging backbone for the whole ecosystem**, so the same person can be
chatting with you from any app and the history follows the person, not the app.

How it is wired:

| Piece                | Owner                                                                       |
| -------------------- | --------------------------------------------------------------------------- |
| Conversation, messages, read receipts, blocks | Central Hub                                |
| Real-time transport  | Central Hub — Socket.IO namespace `/chat`                                   |
| Canonical identity   | Central Hub — the immutable `mcomUserId` of both people                     |
| The chat UI          | This app — `apps/web/src/features/chat`                                     |
| REST proxy, tokens   | This app — `apps/api/src/chat`                                              |

The browser never holds a long-lived Central Hub credential:

1. The API exchanges the user's Central Hub SSO token for a scoped chat
   session (`POST /api/v1/chat/session`). Central Hub verifies the SSO token
   and confirms a live SSO session for that user on this app.
2. The 15-minute chat access token stays on the API and is used for every REST
   call the app proxies.
3. Only the single-use, 90-second socket token reaches the browser, in
   `handshake.auth.token` — never in a URL, never in `localStorage`.
4. Every reconnect mints a fresh socket token, because Central Hub consumes
   each one exactly once.

The Central Hub SSO token is captured during the SSO code exchange and stored
**encrypted at rest** (`users.mcom_access_token`, `users.mcom_refresh_token`).
It is renewed with the SSO refresh token before it expires and dropped on
sign-out. The key comes from `MCOM_TOKEN_ENCRYPTION_KEY`, falling back to
`AUTH_JWT_SECRET`.

A circle member is messaged through their canonical Central Hub user id. It is
resolved from the contact row (`network_contacts.mcom_user_id`), the local
account behind their email, and finally the Central Hub people directory — the
result is then cached on the contact row. A member without a Central Hub
account gets a clear message instead of a broken chat.

### Circle group chats

A circle can also have a **group conversation** — one thread the whole circle
sees. Press **Start a group chat with this circle** in the circle panel.

| Role        | Who                                   | What they may do                        |
| ----------- | ------------------------------------- | ---------------------------------------- |
| **Owner**   | the business that owns the circle      | creates the group, manages it, may post  |
| **Admin**   | promoted by the owner                  | may post and manage the group            |
| **Member**  | the circle members                     | read the group and get the notifications |

The creator is automatically the owner and an admin; everybody else joins as a
member. The rules are enforced by Central Hub on every send, in the socket and
over REST alike — a client-side switch is only a convenience.

- The conversation id is remembered on the circle (`circles.chat_conversation_id`),
  so opening the group chat again opens the same conversation.
- Only members who are real Central Hub users take part. Somebody who was only
  added to a network list has no account to talk with yet and is left out, with
  a note in the panel saying so.
- An admin can turn the group into a **read-only broadcast**: everybody still
  reads it and gets the notifications, but only admins may post. Connected
  clients switch their composer to read-only straight away, through the
  `conversation_updated` socket event.
- Every group change is written to the transcript as a system message, so the
  group keeps an audit trail.

Console setup (**MCOM Console → this app → Configuration**):

| Setting                    | Value                                          |
| -------------------------- | ---------------------------------------------- |
| CORS Origins               | the web app origin, e.g. `http://localhost:4088` |
| Service Access             | Enabled                                         |

The CORS origin list feeds both the HTTP CORS allowlist and the WebSocket
origin allowlist, and is refreshed from the database every 60 seconds, so a new
origin works without a redeploy.

Switch messaging off without a redeploy:

```bash
MCOM_CHAT_ENABLED="false"
```

## Useful scripts

| Command            | Description                                  |
| ------------------ | -------------------------------------------- |
| `pnpm build`       | Build all apps with Turborepo                |
| `pnpm typecheck`   | Type-check all apps                          |
| `pnpm lint`        | Lint all apps                                |
| `pnpm test`        | Run the web smoke tests                      |
| `pnpm db:generate` | Generate the Prisma client                   |
| `pnpm db:migrate`  | Create/apply migrations in development       |
| `pnpm db:deploy`   | Apply committed migrations in production     |
| `pnpm db:seed`     | Create the configured administrator only     |
| `pnpm db:studio`   | Open Prisma Studio                           |
| `pnpm mcom:smoke`  | Run the Central Hub mesh/auth smoke test      |

## API

The API is a NestJS application using Prisma 7 with the PostgreSQL driver adapter.

| Method   | Route                          | Description                             |
| -------- | ------------------------------ | --------------------------------------- |
| `GET`    | `/api/health`                  | Health check, including DB status       |
| `GET`    | `/api/auth/mcom/login`         | Start Central Hub SSO                   |
| `POST`   | `/api/auth/mcom/callback`      | Exchange SSO code and create session    |
| `POST`   | `/api/auth/admin/login`        | Local administrator sign-in             |
| `GET`    | `/api/auth/me`                 | Current session user                    |
| `POST`   | `/api/auth/logout`             | Clear the session cookie                |
| `GET`    | `/api/mcom/discovery`          | Central Hub discovery document          |
| `GET`    | `/api/mcom/services`           | Ecosystem peer registry                 |
| `GET`    | `/api/mcom/service/health`     | Inbound mesh-protected health endpoint  |
| `POST`   | `/api/webhooks/profile-updated` | Signed Central Hub profile-change push |
| `POST`   | `/api/webhooks/membership-updated` | Signed Central Hub membership-change push |
| `GET`    | `/api/groups`                  | List groups (`?visibility=PUBLIC`)      |
| `GET`    | `/api/groups/:id`              | Get a group                             |
| `POST`   | `/api/groups`                  | Create a group (admin only)             |
| `PATCH`  | `/api/groups/:id`              | Update a group (admin only)             |
| `DELETE` | `/api/groups/:id`              | Delete a group (admin only)             |
| `GET`    | `/api/chat/session`            | Single-use socket token for Central Hub chat |
| `GET`    | `/api/chat/conversations`      | The signed-in user's Central Hub conversations |
| `POST`   | `/api/chat/conversations/direct` | Open the conversation with a circle member |
| `POST`   | `/api/chat/conversations/group` | Open (or create) the group chat of a circle |
| `POST`   | `/api/chat/conversations/:id/participants` | Add a circle member to the group |
| `DELETE` | `/api/chat/conversations/:id/participants/:memberId` | Remove a member from the group |
| `PATCH`  | `/api/chat/conversations/:id`  | Group settings — title, read-only mode (admins only) |
| `PATCH`  | `/api/chat/conversations/:id/participants/:memberId` | Promote/demote a group admin |
| `POST`   | `/api/chat/conversations/:id/transfer-ownership` | Hand the group over (owner only) |
| `GET`    | `/api/chat/conversations/:id/messages` | Cursor-paginated message history  |
| `POST`   | `/api/chat/conversations/:id/messages` | Send a message (HTTP fallback)     |
| `POST`   | `/api/chat/conversations/:id/read` | Mark the conversation as read      |
| `GET`    | `/api/chat/directory`          | Central Hub people directory (`?q=`)     |

Business group creation and updates use `/api/business/groups`, where plan
creation rights, group/circle quotas and plan-gated group membership are
enforced.

Prisma schema: `apps/api/prisma/schema.prisma`.

## Consumer API

Consumer dashboard data is persisted in PostgreSQL and requires a signed-in
consumer-capable session (`CUSTOMER`, `AGENT`, `CONSULTANT`, `ACCOUNT_MANAGER`
or `PARTNER`). No membership or access pass is required.

| Area | Endpoints |
| ---- | --------- |
| Profile and dashboard | `GET /api/consumer/profile`, `PATCH /api/consumer/profile` (409 — edit in Central Hub), `PATCH /api/consumer/preferences`, `GET /api/consumer/dashboard` |
| Groups | `GET /api/consumer/groups`, `GET /api/consumer/groups/explore`, `GET /api/consumer/groups/:id`, `GET/POST /api/consumer/groups/:id/activity`, `PATCH /api/consumer/groups/:id/join`, `DELETE /api/consumer/groups/:id/leave` |
| Circles | `GET /api/consumer/circles`, `GET /api/consumer/circles/:id` |
| Invitations | `GET /api/consumer/invitations`, `GET /api/consumer/invitations/:id`, `PATCH /api/consumer/invitations/:id/respond` |
| Public invitation preview | `GET /api/invitations/public/:id` (no session required) |

The consumer dashboard is free. Identity fields are owned by Central Hub, so
`PATCH /api/consumer/profile` returns `409 PROFILE_MANAGED_CENTRALLY`. Local
notification and discovery preferences are saved through
`PATCH /api/consumer/preferences`.

## Admin console API

Every admin dashboard page is backed by `/api/admin/*`. All routes require an
administrator session (`JwtAuthGuard` + `ADMIN` role check); anonymous requests
receive `401`, non-admin sessions `403`.

| Area | Endpoints |
| ---- | --------- |
| Overview | `GET /api/admin/overview` |
| Users | `GET /api/admin/users`, `GET /api/admin/users/registrations`, `GET/PATCH /api/admin/users/:id`, `POST /api/admin/users/:id/suspend\|activate` |
| Groups | `GET/POST /api/admin/groups`, `GET /api/admin/groups/dashboard`, `GET /api/admin/groups/hub`, `GET/PATCH/DELETE /api/admin/groups/:id`, `POST /api/admin/groups/:id/approve\|suspend\|close`, `GET /api/admin/circles` |
| Group detail tabs | `GET/POST /api/admin/groups/:id/members`, `DELETE /api/admin/groups/:id/members/:memberId`, `PATCH /api/admin/groups/:id/members/:memberId/contribution`, `GET /api/admin/groups/:id/activity`, `GET/PATCH /api/admin/groups/:id/relationships`, `GET /api/admin/groups/:id/contribution`, `GET /api/admin/groups/:id/circles`, `GET /api/admin/groups/:id/invitations` |
| Businesses | `GET/POST /api/admin/businesses`, `GET/PATCH/DELETE /api/admin/businesses/:id`, `POST /api/admin/businesses/:id/verify\|suspend` |
| Partners | `GET/POST /api/admin/partners`, `GET/PATCH/DELETE /api/admin/partners/:id`, `GET /api/admin/partner-groups` |
| Programmes | `GET/POST /api/admin/programmes`, `PATCH/DELETE /api/admin/programmes/:id` |
| Campaigns | `GET/POST /api/admin/campaigns`, `PATCH/DELETE /api/admin/campaigns/:id` |
| Relationships | `GET/POST /api/admin/relationships`, `PATCH/DELETE /api/admin/relationships/:id` |
| Plans | `GET/POST /api/admin/plans`, `PATCH/DELETE /api/admin/plans/:id`, `GET /api/admin/plans/stats` |
| Rewards & deals | `GET/POST /api/admin/rewards-deals`, `PATCH/DELETE /api/admin/rewards-deals/:id`, `GET /api/admin/rewards-deals/stats` |
| Invitations | `GET /api/admin/invitations`, `GET /api/admin/invitations/counts`, `POST /api/admin/invitations/:id/approve\|decline\|cancel` |
| Moderation | `GET /api/admin/pending-review`, `POST /api/admin/pending-review/:id/approve\|reject` |
| Audit log | `GET /api/admin/audit-log` |
| Configuration | `GET/PATCH /api/admin/config`, plus `GET/PATCH /api/admin/config/automatic`, `GET/PATCH /api/admin/config/group-rules`, `GET/PUT /api/admin/config/types`, `GET/PUT /api/admin/config/circles`, `GET/PUT /api/admin/config/mandatory-circles`, `GET/PUT /api/admin/config/mandatory-groups`, `GET/PUT /api/admin/config/stages`, `GET/PATCH /api/admin/config/payment-rules` |
| Permissions & access | `GET/PATCH /api/admin/permissions`, `GET/PATCH /api/admin/settings` |
| Locations | `GET /api/admin/locations`, `POST /api/admin/locations/cities`, `PATCH/DELETE /api/admin/locations/cities/:id`, `POST /api/admin/locations/cities/:cityId/areas`, `PATCH/DELETE /api/admin/locations/areas/:id` |
| Content | `GET /api/admin/content`, `GET /api/admin/content/status`, `GET/PATCH /api/admin/content/:id`, `POST /api/admin/content/:id/publish`, `POST /api/admin/content/publish-all` |
| Reports | `GET /api/admin/reports`, `GET/POST /api/admin/reports/schedules`, `PATCH/DELETE /api/admin/reports/schedules/:id`, `GET /api/admin/settings-reports` |

Admin Prisma models are created by the `admin_console` migration. Runtime data is
created through the API; the seed command does not create sample groups,
businesses, plans, invitations, locations, or other demo records.

### Admin API smoke test

With the API running and the database seeded:

```bash
pnpm admin:smoke
```

The script signs in as the seeded administrator, exercises every admin page's
endpoint, creates the data it needs (plus create/update/delete flows), verifies
anonymous access is rejected, and cleans its own fixtures up again. Override the
target with `API_PORT` if needed.


## Admin-controlled dashboard navigation access

Platform administrators manage dashboard navigation and page access for each
server-authenticated audience independently at **Admin → Dashboard Access**
(`/admin/dashboard-access`):

| Audience | Server roles | Dashboard root |
| --- | --- | --- |
| Business | `BUSINESS` | `/business` |
| Customer | `CUSTOMER`, `AGENT`, `CONSULTANT`, `ACCOUNT_MANAGER`, `PARTNER` | `/consumer` |

`ADMIN` accounts are separate and never subject to audience gates. The legacy
`/participant/*` invited-business preview is a local-only onboarding surface
with no server session/API data and is intentionally outside the admin gate.

The shared catalog (`packages/dashboard-access`) is the single source of truth
for navigation labels, routes, aliases, sections, parent/child inheritance,
core (always-on) pages, and the catalog version hash. Each audience has its own
catalog; business-only pages such as Plan and Access Passes do not exist in the
Customer catalog. Disabled pages/sections remain visible in navigation with
`allowed: false`; opening them shows the restricted screen with **Contact
Account Manager** linking to
`${VITE_CENTRAL_HUB_URL}/dashboard/account-manager`. Page-exclusive APIs return
`403` with `{ code: "DASHBOARD_PAGE_DISABLED", details: { pageKey } }`; shared
endpoints (auth, profile, config, health, public invitations, admin APIs)
remain available.

### Environment variables

```dotenv
# Base URL used for the Contact Account Manager restricted-screen CTA.
VITE_CENTRAL_HUB_URL="http://localhost:3000" # production: https://www.centralhubsolution.com

# API cache/listener and preview controls
DASHBOARD_ACCESS_CACHE_TTL_MS=30000
DASHBOARD_ACCESS_LISTENER_ENABLED=true
DASHBOARD_ACCESS_PREVIEW_TOKEN_TTL_SECONDS=300
# Comma-separated admin origins allowed to embed the preview and send drafts
DASHBOARD_ACCESS_PREVIEW_ALLOWED_ORIGINS="http://localhost:4088"

# Optional web runtime overrides
VITE_DASHBOARD_ACCESS_PREVIEW_ORIGIN=""
VITE_DASHBOARD_ACCESS_ADMIN_ORIGINS=""
VITE_DASHBOARD_ACCESS_POLL_MS=30000
```

Access snapshots are cached in memory per API process and invalidated
immediately across instances through PostgreSQL `LISTEN/NOTIFY`
(`dashboard_access_changed`) emitted inside the save transaction. If the
listener is disabled/unavailable, the cache TTL (`DASHBOARD_ACCESS_CACHE_TTL_MS`,
default 30s) is the worst-case staleness bound; the web client polls `/me` every
30s, on focus/visibility/reconnect/bfcache restore and on stale route changes.
If access state cannot be loaded, guarded APIs fail closed with `503` and the
dashboard shell fails closed until a snapshot is available.

### Rollout order

1. Apply migration `20261217090000_add_dashboard_access_control` (all pages default on).
2. Deploy API + shared catalog, then deploy the web runtime gate.
3. Only then expose admin switches to platform administrators.
4. Roll back by turning items back on (audited); code rollback order is admin UI
   first, then frontend gate, then API guard.

### Tests

- `pnpm --filter @247gbs/dashboard-access test` — catalog/resolver/nav/impact/validation/route coverage.
- `pnpm --filter @247gbs/api test` — API auth/audience/save/conflict/audit/403/cache/listener/preview-token tests.
- `pnpm --filter @247gbs/web test` — web UI smoke tests including restricted screen and visible disabled nav.
- Preview route `/preview/dashboard-access` is data-free, `noindex`, verifies a
  short-lived preview token from the URL fragment (then scrubs it), validates
  `postMessage` origin/payloads, and restricts `frame-ancestors` via response
  headers in dev/preview (production proxies should mirror
  `DASHBOARD_ACCESS_PREVIEW_ALLOWED_ORIGINS`).
