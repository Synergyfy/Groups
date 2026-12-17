import type {
  DashboardSectionDef,
  DashboardSurface,
  DashboardSurfaceCatalogDef,
} from "./types.js";

/**
 * Canonical dashboard catalog — the single source of truth for dashboard
 * navigation, route ownership and admin access switches.
 *
 * Keys are stable semantic identifiers and must never be reused for a
 * different page. Only pages that genuinely exist for an audience belong in
 * that audience's catalog.
 */

const businessSections: DashboardSectionDef[] = [
  {
    key: "business.groups",
    label: "Groups",
    description:
      "Group discovery, required groups, owned groups and group detail pages.",
    pages: [
      {
        key: "business.groups.overview",
        label: "Overview",
        mobileLabel: "Group",
        description:
          "Groups overview and the default landing page for the business dashboard.",
        icon: "users",
        href: "/business/groups",
        routePatterns: ["/business/groups", "/business", "/business/overview"],
        core: true,
        bottomNav: true,
      },
      {
        key: "business.groups.required",
        label: "Required Groups",
        description: "Mandatory groups a business must join.",
        icon: "list-checks",
        href: "/business/groups/required",
      },
      {
        key: "business.groups.explore",
        label: "Explore Groups",
        mobileLabel: "Explore",
        description: "Browse and join groups available to the business.",
        icon: "compass",
        href: "/business/groups/explore",
        bottomNav: true,
      },
      {
        key: "business.groups.mine",
        label: "My Groups",
        description: "Groups the business owns, joined or was automatically added to.",
        icon: "folder-kanban",
        href: "/business/groups/mine",
        routePatterns: ["/business/groups/mine", "/business/groups/mine/:section"],
        views: ["section"],
      },
      {
        key: "business.groups.network",
        label: "Group Network",
        description: "Automatic network group and network progress.",
        icon: "share-2",
        href: "/business/groups/network",
        hiddenInNav: true,
      },
      {
        key: "business.groups.create",
        label: "Create Group",
        description: "Guided group creation wizard.",
        icon: "plus-circle",
        href: "/business/groups/create",
        hiddenInNav: true,
        children: [
          {
            key: "business.groups.create.success",
            label: "Group Created",
            description: "Confirmation screen after creating a group.",
            icon: "check-circle",
            href: "/business/groups/create/success",
            hiddenInNav: true,
          },
        ],
      },
      {
        key: "business.groups.detail",
        label: "Group Details",
        description: "Overview of a single group.",
        icon: "users",
        href: "/business/groups/:groupId",
        hiddenInNav: true,
        children: [
          {
            key: "business.groups.detail.members",
            label: "Group Members",
            description: "Member directory for a group.",
            icon: "user-check",
            href: "/business/groups/:groupId/members",
            hiddenInNav: true,
          },
          {
            key: "business.groups.detail.activity",
            label: "Group Activity",
            description: "Recent activity timeline for a group.",
            icon: "activity",
            href: "/business/groups/:groupId/activity",
            hiddenInNav: true,
          },
          {
            key: "business.groups.detail.invitations",
            label: "Group Invitations",
            description: "Invite businesses to a group and review invitations.",
            icon: "mail",
            href: "/business/groups/:groupId/invitations",
            hiddenInNav: true,
          },
          {
            key: "business.groups.detail.settings",
            label: "Group Settings",
            description: "Group owner settings and lifecycle actions.",
            icon: "settings",
            href: "/business/groups/:groupId/settings",
            hiddenInNav: true,
          },
        ],
      },
    ],
  },
  {
    key: "business.network",
    label: "Network",
    description: "Contacts, network lists, circles, invitations and messaging.",
    pages: [
      {
        key: "business.contacts",
        label: "Contacts",
        description: "Business network contacts captured into lists.",
        icon: "contact",
        href: "/business/contacts",
      },
      {
        key: "business.network.lists",
        label: "Network Lists",
        description: "Lists of contacts grouped by source or geography.",
        icon: "globe",
        href: "/business/network/lists",
      },
      {
        key: "business.circles",
        label: "Circles",
        mobileLabel: "Circle",
        description: "Circles built from network lists for campaigns and messaging.",
        icon: "circle-dot",
        href: "/business/circles",
        bottomNav: true,
        children: [
          {
            key: "business.circles.create",
            label: "Create Circle",
            description: "Create a new circle from network lists.",
            icon: "plus-circle",
            href: "/business/circles/create",
            hiddenInNav: true,
          },
          {
            key: "business.circles.detail",
            label: "Circle Details",
            description: "Workspace for a single circle.",
            icon: "circle-dot",
            href: "/business/circles/:circleId",
            hiddenInNav: true,
          },
        ],
      },
      {
        key: "business.invitations",
        label: "Invitations",
        description: "Incoming and outgoing group invitations.",
        icon: "mail",
        href: "/business/invitations",
        children: [
          {
            key: "business.invitations.detail",
            label: "Invitation Details",
            description: "Review or manage a single invitation.",
            icon: "mail-open",
            href: "/business/invitations/:invitationId/review",
            routePatterns: [
              "/business/invitations/:invitationId/review",
              "/business/invitations/:invitationId",
            ],
            views: ["invitationId"],
            hiddenInNav: true,
          },
        ],
      },
      {
        key: "business.messages",
        label: "Messages",
        description: "Central Hub conversations and group messaging.",
        icon: "message-square",
        href: "/business/messages",
      },
    ],
  },
  {
    key: "business.central",
    label: "Central Solution",
    description: "National community, location and prepaid access passes.",
    pages: [
      {
        key: "business.community",
        label: "National Community",
        description: "National community groups and updates.",
        icon: "users",
        href: "/business/community",
      },
      {
        key: "business.location",
        label: "My Location",
        description: "Business location and groups in the local area.",
        icon: "map-pin",
        href: "/business/location",
      },
      {
        key: "business.access-passes",
        label: "Access Passes",
        description: "Prepaid access passes, redemption and pass history.",
        icon: "ticket",
        href: "/business/access-passes",
      },
    ],
  },
  {
    key: "business.account",
    label: "Account",
    description: "Plan, account settings and guided journey.",
    pages: [
      {
        key: "business.plan",
        label: "Plan",
        description:
          "Choose, activate and manage the business plan. Always on so locked businesses cannot be locked out.",
        icon: "crown",
        href: "/business/plan",
        core: true,
      },
      {
        key: "business.settings",
        label: "Account Settings",
        description:
          "Business account profile, plan details and account recovery. Always on.",
        icon: "settings",
        href: "/business/settings",
        core: true,
      },
      {
        key: "business.journey",
        label: "My Journey",
        description: "Guided onboarding journey progress.",
        icon: "compass",
        href: "/business/journey",
        hiddenInNav: true,
      },
    ],
  },
];

