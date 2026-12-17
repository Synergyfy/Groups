import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CATALOG_VERSION,
  DASHBOARD_CATALOG,
  DASHBOARD_SURFACE_KEYS,
  applyChanges,
  buildNavigation,
  catalogPageKeysForSurface,
  computeEffectiveImpact,
  flattenNavPages,
  getBottomNavPages,
  getCatalogVersion,
  getResolvedCatalogPage,
  getResolvedCatalogSection,
  isPlatformAdminRole,
  listResolvedCatalogPages,
  mapRoleToSurface,
  normalizePathname,
  resolveEffectivePageDecision,
  resolveRouteGate,
  resolveRoutePath,
  validateChanges,
  type DashboardStateRecord,
} from "../dist/index.js";

const states = (
  entries: Array<
    [
      "business" | "consumer",
      "page" | "section",
      string,
      boolean,
    ]
  >,
): DashboardStateRecord[] =>
  entries.map(([surface, entityType, entityKey, enabled]) => ({
    surface,
    entityType,
    entityKey,
    enabled,
  }));

test("catalog version hash is stable and exposed", () => {
  assert.match(CATALOG_VERSION, /^v1-[0-9a-f]{16}$/);
  assert.equal(getCatalogVersion(), CATALOG_VERSION);
  assert.equal(getCatalogVersion(), getCatalogVersion());
});

test("exact navigation labels per audience", () => {
  const businessNav = buildNavigation("business", []);
  const businessLabels = businessNav.flatMap((section) =>
    section.pages.map((page) => page.label),
  );
  assert.deepEqual(businessLabels, [
    "Overview",
    "Required Groups",
    "Explore Groups",
    "My Groups",
    "Contacts",
    "Network Lists",
    "Circles",
    "Invitations",
    "Messages",
    "National Community",
    "My Location",
    "Access Passes",
    "Plan",
    "Account Settings",
  ]);
  assert.deepEqual(
    businessNav.map((section) => section.label),
    ["Groups", "Network", "Central Solution", "Account"],
  );

  const consumerNav = buildNavigation("consumer", []);
  assert.deepEqual(
    consumerNav.flatMap((section) => section.pages.map((page) => page.label)),
    ["Home", "My Groups", "Discover Groups", "Invitations", "My Profile"],
  );
  assert.deepEqual(
    getBottomNavPages(consumerNav)
      .map((page) => page.mobileLabel ?? page.label),
    ["Home", "My Groups", "Discover", "Profile"],
  );
});

test("business-only pages are absent from the consumer catalog", () => {
  const consumerKeys = new Set(catalogPageKeysForSurface("consumer"));
  for (const key of [
    "business.plan",
    "business.access-passes",
    "business.settings",
    "business.contacts",
    "business.circles",
    "business.groups.create",
  ]) {
    assert.equal(
      consumerKeys.has(key),
      false,
      `${key} must not exist in consumer catalog`,
    );
    const validation = validateChanges([
      { surface: "consumer", entityType: "page", entityKey: key, enabled: false },
    ]);
    assert.equal(validation.valid, false);
    assert.equal(validation.errors[0]?.code, "SURFACE_MISMATCH");
    assert.equal(validation.errors[0]?.details.pageKey, undefined);
    assert.equal(validation.errors[0]?.details.entityKey, key);
  }
  // Core consumer pages live only in consumer catalog.
  const businessKeys = new Set(catalogPageKeysForSurface("business"));
  assert.equal(businessKeys.has("consumer.home"), false);
  assert.equal(businessKeys.has("consumer.account"), false);
});

