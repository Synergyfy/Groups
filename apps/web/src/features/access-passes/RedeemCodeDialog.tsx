import { useState } from "react";
import { CheckCircle2, KeyRound, Loader2 } from "lucide-react";
import Button from "../../components/ui/Button";
import Modal from "../../components/ui/Modal";
import { errorMessage } from "../../app/api";
import {
  accessPassesApi,
  formatPassDate,
  type PassGrantView,
  type AccessPassPlanView,
} from "../../business/accessPassesApi";

interface RedeemCodeDialogProps {
  open: boolean;
  onClose: () => void;
  onRedeemed: () => void | Promise<void>;
}

interface RedeemSuccess {
  grant: PassGrantView;
  plan: AccessPassPlanView;
}

export default function RedeemCodeDialog({
  open,
  onClose,
  onRedeemed,
}: RedeemCodeDialogProps) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<RedeemSuccess | null>(null);

  const reset = () => {
    setCode("");
    setBusy(false);
    setError(null);
    setSuccess(null);
  };

  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const submit = async () => {
    const value = code.trim();
    if (!value || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await accessPassesApi.redeem(value);
      setSuccess(response);
      await onRedeemed();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} title="Redeem an access pass code" onClose={close}>
      {success ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-3 rounded-2xl border border-success-500/30 bg-success-500/10 p-4">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success-400" />
            <div>
              <p className="text-sm font-semibold text-white">
                {success.plan.name} redeemed
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                {success.grant.durationDays} days added
                {success.grant.expiresAt
                  ? ` · runs to ${formatPassDate(success.grant.expiresAt)}`
                  : ""}
                . Your plan still comes first if one is active, so this pass may
                sit on standby until it is needed.
              </p>
            </div>
          </div>
          <Button variant="primary" className="w-full" onClick={close}>
            Done
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-[11px] leading-relaxed text-slate-400">
            Enter the code from your gift, promotion or purchase email.
          </p>
          <input
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            onKeyDown={(event) => {
              if (event.key === "Enter") void submit();
            }}
            placeholder="MCOM-XXXX-XXXX"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            autoFocus
            className="h-11 w-full rounded-xl border border-white/10 bg-ink-950 px-3 text-sm font-semibold tracking-[0.08em] text-white placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-600 focus:border-violet-400/60 focus:outline-none"
          />
          {error && (
            <p className="rounded-xl border border-danger-500/30 bg-danger-500/10 px-3 py-2 text-xs text-danger-400">
              {error}
            </p>
          )}
          <Button
            variant="primary"
            className="w-full"
            disabled={!code.trim() || busy}
            onClick={() => void submit()}
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <KeyRound className="size-4" />
            )}
            Redeem code
          </Button>
        </div>
      )}
    </Modal>
  );
}
