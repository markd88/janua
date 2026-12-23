import type { ReactNode } from "react";
import { ErrorBar } from "./error-bar.js";
import { Sidebar } from "./sidebar.js";

/** The frame of every page behind the sign-in: the sidebar, and the error bar above the page itself. */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <main className="grid min-w-0 flex-1 content-start gap-6 px-6 py-11 max-[820px]:p-5 2xl:px-14">
        <ErrorBar />
        {children}
      </main>
    </div>
  );
}
