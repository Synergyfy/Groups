import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  History,
  LoaderCircle,
  Lock,
  Monitor,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import {
  DASHBOARD_CATALOG,
  DASHBOARD_SURFACE_KEYS,
  applyChanges,
  getResolvedCatalogPage,
  getResolvedCatalogSection,
  resolveEffectivePageDecision,
  type DashboardChangeInput,
  type DashboardAdminSnapshot,
  type DashboardAuditPage,
  type DashboardEffectiveImpact,
  type DashboardPageDef,
  type DashboardPreviewResponse,
  type DashboardRawChange,
  type DashboardStateRecord,
  type DashboardSurface,
} from "@247gbs/dashboard-access";
import { ApiError, errorMessage } from "../../app/api";
import { dashboardAccessApi } from "../../dashboard-access/api";
import Badge from "../../components/ui/Badge";
import Button from "../../components/ui/Button";
import Card, { CardBody, CardTitle } from "../../components/ui/Card";
import SectionHeader from "../../components/ui/SectionHeader";
import Toast from "../../components/ui/Toast";

type PreviewViewport = "desktop" | "mobile";
type DraftValues = Record<string, boolean>;

interface ConflictState {
  kind: "version" | "catalog";
  latestVersion: number;
  latestCatalogVersion: string;
}

function keyOf(
  surface: DashboardSurface,
  entityType: "section" | "page",
  entityKey: string,
): string {
  return `${surface}|${entityType}|${entityKey}`;
}

function parseKey(
  key: string,
): { surface: DashboardSurface; entityType: "section" | "page"; entityKey: string } {
  const [surface, entityType, ...rest] = key.split("|");
  return {
    surface: surface as DashboardSurface,
    entityType: entityType as "section" | "page",
    entityKey: rest.join("|"),
  };
}

function baselineRaw(
  snapshot: DashboardAdminSnapshot,
  surface: DashboardSurface,
  entityType: "section" | "page",
  entityKey: string,
): boolean {
  const row = snapshot.surfaces[surface]?.states.find(
    (state) =>
      state.entityType === entityType && state.entityKey === entityKey,
  );
  return row?.enabled ?? true;
}

function baselineStates(snapshot: DashboardAdminSnapshot): DashboardStateRecord[] {
  return DASHBOARD_SURFACE_KEYS.flatMap((surface) =>
    snapshot.surfaces[surface]?.states.map((state) => ({
      surface,
      entityType: state.entityType,
      entityKey: state.entityKey,
      enabled: state.enabled,
    })) ?? [],
  );
}

function previewOrigin(): string {
  const env = (import.meta.env ?? {}) as unknown as Record<string, string | undefined>;
  const configured = String(env.VITE_DASHBOARD_ACCESS_PREVIEW_ORIGIN ?? "")
    .trim()
    .replace(/\/+$/, "");
  if (configured) return configured;
  return window.location.origin;
}

function previewOriginForMessages(): string {
  try {
    return new URL(previewOrigin()).origin;
  } catch {
    return window.location.origin;
  }
}

function previewFrameSrc(token: string): string {
  const base = previewOrigin();
  return `${base}/preview/dashboard-access#token=${encodeURIComponent(token)}`;
}

function changeLabel(
  surface: DashboardSurface,
  change: DashboardChangeInput,
): string {
  if (change.entityType === "page") {
    return (
      getResolvedCatalogPage(surface, change.entityKey)?.page.label ??
      change.entityKey
    );
  }
  return (
    getResolvedCatalogSection(surface, change.entityKey)?.section.label ??
    change.entityKey
  );
}

function rawChangeAction(change: DashboardRawChange): string {
  return change.enabled ? "Enable" : "Turn off";
}

function impactCounts(effectiveSummary: unknown): {
  newlyHidden: number;
  newlyAvailable: number;
} {
  if (!effectiveSummary || typeof effectiveSummary !== "object") {
    return { newlyHidden: 0, newlyAvailable: 0 };
  }
  const summary = effectiveSummary as Partial<DashboardEffectiveImpact>;
  return {
    newlyHidden: summary.counts?.newlyHidden ?? 0,
    newlyAvailable: summary.counts?.newlyAvailable ?? 0,
  };
}

