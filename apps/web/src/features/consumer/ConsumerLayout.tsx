import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Bell, LogOut } from "lucide-react";
import { useConsumerData } from "../../consumer/ConsumerDataProvider";
import { readParticipantSession, clearAuthSession } from "../../app/authSession";
import { authApi } from "../../app/api";
import { useDashboardAccess } from "../../dashboard-access/DashboardAccessProvider";
import {
  CatalogBottomNav,
  CatalogSidebar,
} from "../../dashboard-access/CatalogNav";
import DashboardAccessOutlet from "../../dashboard-access/DashboardAccessOutlet";
import BottomSheet from "../../components/ui/BottomSheet";

export default function ConsumerLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const session = readParticipantSession();
  const { invitations, profile } = useConsumerData();
  const { navigation } = useDashboardAccess();
  const [menuOpen, setMenuOpen] = useState(false);

  const consumerName =
    profile?.name ||
    (session?.role === "consumer" ? session.name : undefined) ||
    "Member";

  const pendingInvites = invitations.filter(
    (inv) => inv.kind === "invite" && inv.status === "pending",
  );

  const handleSignOut = async () => {
    try {
      await authApi.logout();
    } finally {
      clearAuthSession();
      navigate("/");
    }
  };

  const navigateCatalog = (to: string) => {
    setMenuOpen(false);
    navigate(to);
  };

  return (
    <div className="flex min-h-screen bg-ink-950 text-white">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-white/10 bg-ink-900/60 backdrop-blur md:flex">
        {/* Brand Header */}
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <svg viewBox="0 0 32 32" className="size-8 shrink-0" aria-label="CHS Groups">
            <circle cx="16" cy="16" r="15" fill="#0a0f1c" stroke="#e6a92b" strokeWidth="2" />
            <circle cx="16" cy="16" r="8" fill="none" stroke="#f2c15c" strokeWidth="1.5" strokeDasharray="3 3" />
            <circle cx="16" cy="16" r="3.5" fill="#e6a92b" />
          </svg>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold tracking-tight text-white">CHS Groups</p>
            <p className="truncate text-[10px] font-medium text-gold-300/90">Consumer Space</p>
          </div>
        </div>

        {/* Sidebar Nav */}
        <div className="flex flex-1 flex-col overflow-y-auto">
          <CatalogSidebar
            surface="consumer"
            sections={navigation}
            pathname={location.pathname}
            onNavigate={navigateCatalog}
          />
        </div>

        {/* Profile Footer */}
        <div className="border-t border-white/10 p-4">
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-white">{consumerName}</p>
              <p className="text-[10px] text-slate-500">Consumer Member</p>
            </div>
            <button
              type="button"
              onClick={handleSignOut}
              title="Sign out"
              className="cursor-pointer rounded-lg p-2 text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main content container */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        <header className="flex items-center justify-between border-b border-white/10 bg-ink-900/70 px-4 py-3 backdrop-blur md:hidden">
          <a
            href="/consumer"
            onClick={(event) => {
              event.preventDefault();
              navigateCatalog("/consumer");
            }}
            className="flex items-center gap-2.5"
          >
            <svg viewBox="0 0 32 32" className="size-6 shrink-0" aria-label="CHS Groups">
              <circle cx="16" cy="16" r="15" fill="#0a0f1c" stroke="#e6a92b" strokeWidth="2" />
              <circle cx="16" cy="16" r="3.5" fill="#e6a92b" />
            </svg>
            <span className="text-xs font-bold text-white">CHS Groups</span>
          </a>

          <div className="flex items-center gap-3">
            {pendingInvites.length > 0 && (
              <a
                href="/consumer/invitations"
                onClick={(event) => {
                  event.preventDefault();
                  navigateCatalog("/consumer/invitations");
                }}
                className="flex items-center gap-1 rounded-full bg-gold-500/15 px-2.5 py-1 text-[11px] font-semibold text-gold-300"
              >
                <Bell className="size-3 text-gold-400" />
                <span>{pendingInvites.length}</span>
              </a>
            )}
            <button
              type="button"
              onClick={handleSignOut}
              className="cursor-pointer text-xs text-slate-400 hover:text-white"
            >
              Sign out
            </button>
          </div>
        </header>

        {/* Mobile bottom navigation + More sheet */}
        <CatalogBottomNav
          surface="consumer"
          sections={navigation}
          pathname={location.pathname}
          onNavigate={navigateCatalog}
          onMore={() => setMenuOpen(true)}
        />

        {/* Page Content */}
        <main className="flex-1 overflow-y-auto px-4 py-5 pb-24 md:px-7 md:py-6 md:pb-6">
          <DashboardAccessOutlet />
        </main>
      </div>

      <BottomSheet
        open={menuOpen}
        title="Menu"
        onClose={() => setMenuOpen(false)}
      >
        <CatalogSidebar
          surface="consumer"
          sections={navigation}
          pathname={location.pathname}
          onNavigate={navigateCatalog}
        />
      </BottomSheet>
    </div>
  );
}
