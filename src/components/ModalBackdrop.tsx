import { useEffect, useRef, type ReactNode } from "react";

/**
 * Shared backdrop for every admin popup / modal.
 *
 * - Clicking (or tapping) anywhere on the dimmed area outside the card closes it.
 * - Pressing Escape closes it.
 * - Page behind stops scrolling while it is open.
 *
 * Close only fires when the press STARTS on the backdrop itself, so selecting text inside
 * the card and releasing the mouse outside it does not close the modal by accident.
 */
export function ModalBackdrop({
  onClose,
  children,
  className = "",
  side = "center",
}: {
  onClose: () => void;
  children: ReactNode;
  className?: string;
  /** "right" docks the card to the right edge, full height (a slide-in panel). Default is a centred pop-up. */
  side?: "center" | "right";
}) {
  const pressedOnBackdrop = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A confirmation box on top handles Escape itself; only the top-most box should close.
      if (e.key === "Escape" && !document.body.dataset.confirmOpen) closeRef.current();
    };
    // Lock the page by locking the page ROOT (<html>), not <body>.
    // The site sets overflow-x: clip on <html>, which stops the browser from handing <body>'s overflow to the
    // viewport. Locking <body> then turned it into its own (non-scrolling) scroll container: the page behind kept
    // scrolling and the sticky sidebar slid away with it. Locking <html> really freezes the page, and leaves
    // <body> alone so the sidebar stays exactly where it is.
    const root = document.documentElement;
    const prev = root.style.overflow;
    const prevPadding = document.body.style.paddingRight;
    const widthBefore = root.clientWidth;
    root.style.overflow = "hidden";
    // Locking the page can remove the scrollbar and widen the page, which makes everything jump.
    // Fill the gap it leaves so nothing moves (no-op when the scrollbar space is already reserved).
    const gap = root.clientWidth - widthBefore;
    if (gap > 0) document.body.style.paddingRight = `${gap}px`;
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      root.style.overflow = prev;
      document.body.style.paddingRight = prevPadding;
    };
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      className={`adm-backdrop fixed inset-0 z-50 flex bg-[#1c1733]/70 backdrop-blur-sm ${
        side === "right" ? "items-stretch justify-end" : "items-center justify-center p-4"
      } ${className}`}
      onPointerDown={(e) => {
        pressedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedOnBackdrop.current && e.target === e.currentTarget) onClose();
        pressedOnBackdrop.current = false;
      }}
    >
      {children}
    </div>
  );
}
