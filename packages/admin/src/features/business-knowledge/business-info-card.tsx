import { Card } from "../../components/card.js";
import { BusinessInfoForm } from "./business-info-form.js";
import { useBusinessInfo } from "./use-business-info.js";

export function BusinessInfoCard() {
  const { data: businessInfo, isPending } = useBusinessInfo();
  return (
    <Card title="Business basics">
      {isPending ? <p className="text-muted-foreground">Loading business info...</p> : null}
      {/* Only with the stored info: saving a form that starts empty would overwrite it. */}
      {businessInfo ? <BusinessInfoForm businessInfo={businessInfo} /> : null}
    </Card>
  );
}
