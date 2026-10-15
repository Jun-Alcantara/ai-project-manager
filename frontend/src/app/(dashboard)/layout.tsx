"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Button, Separator } from "@heroui/react";
import {
  BookOpenIcon,
  ChatBubbleLeftRightIcon,
  ChevronRightIcon,
  Cog6ToothIcon,
  CpuChipIcon,
  DocumentTextIcon,
  ExclamationTriangleIcon,
  FolderIcon,
  LinkIcon,
  PlusIcon,
  UserGroupIcon,
  ViewColumnsIcon,
} from "@heroicons/react/24/outline";
import { api, type KanbanBoard, type ModuleKey } from "@/lib/api";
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

/**
 * The kanban page creates and the board page deletes, but the board list lives
 * out here. Either one dispatches this on `window` so the sidebar refetches
 * without a navigation — otherwise a board you just made is missing from the
 * nav until the next route change.
 */
export const BOARDS_CHANGED_EVENT = "kanban:boards-changed";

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

  const projectMatch = pathname.match(/^\/projects\/([^/]+)/);
  const projectId = projectMatch ? projectMatch[1] : null;
  const canKanban = can("kanban");

  // Keyed by project so switching projects never shows the previous one's
  // boards while the new list is in flight.
  const [boardNav, setBoardNav] = useState<{
    projectId: string;
    boards: KanbanBoard[];
  } | null>(null);

  const [isKanbanExpanded, setIsKanbanExpanded] = useState(true);

  useEffect(() => {
    if (!user || !projectId || !canKanban) return;

    let cancelled = false;

    const load = () => {
      api.projects
        .listKanbanBoards(projectId)
        .then((boards) => {
          if (!cancelled) setBoardNav({ projectId, boards });
        })
        .catch(() => {
          // The sidebar is navigation. A board list that fails to load drops
          // the sub-items; it does not get to put an error in the nav.
          if (!cancelled) setBoardNav({ projectId, boards: [] });
        });
    };

    load();
    window.addEventListener(BOARDS_CHANGED_EVENT, load);
    return () => {
      cancelled = true;
      window.removeEventListener(BOARDS_CHANGED_EVENT, load);
    };
  }, [user, projectId, canKanban]);

  useEffect(() => {
    if (!user) {
      // Keep the destination so deep links (e.g. /connect from the plugin)
      // survive the login round-trip.
      const next = pathname && pathname !== "/" ? `?next=${encodeURIComponent(pathname)}` : "";
      router.push(`/login${next}`);
    }
  }, [user, router, pathname]);

  if (!user) return null;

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

  // The kanban home is a work queue across every board: a wide table and a
  // five-tile row. It wants the whole window, but unlike a board it still
  // scrolls the page normally, so it is not `isFullWidth`.
  const isEdgeToEdge = /^\/projects\/[^/]+\/kanban\/?$/.test(pathname);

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
            const kanbanHref = projectId
              ? `/projects/${projectId}/kanban`
              : null;
            const isKanbanRow = kanbanHref !== null && item.href === kanbanHref;

            if (!isKanbanRow) {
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
            }

            // The boards hang off the Kanban row, between a fixed "All Tasks"
            // at the top and "New List" at the bottom. The whole sub-list is
            // hidden with the other labels when the rail is collapsed — a 4rem
            // rail has no room for a name, and unnamed rows are unreadable.
            const boards =
              boardNav?.projectId === projectId ? boardNav.boards : [];

            return (
              <div key={item.href}>
                <div
                  className={`sidebar-row flex items-center rounded-lg transition-colors ${
                    active
                      ? "bg-accent text-accent-foreground"
                      : "text-muted hover:bg-surface-secondary hover:text-foreground"
                  }`}
                >
                  <Link
                    href={item.href}
                    className={`flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left text-sm ${
                      active ? "font-medium" : ""
                    }`}
                  >
                    <item.icon className="size-4 shrink-0" />
                    <span className="sidebar-label">{item.label}</span>
                  </Link>
                  <button
                    type="button"
                    aria-expanded={isKanbanExpanded}
                    aria-label={
                      isKanbanExpanded ? "Collapse Kanban" : "Expand Kanban"
                    }
                    onClick={() => setIsKanbanExpanded((open) => !open)}
                    className="sidebar-hide mr-1.5 rounded p-1 transition-colors hover:bg-foreground/10"
                  >
                    <ChevronRightIcon
                      aria-hidden="true"
                      className={`size-3.5 transition-transform ${
                        isKanbanExpanded ? "rotate-90" : ""
                      }`}
                    />
                  </button>
                </div>

                {isKanbanExpanded && (
                  <div className="sidebar-hide mt-0.5 ml-5 flex flex-col gap-0.5 border-l border-border pl-3">
                    <Link
                      href={item.href}
                      className={`truncate rounded-md px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                        pathname === item.href
                          ? "bg-surface-secondary font-medium text-foreground"
                          : "text-muted hover:bg-surface-secondary hover:text-foreground"
                      }`}
                    >
                      All Tasks
                    </Link>

                    {boards.map((board) => {
                      const href = `/projects/${projectId}/kanban/${board.id}`;
                      const boardActive = pathname.startsWith(href);
                      return (
                        <Link
                          key={board.id}
                          href={href}
                          title={board.name}
                          className={`truncate rounded-md px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                            boardActive
                              ? "bg-surface-secondary font-medium text-foreground"
                              : "text-muted hover:bg-surface-secondary hover:text-foreground"
                          }`}
                        >
                          {board.name}
                        </Link>
                      );
                    })}

                    {/* Lands on the kanban home with the create dialog already
                        open, so it works from a board page too. */}
                    <Link
                      href={`${item.href}?new=board`}
                      className="flex items-center gap-1.5 truncate rounded-md px-2.5 py-1.5 text-left text-[13px] text-muted transition-colors hover:bg-surface-secondary hover:text-foreground"
                    >
                      <PlusIcon aria-hidden="true" className="size-3.5" />
                      New List
                    </Link>
                  </div>
                )}
              </div>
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
              isFullWidth || isEdgeToEdge ? "p-4 md:p-6" : "p-6 md:p-10"
            } ${
              isFullWidth
                ? "flex min-h-0 flex-1 flex-col"
                : isEdgeToEdge
                  ? "max-w-none"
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