export default function AdminDashboardAccessPage() {
  const [baseline, setBaseline] = useState<DashboardAdminSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draftValues, setDraftValues] = useState<DraftValues>({});
  const [activeSurface, setActiveSurface] = useState<DashboardSurface>("business");
  const [toast, setToast] = useState<string | null>(null);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [conflictBusy, setConflictBusy] = useState(false);

  const [review, setReview] = useState<DashboardPreviewResponse | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [audit, setAudit] = useState<DashboardAuditPage | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const [previewToken, setPreviewToken] = useState<string | null>(null);
  const [previewTokenError, setPreviewTokenError] = useState<string | null>(null);
  const [previewTokenLoading, setPreviewTokenLoading] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const [previewViewport, setPreviewViewport] = useState<PreviewViewport>("desktop");
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const loadAudit = useCallback(async (page = 1) => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const result = await dashboardAccessApi.audit(page, 10);
      setAudit(result);
    } catch (cause) {
      setAuditError(errorMessage(cause));
    } finally {
      setAuditLoading(false);
    }
  }, []);

  const loadSnapshot = useCallback(async () => {
    const snapshot = await dashboardAccessApi.adminSnapshot();
    setBaseline(snapshot);
    setLoadError(null);
    return snapshot;
  }, []);

  useEffect(() => {
    let active = true;
    dashboardAccessApi
      .adminSnapshot()
      .then((snapshot) => {
        if (!active) return;
        setBaseline(snapshot);
        setLoadError(null);
      })
      .catch((cause) => {
        if (active) setLoadError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadAudit(1);
    return () => {
      active = false;
    };
  }, [loadAudit]);

  const mintPreviewToken = useCallback(async () => {
    setPreviewTokenLoading(true);
    setPreviewTokenError(null);
    setPreviewReady(false);
    try {
      const result = await dashboardAccessApi.previewToken();
      setPreviewToken(result.token);
    } catch (cause) {
      setPreviewTokenError(errorMessage(cause));
    } finally {
      setPreviewTokenLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void mintPreviewToken();
  }, [mintPreviewToken]);

  const allChanges = useMemo<DashboardChangeInput[]>(() => {
    if (!baseline) return [];
    return Object.entries(draftValues)
      .filter(([key, value]) => {
        const parsed = parseKey(key);
        return (
          value !==
          baselineRaw(
            baseline,
            parsed.surface,
            parsed.entityType,
            parsed.entityKey,
          )
        );
      })
      .map(([key, value]) => {
        const parsed = parseKey(key);
        return { ...parsed, enabled: value };
      });
  }, [baseline, draftValues]);

  const changesBySurface = useMemo(() => {
    const counts: Record<DashboardSurface, number> = {
      business: 0,
      consumer: 0,
    };
    for (const change of allChanges) counts[change.surface] += 1;
    return counts;
  }, [allChanges]);

  const isDirty = allChanges.length > 0;

  const baseStates = useMemo(
    () => (baseline ? baselineStates(baseline) : []),
    [baseline],
  );
  const proposedStates = useMemo(
    () => applyChanges(baseStates, allChanges).proposedStates,
    [allChanges, baseStates],
  );

  const rawValue = useCallback(
    (
      surface: DashboardSurface,
      entityType: "section" | "page",
      entityKey: string,
    ): boolean => {
      const key = keyOf(surface, entityType, entityKey);
      if (key in draftValues) return draftValues[key]!;
      if (!baseline) return true;
      return baselineRaw(baseline, surface, entityType, entityKey);
    },
    [baseline, draftValues],
  );

  const toggleEntity = useCallback(
    (
      surface: DashboardSurface,
      entityType: "section" | "page",
      entityKey: string,
      next: boolean,
    ) => {
      if (!baseline) return;
      const key = keyOf(surface, entityType, entityKey);
      setDraftValues((current) => {
        const copy = { ...current };
        if (
          next ===
          baselineRaw(baseline, surface, entityType, entityKey)
        ) {
          delete copy[key];
        } else {
          copy[key] = next;
        }
        return copy;
      });
    },
    [baseline],
  );

  const isEntityDirty = useCallback(
    (
      surface: DashboardSurface,
      entityType: "section" | "page",
      entityKey: string,
    ): boolean => {
      if (!baseline) return false;
      const key = keyOf(surface, entityType, entityKey);
      if (!(key in draftValues)) return false;
      return (
        draftValues[key] !==
        baselineRaw(baseline, surface, entityType, entityKey)
      );
    },
    [baseline, draftValues],
  );

  useEffect(() => {
    if (!isDirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  // Background version check: never overwrites a dirty draft.
  useEffect(() => {
    if (!baseline) return;
    let active = true;
    const check = async () => {
      try {
        const latest = await dashboardAccessApi.adminSnapshot();
        if (!active) return;
        if (latest.catalogVersion !== baseline.catalogVersion) {
          setConflict({
            kind: "catalog",
            latestVersion: latest.version,
            latestCatalogVersion: latest.catalogVersion,
          });
        } else if (latest.version !== baseline.version) {
          setConflict({
            kind: "version",
            latestVersion: latest.version,
            latestCatalogVersion: latest.catalogVersion,
          });
        }
      } catch {
        // ignore transient poll errors; explicit saves still report conflicts
      }
    };
    const interval = window.setInterval(() => void check(), 20_000);
    const onFocus = () => void check();
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [baseline]);

  const reloadLatestBaseline = useCallback(async () => {
    setConflictBusy(true);
    try {
      await loadSnapshot();
      setConflict(null);
      setToast(
        "Latest settings loaded. Your draft changes were kept for re-review.",
      );
    } catch (cause) {
      setToast(errorMessage(cause));
    } finally {
      setConflictBusy(false);
    }
  }, [loadSnapshot]);

  const discardDraft = () => {
    setDraftValues({});
    setReview(null);
    setReviewOpen(false);
    setSaveError(null);
    setToast("Draft changes discarded.");
  };

  const openReview = async () => {
    if (!baseline || allChanges.length === 0) {
      setToast("No pending changes to review.");
      return;
    }
    setReviewLoading(true);
    setSaveError(null);
    try {
      const preview = await dashboardAccessApi.preview(allChanges);
      if (preview.catalogVersion !== baseline.catalogVersion) {
        setConflict({
          kind: "catalog",
          latestVersion: preview.version,
          latestCatalogVersion: preview.catalogVersion,
        });
        setToast("The dashboard catalog changed. Reload the page before saving.");
        return;
      }
      if (preview.version !== baseline.version) {
        setConflict({
          kind: "version",
          latestVersion: preview.version,
          latestCatalogVersion: preview.catalogVersion,
        });
        setToast(
          "Settings changed on the server. Reload the latest settings and re-review before saving.",
        );
        return;
      }
      setReview(preview);
      setReviewOpen(true);
    } catch (cause) {
      setToast(errorMessage(cause));
    } finally {
      setReviewLoading(false);
    }
  };

  const confirmSave = async () => {
    if (!baseline || !review) return;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await dashboardAccessApi.save({
        expectedVersion: baseline.version,
        catalogVersion: baseline.catalogVersion,
        changes: allChanges,
      });
      let latest: DashboardAdminSnapshot | null = null;
      try {
        latest = await dashboardAccessApi.adminSnapshot();
      } catch {
        latest = null;
      }
      if (latest) {
        setBaseline(latest);
      } else {
        setBaseline((current) =>
          current
            ? {
                ...current,
                version: result.version,
                catalogVersion: result.catalogVersion,
                updatedAt: result.updatedAt,
                surfaces: result.surfaces,
              }
            : current,
        );
      }
      setDraftValues({});
      setReview(null);
      setReviewOpen(false);
      setConflict(null);
      setToast(
        result.noop
          ? "No changes needed; version was not incremented."
          : `Saved dashboard access version ${result.version}.`,
      );
      void loadAudit(1);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        const body = cause.body as {
          code?: string;
          message?: string;
          details?: { currentVersion?: number; currentCatalogVersion?: string };
          currentVersion?: number;
        } | null;
        if (body?.code === "CATALOG_VERSION_MISMATCH") {
          setConflict({
            kind: "catalog",
            latestVersion: baseline.version,
            latestCatalogVersion: body.details?.currentCatalogVersion ?? "",
          });
          setSaveError(
            body?.message ??
              "The dashboard catalog changed. Reload the page and re-review your changes.",
          );
        } else {
          const currentVersion =
            body?.details?.currentVersion ?? body?.currentVersion ?? baseline.version;
          setConflict({
            kind: "version",
            latestVersion: currentVersion,
            latestCatalogVersion: baseline.catalogVersion,
          });
          setSaveError(
            body?.message ??
              "Dashboard access was updated by another administrator. Reload the latest settings and re-review your changes.",
          );
        }
      } else {
        setSaveError(errorMessage(cause));
      }
    } finally {
      setSaving(false);
    }
  };

  // Preview message bridge (origin + source + payload validation).
  useEffect(() => {
    if (!previewToken) return;
    const origin = previewOriginForMessages();
    const handler = (event: MessageEvent) => {
      if (event.origin !== origin) return;
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== "object") return;
      const message = data as { type?: unknown; scope?: unknown };
      if (
        message.type !== "dashboard-access:preview-ready" ||
        message.scope !== "preview"
      ) {
        return;
      }
      setPreviewReady(true);
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [previewToken]);

  const draftStatesForSurface = useMemo(
    () => proposedStates.filter((state) => state.surface === activeSurface),
    [activeSurface, proposedStates],
  );

  useEffect(() => {
    if (!previewReady || !previewToken) return;
    const frame = iframeRef.current?.contentWindow;
    if (!frame) return;
    try {
      frame.postMessage(
        {
          type: "dashboard-access:draft",
          surface: activeSurface,
          states: draftStatesForSurface,
          viewport: previewViewport,
        },
        previewOriginForMessages(),
      );
    } catch {
      // iframe not ready yet
    }
  }, [
    activeSurface,
    draftStatesForSurface,
    previewReady,
    previewToken,
    previewViewport,
  ]);

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <LoaderCircle className="size-6 animate-spin text-gold-400" />
          <p className="text-xs text-slate-400">
            Loading dashboard access settings…
          </p>
        </div>
      </div>
    );
  }

  if (loadError || !baseline) {
    return (
      <div className="flex flex-col gap-4">
        <SectionHeader
          title="Dashboard Access"
          subtitle="Control which dashboard pages and sections are accessible for each audience."
        />
        <Card>
          <CardBody className="flex flex-col items-start gap-3">
            <p className="text-sm font-semibold text-rose-600">
              Dashboard access settings could not be loaded
            </p>
            <p className="text-xs text-slate-400">
              {loadError ?? "Unknown error"}
            </p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setLoading(true);
                void loadSnapshot()
                  .catch((cause) => setLoadError(errorMessage(cause)))
                  .finally(() => setLoading(false));
              }}
            >
              Try again
            </Button>
          </CardBody>
        </Card>
      </div>
    );
  }

  const surfaceCatalog = DASHBOARD_CATALOG[activeSurface];
  const frameSrc = previewToken ? previewFrameSrc(previewToken) : null;

  return (
    <div className="flex flex-col gap-5">
      <SectionHeader
        title="Dashboard Access"
        subtitle="Independently control which dashboard pages and navigation sections are accessible for the Business and Customer audiences. Changes are versioned, audited and enforced by the API."
        tip="Disabled pages stay visible in navigation; opening them shows the access message with Contact Account Manager."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={discardDraft}
              disabled={!isDirty || saving}
              data-testid="reset-draft"
            >
              <RotateCcw className="size-4" /> Reset draft
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void openReview()}
              disabled={!isDirty || reviewLoading || saving}
              data-testid="review-save"
            >
              {reviewLoading ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <Eye className="size-4" />
              )}
              {reviewLoading ? "Preparing review…" : "Review & Save"}
            </Button>
          </div>
        }
      />

      <div className="rounded-2xl border border-gold-500/25 bg-gold-500/[0.06] px-4 py-3 text-xs leading-relaxed text-slate-500">
        <strong className="font-semibold text-gold-300">How switches work:</strong>{" "}
        turning a page off makes it <span className="font-semibold">blocked when opened</span>{" "}
        while staying visible in navigation. Clicking it (or opening its URL)
        shows the restricted screen with{" "}
        <span className="font-semibold">Contact Account Manager</span>. Core
        pages are always accessible. A page is accessible only when its section,
        every parent page and its own switch are on.
      </div>

      {conflict && (
        <div
          role="alert"
          data-testid="version-conflict-banner"
          className="flex flex-col gap-3 rounded-2xl border border-amber-400/50 bg-amber-50 px-4 py-3 text-xs text-amber-900 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <div>
              <p className="font-semibold">
                {conflict.kind === "catalog"
                  ? "The dashboard catalog changed"
                  : `Settings were updated to version ${conflict.latestVersion}`}
              </p>
              <p className="mt-0.5 text-amber-800/90">
                {conflict.kind === "catalog"
                  ? "Reload the page to load the latest catalog before saving. Your draft has not been overwritten."
                  : "Your draft has not been overwritten. Reload the latest settings and re-review before saving."}
              </p>
            </div>
          </div>
          {conflict.kind === "catalog" ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => window.location.reload()}
              data-testid="reload-page-catalog"
            >
              <RefreshCw className="size-4" /> Reload page
            </Button>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              disabled={conflictBusy}
              onClick={() => void reloadLatestBaseline()}
              data-testid="reload-latest-baseline"
            >
              {conflictBusy ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <RefreshCw className="size-4" />
              )}
              Reload latest settings
            </Button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white px-4 py-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Audience">
          {DASHBOARD_SURFACE_KEYS.map((surface) => {
            const active = activeSurface === surface;
            const pending = changesBySurface[surface];
            return (
              <button
                key={surface}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`audience-tab-${surface}`}
                onClick={() => setActiveSurface(surface)}
                className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                  active
                    ? "border-gold-500/40 bg-gold-500/15 text-gold-300"
                    : "border-white/10 bg-white text-slate-500 hover:bg-ink-850"
                }`}
              >
                {DASHBOARD_CATALOG[surface].label}
                {pending > 0 && (
                  <span
                    data-testid={`pending-count-${surface}`}
                    className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-700"
                  >
                    {pending}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-ink-850 px-2.5 py-1">
            <ShieldCheck className="size-3 text-gold-300" />
            Version {baseline.version}
          </span>
          <span>
            Catalog <span className="font-mono">{baseline.catalogVersion}</span>
          </span>
          <span>
            Updated{" "}
            {new Date(baseline.updatedAt).toLocaleString("en-GB")}
            {baseline.updatedBy
              ? ` by ${baseline.updatedBy.name}`
              : ""}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <Card>
          <CardBody className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <CardTitle>
                  {surfaceCatalog.label} dashboard catalog
                </CardTitle>
                <p className="mt-1 text-xs text-slate-400">
                  Toggle sections and pages independently for this audience.
                  Other audiences are unaffected.
                </p>
              </div>
              <Badge variant={isDirty ? "warning" : "success"}>
                {isDirty
                  ? `${allChanges.length} unsaved change${allChanges.length === 1 ? "" : "s"}`
                  : "Saved"}
              </Badge>
            </div>

            <div className="flex flex-col gap-4">
              {surfaceCatalog.sections.map((section) => {
                const resolvedSection = getResolvedCatalogSection(
                  activeSurface,
                  section.key,
                )!;
                const sectionCoreLocked = resolvedSection.containsCore;
                const sectionValue = rawValue(
                  activeSurface,
                  "section",
                  section.key,
                );
                const sectionDirty = isEntityDirty(
                  activeSurface,
                  "section",
                  section.key,
                );
                const sectionOff = !sectionCoreLocked && !sectionValue;
                const sectionPendingPageChange = section.pages.some((page) =>
                  pageTreeDirty(page, activeSurface, isEntityDirty),
                );
                return (
                  <section
                    key={section.key}
                    data-testid={`section-${section.key}`}
                    className={`rounded-2xl border p-4 ${
                      sectionOff
                        ? "border-amber-300/60 bg-amber-50/50"
                        : "border-white/10 bg-ink-850/40"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-white">
                            {section.label}
                          </h3>
                          {sectionCoreLocked && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                              <Lock className="size-3" /> Always on
                            </span>
                          )}
                          {sectionDirty && (
                            <span
                              data-testid={`dirty-${section.key}`}
                              className="size-2 rounded-full bg-amber-500"
                              title="Unsaved change"
                            />
                          )}
                          {sectionPendingPageChange && !sectionDirty && (
                            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                              page changes
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                          {section.description}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="text-[11px] font-semibold text-slate-400">
                          {sectionCoreLocked
                            ? "Locked"
                            : sectionValue
                              ? "Section on"
                              : "Section off"}
                        </span>
                        <ToggleSwitch
                          checked={sectionCoreLocked ? true : sectionValue}
                          disabled={sectionCoreLocked}
                          label={`${section.label} section`}
                          testId={`toggle-section-${section.key}`}
                          onChange={(next) =>
                            toggleEntity(
                              activeSurface,
                              "section",
                              section.key,
                              next,
                            )
                          }
                        />
                      </div>
                    </div>

                    <p className="mt-2 rounded-lg border border-white/10 bg-white/70 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-500">
                      {sectionCoreLocked
                        ? "This section contains an always-on core page, so it cannot be turned off as a whole. Its other pages can still be toggled individually."
                        : sectionOff
                          ? "Section is off: its pages are blocked when opened but stay visible in navigation. Individual page switches are preserved and re-enabling the section restores individually-enabled children."
                          : "Turning this section off blocks its pages when opened. Pages stay visible in navigation and preserve their individual switches."}
                    </p>

                    <div className="mt-3 flex flex-col gap-2">
                      {section.pages.map((page) => (
                        <PageEditorRow
                          key={page.key}
                          surface={activeSurface}
                          page={page}
                          depth={0}
                          sectionOff={sectionOff}
                          rawValue={rawValue}
                          isEntityDirty={isEntityDirty}
                          toggleEntity={toggleEntity}
                          proposedStates={proposedStates}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          </CardBody>
        </Card>

        <div className="flex flex-col gap-5">
          <Card>
            <CardBody className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                <div>
                  <CardTitle>Live preview</CardTitle>
                  <p className="mt-1 text-xs text-slate-400">
                    Simulates the exact {surfaceCatalog.label} navigation and
                    restricted screen with your draft — no real account data.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    className="inline-flex rounded-lg border border-white/10 bg-ink-850 p-0.5"
                    role="group"
                    aria-label="Preview viewport"
                  >
                    <button
                      type="button"
                      data-testid="preview-viewport-desktop"
                      aria-pressed={previewViewport === "desktop"}
                      onClick={() => setPreviewViewport("desktop")}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold ${
                        previewViewport === "desktop"
                          ? "bg-white text-gold-300 shadow-sm"
                          : "text-slate-500"
                      }`}
                    >
                      <Monitor className="size-3.5" /> Desktop
                    </button>
                    <button
                      type="button"
                      data-testid="preview-viewport-mobile"
                      aria-pressed={previewViewport === "mobile"}
                      onClick={() => setPreviewViewport("mobile")}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold ${
                        previewViewport === "mobile"
                          ? "bg-white text-gold-300 shadow-sm"
                          : "text-slate-500"
                      }`}
                    >
                      <Smartphone className="size-3.5" /> Mobile
                    </button>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void mintPreviewToken()}
                    disabled={previewTokenLoading}
                    data-testid="refresh-preview-token"
                  >
                    {previewTokenLoading ? (
                      <LoaderCircle className="size-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="size-3.5" />
                    )}
                    Refresh preview
                  </Button>
                </div>
              </div>

              {previewTokenError && (
                <p role="alert" className="text-xs text-rose-600">
                  {previewTokenError}
                </p>
              )}

              {frameSrc ? (
                <div
                  className={`mx-auto w-full overflow-hidden rounded-xl border border-white/10 bg-ink-950 ${
                    previewViewport === "mobile" ? "max-w-[460px]" : ""
                  }`}
                >
                  <iframe
                    ref={iframeRef}
                    key={previewToken}
                    title="Dashboard access preview"
                    data-testid="dashboard-access-preview-frame"
                    src={frameSrc}
                    sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                    className="h-[680px] w-full border-0 bg-ink-950"
                  />
                </div>
              ) : (
                <div className="flex h-[420px] items-center justify-center rounded-xl border border-white/10 bg-ink-850 text-xs text-slate-400">
                  {previewTokenLoading
                    ? "Minting a short-lived preview token…"
                    : "Preview unavailable."}
                </div>
              )}
              <p className="text-[10px] leading-relaxed text-slate-400">
                Preview runs on an isolated, data-free route with a short-lived
                preview token in the URL fragment (removed from history after
                verification). Drafts are sent via origin-checked postMessage
                and validated before rendering.
              </p>
            </CardBody>
          </Card>

          <AuditPanel
            audit={audit}
            loading={auditLoading}
            error={auditError}
            onPage={(page) => void loadAudit(page)}
          />
        </div>
      </div>

      {reviewOpen && review && (
        <ReviewDialog
          review={review}
          saving={saving}
          saveError={saveError}
          conflict={conflict}
          onCancel={() => {
            if (saving) return;
            setReviewOpen(false);
            setSaveError(null);
          }}
          onConfirm={() => void confirmSave()}
          onReloadLatest={() => {
            setReviewOpen(false);
            void reloadLatestBaseline();
          }}
          onReloadPage={() => window.location.reload()}
        />
      )}

      {toast && <Toast message={toast} onDismiss={() => setToast(null)} />}
    </div>
  );
}

function pageTreeDirty(
  page: DashboardPageDef,
  surface: DashboardSurface,
  isEntityDirty: (
    surface: DashboardSurface,
    entityType: "section" | "page",
    entityKey: string,
  ) => boolean,
): boolean {
  if (isEntityDirty(surface, "page", page.key)) return true;
  return (page.children ?? []).some((child) =>
    pageTreeDirty(child, surface, isEntityDirty),
  );
}

function ToggleSwitch({
  checked,
  disabled,
  label,
  testId,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  testId?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-500 ${
        disabled
          ? "cursor-not-allowed border-white/10 bg-ink-800 opacity-60"
          : checked
            ? "cursor-pointer border-gold-500/50 bg-gold-500"
            : "cursor-pointer border-white/20 bg-ink-800"
      }`}
    >
      <span
        className={`inline-block size-4 rounded-full bg-white shadow transition-transform ${
          checked ? "translate-x-5" : "translate-x-1"
        }`}
      />
    </button>
  );
}

function PageEditorRow({
  surface,
  page,
  depth,
  sectionOff,
  parentOff = false,
  rawValue,
  isEntityDirty,
  toggleEntity,
  proposedStates,
}: {
  surface: DashboardSurface;
  page: DashboardPageDef;
  depth: number;
  sectionOff: boolean;
  parentOff?: boolean;
  rawValue: (
    surface: DashboardSurface,
    entityType: "section" | "page",
    entityKey: string,
  ) => boolean;
  isEntityDirty: (
    surface: DashboardSurface,
    entityType: "section" | "page",
    entityKey: string,
  ) => boolean;
  toggleEntity: (
    surface: DashboardSurface,
    entityType: "section" | "page",
    entityKey: string,
    next: boolean,
  ) => void;
  proposedStates: DashboardStateRecord[];
}) {
  const resolved = getResolvedCatalogPage(surface, page.key);
  const coreLocked = Boolean(resolved?.core ?? page.core);
  const value = rawValue(surface, "page", page.key);
  const dirty = isEntityDirty(surface, "page", page.key);
  const inheritedOff = !coreLocked && (sectionOff || parentOff);
  const decision = resolveEffectivePageDecision(
    surface,
    proposedStates,
    page.key,
  );
  const effectivelyAllowed = decision?.allowed ?? value;
  const children = page.children ?? [];

  return (
    <div
      data-testid={`page-row-${page.key}`}
      className={`${depth > 0 ? "ml-5 border-l border-white/10 pl-4" : ""}`}
    >
      <div
        className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border px-3 py-2.5 ${
          inheritedOff
            ? "border-amber-300/50 bg-amber-50/40"
            : coreLocked
              ? "border-white/10 bg-white"
              : value
                ? "border-white/10 bg-white"
                : "border-amber-300/50 bg-amber-50/40"
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-semibold text-white">{page.label}</p>
            {coreLocked && (
              <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-ink-850 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                <Lock className="size-3" /> Always on
              </span>
            )}
            {!coreLocked && !value && !inheritedOff && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                Blocked when opened
              </span>
            )}
            {inheritedOff && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                Inherited off
              </span>
            )}
            {!coreLocked && effectivelyAllowed && value && (
              <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                Accessible
              </span>
            )}
            {dirty && (
              <span
                data-testid={`dirty-${page.key}`}
                className="size-2 rounded-full bg-amber-500"
                title="Unsaved change"
              />
            )}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
            {page.description}
          </p>
          <p className="mt-1 font-mono text-[10px] text-slate-500">
            {resolved?.routePatterns.join("  ·  ") ?? page.href}
          </p>
          {inheritedOff && (
            <p className="mt-1.5 rounded-lg border border-amber-300/50 bg-white/70 px-2 py-1 text-[10px] leading-relaxed text-amber-800">
              Inherited-off: turn the section/parent back on to change this
              page. Its individual switch setting is preserved as{" "}
              <strong>{value ? "on" : "off"}</strong>.
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-[10px] font-semibold text-slate-500">
            {coreLocked
              ? "Always on"
              : inheritedOff
                ? value
                  ? "On (inherited off)"
                  : "Off (inherited off)"
                : value
                  ? "Accessible"
                  : "Blocked"}
          </span>
          <ToggleSwitch
            checked={coreLocked ? true : value}
            disabled={coreLocked || inheritedOff}
            label={`${page.label} page`}
            testId={`toggle-page-${page.key}`}
            onChange={(next) => toggleEntity(surface, "page", page.key, next)}
          />
        </div>
      </div>

      {children.length > 0 && (
        <div className="mt-2 flex flex-col gap-2">
          {children.map((child) => (
            <PageEditorRow
              key={child.key}
              surface={surface}
              page={child}
              depth={depth + 1}
              sectionOff={sectionOff}
              parentOff={parentOff || !value}
              rawValue={rawValue}
              isEntityDirty={isEntityDirty}
              toggleEntity={toggleEntity}
              proposedStates={proposedStates}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ReviewDialog({
  review,
  saving,
  saveError,
  conflict,
  onCancel,
  onConfirm,
  onReloadLatest,
  onReloadPage,
}: {
  review: DashboardPreviewResponse;
  saving: boolean;
  saveError: string | null;
  conflict: ConflictState | null;
  onCancel: () => void;
  onConfirm: () => void;
  onReloadLatest: () => void;
  onReloadPage: () => void;
}) {
  const impact = review.effectiveImpact;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="review-save-title"
      data-testid="review-save-dialog"
    >
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={() => {
          if (!saving) onCancel();
        }}
        aria-hidden="true"
      />
      <div className="relative z-10 flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-white shadow-2xl">
        <div className="border-b border-white/10 px-5 py-4">
          <h2 id="review-save-title" className="text-sm font-bold text-white">
            Confirm dashboard access changes
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            Review the server-validated impact before publishing version{" "}
            {review.version + 1}. Nothing is changed until you confirm.
          </p>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          <div className="flex flex-col gap-4">
            {DASHBOARD_SURFACE_KEYS.map((surface) => {
              const rawChanges = review.rawChanges.filter(
                (change) => change.surface === surface,
              );
              const surfaceImpact = impact.surfaces.find(
                (entry) => entry.surface === surface,
              );
              if (rawChanges.length === 0) return null;
              return (
                <section
                  key={surface}
                  className="rounded-xl border border-white/10 bg-ink-850/50 p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-white">
                      {DASHBOARD_CATALOG[surface].label} audience
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="warning">
                        Newly blocked:{" "}
                        {surfaceImpact?.counts.newlyHidden ?? 0}
                      </Badge>
                      <Badge variant="success">
                        Newly available:{" "}
                        {surfaceImpact?.counts.newlyAvailable ?? 0}
                      </Badge>
                    </div>
                  </div>

                  <ul className="mt-2.5 flex flex-col gap-1.5">
                    {rawChanges.map((change) => (
                      <li
                        key={`${change.surface}:${change.entityType}:${change.entityKey}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-white px-2.5 py-1.5 text-[11px]"
                      >
                        <span className="font-medium text-slate-200">
                          {change.label}{" "}
                          <span className="text-slate-500">
                            ({change.entityType})
                          </span>
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            change.enabled
                              ? "bg-emerald-500/10 text-emerald-700"
                              : "bg-amber-500/15 text-amber-700"
                          }`}
                        >
                          {rawChangeAction(change)}
                          {change.enabled ? " → accessible" : " → blocked when opened"}
                        </span>
                      </li>
                    ))}
                  </ul>

                  {surfaceImpact &&
                    surfaceImpact.newlyHidden.length === 0 &&
                    surfaceImpact.newlyAvailable.length === 0 && (
                      <p className="mt-2.5 rounded-lg border border-white/10 bg-white px-2.5 py-2 text-[11px] text-slate-500">
                        No immediate visible change for this audience. The raw
                        switch setting is saved and preserved for later (for
                        example, a child page changed while its parent or
                        section is off).
                      </p>
                    )}

                  {surfaceImpact && surfaceImpact.newlyHidden.length > 0 && (
                    <div className="mt-2.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
                        Newly blocked pages ({surfaceImpact.counts.newlyHidden})
                      </p>
                      <ul className="mt-1 flex flex-wrap gap-1.5">
                        {surfaceImpact.newlyHidden.map((item) => (
                          <li
                            key={item.pageKey}
                            className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-800"
                          >
                            {item.pageLabel}
                            {item.inherited ? " (inherited)" : " (direct)"}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {surfaceImpact && surfaceImpact.newlyAvailable.length > 0 && (
                    <div className="mt-2.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                        Newly available pages (
                        {surfaceImpact.counts.newlyAvailable})
                      </p>
                      <ul className="mt-1 flex flex-wrap gap-1.5">
                        {surfaceImpact.newlyAvailable.map((item) => (
                          <li
                            key={item.pageKey}
                            className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-800"
                          >
                            {item.pageLabel}
                            {item.inherited ? " (inherited)" : " (direct)"}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              );
            })}

            {!impact.hasImmediateVisibleChange && (
              <div className="rounded-xl border border-white/10 bg-ink-850/60 px-3.5 py-3 text-xs text-slate-500">
                <strong className="font-semibold text-slate-200">
                  No immediate visible change.
                </strong>{" "}
                The raw access switch state is saved for the future, but no
                page becomes newly blocked or newly available right now.
              </div>
            )}

            <div className="rounded-xl border border-gold-500/25 bg-gold-500/[0.06] px-3.5 py-3 text-[11px] leading-relaxed text-slate-500">
              <p className="font-semibold text-gold-300">
                What happens when you confirm
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                <li>
                  Changes are {impact.counts.newlyHidden} newly blocked page
                  {impact.counts.newlyHidden === 1 ? "" : "s"} and{" "}
                  {impact.counts.newlyAvailable} newly available page
                  {impact.counts.newlyAvailable === 1 ? "" : "s"} (deduplicated
                  per audience).
                </li>
                <li>
                  Saving takes effect in one atomic transaction. New API calls
                  are denied immediately and other instances are notified;
                  signed-in users pick up the change on their next poll, route
                  change or API call.
                </li>
                <li>
                  Pages stay visible in navigation. Clicking or opening a
                  disabled page shows{" "}
                  <span className="font-semibold">
                    “You can&apos;t access this page for now”
                  </span>{" "}
                  with the{" "}
                  <span className="font-semibold">
                    Contact Account Manager
                  </span>{" "}
                  action and Back to Dashboard.
                </li>
                <li>
                  Users may lose unsaved work on an open page if it becomes
                  blocked before they save.
                </li>
                <li>
                  Re-enabling a page remains subject to existing plan, role,
                  ownership, subscription and permission restrictions.
                </li>
              </ul>
            </div>

            {saveError && (
              <div
                role="alert"
                data-testid="save-error"
                className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-3 text-xs text-rose-700"
              >
                <p className="font-semibold">{saveError}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {conflict?.kind === "catalog" ? (
                    <Button size="sm" variant="secondary" onClick={onReloadPage}>
                      Reload page
                    </Button>
                  ) : conflict?.kind === "version" ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={onReloadLatest}
                      data-testid="dialog-reload-latest"
                    >
                      Reload latest settings
                    </Button>
                  ) : null}
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-white/10 bg-ink-850 px-5 py-3">
          <Button
            variant="secondary"
            size="sm"
            disabled={saving}
            onClick={onCancel}
            data-testid="review-cancel"
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={saving}
            onClick={onConfirm}
            data-testid="review-confirm"
          >
            {saving ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <Save className="size-4" />
            )}
            {saving ? "Saving…" : "Confirm & Save"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function AuditPanel({
  audit,
  loading,
  error,
  onPage,
}: {
  audit: DashboardAuditPage | null;
  loading: boolean;
  error: string | null;
  onPage: (page: number) => void;
}) {
  const totalPages = audit ? Math.max(1, Math.ceil(audit.total / audit.limit)) : 1;
  return (
    <Card>
      <CardBody className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <History className="size-4 text-gold-400" />
            <div>
              <CardTitle>Recent changes (audit)</CardTitle>
              <p className="mt-0.5 text-xs text-slate-400">
                Versioned, attributed and immutable save history.
              </p>
            </div>
          </div>
          {audit && (
            <Badge variant="info">
              Page {audit.page} / {totalPages}
            </Badge>
          )}
        </div>

        {error && <p className="text-xs text-rose-600">{error}</p>}
        {loading && !audit && (
          <p className="text-xs text-slate-400">Loading audit history…</p>
        )}
        {audit && audit.items.length === 0 && (
          <p className="text-xs text-slate-400">
            No dashboard access changes have been saved yet.
          </p>
        )}
        {audit && audit.items.length > 0 && (
          <ul className="flex flex-col gap-2.5">
            {audit.items.map((entry) => {
              const counts = impactCounts(entry.effectiveSummary);
              const changes = Array.isArray(entry.changes)
                ? (entry.changes as DashboardRawChange[])
                : [];
              const human = changes
                .map(
                  (change) =>
                    `${change.enabled ? "Enabled" : "Turned off"} ${
                      change.label ??
                      changeLabel(change.surface, change)
                    } (${change.surface})`,
                )
                .join(" · ");
              return (
                <li
                  key={entry.id}
                  className="rounded-xl border border-white/10 bg-ink-850/50 px-3 py-2.5 text-[11px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                      <CheckCircle2 className="size-3.5 text-emerald-600" />
                      Version {entry.version}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {new Date(entry.createdAt).toLocaleString("en-GB")}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-400">
                    {entry.actorName}
                    {entry.actorEmail ? ` · ${entry.actorEmail}` : ""}
                  </p>
                  <p className="mt-1 leading-relaxed text-slate-500">
                    {human || "No raw changes recorded"}
                  </p>
                  <p className="mt-1 text-[10px] font-medium text-slate-500">
                    Newly blocked: {counts.newlyHidden} · Restored:{" "}
                    {counts.newlyAvailable} · Catalog{" "}
                    <span className="font-mono">{entry.catalogVersion}</span>
                  </p>
                </li>
              );
            })}
          </ul>
        )}

        {audit && audit.total > audit.limit && (
          <div className="flex items-center justify-between border-t border-white/10 pt-2.5">
            <Button
              variant="ghost"
              size="sm"
              disabled={audit.page <= 1 || loading}
              onClick={() => onPage(audit.page - 1)}
            >
              <ChevronLeft className="size-3.5" /> Newer
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={audit.page >= totalPages || loading}
              onClick={() => onPage(audit.page + 1)}
            >
              Older <ChevronRight className="size-3.5" />
            </Button>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
