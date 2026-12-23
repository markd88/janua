import type { ReactNode } from "react";
import { ErrorBar } from "./error-bar.js";
import { Sidebar } from "./sidebar.js";

/** The frame of every page behind the sign-in: the sidebar, and a white panel with the error bar above the page itself. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <main className="my-2 mr-2 grid min-w-0 flex-1 content-start gap-6 rounded-2xl bg-card p-6 shadow-panel max-[820px]:p-4">
        <ErrorBar />
        {children}
      </main>
    </div>
  );
}
