export type RemoteRole =
  | "BUSINESS"
  | "CUSTOMER"
  | "AGENT"
  | "CONSULTANT"
  | "ACCOUNT_MANAGER"
  | "PARTNER"
  | "ADMIN";

export interface AuthUser {
  id: string;
  email: string;
  role: RemoteRole;
  name: string;
  firstName?: string | null;
  lastName?: string | null;
  profileType?: string | null;
  businessName?: string | null;
  avatarUrl?: string | null;
}

export interface AuthResponse {
  user: AuthUser;
  redirectTo: string;
  entitlement?: unknown;
}

const viteEnv = import.meta.env as
  | { VITE_API_BASE_URL?: string }
  | undefined;
const API_BASE_URL = (viteEnv?.VITE_API_BASE_URL ?? "/api").replace(
  /\/+$/,
  "",
);

/**
 * The URL a browser should load for a media path returned by the API.
 * Central Hub logos are proxied by the API, so they arrive as API-relative
 * paths; absolute URLs (a logo hosted elsewhere) are used as they are.
 */
export function mediaUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  return url.startsWith("/") ? `${API_BASE_URL}${url}` : url;
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    super(extractMessage(body) ?? `Request failed with status ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

/** Typed navigation-disabled 403s must never log the user out or show auth errors. */
export interface DashboardPageDisabledDetail {
  pageKey: string;
  message: string;
}

export const DASHBOARD_PAGE_DISABLED_EVENT = "dashboard-access:page-disabled";

function notifyDashboardAccessError(status: number, body: unknown): void {
  if (status !== 403 || typeof window === "undefined") return;
  if (!body || typeof body !== "object") return;
  const record = body as {
    code?: unknown;
    message?: unknown;
    details?: { pageKey?: unknown };
    pageKey?: unknown;
  };
  if (record.code !== "DASHBOARD_PAGE_DISABLED") return;
  const pageKey =
    typeof record.details?.pageKey === "string"
      ? record.details.pageKey
      : typeof record.pageKey === "string"
        ? record.pageKey
        : null;
  if (!pageKey) return;
  window.dispatchEvent(
    new CustomEvent<DashboardPageDisabledDetail>(DASHBOARD_PAGE_DISABLED_EVENT, {
      detail: {
        pageKey,
        message:
          typeof record.message === "string"
            ? record.message
            : "This page is currently unavailable for your account.",
      },
    }),
  );
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return "Something went wrong. Please try again.";
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    cache: "no-store",
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const text = await response.text();
  const body: unknown = text ? JSON.parse(text) : null;

  if (!response.ok) {
    notifyDashboardAccessError(response.status, body);
    throw new ApiError(response.status, body);
  }

  return body as T;
}

export const authApi = {
  mcomLoginUrl(next?: string): string {
    const query = next ? `?next=${encodeURIComponent(next)}` : "";
    return `${API_BASE_URL}/auth/mcom/login${query}`;
  },

  /**
   * Registration always happens on Central Hub Solution. The API records the
   * OAuth state and forwards the visitor to the Central Hub page that matches
   * the chosen account type.
   */
  mcomRegisterUrl(type: "business" | "customer", next?: string): string {
    const query = new URLSearchParams({ type });
    if (next) {
      query.set("next", next);
    }
    return `${API_BASE_URL}/auth/mcom/register?${query.toString()}`;
  },

  mcomCallback(code: string, state: string): Promise<AuthResponse> {
    return apiRequest<AuthResponse>("/auth/mcom/callback", {
      method: "POST",
      body: JSON.stringify({ code, state }),
    });
  },

  adminLogin(email: string, password: string): Promise<AuthResponse> {
    return apiRequest<AuthResponse>("/auth/admin/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  },

  me(): Promise<{ user: AuthUser }> {
    return apiRequest<{ user: AuthUser }>("/auth/me");
  },

  logout(): Promise<{ ok: boolean }> {
    return apiRequest<{ ok: boolean }>("/auth/logout", {
      method: "POST",
    });
  },
};

function extractMessage(body: unknown): string | null {
  if (!body || typeof body !== "object" || !("message" in body)) {
    return null;
  }

  const message = (body as { message?: unknown }).message;

  if (typeof message === "string") {
    return message;
  }

  if (Array.isArray(message)) {
    return message.map(String).join(", ");
  }

  return null;
}
