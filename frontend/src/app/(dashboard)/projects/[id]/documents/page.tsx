"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  Alert,
  Button,
  Card,
  FieldError,
  Input,
  Label,
  ListBox,
  Modal,
  Select,
  Spinner,
  TextField,
} from "@heroui/react";
import {
  BookOpenIcon,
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

const ROOT_FOLDER = "__root__";

function initials(firstName: string, lastName: string): string {
  return `${firstName?.[0] ?? ""}${lastName?.[0] ?? ""}`.toUpperCase();
}

export default function DocumentsPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const projectId = params.id;

  const [folders, setFolders] = useState<DocumentFolder[]>([]);
  const [docs, setDocs] = useState<Document[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);

  // New folder
  const [isFolderOpen, setIsFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [folderSubmitting, setFolderSubmitting] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);

  // New document
  const [isDocOpen, setIsDocOpen] = useState(false);
  const [docTitle, setDocTitle] = useState("");
  const [docFolderId, setDocFolderId] = useState<string>(ROOT_FOLDER);
  const [docSubmitting, setDocSubmitting] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);

  // Rename / delete folder
  const [folderToRename, setFolderToRename] = useState<DocumentFolder | null>(null);
  const [renameName, setRenameName] = useState("");
  const [renameSubmitting, setRenameSubmitting] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [folderToDelete, setFolderToDelete] = useState<DocumentFolder | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Share
  const [shareFor, setShareFor] = useState<DocumentFolder | null>(null);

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
            err instanceof Error ? err.message : "Failed to load documents",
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

  const openCreateFolder = () => {
    setFolderName("");
    setFolderError(null);
    setIsFolderOpen(true);
  };

  const handleCreateFolder = async () => {
    if (!folderName.trim()) {
      setFolderError("Please enter a folder name.");
      return;
    }
    setFolderSubmitting(true);
    setFolderError(null);
    try {
      await api.projects.createFolder(projectId, { name: folderName.trim() });
      await loadAll();
      setIsFolderOpen(false);
    } catch (err) {
      setFolderError(
        err instanceof Error ? err.message : "Failed to create folder",
      );
    } finally {
      setFolderSubmitting(false);
    }
  };

  const openCreateDoc = () => {
    setDocTitle("");
    setDocFolderId(ROOT_FOLDER);
    setDocError(null);
    setIsDocOpen(true);
  };

  const handleCreateDoc = async () => {
    if (!docTitle.trim()) {
      setDocError("Please enter a document title.");
      return;
    }
    setDocSubmitting(true);
    setDocError(null);
    try {
      const doc = await api.projects.createDocument(projectId, {
        title: docTitle.trim(),
        folderId: docFolderId === ROOT_FOLDER ? undefined : docFolderId,
      });
      setIsDocOpen(false);
      router.push(`/projects/${projectId}/documents/${doc.id}`);
    } catch (err) {
      setDocError(
        err instanceof Error ? err.message : "Failed to create document",
      );
    } finally {
      setDocSubmitting(false);
    }
  };

  const openRename = (folder: DocumentFolder) => {
    setFolderToRename(folder);
    setRenameName(folder.name);
    setRenameError(null);
  };

  const handleRename = async () => {
    if (!folderToRename) return;
    if (!renameName.trim()) {
      setRenameError("Please enter a folder name.");
      return;
    }
    setRenameSubmitting(true);
    setRenameError(null);
    try {
      await api.projects.updateFolder(projectId, folderToRename.id, {
        name: renameName.trim(),
      });
      await loadAll();
      setFolderToRename(null);
    } catch (err) {
      setRenameError(
        err instanceof Error ? err.message : "Failed to rename folder",
      );
    } finally {
      setRenameSubmitting(false);
    }
  };

  const handleDeleteFolder = async () => {
    if (!folderToDelete) return;
    setDeleting(true);
    setGlobalError(null);
    try {
      await api.projects.removeFolder(projectId, folderToDelete.id);
      await loadAll();
      setFolderToDelete(null);
    } catch (err) {
      setGlobalError(
        err instanceof Error ? err.message : "Failed to delete folder",
      );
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

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Documents</h1>
          <p className="mt-1 text-sm text-muted">
            Write notes and specs. Private to you until you share them.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="secondary"
            className="gap-1.5"
            onPress={openCreateFolder}
          >
            <FolderIcon aria-hidden="true" className="size-4" />
            New Folder
          </Button>
          <Button variant="primary" className="gap-1.5" onPress={openCreateDoc}>
            <PlusIcon aria-hidden="true" className="size-4" />
            New Document
          </Button>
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

      {folders.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-medium text-muted">Folders</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {folders.map((folder) => {
              const isOwner = folder.accessLevel === "owner";
              return (
                <Card key={folder.id} className="gradient-border-hover p-0">
                  <div className="flex items-start gap-3 p-5">
                    <Link
                      href={`/projects/${projectId}/documents/folder/${folder.id}`}
                      className="flex min-w-0 flex-1 items-start gap-3"
                    >
                      <div className="rounded-lg bg-surface-secondary p-2">
                        <FolderIcon
                          aria-hidden="true"
                          className="size-5 text-muted"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground">
                          {folder.name}
                        </p>
                        <div className="mt-1 flex items-center gap-2">
                          <AccessChip level={folder.accessLevel} />
                          <span className="truncate text-xs text-muted">
                            {isOwner
                              ? "Yours"
                              : `Shared by ${folder.owner?.firstName ?? ""} ${folder.owner?.lastName ?? ""}`}
                          </span>
                        </div>
                      </div>
                    </Link>
                    {isOwner && (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          isIconOnly
                          aria-label={`Share ${folder.name}`}
                          className="text-muted"
                          onPress={() => setShareFor(folder)}
                        >
                          <ShareIcon aria-hidden="true" className="size-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          isIconOnly
                          aria-label={`Rename ${folder.name}`}
                          className="text-muted"
                          onPress={() => openRename(folder)}
                        >
                          <PencilSquareIcon aria-hidden="true" className="size-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          isIconOnly
                          aria-label={`Delete ${folder.name}`}
                          className="text-muted hover:text-danger"
                          onPress={() => setFolderToDelete(folder)}
                        >
                          <TrashIcon aria-hidden="true" className="size-4" />
                        </Button>
                      </div>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-medium text-muted">Documents</h2>
        {docs.length === 0 ? (
          <Card className="p-8">
            <Card.Content className="flex flex-col items-center gap-3 text-center">
              <div className="rounded-full bg-surface-secondary p-3">
                <BookOpenIcon aria-hidden="true" className="size-6 text-muted" />
              </div>
              <Card.Title className="text-lg">No documents yet</Card.Title>
              <Card.Description>
                Create your first document — it stays private until you share
                it.
              </Card.Description>
              <Button
                variant="primary"
                className="mt-2 gap-1.5"
                onPress={openCreateDoc}
              >
                <PlusIcon aria-hidden="true" className="size-4" />
                New Document
              </Button>
            </Card.Content>
          </Card>
        ) : (
          <div className="flex flex-col gap-2">
            {docs.map((doc) => {
              const isOwner = doc.accessLevel === "owner";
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
                      {isOwner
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
      </section>

      {/* New folder */}
      <Modal.Backdrop
        isOpen={isFolderOpen}
        onOpenChange={(open) => {
          setIsFolderOpen(open);
          if (!open) setFolderError(null);
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-default text-foreground">
                <FolderIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Create a folder</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                Folders group documents and let you share them all at once.
              </p>
            </Modal.Header>
            <Modal.Body>
              <TextField
                fullWidth
                name="name"
                value={folderName}
                onChange={(value) => {
                  setFolderName(value);
                  if (folderError) setFolderError(null);
                }}
                isInvalid={!!folderError}
              >
                <Label>Name</Label>
                <Input
                  placeholder="Design docs"
                  className="border border-border"
                  autoComplete="off"
                />
                {folderError && <FieldError>{folderError}</FieldError>}
              </TextField>
            </Modal.Body>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={folderSubmitting}>
                Cancel
              </Button>
              <Button
                variant="primary"
                isPending={folderSubmitting}
                onPress={handleCreateFolder}
              >
                {folderSubmitting ? "Creating..." : "Create Folder"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      {/* New document */}
      <Modal.Backdrop
        isOpen={isDocOpen}
        onOpenChange={(open) => {
          setIsDocOpen(open);
          if (!open) setDocError(null);
        }}
      >
        <Modal.Container placement="center">
          <Modal.Dialog className="sm:max-w-md">
            <Modal.CloseTrigger />
            <Modal.Header>
              <Modal.Icon className="bg-default text-foreground">
                <DocumentTextIcon aria-hidden="true" className="size-5" />
              </Modal.Icon>
              <Modal.Heading>Create a document</Modal.Heading>
              <p className="mt-1.5 text-sm leading-5 text-muted">
                Private to you by default — share it when it&apos;s ready.
              </p>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-4">
              <TextField
                fullWidth
                name="title"
                value={docTitle}
                onChange={(value) => {
                  setDocTitle(value);
                  if (docError) setDocError(null);
                }}
                isInvalid={!!docError}
              >
                <Label>Title</Label>
                <Input
                  placeholder="Untitled"
                  className="border border-border"
                  autoComplete="off"
                />
                {docError && <FieldError>{docError}</FieldError>}
              </TextField>
              <div className="flex flex-col gap-1.5">
                <Label>Folder</Label>
                <Select
                  aria-label="Folder"
                  selectedKey={docFolderId}
                  onSelectionChange={(key) => setDocFolderId(String(key))}
                >
                  <Select.Trigger>
                    <Select.Value />
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      <ListBox.Item id={ROOT_FOLDER} textValue="No folder">
                        <span className="text-muted">No folder</span>
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                      {folders.map((folder) => (
                        <ListBox.Item
                          key={folder.id}
                          id={folder.id}
                          textValue={folder.name}
                        >
                          {folder.name}
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>
              </div>
            </Modal.Body>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={docSubmitting}>
                Cancel
              </Button>
              <Button
                variant="primary"
                isPending={docSubmitting}
                onPress={handleCreateDoc}
              >
                {docSubmitting ? "Creating..." : "Create Document"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      {/* Rename folder */}
      <Modal.Backdrop
        isOpen={!!folderToRename}
        onOpenChange={(open) => {
          if (!open) setFolderToRename(null);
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
                <Input
                  className="border border-border"
                  autoComplete="off"
                />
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

      {/* Delete folder */}
      <Modal.Backdrop
        isOpen={!!folderToDelete}
        onOpenChange={(open) => {
          if (!open) setFolderToDelete(null);
        }}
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
                &ldquo;{folderToDelete?.name}&rdquo; can only be deleted when
                it&apos;s empty — move or delete its documents first.
              </p>
            </Modal.Header>
            <Modal.Footer>
              <Button slot="close" variant="secondary" isDisabled={deleting}>
                Cancel
              </Button>
              <Button
                variant="danger"
                isPending={deleting}
                onPress={handleDeleteFolder}
              >
                {deleting ? "Deleting..." : "Delete Folder"}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>

      {shareFor && (
        <ShareDialog
          projectId={projectId}
          resource={{ kind: "folder", id: shareFor.id }}
          isOpen
          onOpenChange={(open) => {
            if (!open) setShareFor(null);
          }}
          onChange={loadAll}
        />
      )}
    </div>
  );
}