test("hiddenInNav pages are omitted while disabled pages and sections stay visible", () => {
  const nav = buildNavigation("business", []);
  const visibleKeys = flattenNavPages(nav).map((page) => page.key);
  assert.equal(visibleKeys.includes("business.groups.detail"), false);
  assert.equal(visibleKeys.includes("business.groups.create"), false);
  assert.equal(visibleKeys.includes("business.journey"), false);
  assert.equal(visibleKeys.includes("business.contacts"), true);

  const disabledStates = states([
    ["business", "section", "business.network", false],
    ["business", "page", "business.community", false],
  ]);
  const disabledNav = buildNavigation("business", disabledStates);
  const networkSection = disabledNav.find(
    (section) => section.key === "business.network",
  )!;
  assert.equal(networkSection.allowed, false);
  const contacts = flattenNavPages(disabledNav).find(
    (page) => page.key === "business.contacts",
  )!;
  assert.ok(contacts, "disabled page must stay in navigation");
  assert.equal(contacts.allowed, false);
  assert.equal(contacts.reason, "SECTION_DISABLED");
  assert.equal(contacts.inheritedBlocked, true);
  // Other sections unaffected.
  const central = disabledNav.find(
    (section) => section.key === "business.central",
  )!;
  assert.equal(central.allowed, true);
  const community = flattenNavPages(disabledNav).find(
    (page) => page.key === "business.community",
  )!;
  assert.equal(community.allowed, false);
  assert.equal(community.reason, "PAGE_DISABLED");
  assert.equal(community.inheritedBlocked, false);
});

test("core pages and sections containing core pages are locked", () => {
  for (const [surface, type, key, expectedCode] of [
    ["business", "page", "business.groups.overview", "CORE_PAGE_LOCKED"],
    ["business", "page", "business.plan", "CORE_PAGE_LOCKED"],
    ["business", "page", "business.settings", "CORE_PAGE_LOCKED"],
    ["consumer", "page", "consumer.home", "CORE_PAGE_LOCKED"],
    ["consumer", "page", "consumer.account", "CORE_PAGE_LOCKED"],
    ["business", "section", "business.groups", "CORE_SECTION_LOCKED"],
    ["business", "section", "business.account", "CORE_SECTION_LOCKED"],
    ["consumer", "section", "consumer.home", "CORE_SECTION_LOCKED"],
    ["consumer", "section", "consumer.account", "CORE_SECTION_LOCKED"],
  ] as const) {
    const result = validateChanges([
      {
        surface,
        entityType: type,
        entityKey: key,
        enabled: false,
      },
    ]);
    assert.equal(result.valid, false);
    assert.equal(result.errors[0]?.code, expectedCode);
  }
  const coreSections = listResolvedCatalogPages("business");
  assert.ok(coreSections.some((page) => page.core));
  // Resolver treats core pages as always allowed even if a stale row says off.
  const stale = states([["business", "page", "business.plan", false]]);
  assert.equal(
    resolveEffectivePageDecision("business", stale, "business.plan")?.allowed,
    true,
  );
  assert.equal(
    resolveEffectivePageDecision("business", stale, "business.groups.overview")?.allowed,
    true,
  );
});

test("validation rejects duplicates, unknown keys, type mismatches and non-gateable sections", () => {
  const duplicate = validateChanges([
    { surface: "consumer", entityType: "page", entityKey: "consumer.my-groups", enabled: false },
    { surface: "consumer", entityType: "page", entityKey: "consumer.my-groups", enabled: true },
  ]);
  assert.equal(duplicate.valid, false);
  assert.equal(duplicate.errors[0]?.code, "DUPLICATE_CHANGE");

  const unknown = validateChanges([
    { surface: "consumer", entityType: "page", entityKey: "consumer.nope", enabled: false },
  ]);
  assert.equal(unknown.valid, false);
  assert.equal(unknown.errors[0]?.code, "UNKNOWN_ACCESS_KEY");

  const mismatch = validateChanges([
    { surface: "consumer", entityType: "page", entityKey: "business.contacts", enabled: false },
  ]);
  assert.equal(mismatch.valid, false);
  assert.equal(mismatch.errors[0]?.code, "SURFACE_MISMATCH");

  const typeMismatch = validateChanges([
    { surface: "business", entityType: "section", entityKey: "business.contacts", enabled: false },
  ]);
  assert.equal(typeMismatch.valid, false);
  assert.equal(typeMismatch.errors[0]?.code, "ENTITY_TYPE_MISMATCH");
});

