import * as React from "react";
import { Outlet, useLocation } from "react-router-dom";
import { GlobalIntentComposerModal } from "../../features/intent/components/GlobalIntentComposerModal";
import { useOptionalWorkflowCoordinator } from "../../features/intent/useWorkflowCoordinator";
import { WorkflowCoordinatorProvider } from "../../features/intent/WorkflowCoordinatorContext";
import { getPageTitleForPath } from "./navigation.config";
import { Header } from "./Header";
import { ModuleSearchPalette } from "./ModuleSearchPalette";
import { Sidebar } from "./Sidebar";

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function AppShellInner({ children }: { children?: React.ReactNode }) {
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const { pathname } = useLocation();
  const coordinator = useOptionalWorkflowCoordinator();

  React.useEffect(() => {
    document.title = getPageTitleForPath(pathname);
  }, [pathname]);

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "j" &&
        !isEditableElement(event.target)
      ) {
        event.preventDefault();
        coordinator?.openGlobalComposer();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [coordinator]);

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--text-primary)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:bg-[var(--primary)] focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-[var(--primary-foreground)]"
      >
        Skip to main content
      </a>

      <div className="flex min-h-screen w-full">
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <Header
            mobileMenuOpen={mobileMenuOpen}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
            onOpenSearchPalette={() => setPaletteOpen(true)}
            onOpenGlobalComposer={() => coordinator?.openGlobalComposer()}
          />

          <main id="main-content" className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-10">
            <div className="mx-auto max-w-6xl">{children ?? <Outlet />}</div>
          </main>
        </div>
      </div>

      <ModuleSearchPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <GlobalIntentComposerModal />
    </div>
  );
}

export function AppShell({ children }: { children?: React.ReactNode }) {
  return (
    <WorkflowCoordinatorProvider>
      <AppShellInner>{children}</AppShellInner>
    </WorkflowCoordinatorProvider>
  );
}
