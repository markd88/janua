import { Card } from "../../components/card.js";
import { BusinessInfoForm } from "./business-info-form.js";
import { useBusinessInfo } from "./use-business-info.js";

/** `demoLeftOut`: answers do without the demo business info, because the merchant has added sources. */
export function BusinessInfoCard({ demoLeftOut }: { demoLeftOut: boolean }) {
  const { data: businessInfo, isPending } = useBusinessInfo();
  return (
    <Card title="Business basics">
      {isPending ? <p className="text-muted-foreground">Loading business info...</p> : null}
      {demoLeftOut ? (
        <p className="text-muted-foreground">
          The assistant is using your sources. Fill in your business details so it can also answer with your name, hours
          and contact details.
        </p>
      ) : null}
      {/* Only with the stored info: saving a form that starts empty would overwrite it. */}
      {businessInfo ? <BusinessInfoForm businessInfo={businessInfo} /> : null}
    </Card>
  );
}
