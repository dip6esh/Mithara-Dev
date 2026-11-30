import { useEffect, useState } from "react";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { ArrowLeft, FileX, Loader2, Printer } from "lucide-react";
import { useAuth } from "../lib/auth";
import { amountInWords, money } from "../lib/invoice";
import { METHOD_LABEL, REASON_LABEL, fetchCreditNote, type CreditNote } from "../lib/returns";
import logoIcon from "../assets/mithara-icon.png";

export const Route = createFileRoute("/credit-note/$creditNoteId")({
  head: () => ({
    meta: [{ title: "Credit note — Mithara" }, { name: "robots", content: "noindex" }],
  }),
  component: CreditNotePage,
});

const fmtDate = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })
    : "—";

function CreditNotePage() {
  const { creditNoteId } = Route.useParams();
  const router = useRouter();
  const { user, isLoading: authLoading } = useAuth();
  const [note, setNote] = useState<CreditNote | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!authLoading && !user) router.navigate({ to: "/admin/login" });
  }, [authLoading, user, router]);

  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    setLoading(true);
    fetchCreditNote(creditNoteId)
      .then((n) => alive && (setNote(n), setFailed(false)))
      .catch(() => alive && setFailed(true))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [userId, creditNoteId]);

  const backHref = "/admin/returns";

  if (authLoading || loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-neutral-100 text-neutral-600">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  if (failed || !note) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-neutral-100 px-4 text-center text-neutral-700">
        <FileX className="h-10 w-10 text-neutral-400" />
        <h1 className="font-serif text-xl font-semibold">Credit note not found</h1>
        <p className="max-w-sm text-sm">It may not exist, or your login is not allowed to see refunds.</p>
        <a href={backHref} className="mt-2 rounded-full bg-[#282345] px-5 py-2 text-sm font-semibold text-white">
          Go back
        </a>
      </div>
    );
  }

  const d = note.data;
  const hasTax = d.tax.applied;
  const refund = d.refund;

  return (
    <div className="inv-root min-h-screen bg-neutral-100 px-3 py-6 text-neutral-900 print:bg-white print:p-0">
      <style>{`
        @page { size: A4; margin: 12mm; }
        @media print {
          * { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
          html, body { background: #fff !important; height: auto !important; min-height: 0 !important; }
          .inv-root { min-height: 0 !important; padding: 0 !important; background: #fff !important; }
          .inv-sheet { box-shadow: none !important; border: 0 !important; border-radius: 0 !important; padding: 0 !important; max-width: none !important; width: 100% !important; overflow: visible !important; }
          .inv-head { flex-direction: row !important; justify-content: space-between !important; align-items: flex-start !important; gap: 16px !important; padding-bottom: 12px !important; }
          .inv-head-r { text-align: right !important; }
          .inv-row { justify-content: flex-end !important; }
          .inv-parties { grid-template-columns: 1fr 1fr !important; padding-top: 12px !important; padding-bottom: 12px !important; }
          .inv-party-r { text-align: right !important; }
          .inv-sheet table { min-width: 0 !important; }
          .inv-sheet section { padding-top: 10px !important; padding-bottom: 10px !important; }
          .inv-sheet tr, .inv-sheet section, .inv-sheet footer { break-inside: avoid; page-break-inside: avoid; }
        }
      `}</style>

      <div className="mx-auto mb-4 flex max-w-[800px] items-center justify-between print:hidden">
        <a href={backHref} className="inline-flex items-center gap-1.5 text-sm font-medium text-neutral-600 hover:text-neutral-900">
          <ArrowLeft className="h-4 w-4" /> Back
        </a>
        <button
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 rounded-full bg-[#282345] px-5 py-2 text-sm font-semibold text-white shadow hover:bg-[#1c1733]"
        >
          <Printer className="h-4 w-4 text-[#ebb976]" /> Print / Save as PDF
        </button>
      </div>

      <article className="inv-sheet relative mx-auto max-w-[800px] overflow-hidden rounded-xl border border-neutral-200 bg-white p-6 shadow-sm sm:p-10">
        {note.is_test && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="-rotate-[28deg] select-none text-center text-5xl font-black uppercase tracking-widest text-amber-600/15 sm:text-6xl">
              Demo credit note
            </span>
          </div>
        )}

        <header className="inv-head flex flex-col gap-5 border-b-2 border-[#282345] pb-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#282345]">
              <img src={logoIcon} alt="" className="h-8 w-8 object-contain" />
            </div>
            <div className="text-xs leading-relaxed text-neutral-600">
              <h1 className="font-serif text-xl font-bold text-neutral-900">{d.seller.name}</h1>
              {d.seller.address && <p className="max-w-xs">{d.seller.address}</p>}
              {d.seller.gstin && (
                <p>
                  GSTIN: <span className="font-semibold text-neutral-800">{d.seller.gstin}</span>
                </p>
              )}
              {d.seller.fssai && (
                <p>
                  FSSAI Lic. No.: <span className="font-semibold text-neutral-800">{d.seller.fssai}</span>
                </p>
              )}
              {d.seller.phone && <p>{d.seller.phone}</p>}
            </div>
          </div>

          <div className="inv-head-r text-xs sm:text-right">
            <p className="font-serif text-2xl font-bold uppercase tracking-wide text-[#282345]">Credit note</p>
            <dl className="mt-2 space-y-0.5 text-neutral-600">
              <div className="inv-row flex gap-2 sm:justify-end">
                <dt>Credit note no.</dt>
                <dd className="font-mono font-bold text-neutral-900">{note.credit_note_number}</dd>
              </div>
              <div className="inv-row flex gap-2 sm:justify-end">
                <dt>Date</dt>
                <dd className="font-medium text-neutral-900">{fmtDate(note.issued_at)}</dd>
              </div>
              {d.original_invoice.number && (
                <div className="inv-row flex gap-2 sm:justify-end">
                  <dt>Against invoice</dt>
                  <dd className="font-mono font-medium text-neutral-900">
                    {d.original_invoice.number} ({fmtDate(d.original_invoice.date)})
                  </dd>
                </div>
              )}
              <div className="inv-row flex gap-2 sm:justify-end">
                <dt>Order no.</dt>
                <dd className="font-mono font-medium text-neutral-900">{note.order_number}</dd>
              </div>
            </dl>
            {note.is_test && (
              <p className="mt-2 inline-block rounded bg-amber-100 px-2 py-0.5 font-bold uppercase text-amber-800">
                Demo payment — not a valid tax document
              </p>
            )}
          </div>
        </header>

        <section className="inv-parties grid gap-5 border-b border-neutral-200 py-5 text-xs sm:grid-cols-2">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">Issued to</p>
            <p className="mt-1 text-sm font-semibold text-neutral-900">{d.buyer.name}</p>
            <p className="text-neutral-600">{d.buyer.phone}</p>
            {d.buyer.email && <p className="text-neutral-600">{d.buyer.email}</p>}
          </div>
          <div className="inv-party-r sm:text-right">
            <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">Reason for credit</p>
            <p className="mt-1 text-sm font-semibold text-neutral-900">{REASON_LABEL[d.reason] ?? d.reason}</p>
            {d.notes && <p className="mt-0.5 max-w-xs text-neutral-600 sm:ml-auto">{d.notes}</p>}
            <p className="mt-0.5 text-neutral-500">Ref. {d.case_number}</p>
          </div>
        </section>

        <section className="py-5">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-left text-xs">
              <thead>
                <tr className="bg-neutral-100 text-[10px] uppercase tracking-wider text-neutral-600">
                  <th className="px-3 py-2 font-semibold">#</th>
                  <th className="px-3 py-2 font-semibold">Item returned / refunded</th>
                  {hasTax && <th className="px-3 py-2 font-semibold">HSN</th>}
                  <th className="px-3 py-2 text-right font-semibold">Qty</th>
                  <th className="px-3 py-2 text-right font-semibold">Rate</th>
                  <th className="px-3 py-2 text-right font-semibold">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {d.items.map((it, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2.5 text-neutral-500">{i + 1}</td>
                    <td className="px-3 py-2.5">
                      <span className="font-medium text-neutral-900">{it.name}</span>
                      {it.variant && <span className="block text-neutral-500">{it.variant}</span>}
                    </td>
                    {hasTax && <td className="px-3 py-2.5 text-neutral-600">{d.seller.hsn || "—"}</td>}
                    <td className="px-3 py-2.5 text-right">{it.qty}</td>
                    <td className="px-3 py-2.5 text-right">{money(it.unit_price)}</td>
                    <td className="px-3 py-2.5 text-right font-medium">{money(it.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-4 flex justify-end">
            <dl className="w-full max-w-xs space-y-1.5 text-xs">
              {hasTax && (
                <>
                  <div className="flex justify-between text-neutral-600">
                    <dt>Taxable value</dt>
                    <dd>{money(d.tax.taxable_value)}</dd>
                  </div>
                  <div className="flex justify-between text-neutral-600">
                    <dt>CGST{d.tax.rate ? ` @ ${(d.tax.rate / 2).toString()}%` : ""}</dt>
                    <dd>{money(d.tax.cgst)}</dd>
                  </div>
                  <div className="flex justify-between text-neutral-600">
                    <dt>SGST{d.tax.rate ? ` @ ${(d.tax.rate / 2).toString()}%` : ""}</dt>
                    <dd>{money(d.tax.sgst)}</dd>
                  </div>
                </>
              )}
              <div className="flex justify-between border-t-2 border-[#282345] pt-2 text-sm font-bold text-neutral-900">
                <dt>Credit note value</dt>
                <dd>{money(note.total_inr)}</dd>
              </div>
            </dl>
          </div>
          <p className="mt-3 text-right text-[11px] italic text-neutral-600">{amountInWords(note.total_inr)}</p>
        </section>

        <section className="border-t border-neutral-200 py-4 text-xs text-neutral-700">
          {d.exchange ? (
            <>
              <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">Exchange</p>
              <p className="mt-1">
                This credit is adjusted against the new order <span className="font-mono font-semibold">{d.exchange.new_order_number}</span>
                {d.exchange.new_invoice_number ? (
                  <>
                    {" "}
                    (invoice <span className="font-mono font-semibold">{d.exchange.new_invoice_number}</span>)
                  </>
                ) : null}{" "}
                of {money(d.exchange.new_total)}.
                {d.exchange.difference
                  ? d.exchange.difference > 0
                    ? ` The customer paid the difference of ${money(d.exchange.difference)}${d.exchange.method ? ` by ${METHOD_LABEL[d.exchange.method]}` : ""}.`
                    : ` The difference of ${money(-d.exchange.difference)} was refunded to the customer${d.exchange.method ? ` by ${METHOD_LABEL[d.exchange.method]}` : ""}.`
                  : " There was no price difference."}
              </p>
            </>
          ) : (
            <>
              <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-500">Refund details</p>
              <p className="mt-1">
                Refunded by <span className="font-semibold">{refund.method ? METHOD_LABEL[refund.method] : "—"}</span>
                {refund.reference ? ` (ref. ${refund.reference})` : ""} on {fmtDate(refund.paid_at)}.
              </p>
            </>
          )}
        </section>

        <footer className="border-t border-neutral-200 pt-4 text-[11px] leading-relaxed text-neutral-500">
          <p>
            This credit note reduces the value of {d.original_invoice.number ? `invoice ${d.original_invoice.number}` : "the original sale"} by{" "}
            {money(note.total_inr)}. The original invoice is unchanged.
          </p>
          {d.seller.footer && <p className="mt-1">{d.seller.footer}</p>}
          <p className="mt-1">This is a computer-generated document.</p>
        </footer>
      </article>
    </div>
  );
}
