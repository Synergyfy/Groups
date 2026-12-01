import type { Request } from "express";
import type { JWTPayload } from "jose";
import type { McomEntitlement } from "../auth/auth.types.js";

export interface ServiceCaller {
  callerAppId: string;
  isDelegated: boolean;
  userId?: string;
  scopes: string[];
  payload: JWTPayload;
}

export interface AuthenticatedServiceRequest extends Request {
  serviceCaller?: ServiceCaller;
}

export interface McomServiceEntry {
  clientId: string;
  name?: string;
  baseUrl?: string;
  allowedCallers?: string[];
  allowedAudiences?: string[];
}

/**
 * One `PlatformPackage` as returned by Central Hub's introspection/userinfo.
 * `packages` is not scoped to this client, so consumers must match the platform
 * and, for access passes, `planType === "ACCESS"`.
 */
export interface CentralPlatformPackage {
  id: string;
  platform: string;
  packageName: string;
  externalPlanId: string | null;
  planName: string | null;
  planType: string | null;
  status: string;
  limits: Record<string, unknown> | null;
  expiresAt: string | null;
  billingCycle: string | null;
  amount: number | null;
  source: "membership" | "direct";
}

export interface CentralEntitlementSnapshot {
  entitlement: McomEntitlement | null;
  appPlan: Record<string, unknown> | null;
  packages: CentralPlatformPackage[];
}

/** A Central Hub rejected the canonical profile lookup. */
export class McomProfileLookupError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "McomProfileLookupError";
  }
}
