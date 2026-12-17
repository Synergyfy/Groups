import {
  CATALOG_VERSION,
  DASHBOARD_CATALOG,
  DASHBOARD_SURFACE_KEYS,
} from "./catalog.js";
import type {
  DashboardAccessValidationError,
  DashboardAccessValidationResult,
  DashboardApplyResult,
  DashboardChangeInput,
  DashboardEffectiveImpact,
  DashboardEntityType,
  DashboardImpactPage,
  DashboardNavPageNode,
  DashboardNavSectionNode,
  DashboardPageDecision,
  DashboardPageDef,
  DashboardRawChange,
  DashboardRouteGateResult,
  DashboardSectionDecision,
  DashboardStateRecord,
  DashboardSurface,
  DashboardSurfaceImpact,
  ResolvedCatalogPage,
  ResolvedCatalogSection,
  ResolvedDashboardRoute,
} from "./types.js";

type StateMap = Map<string, boolean>;

interface RouteEntry {
  surface: DashboardSurface;
  pageKey: string;
  pattern: string;
  segments: string[];
  specificity: number[];
  normalizedPattern: string;
}

interface SurfaceIndex {
  pages: Map<string, ResolvedCatalogPage>;
  sections: Map<string, ResolvedCatalogSection>;
  routes: RouteEntry[];
  pageOrder: string[];
}

function stateKey(
  surface: DashboardSurface,
  entityType: DashboardEntityType,
  entityKey: string,
): string {
  return `${surface}:${entityType}:${entityKey}`;
}

function normalizePattern(pattern: string): string {
  const withoutQuery = pattern.split("?")[0]?.split("#")[0] ?? "";
  const prefixed = withoutQuery.startsWith("/")
    ? withoutQuery
    : `/${withoutQuery}`;
  const collapsed = prefixed.replace(/\/{2,}/g, "/");
  if (collapsed.length > 1 && collapsed.endsWith("/")) {
    return collapsed.replace(/\/+$/, "");
  }
  return collapsed;
}

function segmentsOf(path: string): string[] {
  return normalizePattern(path)
    .split("/")
    .filter(Boolean);
}

function patternSpecificity(segments: string[]): number[] {
  return segments.map((segment) => {
    if (segment.startsWith(":")) return 1;
    if (segment === "*" || segment.startsWith("*")) return 0;
    return 2;
  });
}

function compareSpecificity(a: number[], b: number[]): number {
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const valueA = a[index] ?? -1;
    const valueB = b[index] ?? -1;
    if (valueA !== valueB) return valueB - valueA;
  }
  return b.length - a.length;
}

function matchSegments(patternSegments: string[], pathSegments: string[]): boolean {
  for (let index = 0; index < patternSegments.length; index += 1) {
    const pattern = patternSegments[index]!;
    if (pattern === "*" || pattern === "**") {
      return true;
    }
    const value = pathSegments[index];
    if (value === undefined) return false;
    if (pattern.startsWith(":")) {
      if (!value) return false;
      continue;
    }
    if (pattern !== value) return false;
  }
  return patternSegments.length === pathSegments.length;
}

