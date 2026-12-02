import * as React from "react";

export interface ToastItem {
  id: string;
  variant: "success" | "error" | "info";
  title: string;
  message?: string;
}

export interface ToastContextValue {
  pushToast: (toast: Omit<ToastItem, "id">) => void;
}

export const ToastContext = React.createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = React.useContext(ToastContext);
  if (!ctx) {
    return {
      pushToast: () => undefined,
    };
  }
  return ctx;
}
