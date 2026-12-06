import * as React from "react";

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export interface ThemeContextValue {
  mode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
  cycleTheme: () => void;
}

export const ThemeContext = React.createContext<ThemeContextValue>({
  mode: "light",
  resolvedTheme: "light",
  setMode: () => {},
  cycleTheme: () => {},
});

export function useTheme() {
  return React.useContext(ThemeContext);
}
