import { useState } from "react";
import { PackageCheck } from "lucide-react";
import { toast } from "sonner";
import { ModalBackdrop } from "../ModalBackdrop";
import { receiveReturnAtStore } from "../../lib/returns";

type Props = {
  caseId: string;
  caseNumber: string;
  orderNumber: string;
  customerName: string;
  /** The delivery person who collected it: the usual person to bring it back. */
  collectedBy: string | null;
  onClose: () => void;
  onDone: () => void;
};

/** The store confirms a collected item has arrived back, and records who brought it. */
export function ReceiveAtStoreDialog({ caseId, caseNumber, orderNumber, customerName, collectedBy, onClose, onDone }: Props) {
  const [broughtBy, setBroughtBy] = useState(collectedBy ?? "");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!broughtBy.trim()) return toast.error("Enter who brought the item back.");
    setBusy(true);
    try {
      await receiveReturnAtStore({ caseId, broughtBy });
      toast.success(`${caseNumber}: item received at the store`);
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="admin-theme relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-3xl border border-border bg-card p-6 shadow-2xl">
        <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-foreground">
          <PackageCheck className="h-6 w-6 text-[#b9772a]" /> Item received at store
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {caseNumber} · {customerName} · {orderNumber}
        </p>
        <label className="mt-5 block text-sm font-semibold text-foreground" htmlFor="brought-by">
          Who brought it back?
        </label>
        <input
          id="brought-by"
          value={broughtBy}
          onChange={(e) => setBroughtBy(e.target.value)}
          placeholder="Name"
          className="mt-2 h-11 w-full rounded-xl border border-border bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-[#d39c54] focus:outline-none focus:ring-4 focus:ring-[#d39c54]/20"
        />
        {collectedBy && <p className="mt-1.5 text-xs text-muted-foreground">Collected from the customer by {collectedBy}. Change the name if someone else brought it.</p>}
        <div className="mt-6 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-11 rounded-xl border border-border text-sm font-semibold text-foreground hover:bg-muted"
          >
            Go back
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit()}
            className="h-11 rounded-xl bg-[#282345] text-sm font-semibold text-white transition hover:bg-[#1c1733] disabled:opacity-60"
          >
            Yes, received
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
