import { createBrowserRouter, Navigate } from "react-router-dom";
import { AppShell } from "../components/layout/AppShell";
import { ForbiddenPage } from "../features/auth/ForbiddenPage";
import { LoginPage } from "../features/auth/LoginPage";
import { ProtectedRoute } from "../features/auth/ProtectedRoute";
import { SystemStatusPage } from "../features/system/SystemStatusPage";
import { WorkspaceHomePage } from "../features/workspace/WorkspaceHomePage";

export const appRouter = createBrowserRouter([
  {
    path: "/login",
    element: <LoginPage />,
  },
  {
    path: "/403",
    element: (
      <ProtectedRoute>
        <AppShell>
          <ForbiddenPage />
        </AppShell>
      </ProtectedRoute>
    ),
  },
  {
    path: "/app",
    element: (
      <ProtectedRoute>
        <AppShell />
      </ProtectedRoute>
    ),
    children: [
      {
        index: true,
        element: <WorkspaceHomePage />,
      },
      {
        path: "system",
        element: <SystemStatusPage embedded />,
      },
    ],
  },
  {
    path: "/system",
    element: <Navigate to="/app/system" replace />,
  },
  {
    path: "/",
    element: <Navigate to="/app" replace />,
  },
  {
    path: "*",
    element: <Navigate to="/app" replace />,
  },
]);
