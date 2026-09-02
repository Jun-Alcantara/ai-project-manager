"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  Alert,
  Button,
  FieldError,
  Input,
  Label,
  Modal,
  Spinner,
  TextField,
} from "@heroui/react";
import {
  ChevronRightIcon,
  DocumentTextIcon,
  FolderIcon,
  PencilSquareIcon,
  PlusIcon,
  ShareIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import { api, type Document, type DocumentFolder } from "@/lib/api";
import { ShareDialog } from "@/components/documents/share-dialog";
import { AccessChip } from "@/components/documents/access-chip";

function initials(firstName: string, lastName: string): string {
  return `${firstName?.[0] ?? ""}${lastName?.[0] ?? ""}`.toUpperCase();
}

export default function FolderPage() {
  const params = useParams<{ id: string; folderId: string }>();
  const router = useRouter();
  const projectId = params.id;
  const folderId = params.folderId;

  const [folders, setFolders] = useState<DocumentFolder[]>([]);
  const [docs, setDocs] = useState<Document[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [isRenameOpen, setIsRenameOpen] = useState(false);
  const [renameName, setRenameName] = useState("");
  const [renameSubmitting, setRenameSubmitting] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);

  const loadAll = useCallback(async () => {
    const [folderData, docData] = await Promise.all([
      api.projects.listFolders(projectId),
      api.projects.listDocuments(projectId),
    ]);
    setFolders(folderData);
    setDocs(docData);
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const [folderData, docData] = await Promise.all([
          api.projects.listFolders(projectId),
          api.projects.listDocuments(projectId),
        ]);
        if (!cancelled) {
          setFolders(folderData);
          setDocs(docData);
        }
      } catch (err) {
        if (!cancelled) {
          setGlobalError(
            err instanceof Error ? err.message : "Failed to load folder",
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
  }, [projectId]);

  const folder = folders.find((f) => f.id === folderId) ?? null;
  const isOwner = folder?.accessLevel === "owner";
  const canEditFolder = folder?.accessLevel === "owner" || folder?.accessLevel === "edit";
  const folderDocs = docs.filter((d) => d.folderId === folderId);

  const openRename = () => {
    if (!folder) return;
    setRenameName(folder.name);
    setRenameError(null);
    setIsRenameOpen(true);
  };

  const handleRename = async () => {
    if (!renameName.trim()) {
      setRenameError("Please enter a folder name.");
      return;
    }
    setRenameSubmitting(true);
    setRenameError(null);
    try {
      await api.projects.updateFolder(projectId, folderId, {
        name: renameName.trim(),
      });
      await loadAll();
      setIsRenameOpen(false);
    } catch (err) {
      setRenameError(
        err instanceof Error ? err.message : "Failed to rename folder",
      );
    } finally {
      setRenameSubmitting(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    setGlobalError(null);
    try {
      await api.projects.removeFolder(projectId, folderId);
      router.push(`/projects/${projectId}/documents`);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to delete folder",
      );
      setIsDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  const createDocHere = async () => {
    try {
      const doc = await api.projects.createDocument(projectId, {
        title: "Untitled",
        folderId,
      });
      router.push(`/projects/${projectId}/documents/${doc.id}`);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to create document",
      );
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  if (!folder) {
    return (
      <div className="flex flex-col gap-4">
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>
              You don&apos;t have access to this folder.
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

  return (
    <div className="flex flex-col gap-6">
      <nav className="flex items-center gap-1 text-sm text-muted">
        <Link
          href={`/projects/${projectId}/documents`}
          className="hover:text-foreground"
        >
          Documents
        </Link>
        <ChevronRightIcon aria-hidden="true" className="size-3.5" />
        <span className="truncate text-foreground">{folder.name}</span>
      </nav>

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="rounded-lg bg-surface-secondary p-2">
            <FolderIcon aria-hidden="true" className="size-5 text-muted" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold text-foreground">
              {folder.name}
            </h1>
            <div className="mt-1 flex items-center gap-2">
              <AccessChip level={folder.accessLevel} />
              <span className="text-sm text-muted">
                {isOwner
                  ? "Yours"
                  : `Shared by ${folder.owner?.firstName ?? ""} ${folder.owner?.lastName ?? ""}`}
              </span>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {canEditFolder && (
            <Button
              variant="primary"
              className="gap-1.5"
              onPress={createDocHere}
            >
              <PlusIcon aria-hidden="true" className="size-4" />
              New Document
            </Button>
          )}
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
                isIconOnly
                aria-label="Rename folder"
                className="text-muted"
                onPress={openRename}
              >
                <PencilSquareIcon aria-hidden="true" className="size-4" />
              </Button>
              <Button
                variant="ghost"
                isIconOnly
                aria-label="Delete folder"
                className="text-muted hover:text-danger"
                onPress={() => setIsDeleteOpen(true)}
              >
                <TrashIcon aria-hidden="true" className="size-4" />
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

      {folderDocs.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted">
          No documents in this folder yet.
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {folderDocs.map((doc) => {
            const docIsOwner = doc.accessLevel === "owner";
            return (
              <Link
                key={doc.id}
                href={`/projects/${projectId}/documents/${doc.id}`}
                className="flex items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2.5 transition-colors hover:border-accent/40"
              >
                <DocumentTextIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted"
                />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                  {doc.title}
                </span>
                <span className="hidden shrink-0 items-center gap-1.5 sm:flex">
                  <span className="size-5 rounded-full bg-surface-secondary text-center text-[10px] leading-5 text-muted">
                    {initials(
                      doc.owner?.firstName ?? "",
                      doc.owner?.lastName ?? "",
                    )}
                  </span>
                  <span className="text-xs text-muted">
                    {docIsOwner
                      ? "You"
                      : `${doc.owner?.firstName ?? ""} ${doc.owner?.lastName ?? ""}`}
                  </span>
                </span>
                <AccessChip level={doc.accessLevel} />
              </Link>
            );
          })}
        </div>
      )}

      <Modal.Backdrop
        isOpen={isRenameOpen}
        onOpenChange={(open) => {
          setIsRenameOpen(open);
          if (!open) setRenameError(null);
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-default text-foreground">
                <PencilSquareIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Rename folder</Modal.Heading>
            </Modal.Header>
            <Modal.Body>
              <TextField
                fullWidth
                name="name"
                value={renameName}
                onChange={(value) => {
                  setRenameName(value);
                  if (renameError) setRenameError(null);
                }}
                isInvalid={!!renameError}
              >
                <Label>Name</Label>
                <Input className="border border-border" autoComplete="off" />
                {renameError && <FieldError>{renameError}</FieldError>}
              </TextField>
            </Modal.Body>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={renameSubmitting}>
                Cancel
              </Button>
              <Button
                variant="primary"
                isPending={renameSubmitting}
                onPress={handleRename}
              >
                {renameSubmitting ? "Saving..." : "Rename Folder"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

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
              <Modal.Heading>Delete folder</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                &ldquo;{folder.name}&rdquo; can only be deleted when it&apos;s
                empty — move or delete its documents first.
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
                {deleting ? "Deleting..." : "Delete Folder"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      {isShareOpen && (
        <ShareDialog
          projectId={projectId}
          resource={{ kind: "folder", id: folderId }}
          isOpen
          onOpenChange={setIsShareOpen}
          onChange={loadAll}
        />
      )}
    </div>
  );
}
