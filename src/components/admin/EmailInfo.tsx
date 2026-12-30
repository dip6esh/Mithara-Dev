import { useState } from "react";
import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

/** (i) beside the signed-in person's name: the email shows on hover, click or tap. */
export function EmailInfo({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label="Show email address"
        onPointerEnter={(e) => e.pointerType === "mouse" && setOpen(true)}
        onPointerLeave={(e) => e.pointerType === "mouse" && setOpen(false)}
        // A click keeps it open (hover may already have opened it) instead of toggling it shut.
        onClick={(e) => {
          e.preventDefault();
          setOpen(true);
        }}
        className="shrink-0 rounded-full p-0.5 text-white/50 hover:text-white"
      >
        <Info className="h-3.5 w-3.5" />
      </PopoverTrigger>
      <PopoverContent side="top" className="w-auto max-w-72 px-3 py-2 text-xs break-all" onOpenAutoFocus={(e) => e.preventDefault()}
        // Closing must not move focus back to the (i), which would draw the focus ring after mouse use.
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        {email}
      </PopoverContent>
    </Popover>
  );
}
