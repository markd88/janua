import { CustomizeWidget } from "./customize-widget.js";
import { InstallCard } from "./install-card.js";

export function WebsiteWidgetPage() {
  return (
    <div className="grid min-w-0 gap-8">
      <CustomizeWidget />
      <div className="min-w-0 border-t border-border pt-6">
        <InstallCard />
      </div>
    </div>
  );
}
