import { useEffect, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { isDesktopApp } from "../../lib/auth";

const RELEASES_PAGE = "https://github.com/dip6esh/Mithara-Dev/releases/latest";
const LATEST_API = "https://api.github.com/repos/dip6esh/Mithara-Dev/releases/latest";

/** Sidebar button: downloads the newest Windows installer. Shown only in a browser on a Windows computer. */
export function DownloadDesktopApp({ collapsed }: { collapsed: boolean }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => setShow(!isDesktopApp() && /windows/i.test(navigator.userAgent)), []);
  if (!show) return null;

  const download = async () => {
    setBusy(true);
    let url = RELEASES_PAGE; // used if GitHub cannot be asked for the file
    try {
      const release = await (await fetch(LATEST_API)).json();
      const setup = release.assets?.find((a: { name: string }) => /Setup.*\.exe$/i.test(a.name));
      if (setup) url = setup.browser_download_url;
    } catch {
      /* keep the releases page */
    }
    window.location.assign(url);
    setBusy(false);
  };

  return (
    <button
      type="button"
      onClick={download}
      disabled={busy}
      title="Download the Windows app"
      aria-label="Download the Windows app"
      className="mb-2 flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 px-3 py-2 text-[13px] font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-60"
    >
      {busy ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <Download className="h-4 w-4 shrink-0" />}
      <span className={collapsed ? "lg:hidden" : ""}>Download Windows app</span>
    </button>
  );
}
