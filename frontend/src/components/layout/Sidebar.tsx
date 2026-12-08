import { ChevronDown, ChevronRight, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import * as React from "react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../../features/auth/useAuth";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { APP_NAV_ITEMS, NAV_GROUPS, type AppNavItem } from "./navigation.config";

export interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({ collapsed, onToggleCollapse, mobileOpen, onCloseMobile }: SidebarProps) {
  const { isAuthenticated, hasAllPermissions } = useAuth();
  const [collapsedGroups, setCollapsedGroups] = React.useState<Record<string, boolean>>({});

  const toggleGroup = (group: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [group]: !prev[group] }));
  };

  const visibleItems = React.useMemo(() => {
    if (!isAuthenticated) return [];
    return APP_NAV_ITEMS.filter((item) =>
      item.requiredPermissions.length === 0 ? true : hasAllPermissions(item.requiredPermissions),
    );
  }, [isAuthenticated, hasAllPermissions]);

  React.useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseMobile();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileOpen, onCloseMobile]);

  const renderGroups = (isCollapsed: boolean, onSelect?: () => void) => (
    <div className="space-y-4">
      {NAV_GROUPS.map((group) => {
        const items: AppNavItem[] = visibleItems.filter((item) => item.group === group);
        if (items.length === 0) return null;

        const isGroupCollapsed = Boolean(collapsedGroups[group]);

        return (
          <div key={group} className="space-y-0.5">
            {!isCollapsed ? (
              <button
                type="button"
                onClick={() => toggleGroup(group)}
                aria-expanded={!isGroupCollapsed}
                className="flex min-h-6 w-full items-center justify-between px-2.5 py-1 text-[11px] font-medium tracking-wide text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <span>{group}</span>
                {isGroupCollapsed ? (
                  <ChevronRight className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                )}
              </button>
            ) : (
              <div className="mx-2 border-t border-[var(--border)] pt-2" />
            )}
            {isCollapsed || !isGroupCollapsed
              ? items.map((item) => {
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
                          "flex h-9 items-center rounded-md text-[13px] font-medium transition-colors",
                          isCollapsed ? "justify-center px-2" : "gap-2.5 px-2.5",
                          isActive
                            ? "bg-[var(--selected)] text-[var(--text-primary)]"
                            : "text-[var(--text-secondary)] hover:bg-[var(--surface)]/70 hover:text-[var(--text-primary)]",
                        )
                      }
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {!isCollapsed ? <span className="truncate">{item.label}</span> : null}
                    </NavLink>
                  );
                })
              : null}
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      {/* Desktop persistent collapsible sidebar */}
      <aside
        aria-label="Workspace navigation"
        className={cn(
          "hidden shrink-0 flex-col justify-between border-r border-[var(--border)] bg-[var(--sidebar)] transition-[width] duration-150 md:flex md:min-h-[calc(100vh-3.5rem)]",
          collapsed ? "w-16" : "w-60",
        )}
      >
        <div className="flex-1 overflow-y-auto p-3">{renderGroups(collapsed)}</div>

        <div className="border-t border-[var(--border)] p-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onToggleCollapse}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className={cn("w-full", collapsed ? "justify-center px-0" : "justify-between")}
          >
            {!collapsed ? <span className="text-xs">Collapse sidebar</span> : null}
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        </div>
      </aside>

      {/* Mobile navigation drawer */}
      {mobileOpen ? (
        <div
          className="fixed inset-0 z-50 flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation menu"
        >
          <div className="fixed inset-0 bg-black/45" onClick={onCloseMobile} aria-hidden="true" />
          <nav className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-[var(--border)] bg-[var(--sidebar)] p-4 shadow-lg">
            <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3">
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                IntentFlow Navigation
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
            <div className="flex-1 overflow-y-auto">{renderGroups(false, onCloseMobile)}</div>
          </nav>
        </div>
      ) : null}
    </>
  );
}
