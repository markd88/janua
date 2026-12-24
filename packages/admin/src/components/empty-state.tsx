import type { ReactNode } from "react";

/** Stands in for a list that has nothing in it. `children` is what to do about it, such as a link. */
export function EmptyState({ title, detail, children }: { title: string; detail: string; children?: ReactNode }) {
  return (
    <div className="grid justify-items-center gap-2.5 rounded-xl bg-muted/70 p-10 text-center text-muted-foreground">
      <strong className="text-base font-semibold tracking-tight wrap-anywhere text-foreground">{title}</strong>
      <p className="max-w-130">{detail}</p>
      {children}
    </div>
  );
}