function buildSurfaceIndex(surface: DashboardSurface): SurfaceIndex {
  const catalog = DASHBOARD_CATALOG[surface];
  const pages = new Map<string, ResolvedCatalogPage>();
  const sections = new Map<string, ResolvedCatalogSection>();
  const routes: RouteEntry[] = [];
  const pageOrder: string[] = [];

  const registerPage = (
    page: DashboardPageDef,
    section: ResolvedCatalogSection,
    sectionDef: (typeof catalog.sections)[number],
    parentKey: string | null,
    ancestorKeys: string[],
  ): boolean => {
    let containsCore = Boolean(page.core);
    const routePatterns = [
      page.href,
      ...(page.routePatterns ?? []),
    ]
      .map(normalizePattern)
      .filter((pattern, index, list) => list.indexOf(pattern) === index);

    const resolved: ResolvedCatalogPage = {
      surface,
      page,
      section: sectionDef,
      sectionKey: section.key,
      parentKey,
      ancestorKeys,
      routePatterns,
      core: Boolean(page.core),
      hiddenInNav: Boolean(page.hiddenInNav),
      bottomNav: Boolean(page.bottomNav),
    };
    pages.set(page.key, resolved);
    pageOrder.push(page.key);

    for (const pattern of routePatterns) {
      const segments = segmentsOf(pattern);
      routes.push({
        surface,
        pageKey: page.key,
        pattern,
        normalizedPattern: normalizePattern(pattern),
        segments,
        specificity: patternSpecificity(segments),
      });
    }

    for (const child of page.children ?? []) {
      const childContainsCore = registerPage(
        child,
        section,
        sectionDef,
        page.key,
        [...ancestorKeys, page.key],
      );
      if (childContainsCore) containsCore = true;
    }
    return containsCore;
  };

  for (const sectionDef of catalog.sections) {
    const section: ResolvedCatalogSection = {
      surface,
      section: sectionDef,
      key: sectionDef.key,
      containsCore: false,
      disableable: true,
    };
    let containsCore = false;
    for (const page of sectionDef.pages) {
      const pageContainsCore = registerPage(
        page,
        section,
        sectionDef,
        null,
        [],
      );
      if (pageContainsCore) containsCore = true;
    }
    section.containsCore = containsCore;
    section.disableable = !containsCore;
    sections.set(section.key, section);
  }

  routes.sort((a, b) => {
    const score = compareSpecificity(a.specificity, b.specificity);
    if (score !== 0) return score;
    if (a.segments.length !== b.segments.length) {
      return b.segments.length - a.segments.length;
    }
    return a.pattern.localeCompare(b.pattern);
  });

  return { pages, sections, routes, pageOrder };
}

const SURFACE_INDEX: Record<DashboardSurface, SurfaceIndex> = {
  business: buildSurfaceIndex("business"),
  consumer: buildSurfaceIndex("consumer"),
};

const KEY_SURFACES = new Map<string, DashboardSurface[]>();
for (const surface of DASHBOARD_SURFACE_KEYS) {
  const index = SURFACE_INDEX[surface];
  for (const key of index.pages.keys()) {
    KEY_SURFACES.set(key, [...(KEY_SURFACES.get(key) ?? []), surface]);
  }
  for (const key of index.sections.keys()) {
    KEY_SURFACES.set(key, [...(KEY_SURFACES.get(key) ?? []), surface]);
  }
}

export function normalizePathname(input: string): string {
  const withoutQuery = input.split("?")[0]?.split("#")[0] ?? "";
  const prefixed = withoutQuery.startsWith("/")
    ? withoutQuery
    : `/${withoutQuery}`;
  const collapsed = prefixed.replace(/\/{2,}/g, "/");
  if (collapsed.length > 1 && collapsed.endsWith("/")) {
    return collapsed.replace(/\/+$/, "");
  }
  return collapsed || "/";
}

export function getResolvedCatalogPage(
  surface: DashboardSurface,
  pageKey: string,
): ResolvedCatalogPage | null {
  return SURFACE_INDEX[surface].pages.get(pageKey) ?? null;
}

export function getResolvedCatalogSection(
  surface: DashboardSurface,
  sectionKey: string,
): ResolvedCatalogSection | null {
  return SURFACE_INDEX[surface].sections.get(sectionKey) ?? null;
}

export function listResolvedCatalogPages(
  surface: DashboardSurface,
): ResolvedCatalogPage[] {
  return SURFACE_INDEX[surface].pageOrder
    .map((key) => SURFACE_INDEX[surface].pages.get(key))
    .filter((page): page is ResolvedCatalogPage => Boolean(page));
}

export function listResolvedCatalogSections(
  surface: DashboardSurface,
): ResolvedCatalogSection[] {
  return DASHBOARD_CATALOG[surface].sections
    .map((section) => SURFACE_INDEX[surface].sections.get(section.key))
    .filter((section): section is ResolvedCatalogSection => Boolean(section));
}

