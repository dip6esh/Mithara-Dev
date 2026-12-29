import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { canDesktopGoogleSignIn, isDesktopApp, startGoogleSignIn } from "../lib/auth";

/**
 * "Continue with Google" button, with an "or ..." line under it.
 *
 * `returnPath` is the page on this site that Google sends the person back to (the sign-in page they
 * started from). In the desktop app, sign-in opens in the normal browser; older app versions hide the button.
 */
export function GoogleSignInButton({
  returnPath,
  dividerText = "or use email",
  className = "",
}: {
  returnPath: string;
  dividerText?: string;
  className?: string;
}) {
  const [desktop, setDesktop] = useState(false);
  const [busy, setBusy] = useState(false);

  // Checked after the page loads (the server cannot know), so the website renders the button straight away.
  useEffect(() => setDesktop(isDesktopApp() && !canDesktopGoogleSignIn()), []);
  if (desktop) return null;

  const onClick = async () => {
    setBusy(true);
    const { error } = await startGoogleSignIn(returnPath);
    // On success the browser is already on its way to Google, so the spinner just stays.
    if (error) {
      toast.error(error);
      setBusy(false);
    } else if (canDesktopGoogleSignIn()) {
      // The app stays on this page while sign-in happens in the browser.
      toast.info("Finish signing in using your browser.");
      setBusy(false);
    }
  };

  return (
    <div className={`space-y-5 ${className}`}>
      <button
        type="button"
        onClick={onClick}
        disabled={busy}
        className="flex h-12 w-full items-center justify-center gap-3 rounded-xl border border-[#e0dcec] bg-white text-sm font-semibold text-[#1c1733] shadow-sm transition hover:border-[#d39c54] hover:bg-[#f8f7fc] focus:outline-none focus-visible:ring-4 focus-visible:ring-[#d39c54]/30 disabled:pointer-events-none disabled:opacity-60"
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <svg viewBox="0 0 48 48" className="h-[18px] w-[18px]" aria-hidden>
            <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
            <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
            <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
            <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
          </svg>
        )}
        <span>{busy ? "Opening Google…" : "Continue with Google"}</span>
      </button>
      <div className="flex items-center gap-3 text-[11px] font-medium uppercase tracking-wider text-[#a8a1c2]">
        <span className="h-px flex-1 bg-[#e7e3f0]" />
        {dividerText}
        <span className="h-px flex-1 bg-[#e7e3f0]" />
      </div>
    </div>
  );
}
