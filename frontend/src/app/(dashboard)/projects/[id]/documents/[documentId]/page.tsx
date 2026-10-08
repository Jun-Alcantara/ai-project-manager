"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Alert, Button, Modal, Spinner } from "@heroui/react";
import {
  ArrowLeftIcon,
  ClockIcon,
  DocumentTextIcon,
  ShareIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import type { PartialBlock } from "@blocknote/core";
import {
  api,
  ApiError,
  type DocumentDetail,
  type ProjectMember,
  type ProjectTaskOption,
} from "@/lib/api";
import { useAuth } from "@/contexts/auth-context";
import { MentionSourcesProvider } from "@/contexts/mention-sources-context";
import { diffBlocks } from "@/lib/document-blocks";
import {
  BlockNoteEditor,
  type BlockNoteEditorInstance,
} from "@/components/kanban/blocknote-editor";
import { ShareDialog } from "@/components/documents/share-dialog";
import { HistoryDialog } from "@/components/documents/history-dialog";

const AUTOSAVE_DELAY_MS = 800;

type Props = Record<string, unknown>;

/** A server-side props change: what the save sent, and what it stored. */
interface PropsRewrite {
  before: Props;
  after: Props;
}

interface TreeBlock {
  id: string;
  props?: Props;
  children?: TreeBlock[];
}

/** A copy of the tree with `fn` applied to every block's props. */
function mapProps(
  tree: unknown[],
  fn: (id: string, props: Props) => Props,
): unknown[] {
  return (tree as TreeBlock[]).map((block) => ({
    ...block,
    props: fn(block.id, block.props ?? {}),
    ...(block.children
      ? { children: mapProps(block.children, fn) as TreeBlock[] }
      : {}),
  }));
}

/** Every block's props by id. */
function propsById(tree: unknown[]): Map<string, Props> {
  const out = new Map<string, Props>();
  const walk = (nodes: TreeBlock[]) => {
    for (const node of nodes) {
      out.set(node.id, node.props ?? {});
      walk(node.children ?? []);
    }
  };
  walk(tree as TreeBlock[]);
  return out;
}

/**
 * Only the keys the server changed, and only where `props` still holds the
 * value that was sent — so a prop the user edited since then is left alone.
 */
function changedKeys(props: Props, rewrite: PropsRewrite): Props {
  const out: Props = {};
  for (const [key, value] of Object.entries(rewrite.after)) {
    if (value !== rewrite.before[key] && props[key] === rewrite.before[key]) {
      out[key] = value;
    }
  }
  return out;
}

export default function DocumentEditorPage() {
  const params = useParams<{ id: string; documentId: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const projectId = params.id;
  const documentId = params.documentId;

  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [title, setTitle] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // What the document's `@` and `#` menus offer. Fetched here because this
  // page has no other use for either list — the board already holds both for
  // its pickers, but a document is reached on its own.
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [projectTasks, setProjectTasks] = useState<ProjectTaskOption[]>([]);

  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Bumped to remount the editor on a body that did not come from typing in
  // it — a restored version.
  const [editorKey, setEditorKey] = useState(0);
  const editorRef = useRef<BlockNoteEditorInstance | null>(null);
  // Props the server rewrote on a save, by block id. A save already queued
  // behind that one still carries the old props (a pasted image's base64),
  // and would send them again without this.
  const rewritesRef = useRef<Map<string, PropsRewrite>>(new Map());

  const pendingRef = useRef<{
    title?: string;
    /** The editor's latest block tree, not yet diffed or sent. */
    blocks?: unknown[];
  } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const docRef = useRef<DocumentDetail | null>(null);
  // The body as the server last confirmed it, and each block's version then.
  // A save sends only the difference from this, then moves it forward.
  const savedBlocksRef = useRef<unknown[]>([]);
  const blockVersionsRef = useRef<Record<string, number>>({});
  // Saves run one after another: each diffs against what the one before it
  // stored, so two in flight at once would both send the same new blocks.
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  // Set once a save is refused because someone else changed the same blocks.
  // Autosave stops there rather than retrying into the same conflict.
  const conflictedRef = useRef(false);

  useEffect(() => {
    docRef.current = doc;
  }, [doc]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const data = await api.projects.getDocument(projectId, documentId);
        if (cancelled) return;
        savedBlocksRef.current = data.contentJson;
        blockVersionsRef.current = data.blockVersions;
        conflictedRef.current = false;
        setDoc(data);
        setTitle(data.title);
      } catch (err) {
        if (!cancelled) {
          setGlobalError(
            err instanceof Error ? err.message : "Failed to load document",
          );
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [projectId, documentId]);

  // Separate from the document load, and deliberately quiet: the menus are a
  // convenience, so a reader who cannot list the project's tasks still gets
  // their document rather than an error over it.
  useEffect(() => {
    let cancelled = false;

    async function loadMentionSources() {
      const [people, tasks] = await Promise.all([
        api.projects.members.list(projectId).catch(() => []),
        api.projects.listProjectTasks(projectId).catch(() => []),
      ]);
      if (cancelled) return;
      setMembers(people);
      setProjectTasks(tasks);
    }

    void loadMentionSources();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const saveBlocks = useCallback(
    async (docId: string, staged: unknown[]) => {
      if (conflictedRef.current) return;
      const known = rewritesRef.current;
      const blocks =
        known.size === 0
          ? staged
          : mapProps(staged, (id, props) => {
              const rewrite = known.get(id);
              return rewrite ? { ...props, ...changedKeys(props, rewrite) } : props;
            });
      const ops = diffBlocks(
        savedBlocksRef.current,
        blocks,
        blockVersionsRef.current,
      );
      if (ops.length === 0) return;
      try {
        const result = await api.projects.saveDocumentBlocks(
          projectId,
          docId,
          ops,
        );
        const versions = {
          ...blockVersionsRef.current,
          ...result.blockVersions,
        };
        for (const id of result.deleted) delete versions[id];
        blockVersionsRef.current = versions;

        const rewritten = result.rewritten ?? {};
        if (Object.keys(rewritten).length === 0) {
          savedBlocksRef.current = blocks;
          return;
        }
        // The server stored different props than were sent (a pasted image
        // moved to file storage). Record what it stored as saved, then put the
        // same props in the editor: the two agree again, so the change event
        // that updateBlock fires diffs to nothing and saves nothing.
        const sent = propsById(blocks);
        savedBlocksRef.current = mapProps(
          blocks,
          (id, props) => rewritten[id] ?? props,
        );
        const editor = editorRef.current;
        for (const [id, after] of Object.entries(rewritten)) {
          const rewrite = { before: sent.get(id) ?? {}, after };
          known.set(id, rewrite);
          const live = editor?.getBlock(id);
          if (!editor || !live) continue;
          const patch = changedKeys(live.props as Props, rewrite);
          if (Object.keys(patch).length > 0) {
            editor.updateBlock(id, { props: patch } as PartialBlock);
          }
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          conflictedRef.current = true;
          setGlobalError(
            "Someone else changed this document while you were editing, so " +
              "your latest changes were not saved. Copy anything you need, " +
              "then reload the page to get their version.",
          );
        }
        // Anything else is dropped: autosave is best-effort, and the next
        // edit diffs against the last confirmed save, so it resends this.
      }
    },
    [projectId],
  );

  const flush = useCallback(async () => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!pending) return;
    const current = docRef.current;
    if (!current) return;

    const run = async () => {
      if (pending.title !== undefined) {
        try {
          const updated = await api.projects.updateDocument(
            projectId,
            current.id,
            { title: pending.title },
          );
          setDoc((prev) =>
            prev?.id === updated.id ? { ...prev, ...updated } : prev,
          );
        } catch {
          // Autosave is best-effort; a failed title save is dropped.
        }
      }
      if (pending.blocks) await saveBlocks(current.id, pending.blocks);
    };
    saveChainRef.current = saveChainRef.current.then(run);
    await saveChainRef.current;
  }, [projectId, saveBlocks]);

  const scheduleFlush = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      void flush();
    }, AUTOSAVE_DELAY_MS);
  }, [flush]);

  // The markdown is ignored: the backend rebuilds it from the stored blocks.
  // A document opened and left alone never saves — the diff comes out empty.
  const stageContent = useCallback(
    (_markdown: string, json: unknown[]) => {
      pendingRef.current = { ...pendingRef.current, blocks: json };
      scheduleFlush();
    },
    [scheduleFlush],
  );

  const onTitleChange = (value: string) => {
    setTitle(value);
    pendingRef.current = { ...pendingRef.current, title: value };
    scheduleFlush();
  };

  // Flush whatever is staged when the page is left.
  useEffect(() => {
    const onUnload = () => {
      void flush();
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      void flush();
    };
  }, [flush]);

  const onEditorReady = useCallback((editor: BlockNoteEditorInstance) => {
    editorRef.current = editor;
  }, []);

  /**
   * Save what is staged first, so nothing typed is lost, then restore. Errors
   * (a 409 included) are left to the history dialog to show.
   */
  const handleRestore = async (version: number) => {
    await flush();
    const result = await api.projects.restoreDocumentVersion(
      projectId,
      documentId,
      version,
    );
    pendingRef.current = null;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    savedBlocksRef.current = result.contentJson;
    blockVersionsRef.current = result.blockVersions;
    rewritesRef.current = new Map();
    conflictedRef.current = false;
    editorRef.current = null;
    setDoc(result);
    setTitle(result.title);
    setGlobalError(null);
    setEditorKey((key) => key + 1);
  };

  const handleDelete = async () => {
    setDeleting(true);
    setGlobalError(null);
    try {
      await api.projects.removeDocument(projectId, documentId);
      router.push(`/projects/${projectId}/documents`);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to delete document",
      );
      setIsDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="flex flex-col gap-4">
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>
              {globalError ?? "You don&apos;t have access to this document."}
            </Alert.Description>
          </Alert.Content>
        </Alert>
        <Button
          variant="secondary"
          onPress={() => router.push(`/projects/${projectId}/documents`)}
        >
          Back to documents
        </Button>
      </div>
    );
  }

  const canEdit = doc.accessLevel === "owner" || doc.accessLevel === "edit";
  const isOwner = doc.accessLevel === "owner";

  return (
    <div className="flex flex-col gap-6">
      <nav className="flex items-center gap-1 text-sm text-muted">
        <Link
          href={`/projects/${projectId}/documents`}
          className="inline-flex items-center gap-1 hover:text-foreground"
        >
          <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
          Documents
        </Link>
      </nav>

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          {canEdit ? (
            <input
              aria-label="Document title"
              value={title}
              maxLength={200}
              onChange={(event) => onTitleChange(event.target.value)}
              onBlur={() => {
                void flush();
              }}
              placeholder="Untitled"
              className="w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-2xl font-semibold text-foreground outline-none transition-colors placeholder:text-muted focus:border-border"
            />
          ) : (
            <h1 className="px-2 text-2xl font-semibold text-foreground">
              {title}
            </h1>
          )}
          <p className="mt-1 flex items-center gap-2 text-sm text-muted">
            <DocumentTextIcon aria-hidden="true" className="size-4" />
            {isOwner
              ? "Yours"
              : `Shared by ${doc.owner?.firstName ?? ""} ${doc.owner?.lastName ?? ""}`}{" "}
            · {canEdit ? "Can edit" : "Can view"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="secondary"
            className="gap-1.5"
            onPress={() => setIsHistoryOpen(true)}
          >
            <ClockIcon aria-hidden="true" className="size-4" />
            History
          </Button>
          {isOwner && (
            <>
              <Button
                variant="secondary"
                className="gap-1.5"
                onPress={() => setIsShareOpen(true)}
              >
                <ShareIcon aria-hidden="true" className="size-4" />
                Share
              </Button>
              <Button
                variant="ghost"
                className="gap-1.5 text-muted hover:text-danger"
                onPress={() => setIsDeleteOpen(true)}
              >
                <TrashIcon aria-hidden="true" className="size-4" />
                Delete
              </Button>
            </>
          )}
        </div>
      </header>

      {globalError && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{globalError}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {/* Only around the editor: the history dialog mounts read-only previews
          of its own, which have nothing to type a mention into. */}
      <MentionSourcesProvider
        value={{ projectId, members, tasks: projectTasks, currentUserId: user?.id }}
      >
        <BlockNoteEditor
          key={`${doc.id}:${editorKey}`}
          initialMarkdown={doc.content}
          initialJson={doc.contentJson}
          onChange={stageContent}
          editable={canEdit}
          onEditorReady={onEditorReady}
        />
      </MentionSourcesProvider>

      <Modal.Backdrop
        isOpen={isDeleteOpen}
        onOpenChange={setIsDeleteOpen}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-danger/10 text-danger">
                <TrashIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Delete document</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                &ldquo;{doc.title}&rdquo; will be permanently deleted. This
                can&apos;t be undone.
              </p>
            </Modal.Header>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={deleting}>
                Cancel
              </Button>
              <Button
                variant="danger"
                isPending={deleting}
                onPress={handleDelete}
              >
                {deleting ? "Deleting..." : "Delete Document"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      {isShareOpen && (
        <ShareDialog
          projectId={projectId}
          resource={{ kind: "document", id: documentId }}
          isOpen
          onOpenChange={setIsShareOpen}
        />
      )}

      {isHistoryOpen && (
        <HistoryDialog
          projectId={projectId}
          documentId={documentId}
          isOpen
          onOpenChange={setIsHistoryOpen}
          onRestore={canEdit ? handleRestore : undefined}
        />
      )}
    </div>
  );
}