export function resolveRoutePath(
  surface: DashboardSurface,
  pathname: string,
): ResolvedDashboardRoute | null {
  const normalized = normalizePathname(pathname);
  const pathSegments = segmentsOf(normalized);
  for (const route of SURFACE_INDEX[surface].routes) {
    if (!matchSegments(route.segments, pathSegments)) continue;
    const page = SURFACE_INDEX[surface].pages.get(route.pageKey);
    if (!page) continue;
    return {
      surface,
      pageKey: route.pageKey,
      pageLabel: page.page.label,
      sectionKey: page.sectionKey,
      matchedPattern: route.pattern,
      page,
    };
  }
  return null;
}

export function mapRoleToSurface(
  role: string | null | undefined,
): DashboardSurface | null {
  const normalized = (role ?? "").trim().toUpperCase();
  if (normalized === "BUSINESS") return "business";
  if (
    normalized === "CUSTOMER" ||
    normalized === "AGENT" ||
    normalized === "CONSULTANT" ||
    normalized === "ACCOUNT_MANAGER" ||
    normalized === "PARTNER"
  ) {
    return "consumer";
  }
  return null;
}

export function isPlatformAdminRole(role: string | null | undefined): boolean {
  return (role ?? "").trim().toUpperCase() === "ADMIN";
}

type StateInput =
  | ReadonlyArray<
      Partial<DashboardStateRecord> & {
        entityType: DashboardEntityType;
        entityKey: string;
        enabled: boolean;
      }
    >
  | ReadonlyMap<string, boolean>;

export function buildStateMap(states: StateInput): StateMap {
  if (!Array.isArray(states)) {
    return new Map(states as ReadonlyMap<string, boolean>);
  }
  const map = new Map<string, boolean>();
  for (const state of states) {
    if (!state.surface) continue;
    map.set(
      stateKey(
        state.surface as DashboardSurface,
        state.entityType,
        state.entityKey,
      ),
      Boolean(state.enabled),
    );
  }
  return map;
}

function ensureStateMap(states: StateInput): StateMap {
  return Array.isArray(states) ? buildStateMap(states) : new Map(states as ReadonlyMap<string, boolean>);
}

function rawState(
  map: StateMap,
  surface: DashboardSurface,
  entityType: DashboardEntityType,
  entityKey: string,
): boolean {
  return map.get(stateKey(surface, entityType, entityKey)) !== false;
}

function isPageCoreLocked(
  surface: DashboardSurface,
  pageKey: string,
): boolean {
  return Boolean(SURFACE_INDEX[surface].pages.get(pageKey)?.core);
}

function isSectionCoreLocked(
  surface: DashboardSurface,
  sectionKey: string,
): boolean {
  return Boolean(SURFACE_INDEX[surface].sections.get(sectionKey)?.containsCore);
}

export function resolveEffectiveSectionDecision(
  surface: DashboardSurface,
  states: StateMap | ReadonlyArray<DashboardStateRecord> | ReadonlyMap<string, boolean>,
  sectionKey: string,
): DashboardSectionDecision | null {
  const section = SURFACE_INDEX[surface].sections.get(sectionKey);
  if (!section) return null;
  const map = ensureStateMap(states as StateInput);
  if (section.containsCore) {
    return {
      surface,
      sectionKey,
      allowed: true,
      coreLocked: true,
      blockedBy: [],
    };
  }
  const allowed = rawState(map, surface, "section", sectionKey);
  return {
    surface,
    sectionKey,
    allowed,
    coreLocked: false,
    blockedBy: allowed ? [] : [sectionKey],
  };
}

