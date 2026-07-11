"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { api, type FeaturesProgress } from "@/lib/api";

interface ProgressContextValue {
  progress: FeaturesProgress | null;
  loading: boolean;
  startDocumentation: () => Promise<void>;
  cancelDocumentation: () => Promise<void>;
  refresh: () => Promise<void>;
}

const ProgressContext = createContext<ProgressContextValue | null>(null);

export function ProgressProvider({
  projectId,
  children,
}: {
  projectId: string;
  children: React.ReactNode;
}) {
  const [progress, setProgress] = useState<FeaturesProgress | null>(null);
  const [loading, setLoading] = useState(true);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const polling = useRef(false);
  const didFetchRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const data = await api.projects.getDocumentProgress(projectId);
      setProgress(data);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  const startPolling = useCallback(() => {
    if (polling.current) return;
    polling.current = true;
    let consecutiveIdle = 0;

    pollRef.current = setInterval(async () => {
      try {
        const data = await api.projects.getDocumentProgress(projectId);
        setProgress(data);

        if (
          data.status === "idle" ||
          data.status === "done" ||
          data.status === "cancelled"
        ) {
          consecutiveIdle++;
        } else {
          consecutiveIdle = 0;
        }

        if (consecutiveIdle >= 3) {
          clearInterval(pollRef.current!);
          pollRef.current = null;
          polling.current = false;
        }
      } catch {
        // keep polling
      }
    }, 2000);
  }, [projectId]);

  const stopPolling = useCallback(() => {
    if (pollRef.current !== null) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
    polling.current = false;
  }, []);

  // Initial fetch
  useEffect(() => {
    if (didFetchRef.current) return;
    didFetchRef.current = true;
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startDocumentation = useCallback(async () => {
    const res = await api.projects.startDocumentation(projectId);
    if (res.result === "already-running") return;
    startPolling();
  }, [projectId, startPolling]);

  const cancelDocumentation = useCallback(async () => {
    await api.projects.cancelDocumentation(projectId);
    stopPolling();
    await refresh();
  }, [projectId, stopPolling, refresh]);

  return (
    <ProgressContext.Provider
      value={{
        progress,
        loading,
        startDocumentation,
        cancelDocumentation,
        refresh,
      }}
    >
      {children}
    </ProgressContext.Provider>
  );
}

export function useProgress(): ProgressContextValue {
  const ctx = useContext(ProgressContext);
  if (!ctx)
    throw new Error("useProgress must be used within a ProgressProvider");
  return ctx;
}
