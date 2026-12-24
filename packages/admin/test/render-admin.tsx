import { render } from "@testing-library/react";
import { userEvent, type UserEvent } from "@testing-library/user-event";
import { useEffect } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { AdminApp } from "../src/app.js";

/**
 * Renders the whole Admin UI at a route, which is written without the `/admin` prefix. `address` returns the route that
 * the browser would show now, with its query.
 */
export function renderAdmin({ route = "/leads" }: { route?: string } = {}): {
  user: UserEvent;
  address: () => string;
} {
  // Without a delay, user-event sets no timers of its own, so it also works with fake ones.
  const user = userEvent.setup({ delay: null });
  let current = route;
  render(
    <MemoryRouter initialEntries={[route]}>
      <AdminApp />
      <AddressReader onChange={(address) => void (current = address)} />
    </MemoryRouter>,
  );
  return { user, address: () => current };
}

function AddressReader({ onChange }: { onChange: (address: string) => void }) {
  const { pathname, search } = useLocation();
  useEffect(() => onChange(pathname + search));
  return null;
}
