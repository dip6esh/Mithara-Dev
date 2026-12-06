import { useState } from "react";
import { createPortal } from "react-dom";
import { ModalBackdrop } from "../ModalBackdrop";
import { formatPrepTime } from "../../lib/kitchen";
import { PrepTimePicker } from "./PrepTimePicker";
import { Timer } from "lucide-react";
import { MODAL_BODY, MODAL_CARD, MODAL_FOOTER, ModalHeader, btn } from "./ui";

/**
 * "Accept order" box for the kitchen: pick (or type) how long the food will take, in minutes or hours.
 * The same box is used to change the time on an order that is already being prepared.
 * Nothing is saved until the kitchen confirms, and an order stays un-accepted (invisible to delivery staff) until then.
 */
export function PrepTimeDialog({
  orderNumber,
  mode,
  initialMinutes,
  busy = false,
  onConfirm,
  onClose,
}: {
  orderNumber: string;
  mode: "accept" | "change";
  initialMinutes?: number | null;
  busy?: boolean;
  onConfirm: (minutes: number) => void;
  onClose: () => void;
}) {
  const [minutes, setMinutes] = useState<number | null>(initialMinutes ?? null);

  const accept = mode === "accept";

  return createPortal(
    <ModalBackdrop onClose={onClose}>
      <div className={`${MODAL_CARD} max-w-md`}>
        <ModalHeader
          icon={Timer}
          title={accept ? `Accept order #${orderNumber}` : `Change time for #${orderNumber}`}
          subtitle={
            accept
              ? "How long until the food is ready? Delivery staff only see this order once you accept it. It stays in New until you start preparing."
              : "How much longer until the food is ready? The time counts from now."
          }
          onClose={onClose}
        />

        <div className={MODAL_BODY}>
          <PrepTimePicker value={minutes} onChange={setMinutes} />
          <p className="mt-3 text-sm text-muted-foreground" aria-live="polite">
            {minutes === null ? "Pick how long this order will take." : `Everyone will see: Ready in ~${formatPrepTime(minutes)}`}
          </p>
        </div>

        <div className={MODAL_FOOTER}>
          <button onClick={onClose} disabled={busy} className={btn.secondary}>
            Cancel
          </button>
          <button onClick={() => minutes !== null && onConfirm(minutes)} disabled={busy || minutes === null} className={btn.primary}>
            {busy ? "Working…" : accept ? "Accept order" : "Save new time"}
          </button>
        </div>
      </div>
    </ModalBackdrop>,
    document.body,
  );
}
