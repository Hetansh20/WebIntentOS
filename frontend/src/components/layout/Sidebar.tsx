import * as React from "react";
import {
  ChevronDown,
  ChevronRight,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  X,
} from "lucide-react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { useAuth } from "../../features/auth/useAuth";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { APP_NAV_ITEMS, type AppNavItem } from "./navigation.config";

export interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const BUSINESS_GROUPS: ReadonlyArray<AppNavItem["group"]> = [
  "Catalogue",
  "Operations",
  "Analytics",
];

function SidebarContent({
  isCollapsed,
  onSelect,
  onToggleCollapse,
}: {
  isCollapsed: boolean;
  onSelect?: () => void;
  onToggleCollapse?: () => void;
}) {
  const { hasAllPermissions } = useAuth();
  const { pathname } = useLocation();
  const visibleItems = APP_NAV_ITEMS.filter((item) => hasAllPermissions(item.requiredPermissions));

  const primaryItems = visibleItems.filter((item) => item.group === "Workspace");
  const systemItems = visibleItems.filter((item) => item.group === "System");

  const [expandedGroups, setExpandedGroups] = React.useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const group of [...BUSINESS_GROUPS, "Settings"] as const) {
      const groupItems =
        group === "Settings" ? systemItems : visibleItems.filter((item) => item.group === group);
      initial[group] = groupItems.some((item) => pathname.startsWith(item.to));
    }
    return initial;
  });

  const toggleGroup = (group: string) => {
    setExpandedGroups((prev) => ({ ...prev, [group]: !prev[group] }));
  };

  const renderNavLink = (item: AppNavItem) => {
    const Icon = item.icon;
    return (
      <NavLink
        key={item.id}
        to={item.to}
        onClick={onSelect}
        title={isCollapsed ? item.label : undefined}
        aria-label={isCollapsed ? item.label : undefined}
        className={({ isActive }) =>
          cn(
            "flex h-8 items-center rounded-md text-[13px] font-medium transition-colors",
            isCollapsed ? "justify-center px-2" : "gap-2.5 px-2.5",
            isActive
              ? "bg-[var(--selected)] text-[var(--text-primary)]"
              : "text-[var(--text-secondary)] hover:bg-[var(--surface)]/60 hover:text-[var(--text-primary)]",
          )
        }
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        {!isCollapsed ? <span className="truncate">{item.label}</span> : null}
      </NavLink>
    );
  };

  return (
    <div className="flex h-full flex-col">
      <div
        className={cn(
          "hidden h-12 shrink-0 items-center border-b border-[var(--border)] px-3 md:flex",
          isCollapsed ? "justify-center" : "justify-between",
        )}
      >
        {!isCollapsed ? (
          <Link to="/app/overview" className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--primary)] text-[var(--primary-foreground)]">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <span className="text-[13px] font-semibold tracking-tight text-[var(--text-primary)]">
              IntentFlow
            </span>
          </Link>
        ) : null}
        {onToggleCollapse ? (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--surface)]/60 hover:text-[var(--text-primary)] cursor-pointer"
          >
            {isCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        ) : null}
      </div>

      <nav
        aria-label="Primary workspace navigation"
        className="flex-1 space-y-5 overflow-y-auto px-2.5 py-3"
      >
        <div className="space-y-0.5">{primaryItems.map(renderNavLink)}</div>

        <div className="space-y-1.5 border-t border-[var(--border)] pt-3">
          {!isCollapsed ? (
            <div className="px-2.5 text-[11px] font-medium tracking-wide text-[var(--text-muted)]">
              Business
            </div>
          ) : null}
          {BUSINESS_GROUPS.map((group) => {
            const items = visibleItems.filter((item) => item.group === group);
            if (items.length === 0) return null;
            const isExpanded = Boolean(expandedGroups[group]);

            return (
              <div key={group} className="space-y-0.5">
                {!isCollapsed ? (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group)}
                    aria-expanded={isExpanded}
                    className="flex min-h-7 w-full items-center justify-between rounded-md px-2.5 py-1 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface)]/50 hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <span>{group}</span>
                    {isExpanded ? (
                      <ChevronDown
                        className="h-3.5 w-3.5 text-[var(--text-muted)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <ChevronRight
                        className="h-3.5 w-3.5 text-[var(--text-muted)]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                ) : null}
                {isCollapsed || isExpanded ? items.map(renderNavLink) : null}
              </div>
            );
          })}
        </div>
      </nav>

      {systemItems.length > 0 ? (
        <div className="border-t border-[var(--border)] px-2.5 py-2.5">
          {!isCollapsed ? (
            <div className="space-y-0.5">
              <button
                type="button"
                onClick={() => toggleGroup("Settings")}
                aria-expanded={Boolean(expandedGroups.Settings)}
                className="flex min-h-7 w-full items-center justify-between rounded-md px-2.5 py-1 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface)]/50 hover:text-[var(--text-primary)] cursor-pointer"
              >
                <span>Settings</span>
                {expandedGroups.Settings ? (
                  <ChevronDown
                    className="h-3.5 w-3.5 text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                ) : (
                  <ChevronRight
                    className="h-3.5 w-3.5 text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                )}
              </button>
              {expandedGroups.Settings ? systemItems.map(renderNavLink) : null}
            </div>
          ) : (
            <div className="space-y-0.5">{systemItems.map(renderNavLink)}</div>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function Sidebar({ collapsed, onToggleCollapse, mobileOpen, onCloseMobile }: SidebarProps) {
  return (
    <>
      <aside
        className={cn(
          "hidden shrink-0 border-r border-[var(--border)] bg-[var(--sidebar)] transition-[width] duration-150 md:block",
          collapsed ? "w-16" : "w-[232px]",
        )}
      >
        <div className="sticky top-0 h-screen">
          <SidebarContent isCollapsed={collapsed} onToggleCollapse={onToggleCollapse} />
        </div>
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="fixed inset-0 bg-black/50" aria-hidden="true" onClick={onCloseMobile} />
          <aside
            aria-label="Mobile navigation drawer"
            className="relative z-10 flex h-full w-64 flex-col border-r border-[var(--border)] bg-[var(--sidebar)] shadow-xl"
          >
            <div className="flex h-12 items-center justify-between border-b border-[var(--border)] px-3">
              <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                Navigation
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={onCloseMobile}
                aria-label="Close navigation menu"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
            <SidebarContent isCollapsed={false} onSelect={onCloseMobile} />
          </aside>
        </div>
      ) : null}
    </>
  );
}
