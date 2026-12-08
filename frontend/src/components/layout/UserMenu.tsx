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

  const themeLabel =
    mode === "dark" ? "Dark theme" : mode === "system" ? "System theme" : "Light theme";

  return (
    <div ref={containerRef} className="relative flex items-center">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        data-testid="user-menu-trigger"
        onClick={() => setMenuOpen((prev) => !prev)}
        className="h-8 gap-1.5 px-2 text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] sm:px-2.5"
      >
        <span className="hidden max-w-[132px] truncate text-left text-xs font-medium text-[var(--text-primary)] sm:inline">
          {user.name}
        </span>
        <Badge variant={getRoleBadgeVariant(user.role)}>{user.role}</Badge>
        <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
      </Button>

      {menuOpen ? (
        <div
          role="menu"
          className="absolute top-full right-0 z-40 mt-1.5 w-72 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 shadow-md"
        >
          <div className="border-b border-[var(--border)] pb-2.5">
            <div className="text-[13px] font-semibold text-[var(--text-primary)]">{user.name}</div>
            <div className="truncate text-xs text-[var(--text-secondary)]">{user.email}</div>
          </div>

          <details className="py-2 text-xs">
            <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-[var(--text-secondary)] select-none hover:text-[var(--text-primary)]">
              <Shield className="h-3.5 w-3.5 text-[var(--primary)]" aria-hidden="true" />
              Permissions ({user.permissions.length})
            </summary>
            <div className="mt-2 flex max-h-32 flex-wrap gap-1 overflow-y-auto">
              {user.permissions.map((perm) => (
                <span
                  key={perm}
                  className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-primary)]"
                >
                  {perm}
                </span>
              ))}
            </div>
          </details>

          <div className="space-y-1 border-t border-[var(--border)] pt-2">
            <button
              type="button"
              onClick={cycleTheme}
              data-testid="theme-toggle"
              aria-label={`Theme: ${themeLabel}. Click to switch`}
              className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-subtle)] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                {mode === "dark" ? (
                  <Moon className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                ) : mode === "system" ? (
                  <Monitor
                    className="h-3.5 w-3.5 text-[var(--text-secondary)]"
                    aria-hidden="true"
                  />
                ) : (
                  <Sun className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                )}
                Theme
              </span>
              <span className="capitalize text-[var(--text-secondary)]">{mode}</span>
            </button>

            <Link
              to="/app/account"
              onClick={() => setMenuOpen(false)}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-subtle)]"
            >
              <UserCog className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
              Account & Session
            </Link>

            <button
              type="button"
              disabled={isSigningOut}
              onClick={() => void handleLogout()}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--danger)] transition-colors hover:bg-[var(--danger-bg)] cursor-pointer disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              {isSigningOut ? "Signing out..." : "Sign out"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
