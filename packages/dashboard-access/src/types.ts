export type DashboardSurface = "business" | "consumer";

export type DashboardEntityType = "section" | "page";

export type DashboardBlockReason =
  | "SECTION_DISABLED"
  | "PARENT_DISABLED"
  | "PAGE_DISABLED";

export interface DashboardChangeInput {
  surface: DashboardSurface;
  entityType: DashboardEntityType;
  entityKey: string;
  enabled: boolean;
}

export interface DashboardStateRecord extends DashboardChangeInput {}

export interface DashboardAccessSnapshot {
  surface: DashboardSurface;
  version: number;
  catalogVersion: string;
  states: DashboardStateRecord[];
}

export interface DashboardAuditActor {
  id: string;
  name: string;
  email?: string | null;
}

export interface DashboardAdminSnapshot {
  version: number;
  catalogVersion: string;
  updatedAt: string;
  updatedBy: DashboardAuditActor | null;
  surfaces: Record<
    DashboardSurface,
    {
      states: DashboardStateRecord[];
    }
  >;
}

export interface DashboardPreviewResponse {
  valid: true;
  version: number;
  catalogVersion: string;
  normalizedChanges: DashboardChangeInput[];
  rawChanges: DashboardRawChange[];
  proposedStates: DashboardStateRecord[];
  effectiveImpact: DashboardEffectiveImpact;
  hasRawChanges: boolean;
  hasImmediateVisibleChange: boolean;
}

export interface DashboardSaveResponse {
  version: number;
  catalogVersion: string;
  updatedAt: string;
  noop: boolean;
  auditId: string | null;
  rawChanges: DashboardRawChange[];
  effectiveImpact: DashboardEffectiveImpact;
  surfaces: Record<
    DashboardSurface,
    {
      states: DashboardStateRecord[];
    }
  >;
}

export interface DashboardPreviewTokenResponse {
  token: string;
  expiresAt: string;
  ttlSeconds: number;
}

export interface DashboardAuditEntry {
  id: string;
  version: number;
  actorId: string;
  actorName: string;
  actorEmail: string | null;
  catalogVersion: string;
  changes: DashboardRawChange[] | Record<string, unknown>;
  effectiveSummary: DashboardEffectiveImpact | Record<string, unknown>;
  createdAt: string;
}

export interface DashboardAuditPage {
  items: DashboardAuditEntry[];
  page: number;
  limit: number;
  total: number;
}

export interface DashboardPageDef {
  key: string;
  label: string;
  mobileLabel?: string;
  description: string;
  icon: string;
  href: string;
  /**
   * All pathname patterns owned by this page, including redirects and
   * aliases. The primary href is always the first pattern. Query strings and
   * hashes are ignored by the resolver and are views of this single page.
   */
  routePatterns?: string[];
  core?: boolean;
  hiddenInNav?: boolean;
  bottomNav?: boolean;
  views?: string[];
  children?: DashboardPageDef[];
}

export interface DashboardSectionDef {
  key: string;
  label: string;
  description: string;
  pages: DashboardPageDef[];
}

export interface DashboardSurfaceCatalogDef {
  surface: DashboardSurface;
  label: string;
  dashboardRoot: string;
  sections: DashboardSectionDef[];
}

export interface ResolvedCatalogPage {
  surface: DashboardSurface;
  page: DashboardPageDef;
  section: DashboardSectionDef;
  sectionKey: string;
  parentKey: string | null;
  ancestorKeys: string[];
  routePatterns: string[];
  core: boolean;
  hiddenInNav: boolean;
  bottomNav: boolean;
}

export interface ResolvedCatalogSection {
  surface: DashboardSurface;
  section: DashboardSectionDef;
  key: string;
  containsCore: boolean;
  disableable: boolean;
}

export interface ResolvedDashboardRoute {
  surface: DashboardSurface;
  pageKey: string;
  pageLabel: string;
  sectionKey: string;
  matchedPattern: string;
  page: ResolvedCatalogPage;
}

export interface DashboardPageDecision {
  surface: DashboardSurface;
  pageKey: string;
  sectionKey: string;
  allowed: boolean;
  reason?: DashboardBlockReason;
  blockedBy: string[];
  ownEnabled: boolean;
  sectionEnabled: boolean;
  ancestorsEnabled: boolean;
  inheritedBlocked: boolean;
}

export interface DashboardSectionDecision {
  surface: DashboardSurface;
  sectionKey: string;
  allowed: boolean;
  coreLocked: boolean;
  blockedBy: string[];
}

export interface DashboardRouteGateResult {
  surface: DashboardSurface;
  pathname: string;
  kind: "allowed" | "denied" | "unmapped";
  allowed: boolean;
  matched: boolean;
  pageKey: string | null;
  pageLabel: string | null;
  sectionKey: string | null;
  decision: DashboardPageDecision | null;
}

export interface DashboardNavPageNode {
  key: string;
  label: string;
  mobileLabel: string;
  href: string;
  icon: string;
  allowed: boolean;
  core: boolean;
  hiddenInNav: boolean;
  bottomNav: boolean;
  sectionKey: string;
  parentKey: string | null;
  reason?: DashboardBlockReason;
  blockedBy: string[];
  inheritedBlocked: boolean;
  children: DashboardNavPageNode[];
}

export interface DashboardNavSectionNode {
  key: string;
  label: string;
  description: string;
  allowed: boolean;
  coreLocked: boolean;
  disableable: boolean;
  pages: DashboardNavPageNode[];
}

export type DashboardAccessErrorCode =
  | "UNKNOWN_ACCESS_KEY"
  | "SURFACE_MISMATCH"
  | "ENTITY_TYPE_MISMATCH"
  | "DUPLICATE_CHANGE"
  | "CORE_PAGE_LOCKED"
  | "CORE_SECTION_LOCKED"
  | "INVALID_CHANGE";

export interface DashboardAccessValidationError {
  code: DashboardAccessErrorCode;
  message: string;
  details: Record<string, unknown>;
}

export interface DashboardAccessValidationResult {
  valid: boolean;
  errors: DashboardAccessValidationError[];
  normalizedChanges: DashboardChangeInput[];
}

export interface DashboardRawChange extends DashboardChangeInput {
  previousEnabled: boolean;
  label: string;
}

export interface DashboardImpactPage {
  surface: DashboardSurface;
  pageKey: string;
  pageLabel: string;
  sectionKey: string;
  sectionLabel: string;
  inherited: boolean;
  blockedBy: string[];
}

export interface DashboardSurfaceImpact {
  surface: DashboardSurface;
  newlyHidden: DashboardImpactPage[];
  newlyAvailable: DashboardImpactPage[];
  counts: {
    newlyHidden: number;
    newlyAvailable: number;
    hiddenInherited: number;
    hiddenDirect: number;
  };
}

export interface DashboardEffectiveImpact {
  surfaces: DashboardSurfaceImpact[];
  newlyHidden: DashboardImpactPage[];
  newlyAvailable: DashboardImpactPage[];
  counts: {
    newlyHidden: number;
    newlyAvailable: number;
    hiddenInherited: number;
    hiddenDirect: number;
  };
  hasImmediateVisibleChange: boolean;
}

export interface DashboardApplyResult {
  rawChanges: DashboardRawChange[];
  proposedStates: DashboardStateRecord[];
}
