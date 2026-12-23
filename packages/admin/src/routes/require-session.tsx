import { Outlet } from "react-router-dom";
import { AdminLoginPage, useSession } from "../features/admin-login/index.js";

/** Shows the sign-in page in place of the routes inside it until there is a session. The URL stays the same. */
export function RequireSession() {
  const session = useSession();

  if (session === "checking") {
    return (
      <main className="grid min-h-screen place-items-center p-6">
        <section className="grid w-full max-w-105 gap-4.5 rounded-[28px] border border-border bg-card p-8.5 shadow-card">
          <h1 className="text-[42px] leading-tight font-bold tracking-tighter">Janua Admin</h1>
          <p className="text-muted-foreground">Checking your session...</p>
        </section>
      </main>
    );
  }
  return session === "signed-in" ? <Outlet /> : <AdminLoginPage />;
}
