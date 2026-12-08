import { Menu, Plus, Search, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../../features/auth/useAuth";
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
  const canCreateWorkflow = hasPermission("workflows:create");

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--surface)]">
      <div className="flex h-12 items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="md:hidden -ml-1.5"
            aria-label="Open navigation menu"
            aria-expanded={mobileMenuOpen}
            onClick={onOpenMobileMenu}
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
          </Button>

          <Link to="/app/overview" className="flex shrink-0 items-center gap-2 md:hidden">
            <div className="flex h-6 w-6 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--primary)]">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <span className="text-[13px] font-semibold tracking-tight text-[var(--text-primary)]">
              IntentFlow
            </span>
          </Link>

          <Breadcrumbs />
        </div>

        <div className="flex items-center gap-2">
          {canCreateWorkflow && onOpenGlobalComposer ? (
            <Button
              type="button"
              variant="default"
              size="sm"
              onClick={onOpenGlobalComposer}
              data-testid="global-intent-trigger"
              title="New objective (Ctrl+J)"
              aria-label="Run a business objective"
              className="h-8 gap-1.5 px-2.5 text-xs sm:px-3"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">New objective</span>
            </Button>
          ) : null}

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onOpenSearchPalette}
            aria-label="Quick module search"
            className="h-8 gap-1.5 border border-[var(--border)] bg-[var(--surface-subtle)]/60 px-2.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Search</span>
            <kbd className="hidden rounded border border-[var(--border)] bg-[var(--surface)] px-1 py-0.5 font-mono text-[10px] text-[var(--text-muted)] md:inline">
              Ctrl+K
            </kbd>
          </Button>

          <UserMenu />
        </div>
      </div>
    </header>
  );
}
