import { Navigate, Route, Routes } from "react-router-dom";
import { LeadInboxPage } from "../features/lead-inbox/index.js";
import { LegacyKnowledgePage, LegacySitePage } from "../legacy-pages.js";
import { AdminLayout } from "./admin-layout.js";
import { RequireSession } from "./require-session.js";

/** Every page of the Admin UI. Unknown addresses go to the leads. */
export function AdminRoutes() {
  return (
    <Routes>
      <Route element={<RequireSession />}>
        <Route element={<AdminLayout />}>
          <Route path="leads" element={<LeadInboxPage />} />
          <Route path="knowledge" element={<LegacyKnowledgePage />} />
          <Route path="site" element={<LegacySitePage />} />
          <Route path="*" element={<Navigate to="/leads" replace />} />
        </Route>
      </Route>
    </Routes>
  );
}
