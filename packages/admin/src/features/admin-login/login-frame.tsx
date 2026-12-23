import type { ReactNode } from "react";

/** The card in the middle of an otherwise empty page, for as long as nobody is signed in. */
export function LoginFrame({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center p-6">
      <section className="grid w-full max-w-100 gap-4.5 rounded-2xl bg-card p-8 shadow-card">
        <span
          aria-hidden="true"
          className="grid size-8 place-items-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground"
        >
          J
        </span>
        <h1 className="text-xl font-semibold tracking-tight">Janua Admin</h1>
        {children}
      </section>
    </main>
  );
}