export function resolveEffectivePageDecision(
  surface: DashboardSurface,
  states: StateMap | ReadonlyArray<DashboardStateRecord> | ReadonlyMap<string, boolean>,
  pageKey: string,
): DashboardPageDecision | null {
  const page = SURFACE_INDEX[surface].pages.get(pageKey);
  if (!page) return null;
  const map = ensureStateMap(states as StateInput);

  if (page.core) {
    return {
      surface,
      pageKey,
      sectionKey: page.sectionKey,
      allowed: true,
      blockedBy: [],
      ownEnabled: true,
      sectionEnabled: true,
      ancestorsEnabled: true,
      inheritedBlocked: false,
    };
  }

  const section = SURFACE_INDEX[surface].sections.get(page.sectionKey)!;
  const sectionEnabled = section.containsCore
    ? true
    : rawState(map, surface, "section", page.sectionKey);
  const ancestorsEnabled = page.ancestorKeys.every((ancestorKey) => {
    if (isPageCoreLocked(surface, ancestorKey)) return true;
    return rawState(map, surface, "page", ancestorKey);
  });
  const ownEnabled = rawState(map, surface, "page", pageKey);

  const blockedBy: string[] = [];
  if (!sectionEnabled) blockedBy.push(page.sectionKey);
  if (!ancestorsEnabled) {
    for (const ancestorKey of page.ancestorKeys) {
      if (isPageCoreLocked(surface, ancestorKey)) continue;
      if (!rawState(map, surface, "page", ancestorKey)) {
        blockedBy.push(ancestorKey);
      }
    }
  }
  if (!ownEnabled) blockedBy.push(pageKey);

  const allowed = sectionEnabled && ancestorsEnabled && ownEnabled;
  let reason: DashboardPageDecision["reason"];
  if (!allowed) {
    if (!sectionEnabled) reason = "SECTION_DISABLED";
    else if (!ancestorsEnabled) reason = "PARENT_DISABLED";
    else reason = "PAGE_DISABLED";
  }
  const inheritedBlocked =
    !allowed && ownEnabled && (!sectionEnabled || !ancestorsEnabled);

  return {
    surface,
    pageKey,
    sectionKey: page.sectionKey,
    allowed,
    reason,
    blockedBy,
    ownEnabled,
    sectionEnabled,
    ancestorsEnabled,
    inheritedBlocked,
  };
}

export function resolveRouteGate(
  surface: DashboardSurface,
  pathname: string,
  states: StateMap | ReadonlyArray<DashboardStateRecord> | ReadonlyMap<string, boolean> = [],
): DashboardRouteGateResult {
  const resolved = resolveRoutePath(surface, pathname);
  if (!resolved) {
    return {
      surface,
      pathname: normalizePathname(pathname),
      kind: "unmapped",
      allowed: false,
      matched: false,
      pageKey: null,
      pageLabel: null,
      sectionKey: null,
      decision: null,
    };
  }
  const decision = resolveEffectivePageDecision(
    surface,
    states,
    resolved.pageKey,
  )!;
  return {
    surface,
    pathname: normalizePathname(pathname),
    kind: decision.allowed ? "allowed" : "denied",
    allowed: decision.allowed,
    matched: true,
    pageKey: resolved.pageKey,
    pageLabel: resolved.pageLabel,
    sectionKey: resolved.sectionKey,
    decision,
  };
}

function buildNavPageNode(
  surface: DashboardSurface,
  map: StateMap,
  pageKey: string,
  parentKey: string | null,
): DashboardNavPageNode | null {
  const page = SURFACE_INDEX[surface].pages.get(pageKey);
  if (!page) return null;
  const decision = resolveEffectivePageDecision(surface, map, pageKey)!;
  const children = (page.page.children ?? [])
    .filter((child) => !child.hiddenInNav)
    .map((child) => buildNavPageNode(surface, map, child.key, pageKey))
    .filter((child): child is DashboardNavPageNode => Boolean(child));

  return {
    key: pageKey,
    label: page.page.label,
    mobileLabel: page.page.mobileLabel ?? page.page.label,
    href: page.page.href,
    icon: page.page.icon,
    allowed: decision.allowed,
    core: page.core,
    hiddenInNav: page.hiddenInNav,
    bottomNav: page.bottomNav,
    sectionKey: page.sectionKey,
    parentKey,
    reason: decision.reason,
    blockedBy: decision.blockedBy,
    inheritedBlocked: decision.inheritedBlocked,
    children,
  };
}

/**
 * Build the resolved navigation tree for a snapshot. Disabled pages and
 * sections stay visible with `allowed: false`; only `hiddenInNav` internal
 * pages are omitted.
 */