test("section and ancestor inheritance with state restoration", () => {
  // Section off blocks all children; raw child settings remain intact in state.
  const sectionOff = validateChanges([
    { surface: "business", entityType: "section", entityKey: "business.network", enabled: false },
  ]);
  assert.equal(sectionOff.valid, true);
  const applied = applyChanges([], sectionOff.normalizedChanges);
  assert.equal(applied.rawChanges.length, 1);
  const contactsDecision = resolveEffectivePageDecision(
    "business",
    applied.proposedStates,
    "business.contacts",
  )!;
  assert.equal(contactsDecision.allowed, false);
  assert.equal(contactsDecision.reason, "SECTION_DISABLED");
  assert.equal(contactsDecision.ownEnabled, true);
  assert.equal(contactsDecision.inheritedBlocked, true);

  // While section is off, a child can be configured individually and stays preserved.
  const childOff = validateChanges([
    { surface: "business", entityType: "section", entityKey: "business.network", enabled: false },
    { surface: "business", entityType: "page", entityKey: "business.contacts", enabled: false },
  ]);
  assert.equal(childOff.valid, true);
  const both = applyChanges([], childOff.normalizedChanges);
  const rawChild = both.proposedStates.find(
    (state) => state.entityKey === "business.contacts",
  );
  assert.equal(rawChild?.enabled, false);

  // Re-enable section: individually-on children restore, individually-off stays off.
  const restored = applyChanges(
    both.proposedStates,
    validateChanges([
      { surface: "business", entityType: "section", entityKey: "business.network", enabled: true },
    ]).normalizedChanges,
  ).proposedStates;
  assert.equal(
    resolveEffectivePageDecision("business", restored, "business.messages")?.allowed,
    true,
  );
  assert.equal(
    resolveEffectivePageDecision("business", restored, "business.contacts")?.allowed,
    false,
  );
  assert.equal(
    resolveEffectivePageDecision("business", restored, "business.contacts")?.reason,
    "PAGE_DISABLED",
  );

  // Ancestor page inheritance: circles off blocks create/detail children.
  const circlesOff = applyChanges(
    [],
    validateChanges([
      { surface: "business", entityType: "page", entityKey: "business.circles", enabled: false },
    ]).normalizedChanges,
  ).proposedStates;
  const detail = resolveEffectivePageDecision(
    "business",
    circlesOff,
    "business.circles.detail",
  )!;
  assert.equal(detail.allowed, false);
  assert.equal(detail.reason, "PARENT_DISABLED");
  assert.equal(detail.inheritedBlocked, true);
  assert.equal(
    resolveEffectivePageDecision("business", circlesOff, "business.circles.create")?.reason,
    "PARENT_DISABLED",
  );
});

test("route resolution handles trailing slashes, queries, aliases, dynamic routes and unmapped paths", () => {
  assert.equal(normalizePathname("/business/groups/?tab=1#x"), "/business/groups");
  assert.equal(resolveRoutePath("business", "/business/groups/?tab=1#x")?.pageKey, "business.groups.overview");
  assert.equal(resolveRoutePath("business", "/business")?.pageKey, "business.groups.overview");
  assert.equal(resolveRoutePath("business", "/business/overview/")?.pageKey, "business.groups.overview");
  assert.equal(resolveRoutePath("business", "/business/groups/required")?.pageKey, "business.groups.required");
  assert.equal(resolveRoutePath("business", "/business/groups/mine/marketing")?.pageKey, "business.groups.mine");
  assert.equal(resolveRoutePath("business", "/business/groups/abc-123")?.pageKey, "business.groups.detail");
  assert.equal(
    resolveRoutePath("business", "/business/groups/abc-123/members")?.pageKey,
    "business.groups.detail.members",
  );
  assert.equal(resolveRoutePath("business", "/business/groups/mine/members")?.pageKey, "business.groups.mine");
  assert.equal(resolveRoutePath("business", "/business/invitations/inv-1/review")?.pageKey, "business.invitations.detail");
  assert.equal(resolveRoutePath("business", "/business/invitations/inv-1")?.pageKey, "business.invitations.detail");
  assert.equal(resolveRoutePath("consumer", "/consumer/?x=1")?.pageKey, "consumer.home");
  assert.equal(resolveRoutePath("consumer", "/consumer/discover/?city=London")?.pageKey, "consumer.discover");
  assert.equal(resolveRoutePath("consumer", "/consumer/groups/group-1")?.pageKey, "consumer.groups.detail");
  assert.equal(resolveRoutePath("business", "/consumer/my-groups"), null);
  assert.equal(resolveRoutePath("consumer", "/business/plan"), null);

  const gate = resolveRouteGate("business", "/business/contacts/", []);
  assert.equal(gate.kind, "allowed");
  assert.equal(gate.pageKey, "business.contacts");
  const unmapped = resolveRouteGate("business", "/business/not-real", []);
  assert.equal(unmapped.kind, "unmapped");
  assert.equal(unmapped.allowed, false);
});

