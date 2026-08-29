"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Alert, Button, Modal, Spinner } from "@heroui/react";
import {
  ArrowLeftIcon,
  DocumentTextIcon,
  ShareIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { api, type DocumentDetail } from "@/lib/api";
import { BlockNoteEditor } from "@/components/kanban/blocknote-editor";
import { ShareDialog } from "@/components/documents/share-dialog";

const AUTOSAVE_DELAY_MS = 800;

export default function DocumentEditorPage() {
  const params = useParams<{ id: string; documentId: string }>();
  const router = useRouter();
  const projectId = params.id;
  const documentId = params.documentId;

  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [title, setTitle] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const pendingRef = useRef<{
    title?: string;
    content?: { markdown: string; json: unknown[] };
  } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const docRef = useRef<DocumentDetail | null>(null);

  useEffect(() => {
    docRef.current = doc;
  }, [doc]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const data = await api.projects.getDocument(projectId, documentId);
        if (cancelled) return;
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

    try {
      const payload: {
        title?: string;
        content?: string;
        contentJson?: unknown[];
      } = {};
      if (pending.title !== undefined) payload.title = pending.title;
      if (pending.content) {
        payload.content = pending.content.markdown.trim();
        payload.contentJson = pending.content.json;
      }
      const updated = await api.projects.updateDocument(
        projectId,
        current.id,
        payload,
      );
      setDoc((prev) =>
        prev?.id === updated.id ? { ...prev, ...updated } : prev,
      );
    } catch {
      // Autosave is best-effort; a failed flush is dropped rather than retried.
    }
  }, [projectId]);

  const scheduleFlush = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      void flush();
    }, AUTOSAVE_DELAY_MS);
  }, [flush]);

  // A document opened and left alone must not mark itself dirty. The editor
  // suppresses its hydration-change, and this guard catches anything else.
  const stageContent = useCallback(
    (markdown: string, json: unknown[]) => {
      const current = docRef.current;
      const storedJson = current?.contentJson ?? null;
      const unchanged =
        !!current &&
        markdown.trim() === (current.content ?? "") &&
        (storedJson
          ? JSON.stringify(json) === JSON.stringify(storedJson)
          : true);
      if (unchanged) return;
      pendingRef.current = { ...pendingRef.current, content: { markdown, json } };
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
        {isOwner && (
          <div className="flex shrink-0 items-center gap-2">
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
          </div>
        )}
      </header>

      {globalError && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{globalError}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      <BlockNoteEditor
        key={doc.id}
        initialMarkdown={doc.content}
        initialJson={doc.contentJson}
        onChange={stageContent}
        editable={canEdit}
      />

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
    </div>
  );
}
