/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  buildNavigation,
  resolveEffectivePageDecision,
  resolveRouteGate,
  resolveRoutePath,
  type DashboardAccessSnapshot,
  type DashboardNavSectionNode,
  type DashboardPageDecision,
  type DashboardRouteGateResult,
  type DashboardStateRecord,
  type DashboardSurface,
} from "@247gbs/dashboard-access";
import {
  ApiError,
  DASHBOARD_PAGE_DISABLED_EVENT,
  errorMessage,
  type DashboardPageDisabledDetail,
} from "../app/api";
import {
  clearAuthSession,
  loginPathForRole,
  readAuthSession,
} from "../app/authSession";
import { dashboardAccessApi } from "./api";

interface DashboardAccessContextValue {
  surface: DashboardSurface;
  snapshot: DashboardAccessSnapshot | null;
  states: DashboardStateRecord[];
  navigation: DashboardNavSectionNode[];
  activePageKey: string | null;
  forcedDeniedPageKey: string | null;
  loading: boolean;
  error: string | null;
  fetchedAt: number | null;
  canAccessPage: (pageKey: string) => boolean;
  getPageDecision: (pageKey: string) => DashboardPageDecision | null;
  getRouteGate: (pathname: string) => DashboardRouteGateResult;
  refresh: () => Promise<boolean>;
}

const DashboardAccessContext =
  createContext<DashboardAccessContextValue | null>(null);

function pollIntervalMs(): number {
  const env = (import.meta.env ?? {}) as unknown as Record<string, string | undefined>;
  const configured = Number(env.VITE_DASHBOARD_ACCESS_POLL_MS ?? 30000);
  return Number.isFinite(configured) && configured >= 5000 ? configured : 30000;
}

export function DashboardAccessProvider({
  surface,
  children,
}: {
  surface: DashboardSurface;
  children: ReactNode;
}) {
  const session = readAuthSession();
  const userKey = `${surface}:${session?.accountId ?? session?.email ?? "anonymous"}`;
  const location = useLocation();
  const navigate = useNavigate();
  const [snapshot, setSnapshot] = useState<DashboardAccessSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [forcedDeniedPageKey, setForcedDeniedPageKey] = useState<string | null>(
    null,
  );
  const mountedRef = useRef(true);
  const inFlightRef = useRef<Promise<boolean> | null>(null);
  const fetchedAtRef = useRef<number | null>(null);
  const redirectingToLoginRef = useRef(false);

  const refresh = useCallback(async (): Promise<boolean> => {
    if (inFlightRef.current) return inFlightRef.current;
    const request = dashboardAccessApi
      .me()
      .then((result) => {
        if (!mountedRef.current) return false;
        if (result.surface !== surface) {
          setError(
            "Your dashboard navigation snapshot does not match this dashboard. Please sign in again.",
          );
          return false;
        }
        const now = Date.now();
        setSnapshot(result);
        setFetchedAt(now);
        fetchedAtRef.current = now;
        setError(null);
        setForcedDeniedPageKey(null);
        redirectingToLoginRef.current = false;
        return true;
      })
      .catch((cause: unknown) => {
        if (!mountedRef.current) return false;
        if (cause instanceof ApiError && cause.status === 401) {
          if (redirectingToLoginRef.current) return false;
          redirectingToLoginRef.current = true;
          clearAuthSession();
          const loginRole = surface === "business" ? "business" : "consumer";
          const next = `${window.location.pathname}${window.location.search}`;
          navigate(`${loginPathForRole(loginRole)}?next=${encodeURIComponent(next)}`, {
            replace: true,
          });
          return false;
        }
        setError(errorMessage(cause));
        return false;
      })
      .finally(() => {
        inFlightRef.current = null;
        if (mountedRef.current) setLoading(false);
      });
    inFlightRef.current = request;
    return request;
  }, [navigate, surface]);

  // Keyed fetch: clear and reload when the authenticated user or audience changes.
  useEffect(() => {
    mountedRef.current = true;
    /* eslint-disable react-hooks/set-state-in-effect */
    setSnapshot(null);
    setFetchedAt(null);
    fetchedAtRef.current = null;
    setForcedDeniedPageKey(null);
    setError(null);
    setLoading(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    void refresh();
    return () => {
      mountedRef.current = false;
    };
  }, [refresh, userKey]);

  // Background refresh policy: poll, focus, online, visibility, bfcache pageshow.
  useEffect(() => {
    const interval = window.setInterval(() => {
      void refresh();
    }, pollIntervalMs());
    const onFocus = () => void refresh();
    const onOnline = () => void refresh();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const onPageShow = () => void refresh();
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [refresh]);

  // Route changes refresh a stale snapshot (> ~5s old).
  useEffect(() => {
    const last = fetchedAtRef.current;
    if (last === null || Date.now() - last > 5000) {
      void refresh();
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setForcedDeniedPageKey(null);
  }, [location.pathname, refresh]);

  // Typed 403 interception: only force-deny when the rejected page matches the
  // current resolved route. Background widget failures for other pages are ignored.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<DashboardPageDisabledDetail>).detail;
      if (!detail || typeof detail.pageKey !== "string") return;
      const currentKey =
        resolveRoutePath(surface, window.location.pathname)?.pageKey ?? null;
      if (currentKey && currentKey === detail.pageKey) {
        setForcedDeniedPageKey(detail.pageKey);
      }
    };
    window.addEventListener(DASHBOARD_PAGE_DISABLED_EVENT, handler);
    return () => {
      window.removeEventListener(DASHBOARD_PAGE_DISABLED_EVENT, handler);
    };
  }, [surface]);

  const states = useMemo(() => snapshot?.states ?? [], [snapshot]);
  const navigation = useMemo(
    () => (snapshot ? buildNavigation(surface, states) : []),
    [snapshot, states, surface],
  );
  const activePageKey = useMemo(
    () => resolveRoutePath(surface, location.pathname)?.pageKey ?? null,
    [location.pathname, surface],
  );

  const getPageDecision = useCallback(
    (pageKey: string): DashboardPageDecision | null => {
      if (!snapshot) return null;
      const decision = resolveEffectivePageDecision(surface, states, pageKey);
      if (!decision) return null;
      if (forcedDeniedPageKey === pageKey && decision.allowed) {
        return {
          ...decision,
          allowed: false,
          reason: "PAGE_DISABLED",
          blockedBy: [...decision.blockedBy, pageKey],
          inheritedBlocked: false,
        };
      }
      return decision;
    },
    [forcedDeniedPageKey, snapshot, states, surface],
  );

  const canAccessPage = useCallback(
    (pageKey: string): boolean => getPageDecision(pageKey)?.allowed ?? false,
    [getPageDecision],
  );

  const getRouteGate = useCallback(
    (pathname: string): DashboardRouteGateResult => {
      const gate = resolveRouteGate(surface, pathname, states);
      if (
        forcedDeniedPageKey &&
        gate.pageKey === forcedDeniedPageKey &&
        gate.allowed &&
        gate.decision
      ) {
        return {
          ...gate,
          kind: "denied",
          allowed: false,
          decision: {
            ...gate.decision,
            allowed: false,
            reason: "PAGE_DISABLED",
            blockedBy: [...gate.decision.blockedBy, forcedDeniedPageKey],
            inheritedBlocked: false,
          },
        };
      }
      return gate;
    },
    [forcedDeniedPageKey, states, surface],
  );

  const value = useMemo<DashboardAccessContextValue>(
    () => ({
      surface,
      snapshot,
      states,
      navigation,
      activePageKey,
      forcedDeniedPageKey,
      loading,
      error,
      fetchedAt,
      canAccessPage,
      getPageDecision,
      getRouteGate,
      refresh,
    }),
    [
      activePageKey,
      canAccessPage,
      error,
      fetchedAt,
      forcedDeniedPageKey,
      getPageDecision,
      getRouteGate,
      loading,
      navigation,
      refresh,
      snapshot,
      states,
      surface,
    ],
  );

  if (loading && !snapshot) {
    return <DashboardAccessLoadingScreen />;
  }

  if (error && !snapshot) {
    return (
      <DashboardAccessErrorScreen
        message={error}
        onRetry={() => {
          setLoading(true);
          void refresh();
        }}
      />
    );
  }

  if (!snapshot) {
    return (
      <DashboardAccessErrorScreen
        message="Dashboard navigation access could not be loaded."
        onRetry={() => {
          setLoading(true);
          void refresh();
        }}
      />
    );
  }

  return (
    <DashboardAccessContext.Provider value={value}>
      {children}
    </DashboardAccessContext.Provider>
  );
}

