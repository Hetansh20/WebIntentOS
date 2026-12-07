import { ArrowRight, Compass, Search, Send } from "lucide-react";
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../features/auth/useAuth";
import { useOptionalWorkflowCoordinator } from "../../features/intent/WorkflowCoordinatorContext";
import { cn } from "../../lib/utils";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { DEMO_SCENARIOS } from "../../features/intent/data/demo-scenarios";
import { APP_NAV_ITEMS } from "./navigation.config";

export interface ModuleSearchPaletteProps {
  open: boolean;
  onClose: () => void;
}

function ModuleSearchPaletteContent({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const { isAuthenticated, hasAllPermissions } = useAuth();
  const coordinator = useOptionalWorkflowCoordinator();
  const [query, setQuery] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const id = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, []);

  const permittedModules = React.useMemo(() => {
    if (!isAuthenticated) return [];
    const navItems = APP_NAV_ITEMS.filter((item) =>
      item.requiredPermissions.length === 0 ? true : hasAllPermissions(item.requiredPermissions),
    ).map((item) => ({
      id: item.id,
      to: item.to,
      label: item.label,
      shortDesc: item.shortDesc,
      group: item.group as string,
      icon: item.icon,
      keywords: item.keywords,
    }));
    const demoItems = DEMO_SCENARIOS.filter((s) =>
      hasAllPermissions([...s.requiredPermissions]),
    ).map((s) => ({
      id: s.id,
      to: `/app/intent?objective=${encodeURIComponent(s.objective)}`,
      label: `Demo ${s.code}: ${s.title}`,
      shortDesc: s.expectedOutcome,
      group: "Demo Scenarios",
      icon: Compass,
      keywords: [
        "demo",
        s.code.toLowerCase(),
        s.category.toLowerCase(),
        ...s.title.toLowerCase().split(" "),
      ],
    }));
    const globalAction =
      hasAllPermissions(["workflows:create"]) && coordinator
        ? [
            {
              id: "global-intent-composer",
              to: "/app/intent",
              label: "Run a business objective",
              shortDesc: "Open global objective composer (Ctrl+J)",
              group: "Actions",
              icon: Send,
              keywords: ["intent", "objective", "run", "workflow", "global"],
            },
          ]
        : [];
    return [...globalAction, ...navItems, ...demoItems];
  }, [isAuthenticated, hasAllPermissions, coordinator]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return permittedModules;
    return permittedModules.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.shortDesc.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        item.keywords.some((kw) => kw.includes(q)),
    );
  }, [permittedModules, query]);

  const clampedIndex = filtered.length === 0 ? 0 : Math.min(activeIndex, filtered.length - 1);

  const goToItem = (item: { id: string; to: string }) => {
    onClose();
    if (item.id === "global-intent-composer" && coordinator) {
      coordinator.openGlobalComposer();
      return;
    }
    navigate(item.to);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filtered.length);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = filtered[clampedIndex];
      if (target) {
        goToItem(target);
      }
    }
  };

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden="true"
        />
        <Input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Filter authorized modules (e.g. products, payments, reports)..."
          aria-label="Filter modules"
          className="pl-9"
        />
      </div>

      <div
        className="max-h-72 space-y-1 overflow-y-auto"
        role="listbox"
        aria-label="Authorized modules"
      >
        {filtered.length === 0 ? (
          <div className="rounded-md border border-dashed border-border p-6 text-center text-xs text-muted">
            No permitted modules match &ldquo;{query}&rdquo;.
          </div>
        ) : (
          filtered.map((item, idx) => {
            const Icon = item.icon;
            const isSelected = idx === clampedIndex;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => goToItem(item)}
                className={cn(
                  "flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2.5 text-left transition-colors cursor-pointer",
                  isSelected
                    ? "border-primary/50 bg-primary/15 text-foreground"
                    : "border-transparent bg-sidebar/50 text-muted hover:bg-sidebar hover:text-foreground",
                )}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0 text-primary-hover" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-foreground">{item.label}</div>
                    <div className="truncate text-xs text-muted">{item.shortDesc}</div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2 text-[11px] text-muted">
                  <span>{item.group}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </div>
              </button>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between border-t border-border pt-2 text-[11px] text-muted">
        <span>Use ↑ ↓ arrows and Enter to navigate</span>
        <span>Esc to close</span>
      </div>
    </div>
  );
}

export function ModuleSearchPalette({ open, onClose }: ModuleSearchPaletteProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Module Quick Navigation"
      description="Deterministic jump menu across authorized modules (not AI intent execution)."
      maxWidthClass="max-w-lg"
    >
      {open ? <ModuleSearchPaletteContent onClose={onClose} /> : null}
    </Dialog>
  );
}
