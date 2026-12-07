import { Menu, Monitor, Moon, Search, Send, ShieldCheck, Sun } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../../features/auth/useAuth";
import { useTheme } from "../theme/theme-context";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Breadcrumbs } from "./Breadcrumbs";
import { UserMenu } from "./UserMenu";

export interface HeaderProps {
  mobileMenuOpen: boolean;
  onOpenMobileMenu: () => void;
  onOpenSearchPalette: () => void;
  onOpenGlobalComposer?: () => void;
}

export function Header({
  mobileMenuOpen,
  onOpenMobileMenu,
  onOpenSearchPalette,
  onOpenGlobalComposer,
}: HeaderProps) {
  const { hasPermission } = useAuth();
  const { mode, cycleTheme } = useTheme();
  const canCreateWorkflow = hasPermission("workflows:create");

  const ThemeIcon = mode === "dark" ? Moon : mode === "system" ? Monitor : Sun;
  const themeLabel =
    mode === "dark" ? "Dark theme" : mode === "system" ? "System theme" : "Light theme";

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--surface)]">
      <div className="flex h-14 items-center justify-between gap-2 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="md:hidden"
            aria-label="Open navigation menu"
            aria-expanded={mobileMenuOpen}
            onClick={onOpenMobileMenu}
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </Button>

          <Link to="/app/overview" className="flex shrink-0 items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--primary)]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">
                IntentFlow
              </span>
              <Badge variant="default" className="hidden xl:inline-flex">
                IST
              </Badge>
            </div>
          </Link>

          <div className="hidden h-4 w-px bg-[var(--border)] lg:block" aria-hidden="true" />
          <Breadcrumbs />
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          {canCreateWorkflow && onOpenGlobalComposer ? (
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={onOpenGlobalComposer}
              data-testid="global-intent-trigger"
              title="Run a business objective (Ctrl+J)"
              aria-label="Run a business objective"
              className="gap-1.5 px-2.5 sm:px-3"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden text-xs sm:inline">Run objective</span>
            </Button>
          ) : null}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenSearchPalette}
            aria-label="Quick module search"
            className="gap-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden text-xs sm:inline">Modules</span>
            <kbd className="hidden rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)] md:inline">
              Ctrl+K
            </kbd>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={cycleTheme}
            aria-label={`Theme: ${themeLabel}. Click to switch`}
            title={`${themeLabel} (click to switch)`}
            data-testid="theme-toggle"
            className="gap-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ThemeIcon className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden text-xs lg:inline">
              {mode === "system" ? "Auto" : mode === "dark" ? "Dark" : "Light"}
            </span>
          </Button>

          <UserMenu />
        </div>
      </div>
    </header>
  );
}
