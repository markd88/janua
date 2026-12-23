import { render } from "@testing-library/react";
import { userEvent, type UserEvent } from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AdminApp } from "../src/admin-app.js";

/** Renders the whole Admin UI at a route, which is written without the `/admin` prefix. */
export function renderAdmin({ route = "/leads" }: { route?: string } = {}): { user: UserEvent } {
  // Without a delay, user-event sets no timers of its own, so it also works with fake ones.
  const user = userEvent.setup({ delay: null });
  render(
    <MemoryRouter initialEntries={[route]}>
      <AdminApp />
    </MemoryRouter>,
  );
  return { user };
}
