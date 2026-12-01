import {
  CircleDot,
  Compass,
  Contact,
  Crown,
  FolderKanban,
  Globe,
  ListChecks,
  Mail,
  MapPin,
  MessageSquare,
  Settings,
  Ticket,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import DashboardShell from "./DashboardShell";
import type { NavSection } from "./Sidebar";
import type { BottomNavItem } from "./BottomNav";
import { useAppState } from "../store/selectors";

// Business data (profile, plan, groups, invitations, …) is hydrated by
// <BusinessDataProvider> before this layout renders.

const BUSINESS_NAV: NavSection[] = [
  {
    title: "Groups",
    items: [
      {
        id: "nav.groups.overview",
        to: "/business/groups",
        label: "Overview",
        icon: <Users className="size-4" />,
        end: true,
      },
      {
        id: "nav.groups.required",
        to: "/business/groups/required",
        label: "Required Groups",
        icon: <ListChecks className="size-4" />,
        end: true,
      },
      {
        id: "nav.groups.explore",
        to: "/business/groups/explore",
        label: "Explore Groups",
        icon: <Compass className="size-4" />,
        end: true,
      },
      {
        id: "nav.groups.mine",
        to: "/business/groups/mine",
        label: "My Groups",
        icon: <FolderKanban className="size-4" />,
        end: true,
      },
    ],
  },
  {
    title: "Network",
    items: [
      {
        id: "nav.contacts",
        to: "/business/contacts",
        label: "Contacts",
        icon: <Contact className="size-4" />,
        end: true,
      },
      {
        id: "nav.network.lists",
        to: "/business/network/lists",
        label: "Network Lists",
        icon: <Globe className="size-4" />,
        end: true,
      },
      {
        id: "nav.circles",
        to: "/business/circles",
        label: "Circles",
        icon: <CircleDot className="size-4" />,
        end: true,
      },
      {
        id: "nav.invitations",
        to: "/business/invitations",
        label: "Invitations",
        icon: <Mail className="size-4" />,
        end: true,
      },
      {
        id: "nav.messages",
        to: "/business/messages",
        label: "Messages",
        icon: <MessageSquare className="size-4" />,
        end: true,
      },
    ],
  },
  {
    title: "Central Solution",
    items: [
      {
        id: "nav.community",
        to: "/business/community",
        label: "National Community",
        icon: <Users className="size-4" />,
        end: true,
      },
      {
        id: "nav.location",
        to: "/business/location",
        label: "My Location",
        icon: <MapPin className="size-4" />,
        end: true,
      },
      // {
      //   to: "/business/campaigns",
      //   label: "Campaigns",
      //   icon: <Megaphone className="size-4" />,
      //   end: true,
      // },
      // { to: "/business/rewards", label: "Rewards", icon: <Gift className="size-4" />, end: true },
      {
        id: "nav.access-passes",
        to: "/business/access-passes",
        label: "Access Passes",
        icon: <Ticket className="size-4" />,
        end: true,
      },
      {
        id: "nav.plan",
        to: "/business/plan",
        label: "Plan",
        icon: <Crown className="size-4" />,
        end: true,
      },
      {
        id: "nav.settings",
        to: "/business/settings",
        label: "Account Settings",
        icon: <Settings className="size-4" />,
        end: true,
      },
    ],
  },
];

const PLAN_ONLY_NAV: NavSection[] = [
  {
    title: "Plan",
    items: [
      {
        id: "nav.plan",
        to: "/business/plan",
        label: "Choose a plan",
        icon: <Crown className="size-4" />,
        end: true,
      },
      {
        id: "nav.access-passes",
        to: "/business/access-passes",
        label: "Access passes",
        icon: <Ticket className="size-4" />,
        end: true,
      },
    ],
  },
];

const BUSINESS_BOTTOM_NAV: BottomNavItem[] = [
  { id: "nav.mobile.groups", to: "/business/groups", label: "Group", icon: <Users className="size-5" />, end: true },
  { id: "nav.mobile.explore", to: "/business/groups/explore", label: "Explore", icon: <Compass className="size-5" />, end: true },
  { id: "nav.mobile.circles", to: "/business/circles", label: "Circle", icon: <CircleDot className="size-5" />, end: true },
];

/** Hide navigation entries a pass has disabled. */
function filterNav(
  sections: NavSection[],
  disabled: Set<string>,
): NavSection[] {
  if (disabled.size === 0) return sections;
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !disabled.has(item.id)),
    }))
    .filter((section) => section.items.length > 0);
}

export default function BusinessLayout() {
  const { adminConfig, plan } = useAppState();
  const location = useLocation();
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

  // A locked business can still choose a plan or buy/redeem an access pass.
  if (!entered && !onPlanPage && !onAccessPassesPage) {
    return <Navigate to={planPath} replace />;
  }

  const disabledNav = new Set(
    plan.accessSource === "access_pass" ? (plan.disabledNavIds ?? []) : [],
  );
  const nav = filterNav(entered ? BUSINESS_NAV : PLAN_ONLY_NAV, disabledNav);
  const bottomNav = entered
    ? BUSINESS_BOTTOM_NAV.filter((item) => !disabledNav.has(item.id))
    : undefined;

  return (
    <DashboardShell
      sectionLabel={
        entered
          ? "Business Dashboard"
          : onAccessPassesPage
            ? "Access passes"
            : "Plan"
      }
      nav={nav}
      bottomNav={bottomNav}
      wide
    />
  );
}
