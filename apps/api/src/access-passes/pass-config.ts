import { BadRequestException } from "@nestjs/common";
import { jsonObject } from "../admin/admin.mappers.js";

/**
 * Navigation ids a pass may disable. They mirror the ids attached to the
 * business navigation in `apps/web/src/app/BusinessLayout.tsx`.
 */
export const KNOWN_NAV_IDS = [
  "nav.groups.overview",
  "nav.groups.required",
  "nav.groups.explore",
  "nav.groups.mine",
  "nav.contacts",
  "nav.network.lists",
  "nav.circles",
  "nav.invitations",
  "nav.messages",
  "nav.community",
  "nav.location",
  "nav.access-passes",
  "nav.plan",
  "nav.settings",
  "nav.mobile.groups",
  "nav.mobile.explore",
  "nav.mobile.circles",
] as const;

export type KnownNavId = (typeof KNOWN_NAV_IDS)[number];

export interface PassConfiguration {
  quotas: Record<string, number>;
  featureFlags: Record<string, boolean>;
  disabledNavIds: string[];
}

export interface PassConfigField {
  key: string;
  label: string;
  description: string;
  type: "quota" | "flag" | "nav";
  defaultValue: number | boolean;
}

/** The editable schema the admin builder and `GET /access-passes/schema` use. */
export const PASS_CONFIG_SCHEMA: {
  quotas: PassConfigField[];
  featureFlags: PassConfigField[];
  navigation: Array<{ id: string; label: string; description: string }>;
} = {
  quotas: [
    {
      key: "maxGroups",
      label: "Maximum groups",
      description:
        "How many groups the business can own while this pass is active. Use -1 for unlimited.",
      type: "quota",
      defaultValue: 5,
    },
    {
      key: "maxCircles",
      label: "Maximum circles",
      description:
        "How many circles the business can create while this pass is active. Use -1 for unlimited.",
      type: "quota",
      defaultValue: 3,
    },
    {
      key: "maxTeamMembers",
      label: "Maximum team members",
      description:
        "Reserved for team management. The limit is stored and shown to the business now, and enforced when team seats are added.",
      type: "quota",
      defaultValue: 5,
    },
    {
      key: "monthlyPoints",
      label: "Monthly points allowance",
      description:
        "Reserved for rewards spending. The allowance is stored and shown to the business now, and enforced when points are spent.",
      type: "quota",
      defaultValue: 1000,
    },
  ],
  featureFlags: [
    {
      key: "canCreateGroups",
      label: "Can create groups",
      description:
        "Allow the business to create new groups while this pass is active. Turning this off hides the create action and blocks the API.",
      type: "flag",
      defaultValue: true,
    },
    {
      key: "hasAdvancedAnalytics",
      label: "Advanced analytics",
      description:
        "Unlock reporting and analytics features for this pass. Shown on the business pass card.",
      type: "flag",
      defaultValue: false,
    },
    {
      key: "canRunPaidGroups",
      label: "Paid groups",
      description:
        "Allow the business to set a contribution on groups while this pass is active.",
      type: "flag",
      defaultValue: false,
    },
  ],
  navigation: [
    { id: "nav.groups.overview", label: "Groups overview", description: "Hide the main groups dashboard." },
    { id: "nav.groups.required", label: "Required groups", description: "Hide the required groups page." },
    { id: "nav.groups.explore", label: "Explore groups", description: "Hide the group directory." },
    { id: "nav.groups.mine", label: "My groups", description: "Hide the business's own groups." },
    { id: "nav.contacts", label: "Contacts", description: "Hide the contacts page." },
    { id: "nav.network.lists", label: "Network lists", description: "Hide network lists." },
    { id: "nav.circles", label: "Circles", description: "Hide circles." },
    { id: "nav.invitations", label: "Invitations", description: "Hide invitations." },
    { id: "nav.messages", label: "Messages", description: "Hide messaging." },
    { id: "nav.community", label: "National community", description: "Hide the national community page." },
    { id: "nav.location", label: "My location", description: "Hide the location page." },
    { id: "nav.access-passes", label: "Access passes", description: "Hide the access-pass store and code redemption page." },
    { id: "nav.plan", label: "Plan", description: "Hide the plan page." },
    { id: "nav.settings", label: "Account settings", description: "Hide account settings." },
  ],
};

