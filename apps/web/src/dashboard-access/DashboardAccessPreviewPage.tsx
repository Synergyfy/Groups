import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Monitor, Search, ShieldCheck, Smartphone } from "lucide-react";
import {
  DASHBOARD_CATALOG,
  buildNavigation,
  getResolvedCatalogPage,
  getResolvedCatalogSection,
  normalizePathname,
  resolveRouteGate,
  type DashboardNavSectionNode,
  type DashboardStateRecord,
  type DashboardSurface,
} from "@247gbs/dashboard-access";
import { dashboardAccessApi } from "./api";
import AccessDenied, { UnavailablePage } from "./AccessDenied";
import {
  CatalogBottomNav,
  CatalogIcon,
  CatalogSidebar,
} from "./CatalogNav";
import BottomSheet from "../components/ui/BottomSheet";

type PreviewViewport = "desktop" | "mobile";
type PreviewStatus = "verifying" | "ready" | "invalid";

interface PreviewDraftMessage {
  type: "dashboard-access:draft";
  surface: DashboardSurface;
  states: DashboardStateRecord[];
  viewport: PreviewViewport;
}

function defaultHref(surface: DashboardSurface): string {
  return DASHBOARD_CATALOG[surface].sections[0]?.pages[0]?.href ??
    (surface === "business" ? "/business/groups" : "/consumer");
}

