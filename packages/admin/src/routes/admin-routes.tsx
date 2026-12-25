import { Navigate, Route, Routes } from "react-router-dom";
import { ActivityPage } from "../features/activity/index.js";
import { AssistantPage } from "../features/assistant/index.js";
import { BackupPage } from "../features/backup/index.js";
import { BusinessKnowledgePage } from "../features/business-knowledge/index.js";
import { FirstStepsPanel } from "../features/first-steps/index.js";
import { LeadInboxPage } from "../features/lead-inbox/index.js";
import { SystemPage } from "../features/system/index.js";
import { WebsiteWidgetPage } from "../features/website-widget/index.js";
import { AdminLayout } from "./admin-layout.js";
import { RequireSession } from "./require-session.js";

/** Every page of the Admin UI. Unknown addresses go to the leads. */
export function AdminRoutes() {
  return (
    <Routes>
      <Route element={<RequireSession />}>
        <Route element={<AdminLayout />}>
          <Route
            path="leads"
            element={
              <>
                <FirstStepsPanel />
                <LeadInboxPage />
              </>
            }
          />
          <Route path="knowledge" element={<BusinessKnowledgePage />} />
          <Route path="assistant" element={<AssistantPage />} />
          <Route path="activity" element={<ActivityPage />} />
          <Route path="system" element={<SystemPage />} />
          <Route path="site" element={<WebsiteWidgetPage />} />
          <Route path="backup" element={<BackupPage />} />
          <Route path="*" element={<Navigate to="/leads" replace />} />
        </Route>
      </Route>
    </Routes>
  );
}
