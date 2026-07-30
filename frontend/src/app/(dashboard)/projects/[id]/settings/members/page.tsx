"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import {
  Alert,
  Avatar,
  Button,
  Card,
  Chip,
  Input,
  Label,
  ListBox,
  Select,
  Spinner,
  TextField,
} from "@heroui/react";
import {
  CheckIcon,
  ClipboardIcon,
  LinkIcon,
  TrashIcon,
  UserGroupIcon,
} from "@heroicons/react/24/outline";
import {
  api,
  type CreateInviteInput,
  type ProjectInvite,
  type ProjectMember,
  type ProjectMemberRole,
} from "@/lib/api";
import { useAuth } from "@/contexts/auth-context";

const EXPIRY_OPTIONS = [
  { id: "never", label: "Never expires", days: undefined },
  { id: "1", label: "1 day", days: 1 },
  { id: "7", label: "7 days", days: 7 },
  { id: "30", label: "30 days", days: 30 },
];

const USES_OPTIONS = [
  { id: "1", label: "One person", maxUses: 1 },
  { id: "5", label: "Up to 5 people", maxUses: 5 },
  { id: "unlimited", label: "Unlimited", maxUses: undefined },
];

const STATUS_STYLES: Record<
  ProjectInvite["status"],
  { label: string; color: "success" | "default" | "warning" | "danger" }
> = {
  active: { label: "Active", color: "success" },
  revoked: { label: "Revoked", color: "danger" },
  expired: { label: "Expired", color: "warning" },
  used_up: { label: "Fully used", color: "default" },
};

function initials(member: ProjectMember) {
  return `${member.firstName.charAt(0)}${member.lastName.charAt(0)}`.toUpperCase();
}

