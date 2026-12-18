import type { ReactNode } from "react";
import {
  Activity,
  CheckCircle2,
  Circle,
  CircleDot,
  Compass,
  Contact,
  Crown,
  FolderKanban,
  Globe,
  LayoutGrid,
  ListChecks,
  Lock,
  Mail,
  MailOpen,
  MapPin,
  MessageSquare,
  PlusCircle,
  Settings,
  Share2,
  Ticket,
  UserCheck,
  UserCircle,
  Users,
} from "lucide-react";
import {
  getBottomNavPages,
  resolveRoutePath,
  type DashboardNavPageNode,
  type DashboardNavSectionNode,
  type DashboardSurface,
} from "@247gbs/dashboard-access";

const ICONS: Record<string, ReactNode> = {
  users: <Users className="size-4" />,
  "list-checks": <ListChecks className="size-4" />,
  compass: <Compass className="size-4" />,
  "folder-kanban": <FolderKanban className="size-4" />,
  "share-2": <Share2 className="size-4" />,
  "plus-circle": <PlusCircle className="size-4" />,
  "check-circle": <CheckCircle2 className="size-4" />,
  "user-check": <UserCheck className="size-4" />,
  activity: <Activity className="size-4" />,
  contact: <Contact className="size-4" />,
  globe: <Globe className="size-4" />,
  "circle-dot": <CircleDot className="size-4" />,
  mail: <Mail className="size-4" />,
  "mail-open": <MailOpen className="size-4" />,
  "message-square": <MessageSquare className="size-4" />,
  "map-pin": <MapPin className="size-4" />,
  ticket: <Ticket className="size-4" />,
  crown: <Crown className="size-4" />,
  settings: <Settings className="size-4" />,
  "layout-grid": <LayoutGrid className="size-4" />,
  "user-circle": <UserCircle className="size-4" />,
};

