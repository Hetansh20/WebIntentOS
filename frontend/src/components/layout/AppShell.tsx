import { Activity, LayoutDashboard, Lock } from "lucide-react";
import * as React from "react";
import { NavLink, Outlet } from "react-router-dom";
import { cn } from "../../lib/utils";
import { Header } from "./Header";

const PRIMARY_NAV_ITEMS = [
  {
    to: "/app",
    label: "Workspace Overview",
    icon: LayoutDashboard,
    end: true,
  },
  {
    to: "/app/system",
    label: "System Diagnostics",
    icon: Activity,
    end: false,
  },
];

const UPCOMING_MODULES = [
  "Catalog & Pricing (Phase 04)",
  "Orders & Payments (Phase 04)",
  "Intent Command Bar (Phase 05)",
  "Workflow Runs & Audit (Phase 08)",
];

export function AppShell({ children }: { children?: React.ReactNode }) {
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground"
      >
        Skip to main content
      </a>

      <Header
        mobileMenuOpen={mobileMenuOpen}
        onToggleMobileMenu={() => setMobileMenuOpen((prev) => !prev)}
      />

      <div className="mx-auto flex max-w-7xl flex-col md:flex-row">
        <aside
          id="app-sidebar-nav"
          aria-label="Workspace navigation"
          className={cn(
            "w-full shrink-0 border-b border-border bg-sidebar/60 md:block md:min-h-[calc(100vh-4rem)] md:w-64 md:border-b-0 md:border-r",
            mobileMenuOpen ? "block" : "hidden",
          )}
        >
          <div className="flex h-full flex-col justify-between p-4">
            <nav className="space-y-1.5">
              <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                Active Modules
              </div>
              {PRIMARY_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      cn(
                        "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                        isActive
                          ? "bg-primary/15 text-primary-hover border border-primary/40"
                          : "text-muted hover:bg-surface hover:text-foreground border border-transparent",
                      )
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}

              <div className="px-2 pt-5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                Upcoming Phases
              </div>
              <ul className="space-y-1">
                {UPCOMING_MODULES.map((label) => (
                  <li
                    key={label}
                    className="flex items-center gap-2 rounded-md px-3 py-1.5 text-xs text-muted/70"
                  >
                    <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </li>
                ))}
              </ul>
            </nav>

            <div className="mt-6 rounded-md border border-border bg-surface/60 p-3 text-xs text-muted">
              Session cookies, signed CSRF verification, and PostgreSQL-backed RBAC are active.
            </div>
          </div>
        </aside>

        <main id="main-content" className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children ?? <Outlet />}
        </main>
      </div>
    </div>
  );
}
