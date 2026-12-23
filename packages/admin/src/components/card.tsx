import type { ReactNode } from "react";

/** A titled section of a page. `action` stands next to the title. */
export function Card({ title, action, children }: { title: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <section className="grid min-w-0 content-start gap-4.5 rounded-2xl border border-border bg-card p-6">
      <div className="flex min-h-11 items-center justify-between gap-4">
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
