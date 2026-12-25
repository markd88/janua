import type { ReactNode } from "react";

/** Fields that belong together, under a heading. */
export function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      <h3 className="text-base font-semibold tracking-tight">{title}</h3>
      {children}
    </div>
  );
}