export function buildNavigation(
  surface: DashboardSurface,
  states: StateMap | ReadonlyArray<DashboardStateRecord> | ReadonlyMap<string, boolean> = [],
): DashboardNavSectionNode[] {
  const map = ensureStateMap(states as StateInput);
  const catalog = DASHBOARD_CATALOG[surface];
  return catalog.sections.map((sectionDef) => {
    const section = SURFACE_INDEX[surface].sections.get(sectionDef.key)!;
    const sectionDecision = resolveEffectiveSectionDecision(
      surface,
      map,
      sectionDef.key,
    )!;
    const pages = sectionDef.pages
      .filter((page) => !page.hiddenInNav)
      .map((page) => buildNavPageNode(surface, map, page.key, null))
      .filter((page): page is DashboardNavPageNode => Boolean(page));
    return {
      key: section.key,
      label: section.section.label,
      description: section.section.description,
      allowed: sectionDecision.allowed,
      coreLocked: sectionDecision.coreLocked,
      disableable: section.disableable,
      pages,
    };
  });
}

export function flattenNavPages(
  sections: DashboardNavSectionNode[],
): DashboardNavPageNode[] {
  const result: DashboardNavPageNode[] = [];
  const visit = (page: DashboardNavPageNode) => {
    result.push(page);
    page.children.forEach(visit);
  };
  for (const section of sections) {
    for (const page of section.pages) visit(page);
  }
  return result;
}

export function getBottomNavPages(
  sections: DashboardNavSectionNode[],
): DashboardNavPageNode[] {
  return sections
    .flatMap((section) => section.pages)
    .filter((page) => page.bottomNav);
}

function findEntity(
  surface: DashboardSurface,
  entityType: DashboardEntityType,
  entityKey: string,
): ResolvedCatalogPage | ResolvedCatalogSection | null {
  if (entityType === "page") {
    return SURFACE_INDEX[surface].pages.get(entityKey) ?? null;
  }
  return SURFACE_INDEX[surface].sections.get(entityKey) ?? null;
}

function entityExistsInSurface(
  surface: DashboardSurface,
  entityType: DashboardEntityType,
  entityKey: string,
): boolean {
  return Boolean(findEntity(surface, entityType, entityKey));
}

function entityKeyExistsAnywhere(entityKey: string): boolean {
  return (KEY_SURFACES.get(entityKey)?.length ?? 0) > 0;
}

