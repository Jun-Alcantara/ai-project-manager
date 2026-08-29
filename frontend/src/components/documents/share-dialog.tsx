"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Avatar,
  Button,
  ListBox,
  Modal,
  Select,
  Spinner,
} from "@heroui/react";
import {
  PlusIcon,
  TrashIcon,
  UserPlusIcon,
} from "@heroicons/react/24/outline";
import {
  api,
  type DocumentShare,
  type ProjectMember,
  type ShareRole,
} from "@/lib/api";
import { useAuth } from "@/contexts/auth-context";

interface ShareDialogProps {
  projectId: string;
  resource: { kind: "document" | "folder"; id: string };
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a share list mutation so the parent can refresh access levels. */
  onChange?: () => void;
}

function initials(firstName: string, lastName: string): string {
  return `${firstName?.[0] ?? ""}${lastName?.[0] ?? ""}`.toUpperCase();
}

function memberName(member: { firstName: string; lastName: string }): string {
  return `${member.firstName} ${member.lastName}`.trim();
}

/**
 * The owner's share manager for a document or a folder. Sharing grants view or
 * edit — delete is never shareable, so it is not offered here. Re-sharing an
 * already-shared member with a different role updates their role in place
 * (POST doubles as set-role).
 */
export function ShareDialog({
  projectId,
  resource,
  isOpen,
  onOpenChange,
  onChange,
}: ShareDialogProps) {
  const { user } = useAuth();
  // The dialog is mounted fresh each time it is opened (parents render it
  // conditionally), so initial state is the "loading" state — no synchronous
  // setState needed on mount.
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [shares, setShares] = useState<DocumentShare[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [candidateId, setCandidateId] = useState<string>("");
  const [role, setRole] = useState<ShareRole>("view");
  const [submitting, setSubmitting] = useState(false);

  const refresh = useCallback(async () => {
    const data =
      resource.kind === "document"
        ? await api.projects.listDocumentShares(projectId, resource.id)
        : await api.projects.listFolderShares(projectId, resource.id);
    setShares(data);
    onChange?.();
  }, [projectId, resource.kind, resource.id, onChange]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    async function load() {
      try {
        const [memberData, shareData] = await Promise.all([
          api.projects.members.list(projectId),
          resource.kind === "document"
            ? api.projects.listDocumentShares(projectId, resource.id)
            : api.projects.listFolderShares(projectId, resource.id),
        ]);
        if (cancelled) return;
        setMembers(memberData);
        setShares(shareData);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load shares");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [isOpen, projectId, resource.kind, resource.id]);

  const sharedIds = new Set(shares.map((s) => s.userId));
  const candidates = members.filter((m) => m.userId !== user?.id && !sharedIds.has(m.userId));

  const addShare = async () => {
    if (!candidateId) return;
    setSubmitting(true);
    setError(null);
    try {
      if (resource.kind === "document") {
        await api.projects.createDocumentShare(projectId, resource.id, {
          userId: candidateId,
          role,
        });
      } else {
        await api.projects.createFolderShare(projectId, resource.id, {
          userId: candidateId,
          role,
        });
      }
      setCandidateId("");
      setRole("view");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to share");
    } finally {
      setSubmitting(false);
    }
  };

  const changeRole = async (share: DocumentShare, newRole: ShareRole) => {
    setError(null);
    try {
      if (resource.kind === "document") {
        await api.projects.createDocumentShare(projectId, resource.id, {
          userId: share.userId,
          role: newRole,
        });
      } else {
        await api.projects.createFolderShare(projectId, resource.id, {
          userId: share.userId,
          role: newRole,
        });
      }
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update role");
    }
  };

  const removeShare = async (share: DocumentShare) => {
    setError(null);
    try {
      if (resource.kind === "document") {
        await api.projects.removeDocumentShare(
          projectId,
          resource.id,
          share.userId,
        );
      } else {
        await api.projects.removeFolderShare(
          projectId,
          resource.id,
          share.userId,
        );
      }
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove share");
    }
  };

  const roleSelect = (
    value: ShareRole,
    onValue: (role: ShareRole) => void,
    ariaLabel: string,
  ) => (
    <Select
      aria-label={ariaLabel}
      selectedKey={value}
      onSelectionChange={(key) => onValue(String(key) as ShareRole)}
    >
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          <ListBox.Item id="view" textValue="Can view">
            Can view
            <ListBox.ItemIndicator />
          </ListBox.Item>
          <ListBox.Item id="edit" textValue="Can edit">
            Can edit
            <ListBox.ItemIndicator />
          </ListBox.Item>
        </ListBox>
      </Select.Popover>
    </Select>
  );

  return (
    <Modal.Backdrop
      isOpen={isOpen}
      onOpenChange={(open) => {
        onOpenChange(open);
        if (!open) setError(null);
      }}
    >
      <Modal.Container placement="center">
        <Modal.Dialog className="sm:max-w-lg">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="bg-default text-foreground">
              <UserPlusIcon aria-hidden="true" className="size-5" />
            </Modal.Icon>
            <Modal.Heading>
              {resource.kind === "document" ? "Share document" : "Share folder"}
            </Modal.Heading>
            <p className="mt-1.5 text-sm leading-5 text-muted">
              People you share with can {`view or edit`} — only you can delete.
            </p>
          </Modal.Header>
          <Modal.Body>
            {loading ? (
              <div className="flex items-center justify-center py-10">
                <Spinner size="lg" />
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                {error && (
                  <Alert status="danger">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Description>{error}</Alert.Description>
                    </Alert.Content>
                  </Alert>
                )}

                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Select
                      aria-label="Member to share with"
                      placeholder="Choose a member"
                      selectedKey={candidateId || undefined}
                      onSelectionChange={(key) => setCandidateId(String(key))}
                    >
                      <Select.Trigger>
                        <Select.Value />
                        <Select.Indicator />
                      </Select.Trigger>
                      <Select.Popover>
                        <ListBox>
                          {candidates.length === 0 && (
                            <ListBox.Item id="__none__" textValue="No one left to share with">
                              <span className="text-muted">No one left to share with</span>
                            </ListBox.Item>
                          )}
                          {candidates.map((member) => (
                            <ListBox.Item
                              key={member.userId}
                              id={member.userId}
                              textValue={memberName(member)}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <Avatar size="sm" className="size-5 shrink-0 text-[10px]">
                                  <Avatar.Fallback>
                                    {initials(member.firstName, member.lastName)}
                                  </Avatar.Fallback>
                                </Avatar>
                                <span className="truncate">
                                  {memberName(member)}
                                  <span className="ml-1 text-xs text-muted">
                                    {member.email}
                                  </span>
                                </span>
                              </span>
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          ))}
                        </ListBox>
                      </Select.Popover>
                    </Select>
                  </div>
                  <div className="shrink-0">
                    {roleSelect(role, setRole, "Role for the new share")}
                  </div>
                  <Button
                    variant="primary"
                    isIconOnly
                    aria-label="Add share"
                    isDisabled={!candidateId}
                    isPending={submitting}
                    onPress={addShare}
                  >
                    <PlusIcon aria-hidden="true" className="size-4" />
                  </Button>
                </div>

                {shares.length === 0 ? (
                  <p className="text-sm text-muted">
                    Not shared with anyone yet. Private to you by default.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {shares.map((share) => (
                      <li
                        key={share.id}
                        className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2"
                      >
                        <Avatar size="sm" className="size-6 shrink-0 text-[10px]">
                          <Avatar.Fallback>
                            {initials(share.user.firstName, share.user.lastName)}
                          </Avatar.Fallback>
                        </Avatar>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-foreground">
                            {share.user.firstName} {share.user.lastName}
                          </p>
                          <p className="truncate text-xs text-muted">
                            {share.user.email}
                          </p>
                        </div>
                        <div className="shrink-0">
                          {roleSelect(share.role, (r) => changeRole(share, r), `Role for ${share.user.email}`)}
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          isIconOnly
                          aria-label={`Remove ${share.user.email}`}
                          className="shrink-0 text-muted hover:text-danger"
                          onPress={() => removeShare(share)}
                        >
                          <TrashIcon aria-hidden="true" className="size-4" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Modal.Body>
          <Modal.Footer>
            <Button slot="close" variant="secondary">
              Done
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
