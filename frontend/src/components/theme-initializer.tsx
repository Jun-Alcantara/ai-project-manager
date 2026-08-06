"use client";

import { useEffect } from "react";

export function ThemeInitializer() {
  useEffect(() => {
    // Light is the default; dark is opt-in.
    const isDark = localStorage.getItem("theme") === "dark";
    document.documentElement.classList.toggle("dark", isDark);
  }, []);

  return null;
}
