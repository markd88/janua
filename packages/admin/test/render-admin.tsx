import { render } from "@testing-library/react";
import { userEvent, type UserEvent } from "@testing-library/user-event";
import { useEffect } from "react";
import { MemoryRouter, useLocation, useNavigate, parsePath } from "react-router-dom";
import { AdminApp } from "../src/app.js";

/**
 * Renders the whole Admin UI at a route, which is written without the `/admin` prefix. `address` returns the route that
 * the browser would show now, with its query. `state` is what a link to the route would pass on, and `back` is the
 * browser's Back button.
 */
export function renderAdmin({ route = "/leads", state }: { route?: string; state?: unknown } = {}): {
  user: UserEvent;
  address: () => string;
  back: () => void;
} {
  // Without a delay, user-event sets no timers of its own, so it also works with fake ones.
  const user = userEvent.setup({ delay: null });
  let current = route;
  let goBack = (): void => undefined;
  render(
    <MemoryRouter initialEntries={[{ ...parsePath(route), state }]}>
      <AdminApp />
      <AddressReader
        onChange={(address, back) => {
          current = address;
          goBack = back;
        }}
      />
    </MemoryRouter>,
  );
  return { user, address: () => current, back: () => goBack() };
}

function AddressReader({ onChange }: { onChange: (address: string, back: () => void) => void }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  useEffect(() => onChange(pathname + search, () => void navigate(-1)));
  return null;
}
