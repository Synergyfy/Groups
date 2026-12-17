import { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import type {
  DashboardNavPageNode,
  DashboardNavSectionNode,
} from "@247gbs/dashboard-access";
import DashboardShell from "./DashboardShell";
import { useAppState } from "../store/selectors";
import { useDashboardAccess } from "../dashboard-access/DashboardAccessProvider";

// Business data (profile, plan, groups, invitations, …) is hydrated by
// <BusinessDataProvider> before this layout renders.

function planOnlyNavigation(
  sections: DashboardNavSectionNode[],
): DashboardNavSectionNode[] {
  const pages: DashboardNavPageNode[] = [];
  for (const section of sections) {
    for (const page of section.pages) {
      if (
        page.key === "business.plan" ||
        page.key === "business.access-passes"
      ) {
        pages.push({
          ...page,
          children: [],
          bottomNav: false,
        });
      }
    }
  }
  return [
    {
      key: "business.plan-only",
      label: "Plan",
      description: "Choose a plan or redeem an access pass.",
      allowed: true,
      coreLocked: true,
      disableable: false,
      pages,
    },
  ];
}

export default function BusinessLayout() {
  const { adminConfig, plan } = useAppState();
  const location = useLocation();
  const { navigation } = useDashboardAccess();
  const rules = adminConfig.groupCreationRules;
  // Re-check the time-based expiry while the business is sitting on a page so
  // they are moved back to the plan page as soon as access lapses.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // An active plan is required before any dashboard page. Paid access and the
  // accepted agreement are additional gates on top of the active plan — but a
  // Central Hub membership, access pass or trial already covers both.
  const accessExpired =
    plan.status === "Expired" ||
    (plan.accessExpiresAt
      ? new Date(plan.accessExpiresAt).getTime() <= now
      : false);
  const hasActivePlan = plan.status === "Active" && !accessExpired;
  const centralAccess =
    plan.accessSource !== undefined && plan.accessSource !== "local";
  const entered =
    hasActivePlan &&
    (centralAccess ||
      (plan.agreementAccepted &&
        (!rules.requirePaidAccess || plan.paid)));
  const planPath = "/business/plan";
  const accessPassesPath = "/business/access-passes";
  const onPlanPage =
    location.pathname === planPath ||
    location.pathname.startsWith(`${planPath}/`);
  const onAccessPassesPage =
    location.pathname === accessPassesPath ||
    location.pathname.startsWith(`${accessPassesPath}/`);

  const nav = entered ? navigation : planOnlyNavigation(navigation);

  // A locked business can still choose a plan or buy/redeem an access pass.
  if (!entered && !onPlanPage && !onAccessPassesPage) {
    return <Navigate to={planPath} replace />;
  }

  return (
    <DashboardShell
      sectionLabel={
        entered
          ? "Business Dashboard"
          : onAccessPassesPage
            ? "Access passes"
            : "Plan"
      }
      catalogNav={{ surface: "business", sections: nav }}
      showBottomNav={entered}
      wide
    />
  );
}
