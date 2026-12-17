import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BadgeCheck,
  CalendarClock,
  Check,
  Clipboard,
  ExternalLink,
  Loader2,
  Mail,
  RefreshCw,
  Ticket,
  Zap,
} from "lucide-react";
import Badge from "../../components/ui/Badge";
import Button from "../../components/ui/Button";
import Card, { CardBody, CardTitle } from "../../components/ui/Card";
import Modal from "../../components/ui/Modal";
import Toast from "../../components/ui/Toast";
import { errorMessage } from "../../app/api";
import {
  accessPassesApi,
  formatPassDate,
  quotaLabel,
  type AccessPassCatalogue,
  type AccessPassMe,
  type AccessPassPlanView,
  type PassPurchaseResponse,
  type PassStartOptionView,
} from "../../business/accessPassesApi";
import PaymentDialog, {
  type PaymentTarget,
} from "../payments/PaymentDialog";

interface AccessPassesSectionProps {
  onChanged: () => void | Promise<void>;
}

const ACTIVATION_ICON = {
  NOW: Zap,
  AFTER_PLAN: CalendarClock,
  CODE: Mail,
} as const;

export default function AccessPassesSection({
  onChanged,
}: AccessPassesSectionProps) {
  const [catalogue, setCatalogue] = useState<AccessPassCatalogue | null>(null);
  const [me, setMe] = useState<AccessPassMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AccessPassPlanView | null>(null);
  const [activation, setActivation] =
    useState<PassStartOptionView["id"]>("NOW");
  const [starting, setStarting] = useState(false);
  const [paymentTarget, setPaymentTarget] = useState<PaymentTarget | null>(null);
  const [result, setResult] = useState<PassPurchaseResponse | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [catalogueResult, meResult] = await Promise.all([
        accessPassesApi.plans(),
        accessPassesApi.me(),
      ]);
      setCatalogue(catalogueResult);
      setMe(meResult);
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Bootstrap fetch; state is set from the API callback, not synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const refreshAll = useCallback(async () => {
    await load();
    await onChanged();
  }, [load, onChanged]);

  const refreshCentral = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setError(null);
    try {
      await accessPassesApi.refresh();
      await refreshAll();
      setToast("Access refreshed from Central Hub.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRefreshing(false);
    }
  };

  const activeGrants = useMemo(
    () =>
      (me?.grants ?? []).filter(
        (grant) => grant.status === "ACTIVE" && grant.daysRemaining >= 0,
      ),
    [me],
  );

  const currentPass =
    me?.entitlement.kind === "pass"
      ? activeGrants.find((grant) => grant.id === me.entitlement.passGrantId) ??
        activeGrants[0]
      : null;
  const standbyGrants = activeGrants.filter(
    (grant) => grant.id !== currentPass?.id,
  );

  const openCheckout = (plan: AccessPassPlanView) => {
    if (plan.alreadyActive) {
      setToast(`${plan.name} is already active on your account.`);
      return;
    }
    setSelected(plan);
    const withPlan = Boolean(catalogue?.activePlan);
    const allowed = plan.startOptions.filter(
      (option) =>
        (withPlan || option.id !== "AFTER_PLAN") && option.available !== false,
    );
    const recommended =
      allowed.find((option) => option.recommended) ?? allowed[0];
    setActivation(recommended?.id ?? "NOW");
    setResult(null);
    setPaymentTarget(null);
  };

  const continuePurchase = async () => {
    if (!selected || starting) return;
    const chosen = selected.startOptions.find(
      (option) => option.id === activation,
    );
    if (chosen && chosen.available === false) {
      setError("That start option is not available for your current plan.");
      return;
    }
    setStarting(true);
    setError(null);
    try {
      if (selected.priceMinor <= 0) {
        const response = await accessPassesApi.initiatePurchase({
          passPlanId: selected.id,
          method: "WALLET",
          activation,
        });
        setResult(response);
        setSelected(null);
        await refreshAll();
        setToast(
          response.code
            ? "Your code is ready below."
            : `${selected.name} is now on your account.`,
        );
        return;
      }

      setSelected(null);
      setPaymentTarget({
        kind: "PASS",
        passPlanId: selected.id,
        passName: selected.name,
        amountPounds: selected.priceMinor / 100,
        activation,
        onPaid: async () => {
          await refreshAll();
          setToast(`${selected.name} purchased.`);
        },
      });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setStarting(false);
    }
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      window.setTimeout(() => setCopied(null), 1800);
    } catch {
      setToast("Could not copy — select the code and copy it manually.");
    }
  };

  if (loading) {
    return (
      <Card>
        <CardBody className="flex items-center gap-2 text-xs text-slate-400">
          <Loader2 className="size-4 animate-spin" />
          Loading access passes…
        </CardBody>
      </Card>
    );
  }

  const hasActivePlan = Boolean(catalogue?.activePlan);
  const plans = catalogue?.plans ?? [];

  return (
    <section className="flex flex-col gap-4" aria-labelledby="access-passes-heading">
      {/* Current pass / standby — hidden when the business holds none. */}
      {(currentPass || standbyGrants.length > 0) && (
        <Card>
          <CardBody className="flex flex-col gap-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <span className="flex size-9 items-center justify-center rounded-xl border border-violet-400/40 bg-violet-500/15 text-violet-200">
                  <Ticket className="size-4" />
                </span>
                <div>
                  <CardTitle>My access pass</CardTitle>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                    {hasActivePlan
                      ? `${catalogue?.activePlan?.name ?? "Your plan"} is active until ${formatPassDate(
                          catalogue?.activePlan?.expiresAt,
                        )}. Passes below wait on standby.`
                      : "Your pass is the active access on your account."}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {currentPass?.source === "CENTRAL" && (
                  <Badge variant="info">Central Hub</Badge>
                )}
                {currentPass && <Badge variant="success">Active now</Badge>}
              </div>
            </div>

            {currentPass && (
              <div className="rounded-2xl border border-violet-500/30 bg-violet-500/[0.08] p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-bold text-white">
                    {currentPass.planName}
                  </p>
                  <p className="text-xs font-semibold text-violet-200">
                    {currentPass.daysRemaining} day
                    {currentPass.daysRemaining === 1 ? "" : "s"} left
                  </p>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  Ends {formatPassDate(currentPass.expiresAt)} ·{" "}
                  {currentPass.durationDays}-day pass ·{" "}
                  {passSourceLabel(currentPass.source)}
                </p>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <PassFact label="Groups" value={quotaLabel(currentPass.configuration.quotas.maxGroups)} />
                  <PassFact label="Circles" value={quotaLabel(currentPass.configuration.quotas.maxCircles)} />
                  <PassFact
                    label="Analytics"
                    value={currentPass.configuration.featureFlags.hasAdvancedAnalytics ? "Included" : "—"}
                  />
                  <PassFact
                    label="Create groups"
                    value={currentPass.configuration.featureFlags.canCreateGroups ? "Yes" : "No"}
                  />
                </div>
                {currentPass.features.length > 0 && (
                  <ul className="mt-2 flex flex-col gap-1">
                    {currentPass.features.slice(0, 4).map((feature) => (
                      <li
                        key={feature}
                        className="flex items-start gap-1.5 text-[11px] leading-snug text-slate-300"
                      >
                        <Check className="mt-px size-3 shrink-0 text-violet-300" />
                        {feature}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {standbyGrants.length > 0 && (
              <div className="flex flex-col gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  On standby
                </p>
                {standbyGrants.map((grant) => (
                  <div
                    key={grant.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-ink-950/50 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-white">
                        {grant.planName}
                      </p>
                      <p className="text-[10px] text-slate-500">
                        {formatPassDate(grant.startsAt)} →{" "}
                        {formatPassDate(grant.expiresAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {grant.source === "CENTRAL" && (
                        <Badge variant="muted">Central Hub</Badge>
                      )}
                      <Badge variant="info">
                        {grant.durationDays} day
                        {grant.durationDays === 1 ? "" : "s"}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}

          </CardBody>
        </Card>
      )}

      {/* Catalogue */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 id="access-passes-heading" className="text-sm font-semibold text-white">
              Choose an access pass
            </h2>
            <p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-slate-400">
              {hasActivePlan
                ? "Your plan keeps working. Choose how each new pass should start — immediately, after your plan ends, or as a code to redeem later."
                : "Pick the length and limits that fit. You can activate it now or keep it as a code for later."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void refreshCentral()}
              disabled={refreshing}
            >
              {refreshing ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              Refresh access
            </Button>
            {catalogue?.centralStoreUrl && (
              <a
                href={catalogue.centralStoreUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-white/15 bg-ink-900 px-3 py-2 text-[11px] font-semibold text-slate-200 transition-colors hover:border-white/25 hover:text-white"
              >
                <ExternalLink className="size-3.5" />
                Buy a bundle in Central Hub
              </a>
            )}
          </div>
        </div>

        {plans.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-ink-900/60 px-4 py-10 text-center">
            <Ticket className="mx-auto size-5 text-slate-500" />
            <p className="mt-2 text-sm font-semibold text-white">
              No access passes available
            </p>
            <p className="mt-1 text-xs text-slate-400">
              An administrator has not published a pass yet.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {plans.map((plan) => {
              const active = plan.alreadyActive;
              return (
                <div
                  key={plan.id}
                  className={`flex flex-col rounded-2xl border p-4 ${
                    active
                      ? "border-violet-500/40 bg-violet-500/[0.06]"
                      : "border-white/10 bg-ink-900"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold text-white">{plan.name}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {plan.durationDays} days ·{" "}
                        {plan.priceMinor === 0
                          ? "Free"
                          : `£${plan.price.toFixed(2)}`}
                      </p>
                    </div>
                    {active ? (
                      <Badge variant="success">Active</Badge>
                    ) : (
                      <span className="flex size-9 items-center justify-center rounded-xl border border-violet-400/30 bg-violet-500/10 text-violet-200">
                        <Ticket className="size-4" />
                      </span>
                    )}
                  </div>

                  <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                    {plan.description}
                  </p>

                  <ul className="mt-2 flex flex-1 flex-col gap-1">
                    {plan.features.slice(0, 4).map((feature) => (
                      <li
                        key={feature}
                        className="flex items-start gap-1.5 text-[11px] leading-snug text-slate-300"
                      >
                        <Check className="mt-px size-3 shrink-0 text-success-400" />
                        {feature}
                      </li>
                    ))}
                  </ul>

                  <div className="mt-3 flex flex-wrap gap-1.5 border-t border-white/10 pt-3">
                    <Badge variant="muted">
                      {quotaLabel(plan.configuration.quotas.maxGroups)} groups
                    </Badge>
                    <Badge variant="muted">
                      {quotaLabel(plan.configuration.quotas.maxCircles)} circles
                    </Badge>
                  </div>

                  <Button
                    variant={active ? "secondary" : "primary"}
                    className="mt-3 w-full"
                    disabled={active}
                    onClick={() => openCheckout(plan)}
                  >
                    {active ? (
                      "Already active"
                    ) : (
                      <>
                        Buy this pass
                        <ArrowRight className="size-4" />
                      </>
                    )}
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Purchased / active codes */}
      {(me?.codes?.length ?? 0) > 0 && (
        <Card>
          <CardBody className="flex flex-col gap-2">
            <CardTitle>Your codes</CardTitle>
            <p className="text-[11px] text-slate-400">
              Codes you have bought or been assigned. They stay here until redeemed or
              expired.
            </p>
            <div className="flex flex-col gap-2">
              {me!.codes.map((code) => (
                <div
                  key={code.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-ink-950/50 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="font-mono text-xs font-bold tracking-wider text-white">
                      {code.code}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {code.planName ?? "Access pass"} · {code.status.toLowerCase()}
                      {code.expiresAt
                        ? ` · expires ${formatPassDate(code.expiresAt)}`
                        : ""}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void copy(code.code)}
                  >
                    {copied === code.code ? (
                      <Check className="size-3.5" />
                    ) : (
                      <Clipboard className="size-3.5" />
                    )}
                    {copied === code.code ? "Copied" : "Copy"}
                  </Button>
                </div>
              ))}
            </div>
          </CardBody>
        </Card>
      )}

      {result?.code && (
        <div className="rounded-2xl border border-success-500/30 bg-success-500/10 p-4">
          <p className="flex items-center gap-2 text-xs font-semibold text-white">
            <BadgeCheck className="size-4 text-success-400" />
            Your code is ready
          </p>
          <p className="mt-1 text-[11px] text-slate-300">
            We emailed it to you as well. Redeem it whenever you are ready.
          </p>
          <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-ink-950/60 px-3 py-2">
            <span className="font-mono text-sm font-bold tracking-wider text-white">
              {result.code.code}
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void copy(result.code!.code)}
            >
              {copied === result.code.code ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p className="rounded-xl border border-danger-500/30 bg-danger-500/10 px-3 py-2.5 text-xs text-danger-400">
          {error}
        </p>
      )}

      {/* Start options modal, matching the plan-active flow */}
      <Modal
        open={Boolean(selected)}
        title={selected ? `Buy ${selected.name}` : "Buy an access pass"}
        onClose={() => {
          if (!starting) setSelected(null);
        }}
      >
        {selected && (
          <div className="flex flex-col gap-3">
            <div className="rounded-2xl border border-white/10 bg-ink-950/60 p-3">
              <p className="text-sm font-bold text-white">
                {hasActivePlan ? "Your plan is active" : "Choose how to start"}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                {hasActivePlan
                  ? catalogue?.activePlan?.openEnded
                    ? `Your current plan has no fixed end date. Choose how this ${selected.durationDays}-day pass should start.`
                    : `Your current plan ends on ${formatPassDate(
                        catalogue?.activePlan?.expiresAt,
                      )}. Choose how this ${selected.durationDays}-day pass should start.`
                  : `This ${selected.durationDays}-day pass can start now or be kept as a code.`}
              </p>
            </div>

            <div className="flex flex-col gap-2">
              {selected.startOptions
                .filter((option) =>
                  hasActivePlan ? true : option.id !== "AFTER_PLAN",
                )
                .map((option) => {
                  const Icon = ACTIVATION_ICON[option.id];
                  const unavailable = option.available === false;
                  const chosen = activation === option.id && !unavailable;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => {
                        if (!unavailable) setActivation(option.id);
                      }}
                      aria-pressed={chosen}
                      aria-disabled={unavailable}
                      disabled={unavailable}
                      className={`flex w-full items-start gap-3 rounded-2xl border p-3.5 text-left transition-colors ${
                        unavailable
                          ? "cursor-not-allowed border-white/5 bg-ink-950/30 opacity-55"
                          : chosen
                            ? "border-violet-400/70 bg-violet-500/10"
                            : "border-white/10 bg-ink-950/50 hover:border-white/20"
                      }`}
                    >
                      <span
                        className={`flex size-9 shrink-0 items-center justify-center rounded-xl shadow-sm ${
                          chosen
                            ? "bg-violet-600 text-ink-900"
                            : "bg-ink-800 text-slate-700"
                        }`}
                      >
                        <Icon className="size-4" strokeWidth={2.2} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-white">
                            {option.title}
                          </span>
                          {option.recommended && !unavailable && (
                            <span className="rounded-full bg-success-400 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-ink-900">
                              Recommended
                            </span>
                          )}
                          {unavailable && (
                            <span className="rounded-full bg-ink-800 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-slate-700">
                              Unavailable
                            </span>
                          )}
                        </span>
                        <span className="mt-1 block text-[11px] leading-relaxed text-slate-400">
                          {option.id !== "CODE" && (
                            <>
                              Expires {formatPassDate(option.expiresAt)}.{" "}
                            </>
                          )}
                          {option.description}
                        </span>
                      </span>
                      <span
                        className={`mt-1 flex size-5 shrink-0 items-center justify-center rounded-full border-2 ${
                          chosen
                            ? "border-violet-600 bg-violet-600 text-ink-900"
                            : "border-slate-300 text-transparent"
                        }`}
                      >
                        <Check className="size-3" strokeWidth={3.5} />
                      </span>
                    </button>
                  );
                })}
            </div>

            <div className="flex flex-col gap-2">
              <Button
                variant="primary"
                className="w-full"
                disabled={starting}
                onClick={() => void continuePurchase()}
              >
                {starting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ArrowRight className="size-4" />
                )}
                {selected.priceMinor === 0
                  ? activation === "CODE"
                    ? "Email my free code"
                    : "Activate free pass"
                  : `Continue to payment · £${selected.price.toFixed(2)}`}
              </Button>
              <p className="text-center text-[10px] leading-relaxed text-slate-500">
                {hasActivePlan
                  ? "Your plan stays active. Access passes only supply limits and features when no plan is active."
                  : "You can buy a different pass later, but not the same pass while it is still active."}
              </p>
            </div>
          </div>
        )}
      </Modal>

      <PaymentDialog
        open={Boolean(paymentTarget)}
        onClose={() => setPaymentTarget(null)}
        target={paymentTarget}
      />

      {toast && <Toast message={toast} onDismiss={() => setToast(null)} />}
    </section>
  );
}

function passSourceLabel(source: string): string {
  switch (source) {
    case "CENTRAL":
      return "from your Central Hub access pass";
    case "PURCHASE":
      return "purchased in Groups";
    case "CODE":
      return "redeemed from a code";
    case "ADMIN":
      return "granted by an administrator";
    default:
      return source.toLowerCase();
  }
}

function PassFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-ink-950/50 px-2.5 py-2">
      <p className="text-[9px] font-bold uppercase tracking-wide text-slate-500">
        {label}
      </p>
      <p className="mt-0.5 text-xs font-semibold text-white">{value}</p>
    </div>
  );
}
