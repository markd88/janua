import { useEffect, useRef, useState } from "react";
import { Card } from "../../components/card.js";
import { Button } from "../../components/ui/button.js";
import type { WidgetSettings } from "../../lib/api.js";

const views = [
  { value: "chat", label: "Chat" },
  { value: "lead-form", label: "Lead form" },
] as const;

/** The real widget, in a page of its own, with the given settings and title. Without any, it shows its defaults. */
export function WidgetPreviewCard({
  settings,
  siteName,
}: {
  settings: WidgetSettings | undefined;
  siteName: string | undefined;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [view, setView] = useState<(typeof views)[number]["value"]>("chat");
  // How often the widget in the frame has started. It can take settings from then on, and has none after a reload.
  const [startCount, setStartCount] = useState(0);

  useEffect(() => {
    function handleMessage({ source, origin, data }: MessageEvent<unknown>): void {
      if (source !== frame.current?.contentWindow || origin !== window.location.origin) return;
      const isReady =
        typeof data === "object" && data !== null && "type" in data && data.type === "janua-preview-ready";
      if (isReady) setStartCount((count) => count + 1);
    }
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  useEffect(() => {
    if (startCount === 0) return;
    const message = { type: "janua-preview", settings: settings && { ...settings, siteName }, view };
    frame.current?.contentWindow?.postMessage(message, window.location.origin);
  }, [settings, siteName, view, startCount]);

  return (
    <Card
      title="Preview"
      action={
        <div role="group" aria-label="What the preview shows" className="flex gap-1">
          {views.map(({ value, label }) => (
            <Button
              key={value}
              variant="ghost"
              size="sm"
              aria-pressed={view === value}
              className="aria-pressed:bg-accent aria-pressed:text-foreground"
              onClick={() => setView(value)}
            >
              {label}
            </Button>
          ))}
        </div>
      }
    >
      {/* Wider than 420 px, up to which the widget takes the whole width, as on a phone, whatever its position is.
          Lower in a low window, so that the whole card fits: 8.125rem is what the card and the page have around it. */}
      <iframe
        ref={frame}
        title="Widget preview"
        src="/widget-preview"
        className="h-[clamp(20rem,calc(100svh-8.125rem),41.25rem)] w-115 max-w-full rounded-xl border border-border"
      />
      <p className="text-[0.8125rem] text-hint">Shows unsaved changes.</p>
    </Card>
  );
}
