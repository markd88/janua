import { Card } from "../../components/card.js";
import { BusinessInfoForm } from "./business-info-form.js";
import { useBusinessInfo } from "./use-business-info.js";

export function BusinessInfoCard() {
  const businessInfo = useBusinessInfo();
  return (
    <Card title="Business basics">
      {/* Only with the stored info: saving a form that starts empty would overwrite it. */}
      {businessInfo ? <BusinessInfoForm businessInfo={businessInfo} /> : null}
    </Card>
  );
}
