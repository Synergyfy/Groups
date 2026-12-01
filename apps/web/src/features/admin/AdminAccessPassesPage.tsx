import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  Info,
  KeyRound,
  Loader2,
  Mail,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Ticket,
  Trash2,
  Users,
  X,
} from "lucide-react";
import Badge from "../../components/ui/Badge";
import Button from "../../components/ui/Button";
import Card, { CardBody } from "../../components/ui/Card";
import Modal from "../../components/ui/Modal";
import StatCard from "../../components/ui/StatCard";
import Toast from "../../components/ui/Toast";
import { errorMessage } from "../../app/api";
import {
  accessPassesAdminApi,
  type AdminPassCode,
  type AdminPassGrant,
  type AdminPassPlan,
  type AdminPassStats,
} from "../../admin/accessPassesAdminApi";
import {
  formatPassDate,
  quotaLabel,
} from "../../business/accessPassesApi";

type Tab = "plans" | "codes" | "grants" | "stats";

const QUOTA_FIELDS = [
  {
    key: "maxGroups",
    label: "Maximum groups",
    help: "How many groups this business can own while the pass is active. Use -1 for unlimited.",
    placeholder: "5",
  },
  {
    key: "maxCircles",
    label: "Maximum circles",
    help: "How many circles this business can create while the pass is active. Use -1 for unlimited.",
    placeholder: "3",
  },
  {
    key: "maxTeamMembers",
    label: "Maximum team members",
    help: "Stored and shown to the business now; enforced when team seats are added. Use -1 for unlimited.",
    placeholder: "5",
  },
  {
    key: "monthlyPoints",
    label: "Monthly points allowance",
    help: "Stored and shown to the business now; enforced when points are spent. Use -1 for unlimited.",
    placeholder: "1000",
  },
] as const;

const FLAG_FIELDS = [
  {
    key: "canCreateGroups",
    label: "Can create groups",
    help: "Allow the business to create groups while this pass is active. Turning this off hides the create action and blocks the API.",
  },
  {
    key: "hasAdvancedAnalytics",
    label: "Advanced analytics",
    help: "Marks the pass as including reporting and analytics. Shown on the business pass card.",
  },
  {
    key: "canRunPaidGroups",
    label: "Paid groups",
    help: "Allow the business to set a contribution on groups while this pass is active.",
  },
] as const;

const NAV_FIELDS = [
  ["nav.groups.overview", "Groups overview"],
  ["nav.groups.required", "Required groups"],
  ["nav.groups.explore", "Explore groups"],
  ["nav.groups.mine", "My groups"],
  ["nav.contacts", "Contacts"],
  ["nav.network.lists", "Network lists"],
  ["nav.circles", "Circles"],
  ["nav.invitations", "Invitations"],
  ["nav.messages", "Messages"],
  ["nav.community", "National community"],
  ["nav.location", "My location"],
  ["nav.access-passes", "Access passes page"],
  ["nav.plan", "Plan page"],
  ["nav.settings", "Account settings"],
] as const;

interface PlanDraft {
  name: string;
  slug: string;
  externalId: string;
  description: string;
  price: string;
  currency: string;
  durationDays: string;
  features: string;
  quotas: Record<string, string>;
  flags: Record<string, boolean>;
  disabledNavIds: string[];
  isActive: boolean;
  purchaseEnabled: boolean;
  codeRedemptionEnabled: boolean;
}

const EMPTY_DRAFT: PlanDraft = {
  name: "",
  slug: "",
  externalId: "",
  description: "",
  price: "0",
  currency: "GBP",
  durationDays: "30",
  features: "",
  quotas: { maxGroups: "5", maxCircles: "3", maxTeamMembers: "5", monthlyPoints: "1000" },
  flags: { canCreateGroups: true, hasAdvancedAnalytics: false, canRunPaidGroups: false },
  disabledNavIds: [],
  isActive: true,
  purchaseEnabled: true,
  codeRedemptionEnabled: true,
};

