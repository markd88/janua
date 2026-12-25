import { useState } from "react";
import { NavLink } from "react-router-dom";
import { cn } from "../../lib/cn.js";
import { useLeadCounts } from "../../lib/use-lead-counts.js";
import { useVersion } from "../../lib/use-version.js";
import { NavIcon } from "./nav-icon.js";

const COLLAPSED_STORAGE_KEY = "janua:sidebarCollapsed";

const navGroups = [
  {
    title: "Manage",
    items: [
      { page: "leads", path: "/leads", label: "Lead Inbox" },
      { page: "knowledge", path: "/knowledge", label: "Business Knowledge" },
      { page: "assistant", path: "/assistant", label: "Assistant" },
    ],
  },
  {
    title: "Monitor",
    items: [
      { page: "activity", path: "/activity", label: "Activity" },
      { page: "system", path: "/system", label: "System" },
    ],
  },
  { title: "Install", items: [{ page: "site", path: "/site", label: "Website Widget" }] },
  { title: "Maintain", items: [{ page: "backup", path: "/backup", label: "Backup" }] },
] as const;

export function Sidebar() {
  const [isCollapsed, setIsCollapsed] = useState(() => localStorage.getItem(COLLAPSED_STORAGE_KEY) === "true");

  const { data: leadCounts } = useLeadCounts({ isPolling: true });
  const newLeads = leadCounts?.new ? (leadCounts.new > 99 ? "99+" : String(leadCounts.new)) : undefined;

  const version = useVersion();

  function toggle(): void {
    setIsCollapsed(!isCollapsed);
    localStorage.setItem(COLLAPSED_STORAGE_KEY, String(!isCollapsed));
  }

  return (
    <aside
      className={cn(
        "sticky top-0 flex h-screen shrink-0 flex-col overflow-x-hidden overflow-y-auto px-3 py-4 transition-[width] duration-200",
        isCollapsed ? "w-16" : "w-60",
      )}
    >
      <div className={cn("flex h-9 items-center gap-2.5 px-2", isCollapsed && "justify-center px-0")}>
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground">
          J
        </span>
        {isCollapsed ? null : <h1 className="text-lg leading-none font-semibold tracking-tight">Janua</h1>}
      </div>
      <nav aria-label="Admin sections" className="mt-3 grid gap-3">
        {navGroups.map(({ title, items }) => (
          <div key={title}>
            {isCollapsed ? null : (
              <p className="px-2 pt-2 pb-1.5 text-[0.71875rem] leading-none tracking-wider text-hint uppercase">
                {title}
              </p>
            )}
            <ul className="grid gap-0.5">
              {items.map(({ page, path, label }) => {
                const count = page === "leads" ? newLeads : undefined;
                return (
                  <li key={page}>
                    <NavLink
                      to={path}
                      title={label}
                      aria-label={count && `${label}, ${count} new`}
                      className={cn(
                        "group flex h-9 items-center gap-2.5 rounded-lg px-2 text-sm hover:bg-accent aria-[current=page]:bg-accent aria-[current=page]:font-medium",
                        isCollapsed && "justify-center px-0",
                      )}
                    >
                      <span className="relative shrink-0 text-muted-foreground group-aria-[current=page]:text-info">
                        <NavIcon page={page} />
                        {isCollapsed && count ? (
                          <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-info" />
                        ) : null}
                      </span>
                      {isCollapsed ? null : <span className="whitespace-nowrap">{label}</span>}
                      {!isCollapsed && count ? (
                        <span className="ml-auto rounded-md bg-tag-blue-fill px-1.5 text-[0.8125rem] font-medium text-tag-blue-text tabular-nums">
                          {count}
                        </span>
                      ) : null}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="mt-auto flex flex-col">
        {version && !isCollapsed ? (
          <p className="px-2 pt-3 pb-1 text-xs whitespace-nowrap text-hint">Version {version}</p>
        ) : null}
        <button
          type="button"
          aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!isCollapsed}
          onClick={toggle}
          className={cn(
            "grid size-9 cursor-pointer place-items-center rounded-lg text-muted-foreground hover:bg-accent",
            isCollapsed && "self-center",
          )}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none">
            <path
              d={isCollapsed ? "M9.5 6.5 15 12 9.5 17.5" : "M14.5 6.5 9 12 14.5 17.5"}
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.8"
            />
          </svg>
        </button>
      </div>
    </aside>
  );
}