export function CatalogIcon({
  name,
  className = "size-4",
}: {
  name: string;
  className?: string;
}) {
  const icon = ICONS[name] ?? <Circle className={className} />;
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${className}`} aria-hidden="true">
      {icon}
    </span>
  );
}

export interface CatalogNavProps {
  surface: DashboardSurface;
  sections: DashboardNavSectionNode[];
  pathname: string;
  onNavigate: (to: string) => void;
}

function navItemClasses(active: boolean, allowed: boolean): string {
  const base =
    "group flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium transition-all lg:text-[13px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-500";
  if (active) {
    return `${base} ${
      allowed
        ? "border-gold-500/30 bg-gold-500/15 font-semibold text-gold-200 shadow-sm shadow-gold-500/10"
        : "border-amber-500/30 bg-amber-500/10 text-amber-800"
    }`;
  }
  return `${base} ${
    allowed
      ? "border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200"
      : "border-transparent text-slate-400/80 hover:bg-white/5 hover:text-slate-200"
  } ${allowed ? "" : "opacity-70"}`;
}

function NavPageAnchor({
  surface,
  page,
  activePageKey,
  onNavigate,
  depth = 0,
}: {
  surface: DashboardSurface;
  page: DashboardNavPageNode;
  activePageKey: string | null;
  onNavigate: (to: string) => void;
  depth?: number;
}) {
  const active = activePageKey === page.key;
  return (
    <li>
      <a
        href={page.href}
        onClick={(event) => {
          event.preventDefault();
          onNavigate(page.href);
        }}
        data-nav-key={page.key}
        data-dashboard-disabled={page.allowed ? undefined : "true"}
        data-dashboard-section={page.sectionKey}
        aria-label={
          page.allowed ? page.label : `${page.label} — unavailable, open for details`
        }
        title={
          page.allowed
            ? undefined
            : "Unavailable — open to see the access message"
        }
        className={`${navItemClasses(active, page.allowed)} ${depth > 0 ? "ml-4" : ""}`}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <CatalogIcon name={page.icon} className="size-4" />
          <span className="truncate">{page.label}</span>
        </span>
        {!page.allowed && (
          <Lock
            className="size-3.5 shrink-0 text-amber-700"
            aria-hidden="true"
          />
        )}
      </a>
      {page.children.length > 0 && (
        <ul className="mt-1.5 flex flex-col gap-1.5">
          {page.children.map((child) => (
            <NavPageAnchor
              key={child.key}
              surface={surface}
              page={child}
              activePageKey={activePageKey}
              onNavigate={onNavigate}
              depth={depth + 1}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** Pure presentational sidebar used by the live dashboard and preview simulator. */
export function CatalogSidebar({
  surface,
  sections,
  pathname,
  onNavigate,
}: CatalogNavProps) {
  const activePageKey = resolveRoutePath(surface, pathname)?.pageKey ?? null;
  return (
    <nav className="flex flex-col gap-6 p-4" aria-label="Main navigation">
      {sections.map((section) => (
        <div
          key={section.key}
          data-section-key={section.key}
          data-section-available={section.allowed ? "true" : "false"}
          className="flex flex-col"
        >
          {section.label && (
            <div className="mb-2.5 flex items-center justify-between gap-2 px-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {section.label}
              </p>
              {!section.allowed && (
                <span
                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700"
                  title="Section turned off"
                >
                  <Lock className="size-3" aria-hidden="true" />
                  Off
                </span>
              )}
            </div>
          )}
          <ul className="flex flex-col gap-2">
            {section.pages.map((page) => (
              <NavPageAnchor
                key={page.key}
                surface={surface}
                page={page}
                activePageKey={activePageKey}
                onNavigate={onNavigate}
              />
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export interface CatalogBottomNavProps extends CatalogNavProps {
  onMore: () => void;
  /** Mobile app hides the bottom bar on desktop; preview modes control visibility explicitly. */
  hideOnDesktop?: boolean;
  /** Preview mobile mode renders the bar inline instead of fixed to the iframe viewport. */
  fixed?: boolean;
}

/** Pure presentational mobile bottom nav. Disabled entries stay present and clickable. */
export function CatalogBottomNav({
  surface,
  sections,
  pathname,
  onNavigate,
  onMore,
  hideOnDesktop = true,
  fixed = true,
}: CatalogBottomNavProps) {
  const activePageKey = resolveRoutePath(surface, pathname)?.pageKey ?? null;
  const items = getBottomNavPages(sections);
  return (
    <nav
      aria-label="Primary"
      className={`${fixed ? "fixed inset-x-0 bottom-0 z-40" : "relative z-10"} border-t border-white/10 bg-ink-900/95 backdrop-blur ${
        hideOnDesktop ? "lg:hidden" : ""
      }`}
    >
      <ul className="mx-auto flex max-w-lg items-stretch">
        {items.map((item) => {
          const active = activePageKey === item.key;
          return (
            <li key={item.key} className="min-w-0 flex-1">
              <a
                href={item.href}
                onClick={(event) => {
                  event.preventDefault();
                  onNavigate(item.href);
                }}
                data-nav-key={item.key}
                data-dashboard-disabled={item.allowed ? undefined : "true"}
                aria-label={
                  item.allowed
                    ? item.mobileLabel
                    : `${item.mobileLabel} — unavailable, open for details`
                }
                className={`flex min-h-14 flex-col items-center justify-center gap-1 px-1 pb-[max(0.35rem,env(safe-area-inset-bottom))] pt-2 text-[10px] font-medium transition-colors ${
                  active
                    ? item.allowed
                      ? "text-gold-300"
                      : "text-amber-700"
                    : "text-slate-400 hover:text-slate-200"
                } ${item.allowed ? "" : "opacity-70"}`}
              >
                <span className="flex size-5 items-center justify-center" aria-hidden="true">
                  <CatalogIcon name={item.icon} className="size-5" />
                </span>
                <span className="flex max-w-full items-center gap-1 truncate">
                  <span className="truncate">{item.mobileLabel}</span>
                  {!item.allowed && <Lock className="size-2.5 shrink-0" aria-hidden="true" />}
                </span>
              </a>
            </li>
          );
        })}
        <li className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onMore}
            className="flex min-h-14 w-full flex-col items-center justify-center gap-1 px-1 pb-[max(0.35rem,env(safe-area-inset-bottom))] pt-2 text-[10px] font-medium text-slate-400 transition-colors hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-gold-500"
          >
            <span className="flex size-5 items-center justify-center" aria-hidden="true">
              <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="12" r="2" />
                <circle cx="12" cy="12" r="2" />
                <circle cx="19" cy="12" r="2" />
              </svg>
            </span>
            <span>More</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}

/** Pure presentational mobile drawer content (used inside a BottomSheet). */
export function CatalogMobileDrawer(props: CatalogNavProps) {
  return <CatalogSidebar {...props} />;
}
