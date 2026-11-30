import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { formatINR } from "../../lib/enquiry";
import {
  DOOR_REFUND_OPTIONS,
  REFUND_METHODS,
  completeExchange,
  completePickup,
  type DoorRefundSource,
  type RefundMethod,
} from "../../lib/returns";
import { RefundPayFields, Shell, inputCls } from "./ReturnCaseDialog";

type Props = {
  caseId: string;
  caseNumber: string;
  orderNumber: string;
  /** New price minus credit: > 0 the customer pays, < 0 the shop pays back, 0 nothing to settle. */
  difference: number;
  /** "delivery": a delivery person at the door. "staff": the shop (counter / manager / owner). */
  mode: "staff" | "delivery";
  /** Delivery mode: the old item still has to be collected on this visit. */
  pickupPending?: boolean;
  onClose: () => void;
  onDone: () => void;
};

const optCls = (on: boolean) =>
  `w-full rounded-2xl border p-3 text-left transition ${on ? "border-[#d39c54] bg-[#d39c54]/10" : "border-border bg-background hover:border-[#d39c54]/60"}`;

/**
 * Finish an exchange: settle the price difference (the customer pays it, or the shop refunds it), mark the new
 * order handed over, and issue the credit note for the item that came back. Used when the new item is handed over.
 */
export function ExchangeFinishDialog({ caseId, caseNumber, orderNumber, difference, mode, pickupPending, onClose, onDone }: Props) {
  const customerPays = difference > 0;
  const shopPays = difference < 0;
  const amount = Math.abs(difference);

  const [collectOld, setCollectOld] = useState(true);
  const [method, setMethod] = useState<RefundMethod | null>(null);
  const [reference, setReference] = useState("");
  const [door, setDoor] = useState<DoorRefundSource | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    let paidFrom: "business" | DoorRefundSource = "business";
    let finalMethod: RefundMethod | null = method;

    if (customerPays) {
      if (!method) return toast.error("Choose how the customer paid the difference.");
    } else if (shopPays) {
      if (mode === "delivery") {
        if (!door) return toast.error("Choose how you paid the refund.");
        paidFrom = door;
        finalMethod = door === "delivery_upi" ? "upi" : "cash";
      } else {
        if (!method) return toast.error("Choose how the refund is being paid.");
        const info = REFUND_METHODS.find((m) => m.value === method);
        if (info?.needsRef && !reference.trim()) return toast.error(`Enter the ${info.refLabel.toLowerCase()}.`);
      }
    }

    setBusy(true);
    try {
      if (mode === "delivery" && pickupPending && collectOld) await completePickup({ caseId });
      const res = await completeExchange({
        caseId,
        method: difference === 0 ? null : finalMethod,
        reference,
        paidFrom,
      });
      toast.success(`Exchange complete · credit note ${res.credit_note_number}`);
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not finish the exchange");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title="Finish the exchange" subtitle={`${caseNumber} · new order for ${orderNumber}`} onClose={onClose}>
      <div className="space-y-5">
        <div
          className={`rounded-2xl px-4 py-3 ${customerPays ? "bg-amber-500/10" : shopPays ? "bg-emerald-500/10" : "bg-muted/50"}`}
        >
          <p className="text-xs text-muted-foreground">
            {customerPays ? "The new item costs more. Collect from the customer:" : shopPays ? "The new item costs less. Refund to the customer:" : "Same value: nothing to collect or refund."}
          </p>
          {difference !== 0 && (
            <p className={`font-serif text-2xl font-bold ${customerPays ? "text-amber-700" : "text-emerald-700"}`}>{formatINR(amount)}</p>
          )}
        </div>

        {customerPays && (
          <div>
            <p className="mb-2 text-sm font-semibold text-foreground">How did the customer pay it?</p>
            <div className="grid grid-cols-3 gap-2">
              {(["cash", "upi", "card"] as RefundMethod[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethod(m)}
                  className={`h-11 rounded-xl border text-sm font-semibold transition ${
                    method === m ? "border-[#d39c54] bg-[#d39c54]/15 text-foreground" : "border-border bg-background text-muted-foreground hover:border-[#d39c54]/60"
                  }`}
                >
                  {REFUND_METHODS.find((x) => x.value === m)?.label}
                </button>
              ))}
            </div>
            {method === "upi" && (
              <input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="UPI reference (optional)"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className={`${inputCls} mt-3`}
              />
            )}
          </div>
        )}

        {shopPays && mode === "staff" && (
          <div>
            <p className="mb-2 text-sm font-semibold text-foreground">How is the refund being paid?</p>
            <RefundPayFields method={method} onMethod={setMethod} reference={reference} onReference={setReference} />
          </div>
        )}

        {shopPays && mode === "delivery" && (
          <div>
            <p className="mb-2 text-sm font-semibold text-foreground">How did you pay the {formatINR(amount)} refund?</p>
            <div className="space-y-2">
              {DOOR_REFUND_OPTIONS.map((o) => (
                <button key={o.value} type="button" onClick={() => setDoor(o.value)} className={optCls(door === o.value)}>
                  <span className="block text-sm font-semibold text-foreground">{o.label}</span>
                  <span className="block text-xs text-muted-foreground">{o.hint}</span>
                </button>
              ))}
            </div>
            {door === "delivery_upi" && (
              <input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="UPI reference (optional)"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className={`${inputCls} mt-3`}
              />
            )}
          </div>
        )}

        {mode === "delivery" && pickupPending && (
          <label className="flex items-start gap-3 rounded-2xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-foreground">
            <input type="checkbox" checked={collectOld} onChange={(e) => setCollectOld(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <b>I collected the old item</b> from the customer.
            </span>
          </label>
        )}

        <p className="text-xs leading-relaxed text-muted-foreground">
          Confirming marks the new order as handed over and issues the credit note for the returned item.
        </p>

        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={onClose}
            disabled={busy}
            className="h-11 rounded-xl border border-border text-sm font-semibold text-muted-foreground hover:bg-muted disabled:opacity-60"
          >
            Go back
          </button>
          <button
            onClick={() => void submit()}
            disabled={busy}
            className="flex h-11 items-center justify-center rounded-xl bg-[#282345] text-sm font-semibold text-white hover:bg-[#1c1733] disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Complete exchange"}
          </button>
        </div>
      </div>
    </Shell>
  );
}
