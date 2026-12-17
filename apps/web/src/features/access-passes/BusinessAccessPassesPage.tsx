import { useEffect, useState } from "react";
import { KeyRound, Ticket } from "lucide-react";
import Button from "../../components/ui/Button";
import AccessPassesSection from "../plan/AccessPassesSection";
import { useBusinessData } from "../../business/BusinessDataProvider";
import RedeemCodeDialog from "./RedeemCodeDialog";

/**
 * Dedicated access-pass page. Kept out of the plan page so plans and passes
 * read as two separate products: the plan runs the dashboard, the pass is a
 * prepaid add-on that waits on standby while a plan is active.
 */
export default function BusinessAccessPassesPage() {
  const business = useBusinessData();
  const [redeemOpen, setRedeemOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    document.title = "247 GBS · Access passes";
  }, []);

  return (
    <div className="flex w-full flex-col gap-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="flex size-9 items-center justify-center rounded-xl border border-violet-400/40 bg-violet-500/10 text-violet-300">
              <Ticket className="size-5" />
            </span>
            <h1 className="text-lg font-bold text-white sm:text-xl">
              Access passes
            </h1>
          </div>
          <p className="max-w-2xl text-xs leading-relaxed text-slate-400 sm:text-sm">
            Prepaid, fixed-duration add-ons. Your plan or membership always comes
            first; a pass waits on standby. You can buy a different pass at any
            time, but not the same one twice while it is active.
          </p>
        </div>
        <Button
          variant="secondary"
          size="md"
          className="shrink-0 self-stretch sm:self-auto"
          onClick={() => setRedeemOpen(true)}
        >
          <KeyRound className="size-4" />
          Redeem code
        </Button>
      </header>

      <AccessPassesSection
        key={refreshKey}
        onChanged={() => business.refresh()}
      />

      <RedeemCodeDialog
        open={redeemOpen}
        onClose={() => setRedeemOpen(false)}
        onRedeemed={async () => {
          setRefreshKey((value) => value + 1);
          await business.refresh();
        }}
      />
    </div>
  );
}
