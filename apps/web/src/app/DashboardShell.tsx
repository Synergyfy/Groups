import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import TopBar from "./TopBar";
import Sidebar, { type NavSection } from "./Sidebar";
import BottomNav, { type BottomNavItem } from "./BottomNav";
import JourneyRail from "../journey/JourneyRail";
import TourOverlay from "../journey/TourOverlay";
import { useJourney } from "../journey/context";
import BottomSheet from "../components/ui/BottomSheet";
import {
  CatalogBottomNav,
  CatalogMobileDrawer,
  CatalogSidebar,
} from "../dashboard-access/CatalogNav";
import DashboardAccessOutlet from "../dashboard-access/DashboardAccessOutlet";
import type {
  DashboardNavSectionNode,
  DashboardSurface,
} from "@247gbs/dashboard-access";

function JourneyRecorder({ enabled }: { enabled: boolean }) {
  const location = useLocation();
  const { recordVisit } = useJourney();

  useEffect(() => {
    if (!enabled) return;
    recordVisit(location.pathname);
  }, [location.pathname, recordVisit, enabled]);

  return null;
}

interface DashboardShellProps {
  sectionLabel: string;
  /** Legacy admin navigation (admin is exempt from audience access gates). */
  nav?: NavSection[];
  bottomNav?: BottomNavItem[];
  /** Resolved catalog navigation for business/consumer dashboards. */
  catalogNav?: {
    surface: DashboardSurface;
    sections: DashboardNavSectionNode[];
  };
  showBottomNav?: boolean;
  /** Dashboards span the viewport so the sidebar sits flush against the left edge. */
  wide?: boolean;
}

export default function DashboardShell({
  sectionLabel,
  nav,
  bottomNav,
  catalogNav,
  showBottomNav = true,
  wide = false,
}: DashboardShellProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const pathname = location.pathname;
  // The admin experience deliberately has no guided journey or page tour —
  // guidance there is delivered inline as tooltips and field descriptions.
  // The plan gate is a single-task flow and has no dashboard tour either.
  const showJourney =
    !pathname.startsWith("/admin") &&
    !pathname.startsWith("/business/plan") &&
    !pathname.startsWith("/business/access-passes");

  const navigateCatalog = (to: string) => {
    setMenuOpen(false);
    navigate(to);
  };

  return (
    <div className="flex min-h-screen flex-col overflow-x-clip">
      <JourneyRecorder enabled={showJourney} />
      <TopBar sectionLabel={sectionLabel} wide={wide} />

      <div
        className={
          wide
            ? "flex w-full flex-1"
            : "mx-auto flex w-full max-w-[1440px] flex-1"
        }
      >
        <aside
          data-tour="nav"
          className="hidden w-64 shrink-0 border-r border-white/10 bg-ink-950/60 lg:sticky lg:top-[3.75rem] lg:block lg:h-[calc(100vh-3.75rem)] lg:overflow-y-auto"
        >
          {catalogNav ? (
            <CatalogSidebar
              surface={catalogNav.surface}
              sections={catalogNav.sections}
              pathname={pathname}
              onNavigate={navigateCatalog}
            />
          ) : (
            <Sidebar sections={nav ?? []} onNavigate={() => setMenuOpen(false)} />
          )}
          {showJourney && <JourneyRail />}
        </aside>

        <main className="flex min-w-0 flex-1 flex-col gap-4 p-4 pb-28 lg:p-6 lg:pb-6">
          <DashboardAccessOutlet />
        </main>
      </div>

      {showBottomNav && catalogNav && (
        <CatalogBottomNav
          surface={catalogNav.surface}
          sections={catalogNav.sections}
          pathname={pathname}
          onNavigate={navigateCatalog}
          onMore={() => setMenuOpen(true)}
        />
      )}
      {!catalogNav && bottomNav && (
        <BottomNav items={bottomNav} onMore={() => setMenuOpen(true)} />
      )}

      <BottomSheet
        open={menuOpen}
        title="Menu"
        onClose={() => setMenuOpen(false)}
      >
        {catalogNav ? (
          <CatalogMobileDrawer
            surface={catalogNav.surface}
            sections={catalogNav.sections}
            pathname={pathname}
            onNavigate={navigateCatalog}
          />
        ) : (
          <Sidebar sections={nav ?? []} onNavigate={() => setMenuOpen(false)} />
        )}
        {showJourney && <JourneyRail />}
      </BottomSheet>

      {showJourney && <TourOverlay />}
    </div>
  );
}
