import { Card } from "../../components/card.js";
import { InstallCard } from "./install-card.js";

export function WebsiteWidgetPage() {
  return (
    <div className="grid min-w-0 gap-8 [&>section+section]:border-t [&>section+section]:border-border [&>section+section]:pt-6">
      <InstallCard />
      <Card title="Customize widget">
        <p className="text-muted-foreground">Widget appearance customization is coming soon.</p>
      </Card>
    </div>
  );
}
