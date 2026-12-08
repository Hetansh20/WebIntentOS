import { ChevronDown, LogOut, Monitor, Moon, Shield, Sun, UserCog } from "lucide-react";
import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import type { RoleCode } from "../../features/auth/auth.schemas";
import { useAuth } from "../../features/auth/useAuth";
import { useTheme } from "../theme/theme-context";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";

function getRoleBadgeVariant(role: RoleCode): "accent" | "warning" | "default" {
  if (role === "ADMIN") return "accent";
  if (role === "MANAGER") return "warning";
  return "default";
}

export function UserMenu() {
  const { user, logout } = useAuth();
  const { mode, cycleTheme } = useTheme();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  if (!user) {
    return null;
  }

  const handleLogout = async () => {
    setIsSigningOut(true);
    try {
      await logout();
      navigate("/login", { replace: true });
    } finally {
      setIsSigningOut(false);
    }
  };

  return (
    <div ref={containerRef} className="relative flex items-center gap-1.5 sm:gap-2">
      <div className="relative min-w-0">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          onClick={() => setMenuOpen((prev) => !prev)}
          className="gap-1.5 px-2 sm:gap-2 sm:px-3"
        >
          <span className="hidden max-w-[140px] truncate text-left font-medium sm:inline">
            {user.name}
          </span>
          <Badge variant={getRoleBadgeVariant(user.role)}>{user.role}</Badge>
          <ChevronDown className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
        </Button>

        {menuOpen ? (
          <div
            role="menu"
            className="absolute right-0 z-40 mt-2 w-72 rounded-lg border border-border bg-surface p-3 shadow-lg"
          >
            <div className="border-b border-border pb-2.5">
              <div className="text-sm font-semibold text-foreground">{user.name}</div>
              <div className="truncate text-xs text-muted">{user.email}</div>
            </div>
            <details className="py-2.5 text-xs">
              <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-muted select-none hover:text-foreground">
                <Shield className="h-3.5 w-3.5 text-primary-hover" aria-hidden="true" />
                Permissions ({user.permissions.length})
              </summary>
              <div className="mt-2 flex max-h-36 flex-wrap gap-1 overflow-y-auto">
                {user.permissions.map((perm) => (
                  <span
                    key={perm}
                    className="rounded border border-border bg-sidebar px-1.5 py-0.5 font-mono text-[10px] text-foreground"
                  >
                    {perm}
                  </span>
                ))}
              </div>
            </details>
            <div className="space-y-2 border-t border-border pt-2.5">
              <button
                type="button"
                onClick={cycleTheme}
                className="flex w-full items-center justify-between rounded-md border border-border bg-sidebar px-3 py-1.5 text-xs font-medium text-foreground hover:border-primary-hover cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  {mode === "dark" ? (
                    <Moon className="h-3.5 w-3.5 text-primary-hover" aria-hidden="true" />
                  ) : mode === "system" ? (
                    <Monitor className="h-3.5 w-3.5 text-primary-hover" aria-hidden="true" />
                  ) : (
                    <Sun className="h-3.5 w-3.5 text-primary-hover" aria-hidden="true" />
                  )}
                  Theme
                </span>
                <span className="capitalize text-muted">{mode}</span>
              </button>
              <Link
                to="/app/account"
                onClick={() => setMenuOpen(false)}
                className="flex w-full items-center gap-2 rounded-md border border-border bg-sidebar px-3 py-1.5 text-xs font-medium text-foreground hover:border-primary-hover"
              >
                <UserCog className="h-3.5 w-3.5 text-primary-hover" aria-hidden="true" />
                Account & Session Details
              </Link>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSigningOut}
                onClick={() => void handleLogout()}
                className="w-full justify-center"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                {isSigningOut ? "Signing out..." : "Sign out"}
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={isSigningOut}
        onClick={() => void handleLogout()}
        aria-label="Sign out"
      >
        <LogOut className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline">{isSigningOut ? "Signing out..." : "Sign out"}</span>
      </Button>
    </div>
  );
}