test("effective impact is deduplicated and distinguishes inherited vs direct blocks", () => {
  const before: DashboardStateRecord[] = [];
  const sectionOff = applyChanges(
    before,
    validateChanges([
      { surface: "business", entityType: "section", entityKey: "business.central", enabled: false },
    ]).normalizedChanges,
  ).proposedStates;
  const impact = computeEffectiveImpact(before, sectionOff);
  const business = impact.surfaces.find((entry) => entry.surface === "business")!;
  assert.equal(impact.surfaces.find((entry) => entry.surface === "consumer")?.counts.newlyHidden, 0);
  assert.equal(business.counts.newlyHidden, 3);
  assert.equal(business.counts.hiddenInherited, 3);
  assert.equal(business.counts.hiddenDirect, 0);
  assert.equal(new Set(business.newlyHidden.map((item) => item.pageKey)).size, 3);
  assert.deepEqual(
    business.newlyHidden.map((item) => item.pageKey).sort(),
    ["business.access-passes", "business.community", "business.location"],
  );
  assert.ok(business.newlyHidden.every((item) => item.inherited));

  const childOff = applyChanges(
    before,
    validateChanges([
      { surface: "consumer", entityType: "page", entityKey: "consumer.my-groups", enabled: false },
    ]).normalizedChanges,
  ).proposedStates;
  const childImpact = computeEffectiveImpact(before, childOff);
  assert.equal(childImpact.counts.newlyHidden, 1);
  assert.equal(childImpact.counts.hiddenDirect, 1);
  assert.equal(childImpact.newlyHidden[0]?.pageKey, "consumer.my-groups");
  assert.equal(childImpact.newlyHidden[0]?.inherited, false);

  // Restoring a section with one child off restores the on children only.
  const mixed = applyChanges(
    before,
    validateChanges([
      { surface: "business", entityType: "section", entityKey: "business.central", enabled: false },
      { surface: "business", entityType: "page", entityKey: "business.community", enabled: false },
    ]).normalizedChanges,
  ).proposedStates;
  const restoreImpact = computeEffectiveImpact(
    mixed,
    applyChanges(
      mixed,
      validateChanges([
        { surface: "business", entityType: "section", entityKey: "business.central", enabled: true },
      ]).normalizedChanges,
    ).proposedStates,
  );
  assert.equal(restoreImpact.counts.newlyAvailable, 2);
  assert.equal(restoreImpact.counts.newlyHidden, 0);
});

test("role to audience mapping keeps admin separate and supports consumer roles", () => {
  assert.equal(mapRoleToSurface("BUSINESS"), "business");
  assert.equal(mapRoleToSurface("CUSTOMER"), "consumer");
  assert.equal(mapRoleToSurface("AGENT"), "consumer");
  assert.equal(mapRoleToSurface("CONSULTANT"), "consumer");
  assert.equal(mapRoleToSurface("ACCOUNT_MANAGER"), "consumer");
  assert.equal(mapRoleToSurface("PARTNER"), "consumer");
  assert.equal(mapRoleToSurface("ADMIN"), null);
  assert.equal(mapRoleToSurface("UNKNOWN"), null);
  assert.equal(isPlatformAdminRole("admin"), true);
  assert.equal(isPlatformAdminRole("BUSINESS"), false);
  assert.equal(getResolvedCatalogSection("business", "business.groups")?.containsCore, true);
  assert.equal(getResolvedCatalogSection("consumer", "consumer.groups")?.disableable, true);
  assert.equal(getResolvedCatalogPage("business", "business.plan")?.core, true);
});

