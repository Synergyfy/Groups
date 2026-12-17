import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  applyChanges,
  buildNavigation,
  validateChanges,
  type DashboardStateRecord,
} from "@247gbs/dashboard-access";
import AccessDenied, { UnavailablePage } from "../src/dashboard-access/AccessDenied";
import {
  CatalogBottomNav,
  CatalogSidebar,
} from "../src/dashboard-access/CatalogNav";

let passed = 0;
function check(label: string, condition: boolean, detail?: string) {
  if (!condition) {
    console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
    process.exitCode = 1;
    return;
  }
  passed += 1;
  console.log(`PASS  ${label}`);
}

const deniedHtml = renderToStaticMarkup(
  createElement(AccessDenied, {
    pageLabel: "Contacts",
    homeHref: "/business/groups",
  }),
);
check(
  "AccessDenied uses the exact restricted heading",
  deniedHtml.includes("You can&#x27;t access this page for now") ||
    deniedHtml.includes("You can't access this page for now"),
);
check(
  "AccessDenied copy names the page and account manager",
  deniedHtml.includes(
    "Contacts is currently unavailable for your account. Please contact your account manager for assistance.",
  ),
);
check(
  "Contact Account Manager links to the env-built account manager path",
  deniedHtml.includes('href="/dashboard/account-manager"') &&
    deniedHtml.includes("Contact Account Manager"),
);
check(
  "Back to Dashboard link is present",
  deniedHtml.includes('href="/business/groups"') &&
    deniedHtml.includes("Back to Dashboard"),
);
check(
  "AccessDenied has no Retry or Contact Support actions",
  !deniedHtml.includes(">Retry<") &&
    !deniedHtml.includes("Contact Support"),
);
check(
  "AccessDenied uses alert semantics and reduced-motion-safe animation",
  deniedHtml.includes('role="alert"') &&
    deniedHtml.includes("motion-safe:animate-rise-in"),
);

const unavailableHtml = renderToStaticMarkup(
  createElement(UnavailablePage, { homeHref: "/consumer", kind: "role" }),
);
check(
  "generic unavailable state is separate from admin-disabled wording",
  unavailableHtml.includes("This page isn&#x27;t available for your account") &&
    !unavailableHtml.includes("You can&#x27;t access this page for now") &&
    !unavailableHtml.includes("Contact Account Manager"),
);

const disabledStates: DashboardStateRecord[] = applyChanges(
  [],
  validateChanges([
    {
      surface: "business",
      entityType: "page",
      entityKey: "business.contacts",
      enabled: false,
    },
    {
      surface: "business",
      entityType: "section",
      entityKey: "business.network",
      enabled: true,
    },
  ]).normalizedChanges,
).proposedStates;
const navigation = buildNavigation("business", disabledStates);
const sidebarHtml = renderToStaticMarkup(
  createElement(CatalogSidebar, {
    surface: "business",
    sections: navigation,
    pathname: "/business/groups",
    onNavigate: () => undefined,
  }),
);
check(
  "disabled nav entries stay rendered and clickable with allowed=false marker",
  sidebarHtml.includes('data-nav-key="business.contacts"') &&
    sidebarHtml.includes('data-dashboard-disabled="true"') &&
    sidebarHtml.includes('href="/business/contacts"') &&
    !sidebarHtml.includes('disabled=""'),
);
check(
  "hiddenInNav internal pages stay omitted from navigation",
  !sidebarHtml.includes('data-nav-key="business.groups.detail"') &&
    !sidebarHtml.includes('data-nav-key="business.journey"'),
);
check(
  "nav sections and pages mirror both audiences",
  sidebarHtml.includes("Groups") &&
    sidebarHtml.includes("Network") &&
    sidebarHtml.includes("Central Solution") &&
    sidebarHtml.includes("Account"),
);

const bottomHtml = renderToStaticMarkup(
  createElement(CatalogBottomNav, {
    surface: "consumer",
    sections: buildNavigation("consumer", [
      {
        surface: "consumer",
        entityType: "page",
        entityKey: "consumer.my-groups",
        enabled: false,
      },
    ]),
    pathname: "/consumer",
    onNavigate: () => undefined,
    onMore: () => undefined,
  }),
);
check(
  "mobile bottom nav keeps disabled entries visible and clickable",
  bottomHtml.includes('data-nav-key="consumer.my-groups"') &&
    bottomHtml.includes('data-dashboard-disabled="true"') &&
    bottomHtml.includes('href="/consumer/my-groups"') &&
    !bottomHtml.includes('disabled=""'),
);
check(
  "mobile bottom nav includes a More control for the full drawer",
  bottomHtml.includes("More"),
);

console.log(`\n${passed} dashboard access UI assertions passed`);
