import { PanelLeftClose, PanelLeftOpen, Sparkles, X } from "lucide-react";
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

        return (
          <div key={group} className="space-y-1">
            {!isCollapsed ? (
              <div className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                {group}
              </div>
            ) : (
              <div className="mx-2 border-t border-border/60 pt-2" />
            )}
            {items.map((item) => {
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
                      "flex items-center rounded-md border text-sm font-medium transition-colors",
                      isCollapsed ? "justify-center px-2 py-2.5" : "gap-2.5 px-2.5 py-2",
                      isActive
                        ? "border-primary/40 bg-primary/15 text-primary-hover"
                        : "border-transparent text-muted hover:bg-surface hover:text-foreground",
                    )
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {!isCollapsed ? <span className="truncate">{item.label}</span> : null}
                </NavLink>
              );
            })}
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
          "hidden shrink-0 flex-col justify-between border-r border-border bg-sidebar/80 transition-[width] duration-150 md:flex md:min-h-[calc(100vh-4rem)]",
          collapsed ? "w-[72px]" : "w-64",
        )}
      >
        <div className="flex-1 overflow-y-auto p-3">{renderGroups(collapsed)}</div>

        <div className="space-y-2 border-t border-border p-3">
          {!collapsed ? (
            <div className="flex items-start gap-2 rounded-md border border-border/70 bg-surface/60 p-2.5 text-[11px] text-muted">
              <Sparkles
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-hover"
                aria-hidden="true"
              />
              <div>
                <div className="font-medium text-foreground">Intent Workspace</div>
                <div>Reserved for Phase 13</div>
              </div>
            </div>
          ) : null}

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
          <div className="fixed inset-0 bg-black/70" onClick={onCloseMobile} aria-hidden="true" />
          <nav className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-border bg-sidebar p-4 shadow-xl">
            <div className="mb-4 flex items-center justify-between border-b border-border pb-3">
              <span className="text-sm font-semibold text-foreground">IntentFlow Navigation</span>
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