test("route coverage: every dashboard route and catalog nav href has exactly one owner", () => {
  const routerSource = readFileSync(
    new URL("../../../apps/web/src/app/router.tsx", import.meta.url),
    "utf8",
  );

  const businessBlock = routerSource.match(
    /const businessRoutes = \[([\s\S]*?)\n\];/,
  );
  assert.ok(businessBlock, "businessRoutes block must exist");
  const extractPaths = (block: string): string[] => {
    const result: string[] = [];
    for (const line of block.split("\n")) {
      const pathIndex = line.indexOf('path:');
      if (pathIndex < 0) continue;
      if (line.slice(0, pathIndex).includes("//")) continue;
      const match = line.slice(pathIndex).match(/path:\s*"([^"]+)"/);
      if (match) result.push(match[1]!);
    }
    return result;
  };

  const businessPaths = new Set<string>(["/business"]);
  for (const path of extractPaths(businessBlock[1])) {
    businessPaths.add(`/business/${path.replace(/^\/+/, "")}`);
  }

  const consumerStart = routerSource.indexOf('path: "/consumer"');
  const participantStart = routerSource.indexOf('path: "/participant"');
  assert.ok(consumerStart >= 0 && participantStart > consumerStart);
  const consumerBlock = routerSource.slice(consumerStart, participantStart);
  const consumerPaths = new Set<string>(["/consumer"]);
  for (const path of extractPaths(consumerBlock)) {
    if (path === "*" || path === "/consumer") continue;
    consumerPaths.add(`/consumer/${path.replace(/^\/+/, "")}`);
  }

  const checkCoverage = (
    surface: "business" | "consumer",
    paths: Set<string>,
  ) => {
    const patternOwners = new Map<string, string>();
    for (const page of listResolvedCatalogPages(surface)) {
      for (const pattern of page.routePatterns) {
        assert.equal(
          patternOwners.has(pattern),
          false,
          `duplicate route owner for ${pattern}: ${patternOwners.get(pattern)} and ${page.page.key}`,
        );
        patternOwners.set(pattern, page.page.key);
        const resolved = resolveRoutePath(surface, page.page.href);
        assert.equal(
          resolved?.pageKey,
          page.page.key,
          `nav href ${page.page.href} must resolve to its own page`,
        );
      }
      // Every catalog key is globally unique across surfaces.
      assert.ok(page.page.key.startsWith(`${surface}.`));
    }
    for (const path of paths) {
      const resolved = resolveRoutePath(surface, path);
      assert.ok(resolved, `unmapped dashboard route: ${path}`);
      assert.ok(
        patternOwners.has(resolved.matchedPattern),
        `route ${path} matched pattern ${resolved.matchedPattern} not owned by a page`,
      );
    }
    // Conversely every catalog route pattern should map to a real route file
    // path (aliases included) — no orphan navigation entries.
    for (const pattern of patternOwners.keys()) {
      assert.ok(
        paths.has(pattern) || pattern.includes(":"),
        `catalog route pattern ${pattern} does not correspond to a dashboard route file`,
      );
    }
  };

  checkCoverage("business", businessPaths);
  checkCoverage("consumer", consumerPaths);

  // Every key in every catalog is unique across surfaces.
  const keys = DASHBOARD_SURFACE_KEYS.flatMap((surface) =>
    listResolvedCatalogPages(surface).map((page) => page.page.key),
  );
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(DASHBOARD_CATALOG.business.dashboardRoot, "/business");
  assert.equal(DASHBOARD_CATALOG.consumer.dashboardRoot, "/consumer");
});