export function validateChanges(
  changes: ReadonlyArray<DashboardChangeInput>,
): DashboardAccessValidationResult {
  const errors: DashboardAccessValidationError[] = [];
  const normalizedChanges: DashboardChangeInput[] = [];
  const seen = new Set<string>();

  for (const change of changes) {
    if (
      !change ||
      typeof change !== "object" ||
      (change.surface !== "business" && change.surface !== "consumer") ||
      (change.entityType !== "section" && change.entityType !== "page") ||
      typeof change.entityKey !== "string" ||
      change.entityKey.trim() === "" ||
      typeof change.enabled !== "boolean"
    ) {
      errors.push({
        code: "INVALID_CHANGE",
        message: "Each change must contain a valid surface, entityType, entityKey and enabled flag.",
        details: { change },
      });
      continue;
    }

    const key = stateKey(change.surface, change.entityType, change.entityKey);
    if (seen.has(key)) {
      errors.push({
        code: "DUPLICATE_CHANGE",
        message: `Duplicate change for ${change.entityKey}.`,
        details: {
          surface: change.surface,
          entityType: change.entityType,
          entityKey: change.entityKey,
        },
      });
      continue;
    }
    seen.add(key);

    const inSurface = entityExistsInSurface(
      change.surface,
      change.entityType,
      change.entityKey,
    );
    if (!inSurface) {
      const otherSurfaceEntityType = (
        ["page", "section"] as DashboardEntityType[]
      ).find((entityType) =>
        entityExistsInSurface(change.surface, entityType, change.entityKey),
      );
      if (otherSurfaceEntityType) {
        errors.push({
          code: "ENTITY_TYPE_MISMATCH",
          message: `${change.entityKey} is a ${otherSurfaceEntityType}, not a ${change.entityType}.`,
          details: {
            surface: change.surface,
            entityType: change.entityType,
            expectedEntityType: otherSurfaceEntityType,
            entityKey: change.entityKey,
          },
        });
        continue;
      }
      if (entityKeyExistsAnywhere(change.entityKey)) {
        const surfaces = KEY_SURFACES.get(change.entityKey) ?? [];
        errors.push({
          code: "SURFACE_MISMATCH",
          message: `${change.entityKey} does not belong to the ${change.surface} audience.`,
          details: {
            surface: change.surface,
            entityType: change.entityType,
            entityKey: change.entityKey,
            validSurfaces: surfaces,
          },
        });
        continue;
      }
      errors.push({
        code: "UNKNOWN_ACCESS_KEY",
        message: `Unknown dashboard access key: ${change.entityKey}.`,
        details: {
          surface: change.surface,
          entityType: change.entityType,
          entityKey: change.entityKey,
        },
      });
      continue;
    }

    if (change.entityType === "page" && isPageCoreLocked(change.surface, change.entityKey)) {
      errors.push({
        code: "CORE_PAGE_LOCKED",
        message: `${change.entityKey} is an always-on core page and cannot be changed.`,
        details: {
          surface: change.surface,
          entityType: "page",
          entityKey: change.entityKey,
          pageKey: change.entityKey,
        },
      });
      continue;
    }

    if (
      change.entityType === "section" &&
      isSectionCoreLocked(change.surface, change.entityKey)
    ) {
      errors.push({
        code: "CORE_SECTION_LOCKED",
        message: `${change.entityKey} contains core pages and cannot be disabled as a whole.`,
        details: {
          surface: change.surface,
          entityType: "section",
          entityKey: change.entityKey,
          sectionKey: change.entityKey,
        },
      });
      continue;
    }

    normalizedChanges.push({
      surface: change.surface,
      entityType: change.entityType,
      entityKey: change.entityKey,
      enabled: change.enabled,
    });
  }

  return {
    valid: errors.length === 0,
    errors,
    normalizedChanges,
  };
}

export function effectiveLabel(
  surface: DashboardSurface,
  entityType: DashboardEntityType,
  entityKey: string,
): string {
  if (entityType === "page") {
    return SURFACE_INDEX[surface].pages.get(entityKey)?.page.label ?? entityKey;
  }
  return SURFACE_INDEX[surface].sections.get(entityKey)?.section.label ?? entityKey;
}

/**
 * Apply raw changes to an effective committed state array. Returns only raw
 * state diffs (comparing committed raw values, missing = enabled) and the full
 * proposed state records including inherited/unchanged rows for impact math.
 */
export function applyChanges(
  committedStates: ReadonlyArray<DashboardStateRecord>,
  changes: ReadonlyArray<DashboardChangeInput>,
): DashboardApplyResult {
  const map = buildStateMap(
    committedStates.map((state) => ({
      ...state,
      surface: state.surface,
    })),
  );
  const allKeys = new Map<string, DashboardStateRecord>();
  for (const state of committedStates) {
    if (!state.surface) continue;
    allKeys.set(stateKey(state.surface, state.entityType, state.entityKey), {
      surface: state.surface,
      entityType: state.entityType,
      entityKey: state.entityKey,
      enabled: Boolean(state.enabled),
    });
  }

  const rawChanges: DashboardRawChange[] = [];
  for (const change of changes) {
    const key = stateKey(change.surface, change.entityType, change.entityKey);
    const previousEnabled = map.get(key) !== false;
    if (previousEnabled !== change.enabled) {
      rawChanges.push({
        surface: change.surface,
        entityType: change.entityType,
        entityKey: change.entityKey,
        enabled: change.enabled,
        previousEnabled,
        label: effectiveLabel(
          change.surface,
          change.entityType,
          change.entityKey,
        ),
      });
    }
    map.set(key, change.enabled);
    allKeys.set(key, { ...change });
  }

  return {
    rawChanges,
    proposedStates: [...allKeys.values()],
  };
}

