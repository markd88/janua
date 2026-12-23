import { useState } from "react";
import { NavLink } from "react-router-dom";
import { cn } from "../../lib/cn.js";
import { NavIcon } from "./nav-icon.js";

const COLLAPSED_STORAGE_KEY = "janua:sidebarCollapsed";

const navItems = [
  { page: "leads", path: "/leads", label: "Lead Inbox" },
  { page: "knowledge", path: "/knowledge", label: "Business Knowledge" },
  { page: "site", path: "/site", label: "Website Widget" },
] as const;

export function Sidebar() {
  const [isCollapsed, setIsCollapsed] = useState(() => localStorage.getItem(COLLAPSED_STORAGE_KEY) === "true");

  function toggle(): void {
    setIsCollapsed(!isCollapsed);
    localStorage.setItem(COLLAPSED_STORAGE_KEY, String(!isCollapsed));
  }

  return (
    <aside
      className={cn(
        "sticky top-0 flex h-screen shrink-0 flex-col overflow-x-hidden overflow-y-auto border-r border-border bg-white/75 px-5 py-7 transition-[width] duration-200",
        isCollapsed ? "w-22" : "w-73",
      )}
    >
      <div className={cn("flex items-center gap-3", isCollapsed && "justify-center")}>
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl border border-primary/20 bg-white text-[22px] font-extrabold text-primary shadow-card">
          J
        </span>
        {isCollapsed ? null : <h1 className="text-2xl leading-none font-bold tracking-tight">Janua</h1>}
      </div>
      <nav aria-label="Admin sections" className="mt-6 border-t border-border pt-6">
        <ul className="grid gap-1.5">
          {navItems.map(({ page, path, label }) => (
            <li key={page}>
              <NavLink
                to={path}
                title={label}
                className={cn(
                  "group flex min-h-13 items-center gap-2 rounded-2xl px-3 text-sm font-bold hover:bg-black/5 aria-[current=page]:bg-accent",
                  isCollapsed && "justify-center px-1",
                )}
              >
                <span className="grid size-8.5 shrink-0 place-items-center rounded-[10px] bg-black/5 text-muted-foreground group-aria-[current=page]:bg-primary group-aria-[current=page]:text-primary-foreground">
                  <NavIcon page={page} />
                </span>
                {isCollapsed ? null : <span className="whitespace-nowrap">{label}</span>}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="mt-auto border-t border-border pt-3">
        {/* Temporary, only undoes legacy.css: border-0 bg-transparent p-1 shadow-none hover:transform-none hover:shadow-none */}
        <button
          type="button"
          aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!isCollapsed}
          onClick={toggle}
          className="grid min-h-12 w-full cursor-pointer place-items-center rounded-2xl border-0 bg-transparent p-1 text-muted-foreground shadow-none hover:transform-none hover:bg-black/5 hover:shadow-none"
        >
          <span className="grid size-8.5 place-items-center rounded-[10px] bg-black/5">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none">
              <path
                d={isCollapsed ? "M9.5 6.5 15 12 9.5 17.5" : "M14.5 6.5 9 12 14.5 17.5"}
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
              />
            </svg>
          </span>
        </button>
      </div>
    </aside>
  );
}
