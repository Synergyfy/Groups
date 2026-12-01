import { apiRequest } from "../app/api";
import type { PlanAccess } from "../domain/types";
import type { PaymentView } from "../features/payments/paymentsApi";
import type { BusinessPlanView } from "./businessApi";

export interface PassConfigurationView {
  quotas: Record<string, number>;
  featureFlags: Record<string, boolean>;
  disabledNavIds: string[];
}

export interface PassStartOptionView {
  id: "NOW" | "AFTER_PLAN" | "CODE";
  title: string;
  description: string;
  startsAt?: string;
  expiresAt?: string;
  recommended?: boolean;
  available?: boolean;
}

export interface AccessPassPlanView {
  id: string;
  /** Immutable id Central Hub stores as `externalPlanId`. */
  externalId: string;
  name: string;
  slug: string;
  description: string;
  price: number;
  priceMinor: number;
  currency: string;
  durationDays: number;
  features: string[];
  configuration: PassConfigurationView;
  isActive: boolean;
  purchaseEnabled: boolean;
  codeRedemptionEnabled: boolean;
  hidden: boolean;
  alreadyActive: boolean;
  startOptions: PassStartOptionView[];
}

export interface PassGrantView {
  id: string;
  businessId: string;
  planId: string;
  planSlug?: string;
  planName: string;
  source: "PURCHASE" | "CODE" | "ADMIN" | "CENTRAL";
  status: "ACTIVE" | "EXPIRED" | "REVOKED";
  startsAt?: string;
  expiresAt: string;
  daysRemaining: number;
  durationDays: number;
  price: number;
  priceMinor: number;
  currency: string;
  features: string[];
  configuration: PassConfigurationView;
  code?: string;
  paymentId?: string;
  transactionId?: string;
  revokedReason?: string;
  createdAt?: string;
}

export interface PassCodeView {
  id: string;
  code: string;
  planId: string;
  planName?: string;
  assignedEmail?: string;
  assignedBusinessId?: string;
  restrictToAssignedUser: boolean;
  status: "ACTIVE" | "EXHAUSTED" | "REVOKED" | "EXPIRED";
  maxUses: number;
  timesUsed: number;
  remainingUses: number;
  expiresAt?: string;
  note?: string;
  lastUsedAt?: string;
  emailSentAt?: string;
  createdAt?: string;
}

export interface AccessPassCatalogue {
  /** Central Hub access-pass store, when configured. */
  centralStoreUrl: string | null;
  plans: AccessPassPlanView[];
  accessPassPlans: AccessPassPlanView[];
  activePlan: {
    name: string;
    source: string;
    expiresAt: string | null;
    daysRemaining: number;
    openEnded?: boolean;
  } | null;
  activeGrants: PassGrantView[];
  codes: PassCodeView[];
}

export interface AccessPassEntitlementView {
  kind: "plan" | "pass" | "none";
  source: "local" | "membership" | "trial" | "access_pass" | "none";
  planName: string | null;
  variant: string;
  planId: string | null;
  expiresAt: string | null;
  startsAt: string | null;
  daysRemaining: number;
  quotas: Record<string, number>;
  featureFlags: Record<string, boolean>;
  disabledNavIds: string[];
  features: string[];
  passGrantId?: string;
  passPlanId?: string;
}

export interface AccessPassMe {
  plan: BusinessPlanView;
  access: PlanAccess;
  entitlement: AccessPassEntitlementView;
  grants: PassGrantView[];
  codes: PassCodeView[];
}

export interface PassPurchaseResponse {
  payment: PaymentView | null;
  clientSecret?: string | null;
  approvalUrl?: string | null;
  alreadyPaid?: boolean;
  activated?: boolean;
  grant?: PassGrantView;
  code?: PassCodeView;
  passPlan?: AccessPassPlanView;
}

export const accessPassesApi = {
  plans: () => apiRequest<AccessPassCatalogue>("/access-passes/plans"),
  schema: () => apiRequest<unknown>("/access-passes/schema"),
  me: () => apiRequest<AccessPassMe>("/access-passes/me"),
  usage: () => apiRequest<unknown>("/access-passes/usage"),
  /** Force Central Hub re-introspection after buying a bundle. */
  refresh: () =>
    apiRequest<AccessPassMe>("/access-passes/refresh", { method: "POST" }),
  initiatePurchase: (body: {
    passPlanId: string;
    method: "STRIPE" | "PAYPAL" | "WALLET";
    activation: "NOW" | "AFTER_PLAN" | "CODE";
    checkoutRef?: string;
  }) =>
    apiRequest<PassPurchaseResponse>("/access-passes/purchase/initiate", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  confirmPurchase: (paymentId: string) =>
    apiRequest<PassPurchaseResponse>("/access-passes/purchase/confirm", {
      method: "POST",
      body: JSON.stringify({ paymentId }),
    }),
  redeem: (code: string) =>
    apiRequest<{ grant: PassGrantView; plan: AccessPassPlanView }>(
      "/access-passes/redeem",
      {
        method: "POST",
        body: JSON.stringify({ code }),
      },
    ),
};

export function formatPassDate(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function quotaLabel(value: number | undefined): string {
  if (value === undefined || value === null) return "—";
  return value < 0 || value >= 999 ? "Unlimited" : String(value);
}
