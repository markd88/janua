import { FailedDeliveriesPanel } from "./failed-deliveries-panel.js";
import { ModelPanel } from "./model-panel.js";
import { QueuePanel } from "./queue-panel.js";
import { WebsitesPanel } from "./websites-panel.js";

/** Whether the model, the queue, the websites and the delivery of leads work. Each panel has a request of its own. */
export function SystemPage() {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-8">
      <ModelPanel />
      <QueuePanel />
      <WebsitesPanel />
      <FailedDeliveriesPanel />
    </div>
  );
}