function adminOrigins(): Set<string> {
  const env = (import.meta.env ?? {}) as unknown as Record<string, string | undefined>;
  const configured = String(env.VITE_DASHBOARD_ACCESS_ADMIN_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  if (configured.length > 0) return new Set(configured);
  return new Set([window.location.origin]);
}

function parentOrigin(): string {
  const allowed = adminOrigins();
  try {
    const referrerOrigin = new URL(document.referrer).origin;
    if (allowed.has(referrerOrigin)) return referrerOrigin;
  } catch {
    // ignore missing/invalid referrer
  }
  const first = [...allowed][0];
  return first ?? window.location.origin;
}

function sanitizeStates(
  surface: DashboardSurface,
  raw: unknown,
): DashboardStateRecord[] | null {
  if (!Array.isArray(raw) || raw.length > 1000) return null;
  const result: DashboardStateRecord[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") return null;
    const value = entry as Record<string, unknown>;
    if (value.surface !== surface) return null;
    if (value.entityType !== "section" && value.entityType !== "page") {
      return null;
    }
    if (typeof value.entityKey !== "string" || !value.entityKey) return null;
    if (typeof value.enabled !== "boolean") return null;
    if (value.entityType === "section") {
      if (!getResolvedCatalogSection(surface, value.entityKey)) return null;
    } else if (!getResolvedCatalogPage(surface, value.entityKey)) {
      return null;
    }
    result.push({
      surface,
      entityType: value.entityType,
      entityKey: value.entityKey,
      enabled: value.enabled,
    });
  }
  return result;
}

function parseDraftMessage(
  data: unknown,
): PreviewDraftMessage | null {
  if (!data || typeof data !== "object") return null;
  const value = data as Record<string, unknown>;
  if (value.type !== "dashboard-access:draft") return null;
  if (value.surface !== "business" && value.surface !== "consumer") return null;
  const surface = value.surface;
  const states = sanitizeStates(surface, value.states);
  if (!states) return null;
  const viewport =
    value.viewport === "mobile" ? "mobile" : value.viewport === "desktop" ? "desktop" : null;
  if (!viewport) return null;
  return {
    type: "dashboard-access:draft",
    surface,
    states,
    viewport,
  };
}

export default function DashboardAccessPreviewPage() {
  const [token] = useState<string | null>(() => {
    // Read the preview token before effects scrub the fragment from history.
    const hash = window.location.hash;
    return new URLSearchParams(hash.replace(/^#/, "")).get("token");
  });
  const [status, setStatus] = useState<PreviewStatus>(() =>
    token ? "verifying" : "invalid",
  );
  const [surface, setSurface] = useState<DashboardSurface>("business");
  const [states, setStates] = useState<DashboardStateRecord[]>([]);
  const [viewport, setViewport] = useState<PreviewViewport>("desktop");
  const [pathname, setPathname] = useState(() => defaultHref("business"));
  const [urlInput, setUrlInput] = useState(() => defaultHref("business"));
  const [menuOpen, setMenuOpen] = useState(false);
  const surfaceRef = useRef<DashboardSurface>("business");

  useEffect(() => {
    document.title = "Preview · Dashboard Access";
    let meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "robots";
      document.head.appendChild(meta);
    }
    meta.content = "noindex,nofollow";
    return () => {
      meta?.remove();
    };
  }, []);

  useEffect(() => {
    // Scrub the token from the URL fragment/history.
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}`,
    );
    if (!token) {
      return;
    }
    let active = true;
    dashboardAccessApi
      .verifyPreviewToken(token)
      .then(() => {
        if (active) setStatus("ready");
      })
      .catch(() => {
        if (active) setStatus("invalid");
      });
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    if (status !== "ready") return;
    const allowed = adminOrigins();
    const target = parentOrigin();

    const onMessage = (event: MessageEvent) => {
      if (!allowed.has(event.origin)) return;
      if (event.source !== window.parent) return;
      const draft = parseDraftMessage(event.data);
      if (!draft) return;
      if (surfaceRef.current !== draft.surface) {
        const nextPath = defaultHref(draft.surface);
        surfaceRef.current = draft.surface;
        setPathname(nextPath);
        setUrlInput(nextPath);
      }
      setSurface(draft.surface);
      setStates(draft.states);
      setViewport(draft.viewport);
    };

    window.addEventListener("message", onMessage);
    window.parent.postMessage(
      { type: "dashboard-access:preview-ready", scope: "preview" },
      target,
    );
    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, [status]);

  const navigation = useMemo<DashboardNavSectionNode[]>(
    () => buildNavigation(surface, states),
    [states, surface],
  );

  const gate = useMemo(
    () => resolveRouteGate(surface, pathname, states),
    [pathname, states, surface],
  );

  const navigatePreview = (to: string) => {
    const next = normalizePathname(to);
    setPathname(next);
    setUrlInput(next);
    setMenuOpen(false);
  };

  const submitDirectUrl = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    const next = normalizePathname(
      trimmed.startsWith("/") ? trimmed : `/${trimmed}`,
    );
    setPathname(next);
    setUrlInput(next);
  };

  if (status === "verifying") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink-950 px-4">
        <div className="flex flex-col items-center gap-3 text-center">
          <span className="size-8 animate-spin rounded-full border-2 border-gold-500/30 border-t-gold-400" />
          <p className="text-xs font-medium text-slate-400">
            Verifying preview link…
          </p>
        </div>
      </div>
    );
  }

  if (status === "invalid") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink-950 px-4">
        <div
          role="alert"
          className="max-w-sm rounded-2xl border border-rose-300 bg-ink-900 p-6 text-center shadow-sm"
        >
          <p className="text-sm font-bold text-white">
            Preview link is invalid or expired
          </p>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            Open the preview from the admin Dashboard Access editor to get a
            fresh short-lived preview token.
          </p>
        </div>
      </div>
    );
  }

  const homeHref = defaultHref(surface);
  const pageContent =
    gate.kind === "allowed" && gate.pageKey ? (
      <PreviewPagePlaceholder surface={surface} pageKey={gate.pageKey} />
    ) : gate.kind === "denied" ? (
      <AccessDenied
        pageLabel={gate.pageLabel}
        homeHref={homeHref}
        onBack={() => navigatePreview(homeHref)}
      />
    ) : (
      <UnavailablePage
        homeHref={homeHref}
        onBack={() => navigatePreview(homeHref)}
        kind="unmapped"
      />
    );

  return (
    <div className="min-h-screen bg-ink-950 text-white" data-testid="preview-root">
      <div className="border-b border-white/10 bg-ink-900/90 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-[1400px] flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-gold-300" aria-hidden="true" />
              <span className="text-xs font-bold text-white">
                Data-free preview
              </span>
              <span className="rounded-full border border-white/10 bg-ink-850 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                {DASHBOARD_CATALOG[surface].label} · {viewport}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  viewport === "mobile"
                    ? "bg-info-500/10 text-info-600"
                    : "bg-gold-500/15 text-gold-300"
                }`}
              >
                {viewport === "mobile" ? (
                  <Smartphone className="size-3" aria-hidden="true" />
                ) : (
                  <Monitor className="size-3" aria-hidden="true" />
                )}
                {viewport === "mobile" ? "Mobile" : "Desktop"}
              </span>
            </div>
            <span className="text-[10px] text-slate-400">
              No real account data is loaded in preview.
            </span>
          </div>

          <form
            onSubmit={submitDirectUrl}
            className="flex flex-wrap items-center gap-2"
          >
            <label
              htmlFor="preview-direct-url"
              className="text-[11px] font-semibold text-slate-500"
            >
              Simulate direct URL
            </label>
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <div className="relative flex min-w-0 flex-1 items-center">
                <Search
                  className="pointer-events-none absolute left-3 size-3.5 text-slate-500"
                  aria-hidden="true"
                />
                <input
                  id="preview-direct-url"
                  data-testid="preview-direct-url"
                  value={urlInput}
                  onChange={(event) => setUrlInput(event.target.value)}
                  placeholder="/business/contacts"
                  className="h-9 w-full min-w-0 rounded-lg border border-white/10 bg-ink-900 pl-8 pr-3 text-xs text-slate-200 outline-none focus:border-gold-500/50 focus:ring-2 focus:ring-gold-500/20"
                />
              </div>
              <button
                type="submit"
                data-testid="preview-direct-url-go"
                className="inline-flex h-9 shrink-0 items-center rounded-lg border border-gold-500/40 bg-gold-500/15 px-3 text-xs font-semibold text-gold-300 hover:bg-gold-500/25"
              >
                Go
              </button>
            </div>
            <span
              data-testid="preview-current-path"
              className="max-w-full truncate rounded-lg bg-ink-850 px-2 py-1 font-mono text-[10px] text-slate-500"
            >
              {pathname}
            </span>
          </form>
        </div>
      </div>

      {viewport === "desktop" ? (
        <div
          data-testid="preview-desktop-layout"
          className="mx-auto flex min-h-[calc(100vh-96px)] w-full max-w-[1400px]"
        >
          <aside className="w-64 shrink-0 border-r border-white/10 bg-ink-900/70">
            <CatalogSidebar
              surface={surface}
              sections={navigation}
              pathname={pathname}
              onNavigate={navigatePreview}
            />
          </aside>
          <main className="min-w-0 flex-1 p-5 lg:p-6">
            <div className="mb-4 text-[11px] text-slate-500">
              Desktop preview · {DASHBOARD_CATALOG[surface].label} dashboard
            </div>
            {pageContent}
          </main>
        </div>
      ) : (
        <div
          data-testid="preview-mobile-layout"
          className="mx-auto flex min-h-[calc(100vh-96px)] w-full max-w-[420px] flex-col border-x border-white/10 bg-ink-900 shadow-sm"
        >
          <header className="flex items-center justify-between border-b border-white/10 bg-ink-900/70 px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-white">CHS Groups</span>
              <span className="rounded-full bg-ink-850 px-2 py-0.5 text-[10px] text-slate-500">
                Mobile preview
              </span>
            </div>
            <span className="text-[10px] text-slate-400">
              {DASHBOARD_CATALOG[surface].label}
            </span>
          </header>
          <main className="flex-1 p-4 pb-6">{pageContent}</main>
          <CatalogBottomNav
            surface={surface}
            sections={navigation}
            pathname={pathname}
            onNavigate={navigatePreview}
            onMore={() => setMenuOpen(true)}
            hideOnDesktop={false}
            fixed={false}
          />
        </div>
      )}

      {viewport === "mobile" && (
        <BottomSheet
          open={menuOpen}
          title="Menu"
          onClose={() => setMenuOpen(false)}
        >
          <CatalogSidebar
            surface={surface}
            sections={navigation}
            pathname={pathname}
            onNavigate={navigatePreview}
          />
        </BottomSheet>
      )}
    </div>
  );
}

function PreviewPagePlaceholder({
  surface,
  pageKey,
}: {
  surface: DashboardSurface;
  pageKey: string;
}) {
  const page = getResolvedCatalogPage(surface, pageKey);
  if (!page) return null;
  return (
    <section
      data-testid="preview-page-placeholder"
      data-page-key={pageKey}
      className="flex flex-col gap-5 rounded-2xl border border-white/10 bg-ink-900 p-5 shadow-sm sm:p-6"
    >
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-gold-500/30 bg-gold-500/10 text-gold-300">
          <CatalogIcon name={page.page.icon} className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            {page.section.label} · preview placeholder
          </p>
          <h1 className="mt-0.5 text-lg font-bold text-white sm:text-xl">
            {page.page.label}
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            {page.page.description}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, index) => (
          <div
            key={index}
            className="h-20 animate-pulse rounded-xl border border-white/10 bg-ink-850"
          />
        ))}
      </div>
      <div className="flex flex-col gap-2.5 rounded-xl border border-dashed border-white/15 bg-ink-850/60 p-4">
        <div className="h-3 w-2/5 animate-pulse rounded bg-ink-800" />
        <div className="h-3 w-4/5 animate-pulse rounded bg-ink-800" />
        <div className="h-3 w-3/5 animate-pulse rounded bg-ink-800" />
        <p className="pt-1 text-[11px] text-slate-400">
          This is a data-free preview placeholder for{" "}
          <span className="font-mono text-slate-500">{pageKey}</span>. No real
          account data is fetched or displayed.
        </p>
      </div>
    </section>
  );
}