/** True when a quota means "no limit". -1 is canonical; 999+ is accepted. */
export function isUnlimited(value: number): boolean {
  return value < 0 || value >= 999;
}

/** A quota converted for arithmetic/enforcement. Unlimited becomes Infinity. */
export function quotaLimit(value: number | null | undefined): number {
  if (value == null || !Number.isFinite(value)) return 0;
  return isUnlimited(value) ? Number.POSITIVE_INFINITY : Math.max(0, value);
}

/**
 * Normalise a stored pass configuration. Used by admin writes (strict) and
 * upstream/Central snapshots (lenient). Unknown nav ids are dropped in both
 * modes; malformed quota/flag values are rejected in strict mode.
 */
export function parsePassConfiguration(
  input: unknown,
  options: { strict?: boolean } = {},
): PassConfiguration {
  const source = jsonObject(input);
  const strict = options.strict !== false;

  const quotasSource = jsonObject(source.quotas);
  const quotas: Record<string, number> = {};
  for (const [key, raw] of Object.entries(quotasSource)) {
    if (raw === undefined || raw === null || raw === "") continue;
    const value = Number(raw);
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < -1) {
      if (strict) {
        throw new BadRequestException(
          `Quota "${key}" must be a whole number of -1 or more (-1 means unlimited).`,
        );
      }
      continue;
    }
    quotas[key] = value;
  }

  const flagsSource = jsonObject(source.featureFlags);
  const featureFlags: Record<string, boolean> = {};
  for (const [key, raw] of Object.entries(flagsSource)) {
    if (raw === undefined || raw === null) continue;
    if (typeof raw === "boolean") {
      featureFlags[key] = raw;
    } else if (strict) {
      throw new BadRequestException(`Feature flag "${key}" must be true or false.`);
    }
  }

  const navSource = Array.isArray(source.disabledNavIds)
    ? source.disabledNavIds
    : [];
  const known = new Set<string>(KNOWN_NAV_IDS);
  const disabledNavIds = [
    ...new Set(
      navSource
        .map(String)
        .filter((id) => known.has(id)),
    ),
  ];

  return { quotas, featureFlags, disabledNavIds };
}

/** Shape returned to the business UI and stored on the BusinessPlan projection. */
export function passConfigView(config: unknown): PassConfiguration {
  return parsePassConfiguration(config, { strict: false });
}

/**
 * Overlay the limits published by Central Hub onto a local pass configuration.
 *
 * Central's bundle editor stores a flat `{ maxGroups: 5, canCreateGroups: true }`
 * in `AccessPlanAppBundle.limits` / `PlatformPackage.limits`, but an upstream
 * may also send the already-nested `{ quotas, featureFlags }` shape. Numeric
 * keys override quotas, booleans override feature flags, and the local
 * navigation policy is always preserved because Central does not send it.
 */
export function mergePassConfiguration(
  base: unknown,
  overrides: unknown,
): PassConfiguration {
  const config = passConfigView(base);
  const source = jsonObject(overrides);
  if (Object.keys(source).length === 0) return config;

  const quotaSource = {
    ...source,
    ...jsonObject(source.quotas),
  };
  const flagSource = {
    ...source,
    ...jsonObject(source.featureFlags),
  };

  const quotas = { ...config.quotas };
  for (const [key, raw] of Object.entries(quotaSource)) {
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    quotas[key] = Math.max(-1, Math.trunc(raw));
  }

  const featureFlags = { ...config.featureFlags };
  for (const [key, raw] of Object.entries(flagSource)) {
    if (typeof raw === "boolean") featureFlags[key] = raw;
  }

  return { quotas, featureFlags, disabledNavIds: config.disabledNavIds };
}
