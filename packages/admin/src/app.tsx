import { AppProviders } from "./components/app-shell/app-providers.js";
import { AdminRoutes } from "./routes/admin-routes.js";

/** The whole Admin UI. The caller provides the router. */
export function AdminApp() {
  return (
    <AppProviders>
      <AdminRoutes />
    </AppProviders>
  );
}
