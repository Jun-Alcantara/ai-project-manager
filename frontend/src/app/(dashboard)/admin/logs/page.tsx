"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Chip, Input, Spinner, TextField } from "@heroui/react";
import {
  ArrowPathIcon,
  ExclamationTriangleIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { api, type ErrorLogEntry } from "@/lib/api";
import { useAuth } from "@/contexts/auth-context";

const PAGE_SIZE = 50;

export default function AdminLogsPage() {
  const { user } = useAuth();
  const [rows, setRows] = useState<ErrorLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * The term arrives as an argument rather than through the closure so the
   * debounce below cannot fire a request with a stale one.
   */
  const load = useCallback(async (term: string) => {
    setLoading(true);
    setError(null);
    try {
      const page = await api.errorLogs.list({ limit: PAGE_SIZE, search: term });
      setRows(page.rows);
      setTotal(page.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load logs");
    } finally {
      setLoading(false);
    }
  }, []);

  // Debounced so typing a path fragment does not fire a query per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => void load(search), 300);
    return () => clearTimeout(timer);
  }, [search, load]);

  async function loadMore() {
    setLoadingMore(true);
    try {
      const page = await api.errorLogs.list({
        limit: PAGE_SIZE,
        offset: rows.length,
        search,
      });
      setRows((current) => [...current, ...page.rows]);
      setTotal(page.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load logs");
    } finally {
      setLoadingMore(false);
    }
  }

  async function clearAll() {
    if (!window.confirm(`Delete all ${total} recorded errors?`)) return;
    try {
      await api.errorLogs.clear();
      setRows([]);
      setTotal(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear logs");
    }
  }

  // The nav entry is hidden for everyone else, but a pasted URL still lands
  // here — better an explanation than the raw 403 the fetch would throw.
  if (user && !user.isSuperAdmin) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20">
        <ExclamationTriangleIcon className="h-8 w-8 text-muted" />
        <p className="text-sm text-muted">
          Error logs are visible to Super Admins only.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Error Logs</h1>
          <p className="mt-1 text-sm text-muted">
            Server errors (5xx) from every project, newest first. Deliberate
            validation failures are not recorded. The newest 5,000 are kept.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            onPress={() => void load(search)}
            isDisabled={loading}
          >
            <ArrowPathIcon className="h-4 w-4" />
            Refresh
          </Button>
          <Button
            size="sm"
            variant="danger-soft"
            onPress={() => void clearAll()}
            isDisabled={total === 0}
          >
            <TrashIcon className="h-4 w-4" />
            Clear
          </Button>
        </div>
      </header>

      <TextField
        aria-label="Filter errors"
        value={search}
        onChange={setSearch}
        className="max-w-md"
      >
        <Input
          placeholder="Filter by path, message or exception name"
          className="border border-border"
          autoComplete="off"
        />
      </TextField>

      {error && <p className="text-sm text-danger">{error}</p>}

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Spinner size="lg" />
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 py-20">
          <p className="text-sm text-muted">
            {search
              ? "No errors match that filter."
              : "No server errors recorded. This is the good outcome."}
          </p>
        </div>
      ) : (
        <>
          <p className="text-xs text-muted">
            Showing {rows.length} of {total}
          </p>
          <div className="flex flex-col gap-2">
            {rows.map((row) => (
              <LogRow key={row.id} row={row} />
            ))}
          </div>
          {rows.length < total && (
            <Button
              size="sm"
              variant="secondary"
              onPress={() => void loadMore()}
              isPending={loadingMore}
              className="self-center"
            >
              Load more
            </Button>
          )}
        </>
      )}
    </div>
  );
}

/**
 * One row, expanding to its stack on click. The stack is fetched on expand
 * rather than with the list — fifty stacks is a megabyte of response for
 * something you read one of.
 */
function LogRow({ row }: { row: ErrorLogEntry }) {
  const [open, setOpen] = useState(false);
  const [stack, setStack] = useState<string | null | undefined>(row.stack);
  const [fetching, setFetching] = useState(false);

  async function toggle() {
    const next = !open;
    setOpen(next);

    if (next && stack === undefined) {
      setFetching(true);
      try {
        const full = await api.errorLogs.get(row.id);
        setStack(full.stack ?? null);
      } catch {
        setStack(null);
      } finally {
        setFetching(false);
      }
    }
  }

  return (
    <Card className="p-0">
      <button
        type="button"
        onClick={() => void toggle()}
        className="flex w-full flex-col gap-1 px-4 py-3 text-left hover:bg-default-100"
      >
        <div className="flex flex-wrap items-center gap-2">
          <Chip size="sm" color="danger" variant="soft">
            {row.status}
          </Chip>
          <span className="font-mono text-xs font-semibold text-foreground">
            {row.method}
          </span>
          <span className="font-mono text-xs text-muted break-all">
            {row.path}
          </span>
        </div>
        <p className="text-sm text-foreground">
          <span className="font-medium">{row.name}</span>
          {row.message && row.message !== row.name && ` — ${row.message}`}
        </p>
        <p className="text-xs text-muted">
          {new Date(row.createdAt).toLocaleString()}
          {" · "}
          {row.userEmail ?? "unauthenticated"}
        </p>
      </button>

      {open && (
        <div className="border-t border-border px-4 py-3">
          {fetching ? (
            <Spinner size="sm" />
          ) : stack ? (
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap font-mono text-xs text-muted">
              {stack}
            </pre>
          ) : (
            <p className="text-xs text-muted">
              No stack recorded — whatever was thrown was not an Error.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}
