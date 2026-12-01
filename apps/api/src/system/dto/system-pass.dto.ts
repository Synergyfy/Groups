import type { PassConfiguration } from "../../access-passes/pass-config.js";

/**
 * The access-pass catalogue contract consumed by MCOM Central Hub.
 *
 * `id` is the pass `externalId`; Central stores it as `externalPlanId` and
 * returns it to us at SSO as `entitlement.plan.planId`.
 */
export interface ExternalPassPlanView {
  id: string;
  externalId: string;
  name: string;
  slug: string;
  description: string;
  /** Major units, e.g. 19.00. Central's own bundle price is set separately. */
  price: number;
  currency: string;
  /** Required by Central's bundle editor. */
  durationDays: number;
  features: string[];
  configuration: PassConfiguration;
  isActive: boolean;
  purchaseEnabled: boolean;
  codeRedemptionEnabled: boolean;
  updatedAt: string;
}
