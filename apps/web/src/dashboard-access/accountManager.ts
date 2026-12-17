/**
 * Base URL of the Central Hub / account-manager application. Read from Vite
 * env at build time (never hardcoded) so local dev points at the local Central
 * Hub and production points at the production domain.
 */
declare const __ACCOUNT_MANAGER_BASE_URL__: string | undefined;
declare const __ACCOUNT_MANAGER_URL__: string | undefined;

export function accountManagerBaseUrl(): string {
  if (typeof __ACCOUNT_MANAGER_BASE_URL__ === "string") {
    return __ACCOUNT_MANAGER_BASE_URL__.trim().replace(/\/+$/, "");
  }
  const env = (import.meta.env ?? {}) as unknown as Record<
    string,
    string | undefined
  >;
  const raw =
    env.VITE_CENTRAL_HUB_URL ??
    env.VITE_ACCOUNT_MANAGER_BASE_URL ??
    "";
  return String(raw).trim().replace(/\/+$/, "");
}

export function accountManagerUrl(): string {
  if (typeof __ACCOUNT_MANAGER_URL__ === "string") {
    return __ACCOUNT_MANAGER_URL__;
  }
  return `${accountManagerBaseUrl()}/dashboard/account-manager`;
}
