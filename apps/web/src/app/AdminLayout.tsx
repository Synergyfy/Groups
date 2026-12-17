import {
  Crown,
  FolderKanban,
  LayoutDashboard,
  Mail,
  MapPin,
  ShieldCheck,
  SlidersHorizontal,
  Ticket,
  Users,
} from "lucide-react";
import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import DashboardShell from "./DashboardShell";
import { AdminDataProvider } from "../admin/AdminDataProvider";
import type { NavSection } from "./Sidebar";
import type { BottomNavItem } from "./BottomNav";

const ADMIN_NAV: NavSection[] = [
  {
    title: "Admin Dashboard",
    items: [
      {
        id: "admin.overview",
        to: "/admin/overview",
        label: "Overview",
        icon: <LayoutDashboard className="size-4" />,
        end: true,
      },
      {
        id: "admin.users",
        to: "/admin/users",
        label: "Users",
        icon: <Users className="size-4" />,
        end: true,
      },
      {
        id: "admin.groups",
        to: "/admin/groups",
        label: "Groups",
        icon: <FolderKanban className="size-4" />,
      },
      {
        id: "admin.invitations",
        to: "/admin/invitations",
        label: "Invitations",
        icon: <Mail className="size-4" />,
        end: true,
      },
      {
        id: "admin.locations",
        to: "/admin/locations",
        label: "Locations",
        icon: <MapPin className="size-4" />,
        end: true,
      },
      {
        id: "admin.plans",
        to: "/admin/plans",
        label: "Plans",
        icon: <Crown className="size-4" />,
        end: true,
      },
      {
        id: "admin.access-passes",
        to: "/admin/access-passes",
        label: "Access Passes",
        icon: <Ticket className="size-4" />,
        end: true,
      },
      {
        id: "admin.settings-reports",
        to: "/admin/settings-reports",
        label: "Settings and Reports",
        icon: <SlidersHorizontal className="size-4" />,
        end: true,
      },
      {
        id: "admin.dashboard-access",
        to: "/admin/dashboard-access",
        label: "Dashboard Access",
        icon: <ShieldCheck className="size-4" />,
        end: true,
      },
    ],
  },
];

const ADMIN_BOTTOM_NAV: BottomNavItem[] = [
  { id: "admin.overview", to: "/admin/overview", label: "Overview", icon: <LayoutDashboard className="size-5" /> },
  { id: "admin.users", to: "/admin/users", label: "Users", icon: <Users className="size-5" /> },
  { id: "admin.groups", to: "/admin/groups", label: "Groups", icon: <FolderKanban className="size-5" /> },
  { id: "admin.invitations", to: "/admin/invitations", label: "Invites", icon: <Mail className="size-5" /> },
  { id: "admin.plan", to: "/admin/plans", label: "Plans", icon: <Crown className="size-5" /> },
];

export default function AdminLayout() {
  const { pathname } = useLocation();

  useEffect(() => {
    const section =
      ADMIN_NAV.flatMap((group) => group.items).find(
        (item) =>
          pathname === item.to ||
          (item.to !== "/admin/overview" && pathname.startsWith(`${item.to}/`)),
      )?.label ?? "Admin";
    document.title = `Central Hub Solution | Admin · ${section}`;
  }, [pathname]);

  return (
    <AdminDataProvider>
      <DashboardShell
        sectionLabel="Central Solution Admin"
        nav={ADMIN_NAV}
        bottomNav={ADMIN_BOTTOM_NAV}
        wide
      />
    </AdminDataProvider>
  );
}
