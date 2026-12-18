import { useEffect, useRef } from "react";
import { ArrowLeft, LifeBuoy, ShieldAlert } from "lucide-react";
import { accountManagerUrl } from "./accountManager";

export interface AccessDeniedProps {
  pageLabel?: string | null;
  homeHref: string;
  onBack?: () => void;
}

/**
 * Friendly restricted screen for a page/section that a platform administrator
 * has turned off for the current audience. Shared by the live dashboard route
 * gate and the data-free admin preview simulator.
 */
export default function AccessDenied({
  pageLabel,
  homeHref,
  onBack,
}: AccessDeniedProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const page = pageLabel?.trim() || "This page";

  return (
    <section
      role="alert"
      aria-labelledby="dashboard-access-denied-heading"
      className="mx-auto flex w-full max-w-xl flex-col items-center gap-4 rounded-3xl border border-amber-500/30 bg-gradient-to-b from-amber-500/[0.08] to-ink-900 p-6 text-center shadow-sm motion-safe:animate-rise-in sm:p-8"
    >
      <div className="flex size-14 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-700">
        <ShieldAlert className="size-7" aria-hidden="true" />
      </div>
      <h1
        id="dashboard-access-denied-heading"
        ref={headingRef}
        tabIndex={-1}
        className="text-xl font-bold tracking-tight text-white outline-none focus-visible:ring-2 focus-visible:ring-gold-500 sm:text-2xl"
      >
        You can&apos;t access this page for now
      </h1>
      <p className="max-w-md text-sm leading-relaxed text-slate-400">
        {page} is currently unavailable for your account. Please contact your
        account manager for assistance.
      </p>
      <div className="mt-2 flex w-full flex-col gap-2.5 sm:flex-row sm:justify-center">
        <a
          href={accountManagerUrl()}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="contact-account-manager"
          className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-gold-500 px-5 text-sm font-semibold text-ink-950 shadow-lg shadow-gold-500/10 transition-colors hover:bg-gold-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-500"
        >
          <LifeBuoy className="size-4" aria-hidden="true" />
          Contact Account Manager
        </a>
        <a
          href={homeHref}
          onClick={(event) => {
            if (onBack) {
              event.preventDefault();
              onBack();
            }
          }}
          data-testid="back-to-dashboard"
          className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/10 bg-ink-850 px-5 text-sm font-medium text-slate-300 transition-colors hover:bg-ink-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-500"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to Dashboard
        </a>
      </div>
      <p className="text-[11px] text-slate-400">
        Access is managed by your platform administrator. Re-enabling a page
        remains subject to your plan and permissions.
      </p>
    </section>
  );
}

export interface UnavailablePageProps {
  homeHref: string;
  onBack?: () => void;
  kind?: "role" | "unmapped" | "unknown";
}

/**
 * Generic unavailable state used for role-mismatched or unmapped dashboard
 * routes. Deliberately does not use the admin-disabled wording or account
 * manager CTA.
 */
export function UnavailablePage({
  homeHref,
  onBack,
  kind = "unmapped",
}: UnavailablePageProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <section
      role="alert"
      aria-labelledby="dashboard-unavailable-heading"
      className="mx-auto flex w-full max-w-xl flex-col items-center gap-4 rounded-3xl border border-white/10 bg-ink-900 p-6 text-center shadow-sm sm:p-8"
    >
      <div className="flex size-14 items-center justify-center rounded-2xl border border-white/10 bg-ink-850 text-slate-500">
        <ShieldAlert className="size-7" aria-hidden="true" />
      </div>
      <h1
        id="dashboard-unavailable-heading"
        ref={headingRef}
        tabIndex={-1}
        className="text-xl font-bold tracking-tight text-white outline-none focus-visible:ring-2 focus-visible:ring-gold-500 sm:text-2xl"
      >
        This page isn&apos;t available for your account
      </h1>
      <p className="max-w-md text-sm leading-relaxed text-slate-400">
        {kind === "role"
          ? "You are signed in to a different dashboard. This page is not available for your account role."
          : "The page you tried to open is not available for your account or does not exist."}
      </p>
      <a
        href={homeHref}
        onClick={(event) => {
          if (onBack) {
            event.preventDefault();
            onBack();
          }
        }}
        className="mt-2 inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-gold-500 px-5 text-sm font-semibold text-ink-950 shadow-lg shadow-gold-500/10 transition-colors hover:bg-gold-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-500"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Back to Dashboard
      </a>
    </section>
  );
}
