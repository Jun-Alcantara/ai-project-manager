"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  type BoardCloneEvent,
  type BoardCloneState,
  type BoardCloneStatus,
} from "@/lib/api";

/** Lines kept per repository; a large clone's progress output is long. */
const MAX_LOG_LINES = 200;

/** How long to wait for a clone the backend said it would start on its own. */
const EXPECT_START_TIMEOUT_MS = 10_000;

export interface BoardCloneHandle {
  /** Null until the first status read lands (or when it failed). */
  state: BoardCloneState | null;
  loading: boolean;
  /** The last failed start, cancel or status read. */
  error: string | null;
  /** Live log lines per repository folder, since the stream connected. */
  logs: Record<string, string[]>;
  /** True while waiting for a clone the backend starts by itself (after a save). */
  isStarting: boolean;
  /** Owner-only. Resolves once the clone has started, or throws. */
  start: () => Promise<void>;
  /** Owner-only. Resolves once the git process has exited, or throws. */
  cancel: () => Promise<void>;
  refresh: () => Promise<void>;
  /**
   * Call after saving a changed repository list. With repositories left, the
   * backend starts a clone in the background, so the stream is held open to
   * catch it; with none, it deletes the folder, which sends no event.
   */
  expectChange: (hasRepositories: boolean) => void;
}

function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/**
 * One board's clone: its status from `GET .../clone/status`, kept current by
 * the clone's SSE stream while it matters.
 *
 * The stream is only open while `live` is true (something is showing the
 * detail, like the repositories modal), while a clone runs, or while a clone
 * is expected to start, so an idle board page holds no extra connection.
 */