function draftFromPlan(plan: AdminPassPlan): PlanDraft {
  return {
    name: plan.name,
    slug: plan.slug,
    externalId: plan.externalId,
    description: plan.description,
    price: String(plan.price),
    currency: plan.currency,
    durationDays: String(plan.durationDays),
    features: plan.features.join("\n"),
    quotas: Object.fromEntries(
      QUOTA_FIELDS.map((field) => [
        field.key,
        String(plan.configuration.quotas[field.key] ?? 0),
      ]),
    ),
    flags: Object.fromEntries(
      FLAG_FIELDS.map((field) => [
        field.key,
        plan.configuration.featureFlags[field.key] === true,
      ]),
    ),
    disabledNavIds: [...plan.configuration.disabledNavIds],
    isActive: plan.isActive,
    purchaseEnabled: plan.purchaseEnabled,
    codeRedemptionEnabled: plan.codeRedemptionEnabled,
  };
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export default function AdminAccessPassesPage() {
  const [tab, setTab] = useState<Tab>("plans");
  const [plans, setPlans] = useState<AdminPassPlan[]>([]);
  const [codes, setCodes] = useState<AdminPassCode[]>([]);
  const [grants, setGrants] = useState<AdminPassGrant[]>([]);
  const [stats, setStats] = useState<AdminPassStats | null>(null);
  const [emails, setEmails] = useState<
    Array<{
      id: string;
      kind: string;
      toEmail: string;
      subject: string;
      status: string;
      attempts: number;
      lastError?: string;
      sentAt?: string;
      createdAt?: string;
    }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const [planOpen, setPlanOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<AdminPassPlan | null>(null);
  const [draft, setDraft] = useState<PlanDraft>({ ...EMPTY_DRAFT });
  const [propagate, setPropagate] = useState(false);

  const [codePlanId, setCodePlanId] = useState("");
  const [codeQuantity, setCodeQuantity] = useState("1");
  const [codeEmail, setCodeEmail] = useState("");
  const [codeRestrict, setCodeRestrict] = useState(false);
  const [codeMaxUses, setCodeMaxUses] = useState("1");
  const [codeExpiry, setCodeExpiry] = useState("");
  const [codeNote, setCodeNote] = useState("");
  const [codeSearch, setCodeSearch] = useState("");
  const [codeStatus, setCodeStatus] = useState("all");
  const [generateOpen, setGenerateOpen] = useState(false);

  const [grantSearch, setGrantSearch] = useState("");
  const [grantStatus, setGrantStatus] = useState("all");
  const [grantSource, setGrantSource] = useState("all");
  const [grantOpen, setGrantOpen] = useState(false);
  const [grantBusinessSearch, setGrantBusinessSearch] = useState("");
  const [businessResults, setBusinessResults] = useState<
    Array<{ id: string; name: string; email: string }>
  >([]);
  const [grantBusinessId, setGrantBusinessId] = useState("");
  const [grantPlanId, setGrantPlanId] = useState("");
  const [grantReason, setGrantReason] = useState("");
  const [revoking, setRevoking] = useState<AdminPassGrant | null>(null);
  const [revokeReason, setRevokeReason] = useState("");

  const activePlans = useMemo(
    () => plans.filter((plan) => plan.isActive),
    [plans],
  );

  const load = useCallback(async () => {
    try {
      const [planResult, codeResult, grantResult, statsResult, emailResult] =
        await Promise.all([
          accessPassesAdminApi.plans(),
          accessPassesAdminApi.codes({
            search: codeSearch || undefined,
            status: codeStatus,
            limit: 100,
          }),
          accessPassesAdminApi.grants({
            search: grantSearch || undefined,
            status: grantStatus,
            source: grantSource,
            limit: 100,
          }),
          accessPassesAdminApi.stats(),
          accessPassesAdminApi.emails(),
        ]);
      setPlans(planResult);
      setCodes(codeResult.items);
      setGrants(grantResult.items);
      setStats(statsResult);
      setEmails(emailResult);
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, [codeSearch, codeStatus, grantSearch, grantStatus, grantSource]);

  useEffect(() => {
    // Bootstrap fetch; state is set from the API callback, not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      window.setTimeout(() => setCopied(null), 1600);
    } catch {
      setToast("Could not copy — select the value and copy it manually.");
    }
  };

  const openNewPlan = () => {
    setEditingPlan(null);
    setDraft({ ...EMPTY_DRAFT });
    setPropagate(false);
    setPlanOpen(true);
  };

  const openEditPlan = (plan: AdminPassPlan) => {
    setEditingPlan(plan);
    setDraft(draftFromPlan(plan));
    setPropagate(false);
    setPlanOpen(true);
  };

  const savePlan = async () => {
    if (!draft.name.trim() || !draft.slug.trim()) {
      setError("A name and slug are required.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body = {
        name: draft.name.trim(),
        slug: slugify(draft.slug),
        // Immutable upstream id: set once on create, never sent on update.
        ...(editingPlan
          ? {}
          : { externalId: slugify(draft.externalId || draft.slug) }),
        description: draft.description.trim(),
        priceMinor: Math.max(0, Math.round(Number(draft.price || 0) * 100)),
        currency: "GBP",
        durationDays: Math.max(1, Math.round(Number(draft.durationDays || 1))),
        features: draft.features
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
        configuration: {
          quotas: Object.fromEntries(
            QUOTA_FIELDS.map((field) => [
              field.key,
              Math.max(-1, Math.round(Number(draft.quotas[field.key] || 0))),
            ]),
          ),
          featureFlags: draft.flags,
          disabledNavIds: draft.disabledNavIds,
        },
        isActive: draft.isActive,
        purchaseEnabled: draft.purchaseEnabled,
        codeRedemptionEnabled: draft.codeRedemptionEnabled,
        propagateToActiveGrants: propagate,
      };
      if (editingPlan) {
        await accessPassesAdminApi.updatePlan(editingPlan.id, body);
        setToast(`${body.name} updated.`);
      } else {
        await accessPassesAdminApi.createPlan(body);
        setToast(`${body.name} created.`);
      }
      setPlanOpen(false);
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const deactivatePlan = async (plan: AdminPassPlan) => {
    if (!window.confirm(`Deactivate ${plan.name}? Existing holders keep access until it expires.`)) {
      return;
    }
    try {
      await accessPassesAdminApi.deactivatePlan(plan.id);
      setToast(`${plan.name} deactivated.`);
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  const generateCodes = async () => {
    if (!codePlanId) {
      setError("Choose a pass first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await accessPassesAdminApi.generateCodes({
        planId: codePlanId,
        quantity: Math.max(1, Number(codeQuantity || 1)),
        assignedEmail: codeEmail.trim() || undefined,
        restrictToAssignedUser: codeRestrict,
        maxUses: Math.max(1, Number(codeMaxUses || 1)),
        expiresAt: codeExpiry ? new Date(codeExpiry).toISOString() : undefined,
        note: codeNote.trim() || undefined,
      });
      setGenerateOpen(false);
      setCodeNote("");
      setToast(`${result.length} code${result.length === 1 ? "" : "s"} generated.`);
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const revokeCode = async (code: AdminPassCode) => {
    if (!window.confirm(`Revoke ${code.code}? It cannot be used afterwards.`)) return;
    try {
      await accessPassesAdminApi.revokeCode(code.id);
      setToast(`${code.code} revoked.`);
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  const resendCode = async (code: AdminPassCode) => {
    try {
      await accessPassesAdminApi.resendCode(code.id);
      setToast(`Code queued for ${code.assignedEmail ?? "the recipient"}.`);
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  const searchBusinesses = async (value: string) => {
    setGrantBusinessSearch(value);
    if (value.trim().length < 2) {
      setBusinessResults([]);
      return;
    }
    try {
      setBusinessResults(await accessPassesAdminApi.businesses(value));
    } catch {
      setBusinessResults([]);
    }
  };

  const submitGrant = async () => {
    if (!grantBusinessId || !grantPlanId) {
      setError("Choose a business and a pass.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await accessPassesAdminApi.grant({
        businessId: grantBusinessId,
        passPlanId: grantPlanId,
        reason: grantReason.trim() || undefined,
      });
      setGrantOpen(false);
      setGrantBusinessSearch("");
      setGrantBusinessId("");
      setGrantReason("");
      setToast("Access pass granted.");
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const submitRevoke = async () => {
    if (!revoking) return;
    if (revokeReason.trim().length < 3) {
      setError("Add a short reason so the business understands the revocation.");
      return;
    }
    setBusy(true);
    try {
      await accessPassesAdminApi.revokeGrant(revoking.id, revokeReason.trim());
      setRevoking(null);
      setRevokeReason("");
      setToast("Pass revoked and the business notified by email.");
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-xs text-slate-400">
        <Loader2 className="size-4 animate-spin" />
        Loading access passes…
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex size-9 items-center justify-center rounded-xl border border-violet-400/40 bg-violet-500/10 text-violet-300">
              <Ticket className="size-5" />
            </span>
            <h1 className="text-lg font-bold text-white">Access passes</h1>
          </div>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-400">
            Prepaid, fixed-duration entitlements. Build a pass, issue codes, grant one
            directly, and revoke with an audited reason. Existing holders keep access
            when you deactivate a pass — deactivation only stops new sales.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={openNewPlan}>
          <Plus className="size-4" />
          New access pass
        </Button>
      </header>

      <div className="flex flex-wrap gap-1.5 rounded-xl border border-white/10 bg-ink-900 p-1">
        {(
          [
            ["plans", "Pass catalogue", plans.length],
            ["codes", "Codes", codes.length],
            ["grants", "Grants", grants.length],
            ["stats", "Stats & email", null],
          ] as Array<[Tab, string, number | null]>
        ).map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
              tab === id
                ? "bg-violet-500/20 text-violet-100"
                : "text-slate-400 hover:bg-white/5 hover:text-white"
            }`}
          >
            {label}
            {count !== null && (
              <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px]">
                {count}
              </span>
            )}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-danger-500/30 bg-danger-500/10 px-3 py-2.5 text-xs text-danger-400">
          {error}
        </div>
      )}

      {tab === "plans" && (
        <div className="flex flex-col gap-3">
          <SectionHeading
            title="Pass catalogue"
            description="Each pass has one price, one duration and one capability bundle. There are no tiers or variants — create a separate pass when you need different limits."
          />
          {plans.length === 0 ? (
            <EmptyState text="No access passes yet. Create the first one." />
          ) : (
            <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
              {plans.map((plan) => (
                <Card key={plan.id}>
                  <CardBody className="flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-white">
                            {plan.name}
                          </h3>
                          {plan.isActive ? (
                            <Badge variant="success">Active</Badge>
                          ) : (
                            <Badge variant="muted">Inactive</Badge>
                          )}
                          {plan.hidden && <Badge variant="warning">Central snapshot</Badge>}
                        </div>
                        <p className="mt-1 text-[11px] text-slate-400">
                          {plan.durationDays} days ·{" "}
                          {plan.priceMinor === 0 ? "Free" : `£${plan.price.toFixed(2)}`} ·{" "}
                          {plan.slug}
                        </p>
                        <p className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-slate-500">
                          <span>Central Hub ID:</span>
                          <code className="rounded bg-ink-950/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                            {plan.externalId}
                          </code>
                          <button
                            type="button"
                            onClick={() => void copy(plan.externalId)}
                            className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-slate-400 transition-colors hover:text-white"
                            aria-label="Copy Central Hub ID"
                          >
                            {copied === plan.externalId ? (
                              <Check className="size-3" />
                            ) : (
                              <Copy className="size-3" />
                            )}
                          </button>
                        </p>
                      </div>
                      <div className="flex gap-1">
                        <Button variant="secondary" size="sm" onClick={() => openEditPlan(plan)}>
                          <Pencil className="size-3.5" />
                          Edit
                        </Button>
                        {plan.isActive && (
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => void deactivatePlan(plan)}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>

                    <p className="text-[11px] leading-relaxed text-slate-400">
                      {plan.description}
                    </p>

                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <MiniFact label="Groups" value={quotaLabel(plan.configuration.quotas.maxGroups)} />
                      <MiniFact label="Circles" value={quotaLabel(plan.configuration.quotas.maxCircles)} />
                      <MiniFact label="Active holders" value={String(plan.activeGrants)} />
                      <MiniFact label="Codes issued" value={String(plan.codesIssued)} />
                    </div>

                    {plan.features.length > 0 && (
                      <ul className="flex flex-col gap-1">
                        {plan.features.slice(0, 4).map((feature) => (
                          <li key={feature} className="flex items-start gap-1.5 text-[11px] text-slate-300">
                            <Check className="mt-px size-3 shrink-0 text-success-400" />
                            {feature}
                          </li>
                        ))}
                      </ul>
                    )}

                    <div className="flex flex-wrap gap-1.5 border-t border-white/10 pt-2">
                      <Badge variant={plan.purchaseEnabled ? "success" : "muted"}>
                        {plan.purchaseEnabled ? "Purchasable" : "Not purchasable"}
                      </Badge>
                      <Badge variant={plan.codeRedemptionEnabled ? "info" : "muted"}>
                        {plan.codeRedemptionEnabled ? "Code redeemable" : "Codes off"}
                      </Badge>
                      {plan.configuration.disabledNavIds.length > 0 && (
                        <Badge variant="warning">
                          {plan.configuration.disabledNavIds.length} nav hidden
                        </Badge>
                      )}
                    </div>
                  </CardBody>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "codes" && (
        <div className="flex flex-col gap-3">
          <SectionHeading
            title="Redemption codes"
            description="Codes are single-use by default. Generate a batch, bind a code to an email or business, then revoke or resend it at any time."
          />
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-500" />
              <input
                value={codeSearch}
                onChange={(event) => setCodeSearch(event.target.value)}
                placeholder="Search code, email or note"
                className="h-10 w-full rounded-xl border border-white/10 bg-ink-950 pl-9 pr-3 text-xs text-white placeholder:text-slate-600 focus:border-violet-400/60 focus:outline-none"
              />
            </div>
            <select
              value={codeStatus}
              onChange={(event) => setCodeStatus(event.target.value)}
              className="h-10 rounded-xl border border-white/10 bg-ink-950 px-3 text-xs text-white focus:border-violet-400/60 focus:outline-none"
            >
              {["all", "ACTIVE", "EXHAUSTED", "REVOKED", "EXPIRED"].map((status) => (
                <option key={status} value={status}>
                  {status === "all" ? "All statuses" : status}
                </option>
              ))}
            </select>
            <Button variant="primary" size="md" onClick={() => setGenerateOpen(true)}>
              <KeyRound className="size-4" />
              Generate codes
            </Button>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-white/10">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="bg-ink-950/60 text-[10px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Code</th>
                  <th className="px-3 py-2">Pass</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Uses</th>
                  <th className="px-3 py-2">Assigned</th>
                  <th className="px-3 py-2">Expires</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {codes.map((code) => (
                  <tr key={code.id} className="border-t border-white/5">
                    <td className="px-3 py-2.5 font-mono font-bold text-white">
                      {code.code}
                    </td>
                    <td className="px-3 py-2.5 text-slate-300">{code.planName}</td>
                    <td className="px-3 py-2.5">
                      <Badge variant={statusVariant(code.status)}>{code.status}</Badge>
                    </td>
                    <td className="px-3 py-2.5 text-slate-300">
                      {code.timesUsed}/{code.maxUses}
                    </td>
                    <td className="px-3 py-2.5 text-slate-400">
                      {code.assignedEmail ?? code.assignedBusinessId ?? "—"}
                    </td>
                    <td className="px-3 py-2.5 text-slate-400">
                      {code.expiresAt ? formatPassDate(code.expiresAt) : "No expiry"}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="sm" onClick={() => void copy(code.code)}>
                          {copied === code.code ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                        </Button>
                        {code.assignedEmail && (
                          <Button variant="ghost" size="sm" onClick={() => void resendCode(code)}>
                            <Mail className="size-3.5" />
                          </Button>
                        )}
                        {code.status === "ACTIVE" && (
                          <Button variant="danger" size="sm" onClick={() => void revokeCode(code)}>
                            <X className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {codes.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                      No codes match this filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "grants" && (
        <div className="flex flex-col gap-3">
          <SectionHeading
            title="Pass grants"
            description="Every grant is a snapshot: editing the catalogue later does not change what someone already holds. Revocation is immediate and emails the business."
          />
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-500" />
              <input
                value={grantSearch}
                onChange={(event) => setGrantSearch(event.target.value)}
                placeholder="Search business, pass or transaction"
                className="h-10 w-full rounded-xl border border-white/10 bg-ink-950 pl-9 pr-3 text-xs text-white placeholder:text-slate-600 focus:border-violet-400/60 focus:outline-none"
              />
            </div>
            <select
              value={grantStatus}
              onChange={(event) => setGrantStatus(event.target.value)}
              className="h-10 rounded-xl border border-white/10 bg-ink-950 px-3 text-xs text-white"
            >
              {["all", "ACTIVE", "EXPIRED", "REVOKED"].map((status) => (
                <option key={status} value={status}>
                  {status === "all" ? "All statuses" : status}
                </option>
              ))}
            </select>
            <select
              value={grantSource}
              onChange={(event) => setGrantSource(event.target.value)}
              className="h-10 rounded-xl border border-white/10 bg-ink-950 px-3 text-xs text-white"
            >
              {["all", "PURCHASE", "CODE", "ADMIN", "CENTRAL"].map((source) => (
                <option key={source} value={source}>
                  {source === "all" ? "All sources" : source}
                </option>
              ))}
            </select>
            <Button variant="primary" size="md" onClick={() => setGrantOpen(true)}>
              <Plus className="size-4" />
              Grant a pass
            </Button>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-white/10">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead className="bg-ink-950/60 text-[10px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Business</th>
                  <th className="px-3 py-2">Pass</th>
                  <th className="px-3 py-2">Source</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Window</th>
                  <th className="px-3 py-2">Days left</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {grants.map((grant) => (
                  <tr key={grant.id} className="border-t border-white/5">
                    <td className="px-3 py-2.5">
                      <p className="font-semibold text-white">{grant.businessName}</p>
                      <p className="text-[10px] text-slate-500">{grant.businessEmail}</p>
                    </td>
                    <td className="px-3 py-2.5 text-slate-300">{grant.planName}</td>
                    <td className="px-3 py-2.5">
                      <Badge variant="info">{grant.source}</Badge>
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge variant={statusVariant(grant.status)}>{grant.status}</Badge>
                    </td>
                    <td className="px-3 py-2.5 text-slate-400">
                      {formatPassDate(grant.startsAt)} → {formatPassDate(grant.expiresAt)}
                    </td>
                    <td className="px-3 py-2.5 text-slate-300">{grant.daysRemaining}</td>
                    <td className="px-3 py-2.5 text-right">
                      {grant.status === "ACTIVE" && (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            setRevoking(grant);
                            setRevokeReason("");
                          }}
                        >
                          Revoke
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
                {grants.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                      No grants match this filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "stats" && (
        <div className="flex flex-col gap-4">
          <SectionHeading
            title="Stats and delivery"
            description="Operational view of the pass inventory and the email outbox. Failed emails retry with backoff and are visible here."
          />
          {stats && (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label="Active passes" value={String(stats.activePlans)} icon={<Ticket className="size-4" />} />
                <StatCard label="Active grants" value={String(stats.grants.active)} icon={<Users className="size-4" />} />
                <StatCard label="Codes issued" value={String(stats.codes.total)} icon={<KeyRound className="size-4" />} />
                <StatCard label="Emails pending" value={String(stats.emails.pending)} icon={<Mail className="size-4" />} />
              </div>
              <Card>
                <CardBody className="grid gap-3 sm:grid-cols-3">
                  <StatLine label="Codes active" value={stats.codes.active} />
                  <StatLine label="Codes exhausted" value={stats.codes.exhausted} />
                  <StatLine label="Codes revoked" value={stats.codes.revoked} />
                  <StatLine label="Grants expired" value={stats.grants.expired} />
                  <StatLine label="Grants revoked" value={stats.grants.revoked} />
                  <StatLine label="Emails sent" value={stats.emails.sent} />
                </CardBody>
              </Card>

              <Card>
                <CardBody className="flex flex-col gap-2">
                  <p className="text-xs font-semibold text-white">Email outbox</p>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-left text-xs">
                      <thead className="text-[10px] uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="px-2 py-2">To</th>
                          <th className="px-2 py-2">Kind</th>
                          <th className="px-2 py-2">Status</th>
                          <th className="px-2 py-2">Attempts</th>
                          <th className="px-2 py-2">Last error</th>
                        </tr>
                      </thead>
                      <tbody>
                        {emails.map((email) => (
                          <tr key={email.id} className="border-t border-white/5">
                            <td className="px-2 py-2 text-slate-300">{email.toEmail}</td>
                            <td className="px-2 py-2 text-slate-400">{email.kind}</td>
                            <td className="px-2 py-2">
                              <Badge variant={email.status === "sent" ? "success" : email.status === "failed" ? "danger" : "warning"}>
                                {email.status}
                              </Badge>
                            </td>
                            <td className="px-2 py-2 text-slate-400">{email.attempts}</td>
                            <td className="px-2 py-2 text-slate-500">{email.lastError ?? "—"}</td>
                          </tr>
                        ))}
                        {emails.length === 0 && (
                          <tr>
                            <td colSpan={5} className="px-2 py-6 text-center text-slate-500">
                              No pass emails yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </CardBody>
              </Card>
            </>
          )}
        </div>
      )}

      {/* Plan builder */}
      <Modal
        open={planOpen}
        title={editingPlan ? `Edit ${editingPlan.name}` : "New access pass"}
        onClose={() => {
          if (!busy) setPlanOpen(false);
        }}
        className="max-w-3xl"
        footer={
          <div className="flex w-full flex-col gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={() => setPlanOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void savePlan()} disabled={busy}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
              {editingPlan ? "Save changes" : "Create access pass"}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-5">
          <BuilderSection
            title="1. Basics"
            explanation="The name and description are what businesses see in the pass store. The slug appears in URLs and must be unique."
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Pass name" help="A short product name, for example “Market Leader”.">
                <input
                  value={draft.name}
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      name: event.target.value,
                      slug: current.slug || slugify(event.target.value),
                    }))
                  }
                  placeholder="Market Leader"
                  className={inputClass}
                />
              </Field>
              <Field label="Slug" help="Lowercase letters, numbers and dashes. Must be unique. Used in links and API payloads.">
                <input
                  value={draft.slug}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, slug: slugify(event.target.value) }))
                  }
                  placeholder="market-leader-90-day"
                  className={inputClass}
                />
              </Field>
            </div>
            <Field
              label="Central Hub ID"
              help={
                editingPlan
                  ? "Immutable. This is the id Central Hub stores as externalPlanId. Create a new pass if it must change."
                  : "Stable id Central Hub stores as externalPlanId. Defaults to the slug and cannot change after creation."
              }
            >
              <input
                value={draft.externalId}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    externalId: slugify(event.target.value),
                  }))
                }
                readOnly={Boolean(editingPlan)}
                placeholder={draft.slug || "market-leader-90-day"}
                className={`${inputClass} ${editingPlan ? "opacity-60" : ""}`}
              />
            </Field>
            <Field label="Description" help="A sentence or two explaining who the pass is for and what it unlocks.">
              <textarea
                value={draft.description}
                onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))}
                rows={3}
                placeholder="A full quarter of the commercial toolkit…"
                className={`${inputClass} h-auto py-2.5`}
              />
            </Field>
          </BuilderSection>

          <BuilderSection
            title="2. Price and duration"
            explanation="A pass is prepaid for a fixed number of days. Set the price to 0 for a free gift or trial pass. Prices are entered in pounds; the API stores pence."
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Price (£)" help="One-off price in pounds. Enter 0 for a free pass — free passes never touch the payment provider.">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={draft.price}
                  onChange={(event) => setDraft((current) => ({ ...current, price: event.target.value }))}
                  className={inputClass}
                />
              </Field>
              <Field label="Duration (days)" help="How many days of access a single grant provides, from 1 to 3650.">
                <input
                  type="number"
                  min="1"
                  max="3650"
                  value={draft.durationDays}
                  onChange={(event) => setDraft((current) => ({ ...current, durationDays: event.target.value }))}
                  className={inputClass}
                />
              </Field>
              <Field label="Currency" help="For this release all passes are priced in GBP.">
                <input value="GBP" readOnly className={`${inputClass} opacity-60`} />
              </Field>
            </div>
          </BuilderSection>

          <BuilderSection
            title="3. Feature bullets"
            explanation="Marketing bullets shown on the pass card. One feature per line."
          >
            <Field label="What the pass includes" help="Each line becomes a tick on the business pass card.">
              <textarea
                value={draft.features}
                onChange={(event) => setDraft((current) => ({ ...current, features: event.target.value }))}
                rows={4}
                placeholder={"Up to 25 groups and 15 circles\nAdvanced analytics\nPriority support"}
                className={`${inputClass} h-auto py-2.5`}
              />
            </Field>
          </BuilderSection>

          <BuilderSection
            title="4. Limits (quotas)"
            explanation="These numbers are enforced while the pass is the effective entitlement. Use -1 for unlimited. A plan or membership still wins when one is active."
          >
            <div className="grid gap-3 sm:grid-cols-2">
              {QUOTA_FIELDS.map((field) => (
                <Field key={field.key} label={field.label} help={field.help}>
                  <input
                    type="number"
                    min="-1"
                    value={draft.quotas[field.key] ?? "0"}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        quotas: { ...current.quotas, [field.key]: event.target.value },
                      }))
                    }
                    placeholder={field.placeholder}
                    className={inputClass}
                  />
                </Field>
              ))}
            </div>
          </BuilderSection>

          <BuilderSection
            title="5. Feature flags"
            explanation="Optional capabilities the pass switches on. These are read by the API and shown on the business pass card."
          >
            <div className="flex flex-col gap-2">
              {FLAG_FIELDS.map((field) => (
                <label
                  key={field.key}
                  className="flex items-start gap-3 rounded-xl border border-white/10 bg-ink-950/50 p-3"
                >
                  <input
                    type="checkbox"
                    checked={draft.flags[field.key] === true}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        flags: { ...current.flags, [field.key]: event.target.checked },
                      }))
                    }
                    className="mt-0.5 size-4 accent-violet-500"
                  />
                  <span>
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                      {field.label}
                      <HelpTip text={field.help} />
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-400">
                      {field.help}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </BuilderSection>

          <BuilderSection
            title="6. Navigation"
            explanation="Tick a page to hide it from the dashboard while this pass is active. Useful for focusing a pass on a subset of the product."
          >
            <div className="grid gap-2 sm:grid-cols-2">
              {NAV_FIELDS.map(([id, label]) => (
                <label
                  key={id}
                  className="flex items-center gap-2 rounded-lg border border-white/10 bg-ink-950/50 px-2.5 py-2 text-[11px] text-slate-300"
                >
                  <input
                    type="checkbox"
                    checked={draft.disabledNavIds.includes(id)}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        disabledNavIds: event.target.checked
                          ? [...current.disabledNavIds, id]
                          : current.disabledNavIds.filter((entry) => entry !== id),
                      }))
                    }
                    className="size-4 accent-violet-500"
                  />
                  {label}
                </label>
              ))}
            </div>
          </BuilderSection>

          <BuilderSection
            title="7. Availability"
            explanation="Deactivating a pass stops new purchases and redemptions but never removes access from existing holders."
          >
            <div className="flex flex-col gap-2">
              {[
                ["isActive", "Pass is active", "Inactive passes disappear from the business store and cannot be redeemed."],
                ["purchaseEnabled", "Allow purchases", "When off, the pass is visible only through codes or admin grants."],
                ["codeRedemptionEnabled", "Allow code redemption", "When off, existing codes for this pass stop working."],
              ].map(([key, label, help]) => (
                <label key={key} className="flex items-start gap-3 rounded-xl border border-white/10 bg-ink-950/50 p-3">
                  <input
                    type="checkbox"
                    checked={Boolean(draft[key as "isActive" | "purchaseEnabled" | "codeRedemptionEnabled"])}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, [key]: event.target.checked }))
                    }
                    className="mt-0.5 size-4 accent-violet-500"
                  />
                  <span>
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                      {label}
                      <HelpTip text={help} />
                    </span>
                    <span className="mt-0.5 block text-[11px] text-slate-400">{help}</span>
                  </span>
                </label>
              ))}
              {editingPlan && (
                <label className="flex items-start gap-3 rounded-xl border border-warning-500/30 bg-warning-500/10 p-3">
                  <input
                    type="checkbox"
                    checked={propagate}
                    onChange={(event) => setPropagate(event.target.checked)}
                    className="mt-0.5 size-4 accent-warning-500"
                  />
                  <span>
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                      Also update existing active grants
                      <HelpTip text="Off by default so catalogue edits never silently change what someone already bought. Tick to rewrite the snapshot on active grants." />
                    </span>
                    <span className="mt-0.5 block text-[11px] text-slate-300">
                      Off by default. Tick to rewrite the name, features and limits on every
                      active grant. This is audited.
                    </span>
                  </span>
                </label>
              )}
            </div>
          </BuilderSection>
        </div>
      </Modal>

      {/* Generate codes */}
      <Modal
        open={generateOpen}
        title="Generate access pass codes"
        onClose={() => {
          if (!busy) setGenerateOpen(false);
        }}
        footer={
          <div className="flex w-full justify-end gap-2">
            <Button variant="secondary" onClick={() => setGenerateOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void generateCodes()} disabled={busy}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
              Generate
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="rounded-xl border border-white/10 bg-ink-950/50 p-3 text-[11px] leading-relaxed text-slate-400">
            Codes are single-use by default and follow the MCOM-XXXX-XXXX format. Bind a
            code to an email to restrict it to that recipient.
          </p>
          <Field label="Pass" help="Which pass this code unlocks.">
            <select
              value={codePlanId}
              onChange={(event) => setCodePlanId(event.target.value)}
              className={inputClass}
            >
              <option value="">Choose a pass…</option>
              {activePlans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.name} · {plan.durationDays} days
                </option>
              ))}
            </select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="How many codes?" help="Generate a batch of 1 to 500 codes in one go.">
              <input
                type="number"
                min="1"
                max="500"
                value={codeQuantity}
                onChange={(event) => setCodeQuantity(event.target.value)}
                className={inputClass}
              />
            </Field>
            <Field label="Uses per code" help="How many times one code can be redeemed. Most codes are single-use.">
              <input
                type="number"
                min="1"
                max="1000"
                value={codeMaxUses}
                onChange={(event) => setCodeMaxUses(event.target.value)}
                className={inputClass}
              />
            </Field>
          </div>
          <Field label="Bind to email (optional)" help="The code is emailed here. Tick the restriction below to stop anyone else redeeming it.">
            <input
              type="email"
              value={codeEmail}
              onChange={(event) => setCodeEmail(event.target.value)}
              placeholder="name@business.com"
              className={inputClass}
            />
          </Field>
          <label className="flex items-start gap-2 rounded-xl border border-white/10 bg-ink-950/50 p-3 text-[11px] text-slate-300">
            <input
              type="checkbox"
              checked={codeRestrict}
              onChange={(event) => setCodeRestrict(event.target.checked)}
              className="mt-0.5 size-4 accent-violet-500"
            />
            Restrict redemption to the assigned email
          </label>
          <Field label="Code expiry (optional)" help="When the code itself stops working. This is separate from how long the pass lasts.">
            <input
              type="date"
              value={codeExpiry}
              onChange={(event) => setCodeExpiry(event.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label="Internal note (optional)" help="Only administrators see this. Useful for campaigns or reconciliation.">
            <input
              value={codeNote}
              onChange={(event) => setCodeNote(event.target.value)}
              placeholder="Spring campaign"
              className={inputClass}
            />
          </Field>
        </div>
      </Modal>

      {/* Manual grant */}
      <Modal
        open={grantOpen}
        title="Grant an access pass"
        onClose={() => {
          if (!busy) setGrantOpen(false);
        }}
        footer={
          <div className="flex w-full justify-end gap-2">
            <Button variant="secondary" onClick={() => setGrantOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitGrant()} disabled={busy}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
              Grant pass
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="rounded-xl border border-white/10 bg-ink-950/50 p-3 text-[11px] leading-relaxed text-slate-400">
            A manual grant skips payment and codes. It is audited against your admin
            account and stacks with any existing pass of the same type.
          </p>
          <Field label="Business" help="Search by business name or email, then choose the account.">
            <input
              value={grantBusinessSearch}
              onChange={(event) => void searchBusinesses(event.target.value)}
              placeholder="Search businesses…"
              className={inputClass}
            />
          </Field>
          {businessResults.length > 0 && (
            <div className="flex flex-col gap-1">
              {businessResults.map((business) => (
                <button
                  key={business.id}
                  type="button"
                  onClick={() => {
                    setGrantBusinessId(business.id);
                    setGrantBusinessSearch(`${business.name} · ${business.email}`);
                    setBusinessResults([]);
                  }}
                  className={`rounded-lg border px-3 py-2 text-left text-[11px] ${
                    grantBusinessId === business.id
                      ? "border-violet-400/60 bg-violet-500/10 text-white"
                      : "border-white/10 bg-ink-950/50 text-slate-300 hover:border-white/20"
                  }`}
                >
                  <span className="font-semibold">{business.name}</span>
                  <span className="ml-2 text-slate-500">{business.email}</span>
                </button>
              ))}
            </div>
          )}
          <Field label="Pass" help="The pass to grant. Its duration and limits are snapshotted onto the grant.">
            <select
              value={grantPlanId}
              onChange={(event) => setGrantPlanId(event.target.value)}
              className={inputClass}
            >
              <option value="">Choose a pass…</option>
              {activePlans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.name} · {plan.durationDays} days
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reason (optional)" help="Shown in the audit log and helps the team understand why this was granted.">
            <input
              value={grantReason}
              onChange={(event) => setGrantReason(event.target.value)}
              placeholder="Goodwill credit"
              className={inputClass}
            />
          </Field>
        </div>
      </Modal>

      {/* Revoke grant */}
      <Modal
        open={Boolean(revoking)}
        title={revoking ? `Revoke ${revoking.planName}` : "Revoke pass"}
        onClose={() => {
          if (!busy) setRevoking(null);
        }}
        footer={
          <div className="flex w-full justify-end gap-2">
            <Button variant="secondary" onClick={() => setRevoking(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void submitRevoke()} disabled={busy}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              Revoke pass
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="rounded-xl border border-danger-500/30 bg-danger-500/10 p-3 text-[11px] leading-relaxed text-danger-300">
            Revocation is immediate. The business loses the pass on its next request and
            receives an email explaining why.
          </p>
          <Field label="Reason" help="Required. This is emailed to the business and recorded in the audit log.">
            <textarea
              value={revokeReason}
              onChange={(event) => setRevokeReason(event.target.value)}
              rows={3}
              placeholder="Duplicate purchase refunded"
              className={`${inputClass} h-auto py-2.5`}
            />
          </Field>
        </div>
      </Modal>

      {toast && <Toast message={toast} onDismiss={() => setToast(null)} />}
    </div>
  );
}

const inputClass =
  "h-10 w-full rounded-xl border border-white/10 bg-ink-950 px-3 text-xs text-white placeholder:text-slate-600 focus:border-violet-400/60 focus:outline-none";

function Field({
  label,
  help,
  children,
}: {
  label: string;
  help: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-200">
        {label}
        <HelpTip text={help} />
      </span>
      {children}
    </label>
  );
}

function HelpTip({ text }: { text: string }) {
  return (
    <span
      className="group relative inline-flex"
      tabIndex={0}
      role="img"
      aria-label={text}
    >
      <Info className="size-3.5 text-slate-500" />
      <span className="pointer-events-none absolute left-1/2 top-full z-30 mt-2 w-56 -translate-x-1/2 rounded-lg border border-white/15 bg-ink-800 px-2.5 py-2 text-[10px] font-normal leading-relaxed text-slate-200 opacity-0 shadow-xl transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
        {text}
      </span>
    </span>
  );
}

function BuilderSection({
  title,
  explanation,
  children,
}: {
  title: string;
  explanation: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-ink-900/50 p-3 sm:p-4">
      <div>
        <h3 className="text-xs font-bold text-white">{title}</h3>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{explanation}</p>
      </div>
      {children}
    </section>
  );
}

function SectionHeading({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div>
      <h2 className="text-sm font-semibold text-white">{title}</h2>
      <p className="mt-1 max-w-3xl text-[11px] leading-relaxed text-slate-400">
        {description}
      </p>
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-white/15 bg-ink-900/60 px-4 py-10 text-center">
      <Ticket className="mx-auto size-5 text-slate-500" />
      <p className="mt-2 text-sm font-semibold text-white">{text}</p>
    </div>
  );
}

function MiniFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-ink-950/50 px-2.5 py-2">
      <p className="text-[9px] font-bold uppercase tracking-wide text-slate-500">
        {label}
      </p>
      <p className="mt-0.5 text-xs font-semibold text-white">{value}</p>
    </div>
  );
}

function StatLine({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-white/10 bg-ink-950/50 px-3 py-2 text-xs">
      <span className="text-slate-400">{label}</span>
      <span className="font-semibold text-white">{value}</span>
    </div>
  );
}

function statusVariant(
  status: string,
): "success" | "warning" | "danger" | "info" | "muted" {
  if (status === "ACTIVE" || status === "sent") return "success";
  if (status === "EXHAUSTED" || status === "EXPIRED" || status === "pending" || status === "processing") {
    return "warning";
  }
  if (status === "REVOKED" || status === "failed") return "danger";
  return "info";
}