export default function ProjectMembersPage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;
  const { user } = useAuth();

  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [invites, setInvites] = useState<ProjectInvite[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [role, setRole] = useState<ProjectMemberRole>("member");
  const [expiry, setExpiry] = useState("7");
  const [uses, setUses] = useState("1");
  const [note, setNote] = useState("");

  const isOwner = useMemo(
    () => members.some((m) => m.userId === user?.id && m.role === "owner"),
    [members, user?.id],
  );

  const currentUserId = user?.id;

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const memberList = await api.projects.members.list(projectId);
        if (cancelled) return;
        setMembers(memberList);

        // Invite links are owner-only, so only fetch them when we are one.
        const viewerIsOwner = memberList.some(
          (m) => m.userId === currentUserId && m.role === "owner",
        );
        const inviteList = viewerIsOwner
          ? await api.projects.invites.list(projectId)
          : [];
        if (!cancelled) setInvites(inviteList);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Failed to load members",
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
  }, [projectId, currentUserId]);

  async function handleCreateInvite() {
    setIsCreating(true);
    setError(null);
    try {
      const payload: CreateInviteInput = {
        role,
        expiresInDays: EXPIRY_OPTIONS.find((o) => o.id === expiry)?.days,
        maxUses: USES_OPTIONS.find((o) => o.id === uses)?.maxUses,
      };
      if (note.trim()) payload.note = note.trim();

      const invite = await api.projects.invites.create(projectId, payload);
      setInvites((prev) => [invite, ...prev]);
      setNote("");
      await handleCopy(invite);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create invite");
    } finally {
      setIsCreating(false);
    }
  }

  async function handleCopy(invite: ProjectInvite) {
    try {
      await navigator.clipboard.writeText(invite.url);
      setCopiedId(invite.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard can be blocked (e.g. non-secure origin) — the link is visible.
    }
  }

  async function handleRevoke(invite: ProjectInvite) {
    if (!confirm("Revoke this invite link? Anyone holding it loses access.")) {
      return;
    }
    try {
      await api.projects.invites.revoke(projectId, invite.id);
      setInvites((prev) =>
        prev.map((i) =>
          i.id === invite.id
            ? { ...i, status: "revoked", revokedAt: new Date().toISOString() }
            : i,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke invite");
    }
  }

  async function handleRemoveMember(member: ProjectMember) {
    if (
      !confirm(
        `Remove ${member.firstName} ${member.lastName} from this project?`,
      )
    ) {
      return;
    }
    try {
      await api.projects.members.remove(projectId, member.userId);
      setMembers((prev) => prev.filter((m) => m.userId !== member.userId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove member");
    }
  }

  async function handleRoleChange(
    member: ProjectMember,
    nextRole: ProjectMemberRole,
  ) {
    if (member.role === nextRole) return;
    try {
      const updated = await api.projects.members.updateRole(
        projectId,
        member.userId,
        nextRole,
      );
      setMembers((prev) =>
        prev.map((m) => (m.userId === member.userId ? { ...m, ...updated } : m)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update role");
    }
  }

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold text-foreground">
          User management
        </h1>
        <p className="mt-1 text-sm text-muted">
          Invite people to this project and manage who has access.
        </p>
      </header>

      {error && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{error}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}

      {isOwner && (
        <Card>
          <Card.Header>
            <Card.Title className="flex items-center gap-2">
              <LinkIcon aria-hidden="true" className="size-5" />
              Invite link
            </Card.Title>
            <Card.Description>
              Generate a link and send it to someone. They sign up through it and
              land in this project only.
            </Card.Description>
          </Card.Header>
          <Card.Content className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <Select
                selectedKey={role}
                onSelectionChange={(key) =>
                  setRole(String(key) as ProjectMemberRole)
                }
              >
                <Label>Role</Label>
                <Select.Trigger>
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    <ListBox.Item id="member" textValue="Member">
                      Member
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                    <ListBox.Item id="owner" textValue="Owner">
                      Owner
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  </ListBox>
                </Select.Popover>
              </Select>

              <Select
                selectedKey={expiry}
                onSelectionChange={(key) => setExpiry(String(key))}
              >
                <Label>Expires</Label>
                <Select.Trigger>
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {EXPIRY_OPTIONS.map((option) => (
                      <ListBox.Item
                        key={option.id}
                        id={option.id}
                        textValue={option.label}
                      >
                        {option.label}
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
              </Select>

              <Select
                selectedKey={uses}
                onSelectionChange={(key) => setUses(String(key))}
              >
                <Label>Usable by</Label>
                <Select.Trigger>
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    {USES_OPTIONS.map((option) => (
                      <ListBox.Item
                        key={option.id}
                        id={option.id}
                        textValue={option.label}
                      >
                        {option.label}
                        <ListBox.ItemIndicator />
                      </ListBox.Item>
                    ))}
                  </ListBox>
                </Select.Popover>
              </Select>
            </div>

            <TextField value={note} onChange={setNote}>
              <Label>Note (optional)</Label>
              <Input
                placeholder="e.g. Designer — Maria"
                className="border border-border"
              />
            </TextField>

            <div>
              <Button
                variant="primary"
                className="gap-1.5"
                isPending={isCreating}
                onPress={handleCreateInvite}
              >
                <LinkIcon aria-hidden="true" className="size-4" />
                Generate invite link
              </Button>
            </div>
          </Card.Content>
        </Card>
      )}

      {isOwner && (
        <Card>
          <Card.Header>
            <Card.Title>Invite links</Card.Title>
          </Card.Header>
          <Card.Content>
            {invites.length === 0 ? (
              <p className="text-sm text-muted">
                No invite links yet. Generate one above.
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {invites.map((invite) => {
                  const status = STATUS_STYLES[invite.status];
                  return (
                    <li
                      key={invite.id}
                      className="flex flex-col gap-2 rounded-lg border border-border bg-surface-secondary/40 p-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Chip color={status.color} size="sm" variant="soft">
                          {status.label}
                        </Chip>
                        <Chip color="default" size="sm" variant="soft">
                          {invite.role}
                        </Chip>
                        <span className="text-xs text-muted">
                          {invite.useCount}
                          {invite.maxUses != null ? `/${invite.maxUses}` : ""}{" "}
                          used
                          {invite.expiresAt
                            ? ` · expires ${new Date(invite.expiresAt).toLocaleDateString()}`
                            : " · no expiry"}
                        </span>
                        {invite.note && (
                          <span className="text-xs text-muted">
                            · {invite.note}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <code className="min-w-0 flex-1 truncate rounded bg-surface px-2 py-1.5 text-xs text-foreground">
                          {invite.url}
                        </code>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="gap-1.5"
                          onPress={() => handleCopy(invite)}
                        >
                          {copiedId === invite.id ? (
                            <CheckIcon aria-hidden="true" className="size-4" />
                          ) : (
                            <ClipboardIcon
                              aria-hidden="true"
                              className="size-4"
                            />
                          )}
                          {copiedId === invite.id ? "Copied" : "Copy"}
                        </Button>
                        {invite.status === "active" && (
                          <Button
                            size="sm"
                            variant="danger-soft"
                            onPress={() => handleRevoke(invite)}
                          >
                            Revoke
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card.Content>
        </Card>
      )}

      <Card>
        <Card.Header>
          <Card.Title className="flex items-center gap-2">
            <UserGroupIcon aria-hidden="true" className="size-5" />
            Members ({members.length})
          </Card.Title>
        </Card.Header>
        <Card.Content>
          <ul className="flex flex-col divide-y divide-border">
            {members.map((member) => (
              <li
                key={member.id}
                className="flex flex-wrap items-center gap-3 py-3"
              >
                <Avatar size="sm">
                  <Avatar.Fallback>{initials(member)}</Avatar.Fallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">
                    {member.firstName} {member.lastName}
                    {member.userId === user?.id && (
                      <span className="ml-1 text-xs text-muted">(you)</span>
                    )}
                  </p>
                  <p className="truncate text-xs text-muted">{member.email}</p>
                </div>

                {isOwner ? (
                  <Select
                    className="w-36"
                    selectedKey={member.role}
                    onSelectionChange={(key) =>
                      handleRoleChange(member, String(key) as ProjectMemberRole)
                    }
                  >
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        <ListBox.Item id="member" textValue="Member">
                          Member
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                        <ListBox.Item id="owner" textValue="Owner">
                          Owner
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      </ListBox>
                    </Select.Popover>
                  </Select>
                ) : (
                  <Chip color="default" size="sm" variant="soft">
                    {member.role}
                  </Chip>
                )}

                {isOwner && member.userId !== user?.id && (
                  <Button
                    size="sm"
                    variant="danger-soft"
                    className="gap-1.5"
                    onPress={() => handleRemoveMember(member)}
                  >
                    <TrashIcon aria-hidden="true" className="size-4" />
                    Remove
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card.Content>
      </Card>
    </div>
  );
}
