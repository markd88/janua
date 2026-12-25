import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createFakeServer } from "./fake-server.js";
import { renderAdmin } from "./render-admin.js";

describe("the Backup page", () => {
  it("offers the backup as a download, which the browser asks for itself", async () => {
    createFakeServer();
    renderAdmin({ route: "/backup" });

    const link = await screen.findByRole("link", { name: "Download backup" });

    expect(link).toHaveAttribute("href", "/api/admin/backup");
    expect(link).toHaveAttribute("download");
  });

  it("says how long a paused download keeps another backup from being made", async () => {
    createFakeServer();
    renderAdmin({ route: "/backup" });

    expect(await screen.findByText(/only one backup can be made at a time/i)).toHaveTextContent(
      "A download that you pause counts too, until you cancel it or it ends by itself after about 5 minutes.",
    );
  });

  it("says that the file holds secrets, and what it does not hold", async () => {
    createFakeServer();
    renderAdmin({ route: "/backup" });

    const secrets = await screen.findByRole("region", { name: "Keep the file as safe as a password" });
    expect(secrets).toHaveTextContent("names, contact details and messages");
    expect(secrets).toHaveTextContent("the address that new leads are sent to");
    expect(secrets).toHaveTextContent("sign-in data");
    const missing = screen.getByRole("region", { name: "What is not in the file" });
    expect(missing).toHaveTextContent(".env");
    expect(missing).toHaveTextContent("config");
  });

  it("says how to restore a backup, and links to the guide", async () => {
    createFakeServer();
    renderAdmin({ route: "/backup" });

    const restore = await screen.findByRole("region", { name: "Restore a backup" });

    expect(within(restore).getAllByRole("listitem")).toHaveLength(4);
    expect(within(restore).getByRole("link", { name: "backup and restore guide" })).toHaveAttribute(
      "href",
      "https://github.com/markd88/janua/blob/main/docs/backup-and-restore.md",
    );
  });
});
