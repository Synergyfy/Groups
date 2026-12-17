import { apiRequest } from "../app/api";
import type {
  DashboardChangeInput,
  DashboardAccessSnapshot,
  DashboardAdminSnapshot,
  DashboardAuditPage,
  DashboardPreviewResponse,
  DashboardPreviewTokenResponse,
  DashboardSaveResponse,
  DashboardSurface,
} from "@247gbs/dashboard-access";

export const dashboardAccessApi = {
  me: () => apiRequest<DashboardAccessSnapshot>("/dashboard-access/me"),
  adminSnapshot: () =>
    apiRequest<DashboardAdminSnapshot>("/admin/dashboard-access"),
  preview: (changes: DashboardChangeInput[]) =>
    apiRequest<DashboardPreviewResponse>("/admin/dashboard-access/preview", {
      method: "POST",
      body: JSON.stringify({ changes }),
    }),
  save: (body: {
    expectedVersion: number;
    catalogVersion: string;
    changes: DashboardChangeInput[];
  }) =>
    apiRequest<DashboardSaveResponse>("/admin/dashboard-access", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  audit: (page = 1, limit = 20) =>
    apiRequest<DashboardAuditPage>(
      `/admin/dashboard-access/audit?page=${page}&limit=${limit}`,
    ),
  previewToken: () =>
    apiRequest<DashboardPreviewTokenResponse>(
      "/admin/dashboard-access/preview-token",
      { method: "POST" },
    ),
  verifyPreviewToken: (token: string) =>
    apiRequest<{ valid: true; expiresAt: string; scope: "preview" }>(
      "/dashboard-access/preview/verify",
      { method: "POST", body: JSON.stringify({ token }) },
    ),
};

export type { DashboardSurface };
