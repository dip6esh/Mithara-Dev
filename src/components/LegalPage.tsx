import type { ReactNode } from "react";

/** Shared look for the Privacy and Terms pages (same banner + reading column as the About page). */
export function LegalPage({
  eyebrow,
  title,
  updated,
  children,
}: {
  eyebrow: string;
  title: string;
  updated: string;
  children: ReactNode;
}) {
  return (
    <article className="overflow-hidden">
      <section className="border-b border-border/40 bg-[#302844] py-10 md:py-16">
        <div className="mx-auto max-w-3xl px-4 text-center sm:px-6">
          <p className="mb-3 text-xs uppercase tracking-[0.4em] text-accent">{eyebrow}</p>
          <h1 className="font-serif text-3xl text-foreground sm:text-5xl">{title}</h1>
          <p className="mt-3 text-xs text-muted-foreground">Last updated {updated}</p>
        </div>
      </section>
      <section className="bg-[#282345] py-10 md:py-16">
        <div className="mx-auto max-w-3xl space-y-4 px-4 text-base leading-relaxed text-foreground/90 sm:px-6 [&_a]:text-accent [&_a]:underline [&_h2]:pt-4 [&_h2]:font-serif [&_h2]:text-xl [&_h2]:text-accent sm:[&_h2]:text-2xl [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-6">
          {children}
        </div>
      </section>
    </article>
  );
}
