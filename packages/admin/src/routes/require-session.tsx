import { Outlet } from "react-router-dom";
import { AdminLoginPage, CheckingSessionPage, useSession } from "../features/admin-login/index.js";

/** Shows the sign-in page in place of the routes inside it until there is a session. The URL stays the same. */
export function RequireSession() {
  const session = useSession();

  if (session === "checking") return <CheckingSessionPage />;
  return session === "signed-in" ? <Outlet /> : <AdminLoginPage />;
}