export function useBoardClone(
  projectId: string,
  boardId: string,
  { live }: { live: boolean },
): BoardCloneHandle {
  const [state, setState] = useState<BoardCloneState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [logs, setLogs] = useState<Record<string, string[]>>({});
  const [isStarting, setIsStarting] = useState(false);

  // The newest status the stream handlers have seen. A ref, because they
  // compare against it inside one long-lived listener.
  const statusRef = useRef<BoardCloneStatus>("none");
  // Only the newest status read may land, so a slow one cannot undo a newer.
  const readId = useRef(0);

  const applyState = useCallback((next: BoardCloneState) => {
    statusRef.current = next.status;
    setState(next);
  }, []);

  const refresh = useCallback(async () => {
    const id = ++readId.current;
    try {
      const next = await api.projects.getBoardCloneStatus(projectId, boardId);
      if (id !== readId.current) return;
      applyState(next);
      setError(null);
    } catch (err) {
      if (id === readId.current) {
        setError(messageOf(err, "Failed to load the clone status"));
      }
    } finally {
      if (id === readId.current) setLoading(false);
    }
  }, [projectId, boardId, applyState]);

  // Reset during render on a board switch, so one board's status never shows
  // on another (React's "adjust state when a prop changes" pattern).
  const boardKey = `${projectId}/${boardId}`;
  const [loadedKey, setLoadedKey] = useState(boardKey);
  if (loadedKey !== boardKey) {
    setLoadedKey(boardKey);
    setState(null);
    setLogs({});
    setLoading(true);
    setIsStarting(false);
  }

  // The first read. Written out rather than calling refresh(), which the
  // effect lint rule cannot see is async-only.
  useEffect(() => {
    statusRef.current = "none";
    const id = ++readId.current;
    api.projects
      .getBoardCloneStatus(projectId, boardId)
      .then((next) => {
        if (id !== readId.current) return;
        applyState(next);
        setError(null);
      })
      .catch((err: unknown) => {
        if (id === readId.current) {
          setError(messageOf(err, "Failed to load the clone status"));
        }
      })
      .finally(() => {
        if (id === readId.current) setLoading(false);
      });
  }, [projectId, boardId, applyState]);

  const wantStream = live || isStarting || state?.status === "running";

  useEffect(() => {
    if (!wantStream) return;
    const source = new EventSource(
      api.projects.getBoardCloneStreamUrl(projectId, boardId),
    );
    // On connect the backend replays the current session (repo statuses, its
    // logs, then one session-status). Anything after that is live.
    let replayed = false;

    const listen = <T extends BoardCloneEvent["type"]>(
      type: T,
      handler: (event: Extract<BoardCloneEvent, { type: T }>) => void,
    ) => {
      source.addEventListener(type, (message) => {
        try {
          handler(JSON.parse((message as MessageEvent<string>).data));
        } catch {
          // A malformed frame is not worth taking the stream down over.
        }
      });
    };

    // Fires on every (re)connect, and the replay that follows resends the
    // logs, so they start over rather than doubling.
    source.addEventListener("open", () => {
      replayed = false;
      setLogs({});
    });

    listen("repo-status", (event) => {
      setState((prev) => {
        if (!prev) return prev;
        let found = false;
        const repos = prev.repos.map((repo) => {
          if (repo.folder !== event.folder) return repo;
          found = true;
          return { ...repo, status: event.status, error: event.error };
        });
        // An unknown folder belongs to a session not read yet; the refresh
        // that a new session triggers brings it.
        return found ? { ...prev, repos } : prev;
      });
    });

    listen("log", (event) => {
      setLogs((prev) => {
        const lines = prev[event.folder] ?? [];
        const next =
          lines.length >= MAX_LOG_LINES
            ? [...lines.slice(lines.length - MAX_LOG_LINES + 1), event.line]
            : [...lines, event.line];
        return { ...prev, [event.folder]: next };
      });
    });

    listen("session-status", (event) => {
      const previous = statusRef.current;
      if (event.status === "running") {
        setIsStarting(false);
        if (previous !== "running") {
          // A new clone began (a save, or another owner's Re-clone). The old
          // session's logs no longer apply, and only a status read has the
          // new repository list.
          if (replayed) setLogs({});
          void refresh();
        }
      }
      replayed = true;
      statusRef.current = event.status;
      setState((prev) => (prev ? { ...prev, status: event.status } : prev));
    });

    listen("done", (event) => {
      statusRef.current = event.status;
      setState((prev) => (prev ? { ...prev, status: event.status } : prev));
      // Picks up what events do not carry: branches and the end time.
      void refresh();
    });

    // A non-200 reply (expired token, board deleted elsewhere, access
    // removed) closes the EventSource for good; it never retries. Without
    // this the spinner would run forever. CONNECTING is a normal drop the
    // browser retries by itself, so leave it alone.
    source.addEventListener("error", () => {
      if (source.readyState !== EventSource.CLOSED) return;
      setIsStarting(false);
      // A status read goes through api.ts, so a 401 there sends the user to
      // /login. It also clears the error on success, so set ours after it.
      void refresh().then(() => {
        if (statusRef.current === "running") {
          setError("Lost the live clone status");
        }
      });
    });

    return () => source.close();
  }, [wantStream, projectId, boardId, refresh]);

  // A clone that was expected but never showed up (the backend logs the
  // failure rather than reporting it) must not hold the stream open forever.
  useEffect(() => {
    if (!isStarting) return;
    const timer = setTimeout(() => {
      setIsStarting(false);
      void refresh();
    }, EXPECT_START_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [isStarting, refresh]);

  const start = useCallback(async () => {
    setError(null);
    try {
      const next = await api.projects.startBoardClone(projectId, boardId);
      setLogs({});
      applyState(next);
    } catch (err) {
      setError(messageOf(err, "Failed to start the clone"));
      throw err;
    }
  }, [projectId, boardId, applyState]);

  const cancel = useCallback(async () => {
    setError(null);
    try {
      await api.projects.cancelBoardClone(projectId, boardId);
      await refresh();
    } catch (err) {
      setError(messageOf(err, "Failed to cancel the clone"));
      throw err;
    }
  }, [projectId, boardId, refresh]);

  const expectChange = useCallback(
    (hasRepositories: boolean) => {
      if (hasRepositories) {
        setIsStarting(true);
        return;
      }
      // The folder goes and no event says so; this is the state it reaches.
      setIsStarting(false);
      applyState({
        boardId,
        status: "none",
        existsOnDisk: false,
        startTime: null,
        endTime: null,
        repos: [],
      });
    },
    [boardId, applyState],
  );

  return {
    state,
    loading,
    error,
    logs,
    isStarting,
    start,
    cancel,
    refresh,
    expectChange,
  };
}
