import { useId, type ReactNode } from "react";

/**
 * A titled section of a page, which screen readers list by its title. `action` stands next to the title. The heading
 * can take the focus, see `focusCardHeadingOnRemoval`.
 */
export function Card({ title, action, children }: { title: string; action?: ReactNode; children?: ReactNode }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="grid min-w-0 grid-cols-1 content-start gap-4">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2
          id={headingId}
          tabIndex={-1}
          className="min-w-0 text-lg font-semibold tracking-tight wrap-break-word outline-none"
        >
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}