const consumerSections: DashboardSectionDef[] = [
  {
    key: "consumer.home",
    label: "Home",
    description: "Consumer home dashboard.",
    pages: [
      {
        key: "consumer.home",
        label: "Home",
        description: "Consumer home dashboard and community overview. Always on.",
        icon: "layout-grid",
        href: "/consumer",
        routePatterns: ["/consumer"],
        core: true,
        bottomNav: true,
      },
    ],
  },
  {
    key: "consumer.groups",
    label: "Groups",
    description: "Joined groups, discovery and group detail pages.",
    pages: [
      {
        key: "consumer.my-groups",
        label: "My Groups",
        description: "Groups the consumer has joined.",
        icon: "users",
        href: "/consumer/my-groups",
        bottomNav: true,
      },
      {
        key: "consumer.discover",
        label: "Discover Groups",
        mobileLabel: "Discover",
        description: "Discover local community groups and recommendations.",
        icon: "compass",
        href: "/consumer/discover",
        bottomNav: true,
      },
      {
        key: "consumer.groups.detail",
        label: "Group Details",
        description: "Details and activity for a single consumer group.",
        icon: "users",
        href: "/consumer/groups/:groupId",
        hiddenInNav: true,
      },
    ],
  },
  {
    key: "consumer.community",
    label: "Community",
    description: "Invitations and circle details.",
    pages: [
      {
        key: "consumer.invitations",
        label: "Invitations",
        description: "Pending and past group and circle invitations.",
        icon: "mail",
        href: "/consumer/invitations",
        children: [
          {
            key: "consumer.invitations.detail",
            label: "Invitation Review",
            description: "Review a single invitation before accepting or declining.",
            icon: "mail-open",
            href: "/consumer/invitations/:invitationId/review",
            hiddenInNav: true,
          },
        ],
      },
      {
        key: "consumer.circles.detail",
        label: "Circle Details",
        description: "Details and activity for a consumer circle.",
        icon: "circle-dot",
        href: "/consumer/circles/:groupId",
        hiddenInNav: true,
      },
    ],
  },
  {
    key: "consumer.account",
    label: "Account",
    description: "Consumer profile settings.",
    pages: [
      {
        key: "consumer.account",
        label: "My Profile",
        mobileLabel: "Profile",
        description:
          "Consumer profile, preferences and sign-in recovery. Always on.",
        icon: "user-circle",
        href: "/consumer/account",
        core: true,
        bottomNav: true,
      },
    ],
  },
];

export const DASHBOARD_SURFACES: DashboardSurfaceCatalogDef[] = [
  {
    surface: "business",
    label: "Business",
    dashboardRoot: "/business",
    sections: businessSections,
  },
  {
    surface: "consumer",
    label: "Customer",
    dashboardRoot: "/consumer",
    sections: consumerSections,
  },
];

export const DASHBOARD_SURFACE_KEYS: DashboardSurface[] = ["business", "consumer"];

/**
 * Deterministic, dependency-free hash of the catalog definitions. It changes
 * whenever catalog keys, labels, routes or hierarchy change so the API and
 * admin editor can detect deploy skew.
 */
function fnv1a64(input: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= BigInt(input.charCodeAt(index));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}

function canonicalCatalogSource(): string {
  return JSON.stringify(
    DASHBOARD_SURFACES.map((surface) => ({
      surface: surface.surface,
      label: surface.label,
      dashboardRoot: surface.dashboardRoot,
      sections: surface.sections,
    })),
  );
}

export const CATALOG_VERSION = `v1-${fnv1a64(canonicalCatalogSource()).slice(0, 16)}`;

export function getCatalogVersion(): string {
  return CATALOG_VERSION;
}

export function getSurfaceCatalog(
  surface: DashboardSurface,
): DashboardSurfaceCatalogDef {
  const found = DASHBOARD_SURFACES.find((entry) => entry.surface === surface);
  if (!found) {
    throw new Error(`Unknown dashboard surface: ${surface}`);
  }
  return found;
}

export const DASHBOARD_CATALOG: Record<
  DashboardSurface,
  DashboardSurfaceCatalogDef
> = {
  business: getSurfaceCatalog("business"),
  consumer: getSurfaceCatalog("consumer"),
};
