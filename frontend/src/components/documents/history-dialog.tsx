"use client";

import { useEffect, useState } from "react";
import { Alert, Button, Modal, Spinner } from "@heroui/react";
import { ClockIcon } from "@heroicons/react/24/outline";
import {
  api,
  type DocumentVersion,
  type DocumentVersionBlock,
  type DocumentVersionDiff,
  type DocumentVersionSummary,
} from "@/lib/api";
import { BlockNoteEditor } from "@/components/kanban/blocknote-editor";
import { UserAvatar, fullName } from "@/components/user-avatar";
import { timeAgo } from "@/components/kanban/comment-row";

interface HistoryDialogProps {
  projectId: string;
  documentId: string;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Restores a version into the open document. Omitted for people who can
   * only view, which hides the restore button. It throws to report a failure.
   */
  onRestore?: (version: number) => Promise<void>;
}

/** A fetch result tagged with the version it belongs to. */
type Loaded<T> = { version: number } & (
  | { data: T; error?: undefined }
  | { data?: undefined; error: string }
);

const EXCERPT_LENGTH = 90;

function message(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

/** All the text inside a block's inline content, tables included. */
function inlineText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(inlineText).join("");
  if (content && typeof content === "object") {
    const node = content as Record<string, unknown>;
    if (typeof node.text === "string") return node.text;
    if (node.content !== undefined) return inlineText(node.content);
    if (Array.isArray(node.rows)) {
      return node.rows.map((row) => inlineText(row)).join(" · ");
    }
    if (Array.isArray(node.cells)) {
      return node.cells.map((cell) => inlineText(cell)).join(" | ");
    }
  }
  return "";
}

/** One line that says what a block is, for a diff row. */
function excerpt(block: DocumentVersionBlock): string {
  const text = inlineText(block.content).replace(/\s+/g, " ").trim();
  const label =
    text ||
    [block.props.caption, block.props.name]
      .find((v): v is string => typeof v === "string" && v.length > 0) ||
    `(${block.type})`;
  return label.length > EXCERPT_LENGTH
    ? `${label.slice(0, EXCERPT_LENGTH)}…`
    : label;
}

function Counts({ summary }: { summary: DocumentVersionSummary }) {
  const parts = [
    { n: summary.added, sign: "+", title: "added", className: "text-success" },
    { n: summary.edited, sign: "~", title: "edited", className: "text-warning" },
    { n: summary.deleted, sign: "−", title: "deleted", className: "text-danger" },
    { n: summary.moved, sign: "↕", title: "moved", className: "text-muted" },
  ].filter((part) => part.n > 0);
  if (parts.length === 0) return null;
  return (
    <span className="flex gap-1.5 font-mono text-xs">
      {parts.map((part) => (
        <span
          key={part.title}
          className={part.className}
          title={`${part.n} ${part.title}`}
        >
          {part.sign}
          {part.n}
        </span>
      ))}
    </span>
  );
}

function DiffSummary({ diff }: { diff: DocumentVersionDiff }) {
  const rows: { key: string; sign: string; className: string; text: string }[] =
    [
      ...diff.added.map((block) => ({
        key: `a:${block.id}`,
        sign: "+",
        className: "text-success",
        text: excerpt(block),
      })),
      ...diff.edited.map(({ before, after }) => {
        const was = excerpt(before);
        const now = excerpt(after);
        return {
          key: `e:${after.id}`,
          sign: "~",
          className: "text-warning",
          text: was === now ? now : `${was} → ${now}`,
        };
      }),
      ...diff.removed.map((block) => ({
        key: `r:${block.id}`,
        sign: "−",
        className: "text-danger",
        text: excerpt(block),
      })),
    ];

  if (rows.length === 0 && diff.moved.length === 0) {
    return <p className="text-sm text-muted">No block changes.</p>;
  }

  return (
    <ul className="flex flex-col gap-1 text-sm">
      {rows.map((row) => (
        <li key={row.key} className="flex min-w-0 gap-2">
          <span className={`w-3 shrink-0 font-mono ${row.className}`}>
            {row.sign}
          </span>
          <span className="min-w-0 truncate text-foreground" title={row.text}>
            {row.text}
          </span>
        </li>
      ))}
      {diff.moved.length > 0 && (
        <li className="flex gap-2 text-muted">
          <span className="w-3 shrink-0 font-mono">↕</span>
          {diff.moved.length} {diff.moved.length === 1 ? "block" : "blocks"}{" "}
          moved
        </li>
      )}
    </ul>
  );
}

