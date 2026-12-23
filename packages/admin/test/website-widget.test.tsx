import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createFakeServer } from "./fake-server.js";
import { renderAdmin } from "./render-admin.js";

const embedCode = `<script\n  src="https://chat.example/widget.js"\n  data-token="token-42"\n  defer\n></script>`;

describe("the install code", () => {
  it("shows the steps and the code from the server", async () => {
    createFakeServer({ embedCode });
    renderAdmin({ route: "/site" });

    expect(await screen.findByRole("heading", { name: "Install widget" })).toBeVisible();
    // The navigation is a list too; the steps are the one in the page itself.
    const steps = within(screen.getByRole("main")).getByRole("list");
    expect(
      within(steps)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Copy the install code.",
      "Paste it onto your website before the closing body tag.",
      "Publish your website changes.",
      "Open your website and test the chat widget.",
    ]);
    // textContent rather than toHaveTextContent, which ignores line breaks.
    await waitFor(() => expect(screen.getByRole("main").textContent).toContain(embedCode));
  });

  it("copies the code to the clipboard", async () => {
    createFakeServer({ embedCode });
    const { user } = renderAdmin({ route: "/site" });
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    const copy = await screen.findByRole("button", { name: "Copy install code" });
    await waitFor(() => expect(copy).toBeEnabled());

    await user.click(copy);

    expect(writeText).toHaveBeenCalledExactlyOnceWith(embedCode);
  });

  it.todo("asks the merchant to copy by hand when the browser offers no clipboard");
  it.todo("asks the merchant to copy by hand when the browser refuses to copy");
});

it("says that customizing the widget is coming soon", async () => {
  createFakeServer();
  renderAdmin({ route: "/site" });

  expect(await screen.findByText("Widget appearance customization is coming soon.")).toBeVisible();
});