function DashboardAccessLoadingScreen() {
  return (
    <div
      className="flex min-h-screen bg-ink-950"
      role="status"
      aria-live="polite"
      aria-label="Loading dashboard navigation access"
    >
      <div className="hidden w-64 shrink-0 border-r border-white/10 bg-ink-900/70 p-4 lg:block">
        <div className="h-8 w-32 animate-pulse rounded-lg bg-ink-800" />
        <div className="mt-8 flex flex-col gap-2.5">
          {Array.from({ length: 8 }).map((_, index) => (
            <div
              key={index}
              className="h-9 animate-pulse rounded-xl bg-ink-850"
            />
          ))}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="h-14 border-b border-white/10 bg-ink-900/80" />
        <div className="flex flex-col gap-4 p-6">
          <div className="h-7 w-56 animate-pulse rounded-lg bg-ink-800" />
          <div className="h-28 max-w-3xl animate-pulse rounded-2xl bg-ink-850" />
          <div className="h-48 max-w-4xl animate-pulse rounded-2xl bg-ink-850" />
          <p className="text-xs font-medium text-slate-400">
            Loading dashboard navigation access…
          </p>
        </div>
      </div>
    </div>
  );
}

function DashboardAccessErrorScreen({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-ink-950 px-6">
      <div className="max-w-md rounded-2xl border border-rose-300 bg-ink-900 p-6 text-center shadow-sm">
        <p className="text-sm font-semibold text-white">
          We could not load dashboard access
        </p>
        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          {message} Dashboard pages stay locked until access can be verified.
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 inline-flex h-9 items-center rounded-lg border border-gold-500/40 bg-gold-500/15 px-4 text-xs font-semibold text-gold-300 hover:bg-gold-500/25"
        >
          Try again
        </button>
      </div>
    </div>
  );
}

export function useDashboardAccess(): DashboardAccessContextValue {
  const value = useContext(DashboardAccessContext);
  if (!value) {
    throw new Error(
      "useDashboardAccess must be used inside DashboardAccessProvider",
    );
  }
  return value;
}

export function useOptionalDashboardAccess(): DashboardAccessContextValue | null {
  return useContext(DashboardAccessContext);
}
