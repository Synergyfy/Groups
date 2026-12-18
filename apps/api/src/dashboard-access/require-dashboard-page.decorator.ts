import { SetMetadata } from "@nestjs/common";

export const REQUIRE_DASHBOARD_PAGE = "requireDashboardPage";

/**
 * Binds a controller or handler to a canonical dashboard page key. The
 * DashboardPageAccessGuard checks the resolved gate for the caller's
 * server-derived audience and fails closed with DASHBOARD_PAGE_DISABLED when
 * the page is disabled. Admin accounts and shared/public endpoints are exempt.
 */
export const RequireDashboardPage = (pageKey: string) =>
  SetMetadata(REQUIRE_DASHBOARD_PAGE, pageKey);
