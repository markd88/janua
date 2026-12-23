import { Outlet } from "react-router-dom";
import { AppShell } from "../components/app-shell/app-shell.js";

export function AdminLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