/**
 * A document's saved versions, newest first: pick one to read it as it was,
 * see what that save changed, and (for editors) restore it. Restoring writes
 * the old body as a new version, so nothing in the history is lost.
 */
export function HistoryDialog({
  projectId,
  documentId,
  isOpen,
  onOpenChange,
  onRestore,
}: HistoryDialogProps) {
  // Mounted fresh on each open, so the initial state is "loading".
  const [versions, setVersions] = useState<DocumentVersionSummary[] | null>(
    null,
  );
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [preview, setPreview] = useState<Loaded<DocumentVersion> | null>(null);
  const [diff, setDiff] = useState<Loaded<DocumentVersionDiff> | null>(null);

  const [confirming, setConfirming] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.projects
      .listDocumentVersions(projectId, documentId)
      .then((data) => {
        if (cancelled) return;
        setVersions(data);
        setSelected(data[0]?.version ?? null);
      })
      .catch((err) => {
        if (!cancelled) setListError(message(err, "Failed to load history"));
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, documentId]);

  const index = versions?.findIndex((v) => v.version === selected) ?? -1;
  // The next-older entry the list shows. Versions get thinned, so this is
  // passed explicitly rather than assuming `selected - 1` exists.
  const previous = index >= 0 ? versions?.[index + 1] : undefined;

  useEffect(() => {
    if (selected === null) return;
    let cancelled = false;
    const version = selected;

    api.projects
      .getDocumentVersion(projectId, documentId, version)
      .then((data) => {
        if (!cancelled) setPreview({ version, data });
      })
      .catch((err) => {
        if (!cancelled) {
          setPreview({ version, error: message(err, "Failed to load version") });
        }
      });

    // The oldest version listed has nothing to compare against.
    if (previous) {
      api.projects
        .getDocumentVersionDiff(projectId, documentId, version, previous.version)
        .then((data) => {
          if (!cancelled) setDiff({ version, data });
        })
        .catch((err) => {
          if (!cancelled) {
            setDiff({ version, error: message(err, "Failed to load changes") });
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [projectId, documentId, selected, previous]);

  const select = (version: number) => {
    setSelected(version);
    setConfirming(false);
    setRestoreError(null);
  };

  const restore = async () => {
    if (!onRestore || selected === null) return;
    setRestoring(true);
    setRestoreError(null);
    try {
      await onRestore(selected);
      onOpenChange(false);
    } catch (err) {
      setRestoreError(message(err, "Failed to restore this version"));
      setConfirming(false);
    } finally {
      setRestoring(false);
    }
  };

  const current = preview?.version === selected ? preview : null;
  const currentDiff = diff?.version === selected ? diff : null;
  const isLatest = index === 0;
  const canRestore = Boolean(onRestore) && selected !== null && !isLatest;

  return (
    <Modal.Backdrop
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!restoring) onOpenChange(open);
      }}
    >
      <Modal.Container placement="center" scroll="inside">
        <Modal.Dialog className="sm:max-w-5xl">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="bg-default text-foreground">
              <ClockIcon aria-hidden="true" className="size-5" />
            </Modal.Icon>
            <Modal.Heading>Version history</Modal.Heading>
            <p className="mt-1.5 text-sm leading-5 text-muted">
              Older versions are merged together over time. Restoring one saves
              it as a new version — nothing here is lost.
            </p>
          </Modal.Header>
          <Modal.Body>
            {listError ? (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description>{listError}</Alert.Description>
                </Alert.Content>
              </Alert>
            ) : versions === null ? (
              <div className="flex items-center justify-center py-10">
                <Spinner size="lg" />
              </div>
            ) : versions.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">
                No saved versions yet.
              </p>
            ) : (
              <div className="grid gap-4 md:h-[65vh] md:grid-cols-[15rem_minmax(0,1fr)]">
                <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto md:max-h-none">
                  {versions.map((v, i) => {
                    const active = v.version === selected;
                    return (
                      <li key={v.version}>
                        <button
                          type="button"
                          onClick={() => select(v.version)}
                          aria-current={active ? "true" : undefined}
                          className={`flex w-full flex-col gap-1 rounded-lg border px-3 py-2 text-left transition-colors ${
                            active
                              ? "border-accent bg-accent/10"
                              : "border-transparent hover:bg-default"
                          }`}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <span
                              className="text-sm font-medium text-foreground"
                              title={new Date(v.savedAt).toLocaleString()}
                            >
                              {timeAgo(v.savedAt)}
                              {i === 0 && (
                                <span className="ml-1.5 text-xs font-normal text-muted">
                                  Current
                                </span>
                              )}
                            </span>
                            <Counts summary={v} />
                          </span>
                          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
                            <UserAvatar user={v.user} size="xs" />
                            <span className="truncate">
                              {v.user ? fullName(v.user) : "Unknown"}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>

                <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">
                  {restoreError && (
                    <Alert status="danger">
                      <Alert.Indicator />
                      <Alert.Content>
                        <Alert.Description>{restoreError}</Alert.Description>
                      </Alert.Content>
                    </Alert>
                  )}

                  <section className="rounded-lg border border-border bg-surface px-3 py-2">
                    <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">
                      {previous ? "Changes in this version" : "First version"}
                    </h3>
                    {!previous ? (
                      <p className="text-sm text-muted">
                        The earliest version kept.
                      </p>
                    ) : !currentDiff ? (
                      <Spinner size="sm" />
                    ) : currentDiff.error !== undefined ? (
                      <p className="text-sm text-danger">{currentDiff.error}</p>
                    ) : (
                      <DiffSummary diff={currentDiff.data} />
                    )}
                  </section>

                  {!current ? (
                    <div className="flex items-center justify-center py-10">
                      <Spinner size="lg" />
                    </div>
                  ) : current.error !== undefined ? (
                    <Alert status="danger">
                      <Alert.Indicator />
                      <Alert.Content>
                        <Alert.Description>{current.error}</Alert.Description>
                      </Alert.Content>
                    </Alert>
                  ) : (
                    <BlockNoteEditor
                      key={current.version}
                      initialMarkdown={current.data.content}
                      initialJson={current.data.contentJson}
                      onChange={() => {}}
                      editable={false}
                    />
                  )}
                </div>
              </div>
            )}
          </Modal.Body>
          <Modal.Footer>
            {confirming ? (
              <>
                <p className="mr-auto text-sm text-muted">
                  Replace the document with this version? The current content
                  stays in history.
                </p>
                <Button
                  variant="secondary"
                  isDisabled={restoring}
                  onPress={() => setConfirming(false)}
                >
                  Cancel
                </Button>
                <Button variant="primary" isPending={restoring} onPress={restore}>
                  {restoring ? "Restoring..." : "Restore"}
                </Button>
              </>
            ) : (
              <>
                <Button slot="close" variant="secondary">
                  Close
                </Button>
                {canRestore && (
                  <Button
                    variant="primary"
                    isDisabled={!current?.data}
                    onPress={() => setConfirming(true)}
                  >
                    Restore this version
                  </Button>
                )}
              </>
            )}
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