export function computeEffectiveImpact(
  committedStates: ReadonlyArray<DashboardStateRecord>,
  proposedStates: ReadonlyArray<DashboardStateRecord>,
): DashboardEffectiveImpact {
  const beforeMap = buildStateMap(committedStates);
  const afterMap = buildStateMap(proposedStates);
  const surfaces: DashboardSurfaceImpact[] = [];
  const allHidden: DashboardImpactPage[] = [];
  const allAvailable: DashboardImpactPage[] = [];

  for (const surface of DASHBOARD_SURFACE_KEYS) {
    const newlyHidden: DashboardImpactPage[] = [];
    const newlyAvailable: DashboardImpactPage[] = [];
    for (const pageKey of SURFACE_INDEX[surface].pageOrder) {
      const before = resolveEffectivePageDecision(surface, beforeMap, pageKey);
      const after = resolveEffectivePageDecision(surface, afterMap, pageKey);
      if (!before || !after) continue;
      if (before.allowed && !after.allowed) {
        const item: DashboardImpactPage = {
          surface,
          pageKey,
          pageLabel: SURFACE_INDEX[surface].pages.get(pageKey)!.page.label,
          sectionKey: after.sectionKey,
          sectionLabel:
            SURFACE_INDEX[surface].pages.get(pageKey)!.section.label,
          inherited:
            after.ownEnabled &&
            (!after.sectionEnabled || !after.ancestorsEnabled),
          blockedBy: after.blockedBy,
        };
        newlyHidden.push(item);
      } else if (!before.allowed && after.allowed) {
        const item: DashboardImpactPage = {
          surface,
          pageKey,
          pageLabel: SURFACE_INDEX[surface].pages.get(pageKey)!.page.label,
          sectionKey: after.sectionKey,
          sectionLabel:
            SURFACE_INDEX[surface].pages.get(pageKey)!.section.label,
          inherited: before.ownEnabled && (!before.sectionEnabled || !before.ancestorsEnabled),
          blockedBy: before.blockedBy,
        };
        newlyAvailable.push(item);
      }
    }
    const hiddenInherited = newlyHidden.filter((item) => item.inherited).length;
    const hiddenDirect = newlyHidden.length - hiddenInherited;
    surfaces.push({
      surface,
      newlyHidden,
      newlyAvailable,
      counts: {
        newlyHidden: newlyHidden.length,
        newlyAvailable: newlyAvailable.length,
        hiddenInherited,
        hiddenDirect,
      },
    });
    allHidden.push(...newlyHidden);
    allAvailable.push(...newlyAvailable);
  }

  const hiddenInherited = allHidden.filter((item) => item.inherited).length;
  return {
    surfaces,
    newlyHidden: allHidden,
    newlyAvailable: allAvailable,
    counts: {
      newlyHidden: allHidden.length,
      newlyAvailable: allAvailable.length,
      hiddenInherited,
      hiddenDirect: allHidden.length - hiddenInherited,
    },
    hasImmediateVisibleChange:
      allHidden.length > 0 || allAvailable.length > 0,
  };
}

export function computePreviewImpact(
  committedStates: ReadonlyArray<DashboardStateRecord>,
  changes: ReadonlyArray<DashboardChangeInput>,
): {
  apply: DashboardApplyResult;
  impact: DashboardEffectiveImpact;
} {
  const apply = applyChanges(committedStates, changes);
  const impact = computeEffectiveImpact(committedStates, apply.proposedStates);
  return { apply, impact };
}

export function previewChangesForSurface(
  surface: DashboardSurface,
  committedStates: ReadonlyArray<DashboardStateRecord>,
  changes: ReadonlyArray<DashboardChangeInput>,
): {
  apply: DashboardApplyResult;
  impact: DashboardEffectiveImpact;
} {
  const surfaceChanges = changes.filter((change) => change.surface === surface);
  return computePreviewImpact(committedStates, surfaceChanges);
}

export function catalogPageKeysForSurface(
  surface: DashboardSurface,
): string[] {
  return [...SURFACE_INDEX[surface].pages.keys()];
}

export function catalogVersionIsCurrent(version: string): boolean {
  return version === CATALOG_VERSION;
}
