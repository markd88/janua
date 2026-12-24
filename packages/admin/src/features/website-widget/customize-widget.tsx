import { useState } from "react";
import { Card } from "../../components/card.js";
import { ErrorMessage } from "../../components/error-message.js";
import type { WidgetSettings } from "../../lib/api.js";
import { useWidgetSettings } from "./use-widget-settings.js";
import { WidgetPreviewCard } from "./widget-preview-card.js";
import { WidgetSettingsForm } from "./widget-settings-form.js";

/** The form for the widget's settings, next to a preview of what it holds, or below it on a narrow screen. */
export function CustomizeWidget() {
  const { settings: savedSettings, siteName, isPending, error } = useWidgetSettings();
  const [formSettings, setFormSettings] = useState<WidgetSettings>();

  return (
    <div className="grid grid-cols-1 gap-8 min-[1100px]:grid-cols-[minmax(0,1fr)_28.75rem]">
      <Card title="Customize">
        {isPending ? <p className="text-muted-foreground">Loading widget settings...</p> : null}
        {/* Here and not in the error bar, where the next request that succeeds would clear it. */}
        {error ? <ErrorMessage message={error.message} /> : null}
        {savedSettings ? <WidgetSettingsForm savedSettings={savedSettings} onChange={setFormSettings} /> : null}
      </Card>
      <div className="order-first min-w-0 self-start min-[1100px]:sticky min-[1100px]:top-2 min-[1100px]:order-none">
        <WidgetPreviewCard settings={formSettings} siteName={siteName} />
      </div>
    </div>
  );
}
