import { apiRequest } from "../app/api";
import type {
  AccessPassPlanView,
  PassCodeView,
  PassGrantView,
} from "../business/accessPassesApi";

export interface AdminPassPlan extends AccessPassPlanView {
  activeGrants: number;
  codesIssued: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface AdminPassGrant extends PassGrantView {
  businessName?: string;
  businessEmail?: string;
}

export type AdminPassCode = PassCodeView;

export interface AdminPassStats {
  activePlans: number;
  codes: {
    active: number;
    exhausted: number;
    revoked: number;
    expired: number;
    total: number;
  };
  grants: {
    active: number;
    expired: number;
    revoked: number;
    total: number;
  };
  emails: { pending: number; sent: number; failed: number };
}

export interface PageResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

function queryString(params: Record<string, string | number | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  const value = query.toString();
  return value ? `?${value}` : "";
}

export const accessPassesAdminApi = {
  plans: () => apiRequest<AdminPassPlan[]>("/access-passes/admin/plans"),
  createPlan: (body: Record<string, unknown>) =>
    apiRequest<AdminPassPlan>("/access-passes/admin/plans", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updatePlan: (id: string, body: Record<string, unknown>) =>
    apiRequest<AdminPassPlan>(`/access-passes/admin/plans/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deactivatePlan: (id: string) =>
    apiRequest<{ ok: boolean }>(`/access-passes/admin/plans/${id}`, {
      method: "DELETE",
    }),

  codes: (params: {
    search?: string;
    status?: string;
    planId?: string;
    page?: number;
    limit?: number;
  } = {}) =>
    apiRequest<PageResult<AdminPassCode>>(
      `/access-passes/admin/codes${queryString(params)}`,
    ),
  generateCodes: (body: Record<string, unknown>) =>
    apiRequest<AdminPassCode[]>("/access-passes/admin/codes", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateCode: (id: string, body: Record<string, unknown>) =>
    apiRequest<AdminPassCode>(`/access-passes/admin/codes/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  revokeCode: (id: string) =>
    apiRequest<AdminPassCode>(`/access-passes/admin/codes/${id}`, {
      method: "DELETE",
    }),
  resendCode: (id: string) =>
    apiRequest<{ ok: boolean }>(`/access-passes/admin/codes/${id}/resend`, {
      method: "POST",
    }),

  grants: (params: {
    search?: string;
    status?: string;
    source?: string;
    planId?: string;
    page?: number;
    limit?: number;
  } = {}) =>
    apiRequest<PageResult<AdminPassGrant>>(
      `/access-passes/admin/grants${queryString(params)}`,
    ),
  grant: (body: Record<string, unknown>) =>
    apiRequest<AdminPassGrant>("/access-passes/admin/grants", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  revokeGrant: (id: string, reason: string) =>
    apiRequest<AdminPassGrant>(
      `/access-passes/admin/grants/${id}/revoke`,
      { method: "POST", body: JSON.stringify({ reason }) },
    ),
  businesses: (search?: string) =>
    apiRequest<Array<{ id: string; name: string; email: string }>>(
      `/access-passes/admin/businesses${queryString({ search })}`,
    ),

  stats: () => apiRequest<AdminPassStats>("/access-passes/admin/stats"),
  emails: () =>
    apiRequest<
      Array<{
        id: string;
        kind: string;
        toEmail: string;
        subject: string;
        status: string;
        attempts: number;
        lastError?: string;
        sentAt?: string;
        createdAt?: string;
      }>
    >("/access-passes/admin/emails"),
};
