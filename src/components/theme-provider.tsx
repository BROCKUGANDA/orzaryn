"use client";

// ORZARYN — theme provider (Phase 6). Dark is the product default; light is
// now reachable (was hardcoded `dark` on <html> with no toggle mounted).
import { ThemeProvider as NextThemesProvider } from "next-themes";
import type { ReactNode } from "react";

export function ThemeProvider({ children, ...props }: { children: ReactNode } & Record<string, unknown>) {
  return <NextThemesProvider {...props}>{children}</NextThemesProvider>;
}
