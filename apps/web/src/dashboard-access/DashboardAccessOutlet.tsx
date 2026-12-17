import { Outlet, useLocation, useNavigate } from "react-router-dom";
import type { DashboardSurface } from "@247gbs/dashboard-access";
import AccessDenied, { UnavailablePage } from "./AccessDenied";
import { useOptionalDashboardAccess } from "./DashboardAccessProvider";

function dashboardHomeHref(surface: DashboardSurface): string {
  return surface === "business" ? "/business/groups" : "/consumer";
}

/**
 * Route gate rendered inside dashboard shells. The page component (Outlet) is
 * never mounted when the resolved route is denied or unmapped. Admin shells
 * have no DashboardAccessProvider and pass straight through.
 */
export default function DashboardAccessOutlet() {
  const access = useOptionalDashboardAccess();
  const location = useLocation();
  const navigate = useNavigate();
  if (!access) return <Outlet />;

  const gate = access.getRouteGate(location.pathname);
  const homeHref = dashboardHomeHref(access.surface);
  if (gate.kind === "denied") {
    return (
      <AccessDenied
        pageLabel={gate.pageLabel}
        homeHref={homeHref}
        onBack={() => navigate(homeHref)}
      />
    );
  }
  if (gate.kind === "unmapped") {
    return (
      <UnavailablePage
        homeHref={homeHref}
        onBack={() => navigate(homeHref)}
      />
    );
  }
  return <Outlet />;
}
