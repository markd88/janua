import type { ReactNode } from "react";

/** The card in the middle of an otherwise empty page, for as long as nobody is signed in. */
export function LoginFrame({ children }: { children: ReactNode }) {
  return (
    <main className="grid min-h-screen place-items-center p-6">
      <section className="grid w-full max-w-105 gap-4.5 rounded-[28px] border border-border bg-card p-8.5 shadow-card">
        <h1 className="text-[42px] leading-tight font-bold tracking-tighter">Janua Admin</h1>
        {children}
      </section>
    </main>
  );
}
