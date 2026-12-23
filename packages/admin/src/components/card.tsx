import type { ReactNode } from "react";

/** A titled section of a page. `action` stands next to the title. */
export function Card({ title, action, children }: { title: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <section className="grid min-w-0 content-start gap-4">
      <div className="flex min-h-9 items-center justify-between gap-4">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
