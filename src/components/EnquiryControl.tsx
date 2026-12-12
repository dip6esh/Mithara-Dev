import * as React from "react";
import { Lock, Plus, ShoppingBag } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { useEnquiry } from "./EnquiryProvider";
import { QtyStepper } from "./QtyStepper";
import { formatINR, makeKey, parsePricing } from "../lib/enquiry";
import { stockRuleFor } from "../lib/stockLimits";

/**
 * Icon-only "add to cart" button for each menu card.
 *
 * It is positioned by the parent (via `className`), so it never changes the card's layout.
 *  - Single-price item, not yet in the cart: one tap adds it.
 *  - Once it's in the cart, or for pack-size items (6/9/12/18 pc): a tap opens a small popover
 *    where the visitor sets the quantity (for each pack size) and can open the cart.
 * A small badge on the icon shows how many pieces of this item are in the cart.
 */
export type VariantOption = { id: string; label: string; amount: number | null; image?: string };

export function EnquiryControl({
  name,
  price,
  category,
  variants,
  className = "",
}: {
  name: string;
  price: string;
  category: string;
  /** Structured variants from the live menu. When given they are used as they are; otherwise the price text is read. */
  variants?: VariantOption[];
  className?: string;
}) {
  const { getQty, getMaxQty, notifyStockLimit, addLine, setQty, setOpen, storeClosed, storeClosedReason } = useEnquiry();
  const pricing = React.useMemo(() => {
    if (variants && variants.length > 0) {
      const single = variants.length === 1 && variants[0].id === "std";
      return { tiered: !single, options: variants.map((v) => ({ id: v.id, label: v.label, amount: v.amount, image: v.image })) };
    }
    return { ...parsePricing(price), options: parsePricing(price).options.map((o) => ({ ...o, image: undefined as string | undefined })) };
  }, [price, variants]);
  const [popOpen, setPopOpen] = React.useState(false);

  const rows = pricing.options.map((o) => {
    const key = makeKey(category, name, o.id);
    return { option: o, key, qty: getQty(key), max: getMaxQty(key, name) };
  });
  const total = rows.reduce((s, r) => s + r.qty, 0);
  const quickAdd = !pricing.tiered && total === 0;
  // Closed and nothing of this item in the cart yet: the button cannot add anything.
  const locked = storeClosed && total === 0;

  const change = (r: (typeof rows)[number], next: number) => {
    if (next < 1) {
      if (r.qty > 0) setQty(r.key, 0);
      return;
    }
    if (r.qty === 0) {
      addLine({
        category,
        name,
        variantId: r.option.id,
        variant: r.option.label,
        unitPrice: r.option.amount,
      });
      if (next > 1) setQty(r.key, next);
    } else {
      setQty(r.key, next);
    }
  };

  const label =
    locked
      ? `${name}: ordering is closed right now`
      : total > 0
      ? `${name}: ${total} in your cart. Change quantity`
      : pricing.tiered
        ? `Choose an option and add ${name} to cart`
        : `Add ${name} to cart`;

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    // Clicks/keys must not reach the card, which speaks the item when voice mode is on.
    <div className={className} onClick={stop} onKeyDown={stop}>
      <Popover open={popOpen} onOpenChange={setPopOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={label}
            title={locked ? "Closed for orders" : total > 0 ? "In your cart" : "Add to cart"}
            aria-disabled={locked || undefined}
            onClick={(e) => {
              if (locked) {
                e.preventDefault(); // stops the popover opening
                toast.error(storeClosedReason || "We are closed right now and not accepting orders.", {
                  id: "store-closed",
                });
                return;
              }
              if (!quickAdd) return; // opens the popover
              e.preventDefault(); // stops the popover opening
              const r = rows[0];
              addLine({
                category,
                name,
                variantId: r.option.id,
                variant: r.option.label,
                unitPrice: r.option.amount,
              });
            }}
            className={`relative inline-flex h-11 w-11 items-center justify-center rounded-full bg-gradient-gold text-gold-foreground shadow-elegant ring-1 ring-black/10 transition-transform duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-[#302844] ${locked ? "cursor-not-allowed opacity-45 grayscale" : "hover:scale-105 active:scale-95"}`}
          >
            {locked ? (
              <Lock className="h-5 w-5" aria-hidden="true" />
            ) : total > 0 ? (
              <ShoppingBag className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Plus className="h-5 w-5" aria-hidden="true" />
            )}
            {total > 0 && (
              <span
                key={total}
                aria-hidden="true"
                className="enq-pop absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full border border-accent/70 bg-[#1c1733] px-1 text-[11px] font-bold text-accent"
              >
                {total}
              </span>
            )}
          </button>
        </PopoverTrigger>

        <PopoverContent
          side="top"
          align="end"
          sideOffset={8}
          onClick={stop}
          onKeyDown={stop}
          className="w-[min(19rem,calc(100vw-2rem))] rounded-2xl border border-accent/30 bg-[#282345] p-4 text-foreground shadow-elegant"
        >
          <p className="font-serif text-lg leading-snug">{name}</p>
          {pricing.tiered && (
            <p className="mt-0.5 text-xs uppercase tracking-[0.2em] text-muted-foreground">
              Choose an option and quantity
            </p>
          )}

          {storeClosed && (
            <p role="status" className="mt-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground">
              {storeClosedReason || "We are closed right now."} You can lower quantities, but not add more.
            </p>
          )}

          <ul className="mt-3 space-y-3">
            {rows.map((r) => {
              const rowLabel = r.option.label ? `${name}, ${r.option.label}` : name;
              // Each pack size has its own stock for today.
              const left = stockRuleFor(name, r.option.id).left;
              return (
                <li key={r.option.id} className="flex items-center justify-between gap-3">
                  {r.option.image && (
                    <img
                      src={r.option.image}
                      alt=""
                      loading="lazy"
                      className="h-11 w-11 shrink-0 rounded-lg border border-border/50 object-cover"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground">{r.option.label || "Quantity"}</p>
                    {r.option.amount != null && (
                      <p className="text-xs text-muted-foreground">{formatINR(r.option.amount)}</p>
                    )}
                    {left !== null && left <= 0 && <p className="text-xs font-semibold text-destructive">Sold out today</p>}
                    {left !== null && left > 0 && (left <= 10 || r.qty >= r.max) && (
                      <p role="status" className="text-xs font-medium text-accent">
                        {r.qty >= r.max ? `That is all we have today: ${left}` : `Only ${left} left today`}
                      </p>
                    )}
                  </div>
                  <QtyStepper
                    min={0}
                    value={r.qty}
                    label={rowLabel}
                    blockIncrease={storeClosed}
                    max={r.max}
                    onLimit={() => notifyStockLimit(name, r.option.id, r.option.label)}
                    onChange={(n) => change(r, n)}
                  />
                </li>
              );
            })}
          </ul>

          {total > 0 && (
            <button
              type="button"
              onClick={() => {
                setPopOpen(false);
                setOpen(true);
              }}
              className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-full border border-accent/50 px-4 text-sm font-medium text-foreground transition-colors hover:bg-accent/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              View cart
            </button>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
