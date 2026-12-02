import { Menu, Search, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Breadcrumbs } from "./Breadcrumbs";
import { UserMenu } from "./UserMenu";

export interface HeaderProps {
  mobileMenuOpen: boolean;
  onOpenMobileMenu: () => void;
  onOpenSearchPalette: () => void;
}

export function Header({ mobileMenuOpen, onOpenMobileMenu, onOpenSearchPalette }: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-border bg-sidebar/95 backdrop-blur">
      <div className="flex h-16 items-center justify-between gap-2 px-4 sm:px-6">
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

          <Link to="/app/overview" className="flex items-center gap-2.5 shrink-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-md border border-primary/40 bg-primary/15 text-primary-hover">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-base font-semibold tracking-tight text-foreground">
                IntentFlow
              </span>
              <Badge variant="default" className="hidden xl:inline-flex">
                IST
              </Badge>
            </div>
          </Link>

          <div className="hidden h-5 w-px bg-border lg:block" aria-hidden="true" />
          <Breadcrumbs />
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onOpenSearchPalette}
            aria-label="Quick module search"
            className="gap-2 text-muted hover:text-foreground"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline text-xs">Modules</span>
            <kbd className="hidden rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted md:inline">
              Ctrl+K
            </kbd>
          </Button>

          <UserMenu />
        </div>
      </div>
    </header>
  );
}
