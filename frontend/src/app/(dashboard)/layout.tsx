"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Button, Separator } from "@heroui/react";
import {
  BookOpenIcon,
  ChatBubbleLeftRightIcon,
  Cog6ToothIcon,
  CpuChipIcon,
  DocumentTextIcon,
  ExclamationTriangleIcon,
  FolderIcon,
  LinkIcon,
  UserGroupIcon,
  ViewColumnsIcon,
} from "@heroicons/react/24/outline";
import type { ModuleKey } from "@/lib/api";
import { PROJECT_NAV } from "@/lib/modules";
import { useAuth } from "@/contexts/auth-context";
import { ThemeToggle } from "@/components/theme-toggle";
import { NotificationBell } from "@/components/notification-bell";
import { SidebarToggle } from "@/components/sidebar-toggle";
import { ChatWidget } from "@/components/chat-widget";

function HomeIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className ?? "size-4"}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
    >
      <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <polyline points="9 22 9 12 15 12 15 22" />
    </svg>
  );
}

function SignOutIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className ?? "size-4"}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
    >
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" x2="9" y1="12" y2="12" />
    </svg>
  );
}

const defaultNavItems = [
  { href: "/", label: "Home", icon: HomeIcon },
  { href: "/repositories", label: "Repositories", icon: FolderIcon },
  { href: "/admin/agents", label: "Agents", icon: CpuChipIcon },
];

/**
 * Appended to the default nav for Super Admins only. Advisory — the page and
 * `api/admin/error-logs` both refuse on their own; this only keeps the entry
 * out of a sidebar where it would 403 on click.
 */
const superAdminNavItems = [
  { href: "/admin/logs", label: "Error Logs", icon: ExclamationTriangleIcon },
];

const MODULE_ICONS: Record<
  ModuleKey,
  (props: { className?: string }) => React.ReactNode
> = {
  general_settings: HomeIcon,
  project_context: DocumentTextIcon,
  chat: ChatBubbleLeftRightIcon,
  users: UserGroupIcon,
  slack: Cog6ToothIcon,
  kanban: ViewColumnsIcon,
  documents: BookOpenIcon,
  agent_connection: LinkIcon,
};

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, can, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!user) {
      // Keep the destination so deep links (e.g. /connect from the plugin)
      // survive the login round-trip.
      const next = pathname && pathname !== "/" ? `?next=${encodeURIComponent(pathname)}` : "";
      router.push(`/login${next}`);
    }
  }, [user, router, pathname]);

  if (!user) return null;

  const projectMatch = pathname.match(/^\/projects\/([^/]+)/);
  const navItems = projectMatch
    ? PROJECT_NAV.filter((item) => can(item.module)).map((item) => ({
        href: `/projects/${projectMatch[1]}${item.path}`,
        label: item.label,
        icon: MODULE_ICONS[item.module],
      }))
    : user.isSuperAdmin
      ? [...defaultNavItems, ...superAdminNavItems]
      : defaultNavItems;

  const isActive = (href: string) => {
    if (href === "/") return pathname === "/";
    if (projectMatch) {
      if (href === `/projects/${projectMatch[1]}`) return pathname === href;
      return pathname === href || pathname.startsWith(`${href}/`);
    }
    return pathname.startsWith(href);
  };

  const isChatPage = pathname.includes("/chat");

  // The chat head is scoped to the two places you work against the board or the
  // docs and want to ask something without losing your place. Everywhere else —
  // settings, users, the full chat page — it is noise. It still needs a project
  // in the URL, since the chat API is project-scoped.
  const widgetProjectId =
    projectMatch &&
    can("chat") &&
    /^\/projects\/[^/]+\/(kanban|documents)(\/|$)/.test(pathname)
      ? projectMatch[1]
      : null;

  const isWidePage =
    pathname.includes("/project-context") ||
    pathname.includes("/kanban") ||
    pathname.includes("/documents");

  const isFullWidth = /\/projects\/[^/]+\/kanban\/[^/]+/.test(pathname);

  return (
    <div className="dashboard-shell flex h-screen overflow-hidden bg-background">
      <aside className="sidebar hidden h-full shrink-0 flex-col border-r border-border bg-surface p-4 md:flex">
        <div className="sidebar-header flex items-center gap-2 px-2 pb-4">
          <Link href="/" className="flex min-w-0 flex-1 items-center gap-2">
            <div className="h-8 w-8 shrink-0 rounded-lg bg-gradient-to-br from-accent to-success" />
            <div className="sidebar-hide min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">
                Project Manager
              </p>
              <p className="truncate text-xs text-muted">AI-Powered</p>
            </div>
          </Link>
          <SidebarToggle />
        </div>

        <Separator />

        <nav className="mt-4 flex flex-1 flex-col gap-1">
          {navItems.map((item) => {
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`sidebar-row flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                  active
                    ? "bg-accent font-medium text-accent-foreground"
                    : "text-muted hover:bg-surface-secondary hover:text-foreground"
                }`}
              >
                <item.icon className="size-4 shrink-0" />
                <span className="sidebar-label">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <Separator />

        <div className="mt-4 flex flex-col gap-3">
          <NotificationBell />

          <div className="sidebar-row flex items-center justify-between px-2">
            <span className="sidebar-hide text-xs text-muted">Theme</span>
            <ThemeToggle />
          </div>

          <Button
            variant="ghost"
            fullWidth
            className="sidebar-row justify-start gap-2 text-muted hover:text-foreground"
            onPress={() => {
              logout();
              router.push("/login");
            }}
          >
            <SignOutIcon />
            <span className="sidebar-label">Sign out</span>
          </Button>
        </div>
      </aside>

      {isChatPage ? (
        <main className="flex flex-1 flex-col overflow-hidden">
          <div className="mb-4 flex items-center justify-between p-4 pb-0 md:hidden">
            <Link href="/">
              <p className="text-sm font-semibold">Project Manager</p>
            </Link>
            <ThemeToggle />
          </div>
          {children}
        </main>
      ) : (
        // The board page owns its own scrolling: it fills the viewport and
        // scrolls inside itself, so its horizontal scrollbar stays pinned to the
        // bottom of the screen instead of being pushed below the fold by a tall
        // column. Every other page keeps the plain "main scrolls vertically"
        // behaviour.
        <main
          className={
            isFullWidth
              ? "kanban-canvas flex flex-1 flex-col overflow-hidden"
              : "flex-1 overflow-y-auto"
          }
        >
          <div
            className={`mx-auto w-full ${
              isFullWidth ? "p-4 md:p-6" : "p-6 md:p-10"
            } ${
              isFullWidth
                ? "flex min-h-0 flex-1 flex-col"
                : isWidePage
                  ? "max-w-7xl"
                  : "max-w-4xl"
            }`}
          >
            <div className="mb-6 flex items-center justify-between md:hidden">
              <Link href="/">
                <p className="text-sm font-semibold">Project Manager</p>
              </Link>
              <ThemeToggle />
            </div>

            {children}
          </div>
        </main>
      )}

      {widgetProjectId && (
        <ChatWidget key={widgetProjectId} projectId={widgetProjectId} />
      )}
    </div>
  );
}
