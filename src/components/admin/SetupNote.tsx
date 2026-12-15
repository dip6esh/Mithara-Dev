import type { ReactNode } from "react";
import { Wrench } from "lucide-react";
import { useAuth } from "../../lib/auth";

/**
 * A short note that a feature needs a one-time database update. It is for whoever looks after the system, so only
 * the Owner sees it; everyone else just does not get that feature, with no technical wording in front of them.
 */
export function SetupNote({ title, children }: { title: string; children: ReactNode }) {
  const { roles } = useAuth();
  if (!roles.includes("owner")) return null;
  return (
    <div className="rounded-2xl border border-border bg-muted/50 p-4 text-sm text-foreground">
      <p className="flex items-center gap-2 font-semibold">
        <Wrench className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        {title}
      </p>
      <p className="mt-1 text-muted-foreground">{children}</p>
    </div>
  );
}
