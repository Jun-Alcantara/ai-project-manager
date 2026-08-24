"use client";

import { useLayoutEffect } from "react";

/**
 * Re-applies the remembered theme after React has finished with <html>.
 *
 * The script in app/layout.tsx sets the class before first paint, but the
 * dashboard tree never hydrates — AuthProvider seeds `user` from localStorage,
 * so the server sends an empty tree and the client sends a whole app. React
 * abandons hydration, client-renders the root, and rebuilds <html> from props,
 * dropping the class the script wrote. This puts it back.
 *
 * Layout, not passive: a passive effect runs after the browser has already
 * painted, which is a white flash on every load of a dark-mode dashboard.
 */
export function ThemeInitializer() {
  useLayoutEffect(() => {
    // Light is the default; dark is opt-in.
    const isDark = localStorage.getItem("theme") === "dark";
    document.documentElement.classList.toggle("dark", isDark);
  }, []);

  return null;
}
