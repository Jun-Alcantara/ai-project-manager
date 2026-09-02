"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import { ChevronLeftIcon } from "@heroicons/react/24/outline";

const STORAGE_KEY = "sidebar_collapsed";

function subscribe(callback: () => void) {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-sidebar"],
  });
  return () => observer.disconnect();
}

function getSnapshot(): boolean {
  return document.documentElement.dataset.sidebar === "collapsed";
}

function getServerSnapshot(): boolean {
  return false;
}

function readStored(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Whether the rail is collapsed. The state itself lives in a `data-sidebar`
 * attribute on <html> — written before first paint by the boot script in
 * app/layout.tsx — and the width/labels are driven from there in CSS. This hook
 * only mirrors it back into React so the button can name what it does.
 */
export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export function SidebarToggle() {
  const collapsed = useSidebarCollapsed();

  /*
   * Re-applies the remembered state, because the script in app/layout.tsx is
   * not enough on its own here. That script does run before paint — it is a
   * real <script> in the server HTML — but this tree never hydrates:
   * AuthProvider seeds `user` from localStorage, so the server sends an empty
   * tree and the client sends a whole dashboard. React gives up on hydration,
   * client-renders the root instead, and rebuilds <html> from props — which
   * drops any attribute or class the script had written. `ThemeInitializer`
   * exists for exactly this reason.
   *
   * Layout, not passive: this has to land before the browser paints, or the
   * rail visibly opens and then snaps shut on every load.
   */
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.sidebar = readStored() ? "collapsed" : "expanded";

    // Width only animates once the first frame is on screen, otherwise the
    // restore above plays as the rail sliding shut on every single load.
    const frame = requestAnimationFrame(() => {
      root.dataset.sidebarAnim = "on";
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const toggle = () => {
    const next = !collapsed;
    document.documentElement.dataset.sidebar = next ? "collapsed" : "expanded";
    try {
      localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Private browsing can refuse the write. The rail still toggles for this
      // tab; it just won't be remembered.
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      aria-expanded={!collapsed}
      className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
    >
      {/* Rotation is CSS, not a React class, so a collapsed reload paints the
          chevron the right way round on the very first frame. */}
      <ChevronLeftIcon aria-hidden="true" className="sidebar-toggle-icon size-4" />
    </button>
  );
}
