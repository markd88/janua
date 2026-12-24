import { readWidgetSettings, type WidgetConfig } from "./widget-settings.js";

export type PreviewMessage = { settings: WidgetConfig; view: "chat" | "lead-form" };

/**
 * Reads a `message` event in a preview. Undefined unless it is a preview message from the window that holds the
 * preview, on the preview's own origin: no other website may decide what the widget shows.
 */
export function readPreviewMessage(
  event: { origin: string; source: unknown; data: unknown },
  page: { origin: string; parent: unknown },
): PreviewMessage | undefined {
  if (event.origin !== page.origin || event.source !== page.parent) return undefined;
  const { type, settings, view } = (event.data ?? {}) as { type?: unknown; settings?: unknown; view?: unknown };
  if (type !== "janua-preview") return undefined;
  return { settings: readWidgetSettings(settings), view: view === "lead-form" ? "lead-form" : "chat" };
}
