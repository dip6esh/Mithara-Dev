import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * A hover / keyboard-focus tooltip that, unlike the browser's own `title` bubble, wraps long text and always stays
 * inside the screen. It opens below the item, or above it when there is no room below, and slides sideways to fit.
 * Drawn outside any scrolling table, so it is never clipped. With no text it is just a plain wrapper.
 */
export function Tip({ text, children, className }: { text?: string | null; children: ReactNode; className?: string }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);

  const hide = () => {
    setRect(null);
    setPlace(null);
  };

  // Once the bubble is drawn we know its real size, so place it: centred on the item, kept 8px inside the screen.
  useLayoutEffect(() => {
    if (!rect || !bubble.current) return;
    const w = bubble.current.offsetWidth;
    const h = bubble.current.offsetHeight;
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - w / 2, window.innerWidth - w - 8));
    const below = rect.bottom + 8 + h <= window.innerHeight - 8;
    setPlace({ left, top: below ? rect.bottom + 8 : Math.max(8, rect.top - 8 - h) });
  }, [rect, text]);

  if (!text) return <span className={className}>{children}</span>;

  return (
    <span
      ref={anchor}
      className={className}
      onMouseEnter={() => anchor.current && setRect(anchor.current.getBoundingClientRect())}
      onMouseLeave={hide}
      onFocus={() => anchor.current && setRect(anchor.current.getBoundingClientRect())}
      onBlur={hide}
    >
      {children}
      {rect &&
        createPortal(
          <div
            ref={bubble}
            role="tooltip"
            style={{ position: "fixed", left: place?.left ?? 0, top: place?.top ?? 0, visibility: place ? "visible" : "hidden" }}
            className="pointer-events-none z-[100] w-max max-w-[min(20rem,calc(100vw-16px))] rounded-lg bg-[#1c1733] px-3 py-2 text-xs leading-snug font-medium whitespace-pre-line text-white shadow-lg"
          >
            {text}
          </div>,
          document.body,
        )}
    </span>
  );
}
