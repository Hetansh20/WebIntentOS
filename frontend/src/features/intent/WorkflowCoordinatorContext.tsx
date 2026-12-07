import * as React from "react";
import { useAuth } from "../auth/useAuth";
import { WorkflowCoordinatorContext, useWorkflowCoordinatorState } from "./useWorkflowCoordinator";

function WorkflowCoordinatorInner({ children }: { children: React.ReactNode }) {
  const state = useWorkflowCoordinatorState();
  return (
    <WorkflowCoordinatorContext.Provider value={state}>
      {children}
    </WorkflowCoordinatorContext.Provider>
  );
}

export function WorkflowCoordinatorProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return <WorkflowCoordinatorInner key={user?.id ?? "anon"}>{children}</WorkflowCoordinatorInner>;
}
