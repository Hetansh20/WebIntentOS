import { createBrowserRouter, Navigate } from "react-router-dom";
import { SystemStatusPage } from "../features/system/SystemStatusPage";

export const appRouter = createBrowserRouter([
  {
    path: "/",
    element: <SystemStatusPage />,
  },
  {
    path: "/system",
    element: <SystemStatusPage />,
  },
  {
    path: "*",
    element: <Navigate to="/" replace />,
  },
]);
