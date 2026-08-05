"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import {
  Alert,
  Avatar,
  Button,
  Card,
  Checkbox,
  Chip,
  Input,
  Label,
  ListBox,
  Select,
  Spinner,
  Tabs,
  TextField,
} from "@heroui/react";
import {
  CheckIcon,
  ClipboardIcon,
  LinkIcon,
  ShieldCheckIcon,
  TrashIcon,
} from "@heroicons/react/24/outline";
import {
  api,
  type CreateInviteInput,
  type ModuleDefinition,
  type ModuleKey,
  type ProjectInvite,
  type ProjectMember,
  type ProjectMemberRole,
  type Role,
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

/**
 * Column widths for a person's row, shared by the header and the rows so the
 * two role controls line up under their labels. Without the labels the pair of
 * dropdowns is unreadable — they look interchangeable and are not.
 */
const PERSON_ROW = "md:grid md:grid-cols-[1fr_11rem_9rem_5rem] md:items-center md:gap-3";

export default function ProjectMembersPage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;
  const { user, refresh } = useAuth();

  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [invites, setInvites] = useState<ProjectInvite[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [modules, setModules] = useState<ModuleDefinition[]>([]);
  const [savingRoleId, setSavingRoleId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [role, setRole] = useState<ProjectMemberRole>("member");
  const [accessRoleId, setAccessRoleId] = useState<string>("");
  const [expiry, setExpiry] = useState("7");
  const [uses, setUses] = useState("1");
  const [note, setNote] = useState("");

  // A Super Admin outranks project ownership — the backend lets them through
  // the same owner-only endpoints, so the page has to offer the controls.
  const isSuperAdmin = user?.isSuperAdmin ?? false;
  const isOwner = useMemo(
    () =>
      isSuperAdmin ||
      members.some((m) => m.userId === user?.id && m.role === "owner"),
    [members, user?.id, isSuperAdmin],
  );

  // Super Admin is deliberately absent: an invite link can be forwarded, so
  // full access has to be granted deliberately from the People tab instead.
  const invitableRoles = useMemo(
    () => roles.filter((r) => !r.isSuperAdmin),
    [roles],
  );

  const currentUserId = user?.id;
  const activeInvites = invites.filter((i) => i.status === "active").length;

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const [memberList, roleList, moduleList] = await Promise.all([
          api.projects.members.list(projectId),
          api.roles.list(),
          api.roles.modules(),
        ]);
        if (cancelled) return;
        setMembers(memberList);
        setRoles(roleList);
        setModules(moduleList);
        setAccessRoleId(
          (prev) =>
            prev ||
            roleList.find((r) => r.key === "developer")?.id ||
            roleList.find((r) => !r.isSuperAdmin)?.id ||
            "",
        );

        // Invite links are owner-only, so only fetch them when we are one.
        const viewerIsOwner =
          isSuperAdmin ||
          memberList.some(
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
  }, [projectId, currentUserId, isSuperAdmin]);

  async function handleCreateInvite() {
    setIsCreating(true);
    setError(null);
    try {
      const payload: CreateInviteInput = {
        role,
        expiresInDays: EXPIRY_OPTIONS.find((o) => o.id === expiry)?.days,
        maxUses: USES_OPTIONS.find((o) => o.id === uses)?.maxUses,
      };
      if (accessRoleId) payload.accessRoleId = accessRoleId;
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

  /** Move a person onto a different access role, account-wide. */
  async function handleAccessRoleChange(
    member: ProjectMember,
    nextRoleId: string,
  ) {
    if (member.globalRoleId === nextRoleId) return;

    const previous = members;
    const nextRole = roles.find((r) => r.id === nextRoleId);
    setMembers((prev) =>
      prev.map((m) =>
        m.userId === member.userId
          ? {
              ...m,
              globalRoleId: nextRoleId,
              globalRoleKey: nextRole?.key ?? null,
              globalRoleName: nextRole?.name ?? null,
            }
          : m,
      ),
    );

    try {
      await api.roles.assign(member.userId, nextRoleId);
      setRoles(await api.roles.list());
      // Demoting yourself changes your own sidebar on the spot.
      if (member.userId === user?.id) await refresh();
    } catch (err) {
      setMembers(previous);
      setError(
        err instanceof Error ? err.message : "Failed to change access role",
      );
    }
  }

  /** Tick or untick one module for one role. */
  async function handlePermissionToggle(role: Role, module: ModuleKey) {
    const next = role.permissions.includes(module)
      ? role.permissions.filter((key) => key !== module)
      : [...role.permissions, module];

    setSavingRoleId(role.id);
    setError(null);
    try {
      const updated = await api.roles.updatePermissions(role.id, next);
      setRoles((prev) => prev.map((r) => (r.id === role.id ? updated : r)));
      if (user?.roleId === role.id) await refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update permissions",
      );
    } finally {
      setSavingRoleId(null);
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
        <h1 className="text-2xl font-semibold text-foreground">Users</h1>
        <p className="mt-1 text-sm text-muted">
          Who is on this project, what they can open, and the links that let new
          people in.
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

      <Tabs defaultSelectedKey="people">
        <Tabs.List>
          <Tabs.Tab id="people">People ({members.length})</Tabs.Tab>
          {isOwner && (
            <Tabs.Tab id="invites">Invite links ({activeInvites})</Tabs.Tab>
          )}
          <Tabs.Tab id="roles">Roles &amp; access</Tabs.Tab>
        </Tabs.List>

        {/* ------------------------------------------------------------ people */}
        <Tabs.Panel id="people" className="pt-4">
          <Card>
            <Card.Content className="p-0">
              <div
                className={`${PERSON_ROW} hidden border-b border-border px-4 py-2.5 text-xs font-medium text-muted`}
              >
                <span>Person</span>
                <span>Access role</span>
                <span>Project role</span>
                <span />
              </div>

              <ul className="divide-y divide-border">
                {members.map((member) => (
                  <li
                    key={member.id}
                    className={`${PERSON_ROW} flex flex-col gap-3 px-4 py-3`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar size="sm">
                        <Avatar.Fallback>{initials(member)}</Avatar.Fallback>
                      </Avatar>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {member.firstName} {member.lastName}
                          {member.userId === user?.id && (
                            <span className="ml-1 text-xs text-muted">
                              (you)
                            </span>
                          )}
                        </p>
                        <p className="truncate text-xs text-muted">
                          {member.email}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="w-24 shrink-0 text-xs text-muted md:hidden">
                        Access role
                      </span>
                      {isSuperAdmin ? (
                        <Select
                          className="min-w-0 flex-1 md:w-full"
                          aria-label={`Access role for ${member.email}`}
                          selectedKey={member.globalRoleId ?? undefined}
                          onSelectionChange={(key) =>
                            handleAccessRoleChange(member, String(key))
                          }
                        >
                          <Select.Trigger>
                            <Select.Value />
                            <Select.Indicator />
                          </Select.Trigger>
                          <Select.Popover>
                            <ListBox>
                              {roles.map((r) => (
                                <ListBox.Item
                                  key={r.id}
                                  id={r.id}
                                  textValue={r.name}
                                >
                                  {r.name}
                                  <ListBox.ItemIndicator />
                                </ListBox.Item>
                              ))}
                            </ListBox>
                          </Select.Popover>
                        </Select>
                      ) : (
                        <Chip color="accent" size="sm" variant="soft">
                          {member.globalRoleName ?? "No role"}
                        </Chip>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="w-24 shrink-0 text-xs text-muted md:hidden">
                        Project role
                      </span>
                      {isOwner ? (
                        <Select
                          className="min-w-0 flex-1 md:w-full"
                          aria-label={`Project role for ${member.email}`}
                          selectedKey={member.role}
                          onSelectionChange={(key) =>
                            handleRoleChange(
                              member,
                              String(key) as ProjectMemberRole,
                            )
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
                    </div>

                    <div className="md:text-right">
                      {isOwner && member.userId !== user?.id && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="gap-1.5 text-muted hover:text-danger"
                          onPress={() => handleRemoveMember(member)}
                        >
                          <TrashIcon aria-hidden="true" className="size-4" />
                          <span className="md:hidden">Remove</span>
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </Card.Content>
          </Card>

          <p className="mt-3 text-xs text-muted">
            <strong className="font-medium text-foreground">Access role</strong>{" "}
            decides which modules a person can open, and applies to them
            everywhere.{" "}
            <strong className="font-medium text-foreground">Project role</strong>{" "}
            is local to this project — owners can rename it, manage members and
            issue invites, provided their access role includes those modules.
          </p>
        </Tabs.Panel>

        {/* ----------------------------------------------------------- invites */}
        {isOwner && (
          <Tabs.Panel id="invites" className="flex flex-col gap-4 pt-4">
            <Card>
              <Card.Header>
                <Card.Title className="flex items-center gap-2">
                  <LinkIcon aria-hidden="true" className="size-5" />
                  New invite link
                </Card.Title>
                <Card.Description>
                  Send it to someone. They sign up through it and land in this
                  project only.
                </Card.Description>
              </Card.Header>
              <Card.Content className="flex flex-col gap-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Select
                    selectedKey={accessRoleId}
                    onSelectionChange={(key) => setAccessRoleId(String(key))}
                  >
                    <Label>Access role</Label>
                    <Select.Trigger>
                      <Select.Value />
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        {invitableRoles.map((r) => (
                          <ListBox.Item key={r.id} id={r.id} textValue={r.name}>
                            {r.name}
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                    <p className="mt-1 text-xs text-muted">
                      Which modules they land with. Only applies to people
                      creating a new account — anyone who already has one keeps
                      the role they have.
                    </p>
                  </Select>

                  <Select
                    selectedKey={role}
                    onSelectionChange={(key) =>
                      setRole(String(key) as ProjectMemberRole)
                    }
                  >
                    <Label>Project role</Label>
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
                    <p className="mt-1 text-xs text-muted">
                      Owners can manage this project — but only if their access
                      role includes the matching modules.
                    </p>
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
                    Generate link
                  </Button>
                </div>
              </Card.Content>
            </Card>

            <Card>
              <Card.Header>
                <Card.Title>Existing links</Card.Title>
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
                            <Chip color="accent" size="sm" variant="soft">
                              {invite.accessRoleName ?? "Developer"}
                            </Chip>
                            <Chip color="default" size="sm" variant="soft">
                              {invite.role}
                            </Chip>
                            <span className="text-xs text-muted">
                              {invite.useCount}
                              {invite.maxUses != null
                                ? `/${invite.maxUses}`
                                : ""}{" "}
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
                                <CheckIcon
                                  aria-hidden="true"
                                  className="size-4"
                                />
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
          </Tabs.Panel>
        )}

        {/* ------------------------------------------------------------- roles */}
        <Tabs.Panel id="roles" className="pt-4">
          <Card>
            <Card.Header>
              <Card.Title className="flex items-center gap-2">
                <ShieldCheckIcon aria-hidden="true" className="size-5" />
                Module access by role
              </Card.Title>
              <Card.Description>
                Roles are account-wide, so a change here follows that person into
                every project.
                {isSuperAdmin
                  ? " Super Admin always holds everything and cannot be narrowed."
                  : " Only a Super Admin can change these."}
              </Card.Description>
            </Card.Header>
            <Card.Content>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[34rem] border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      <th className="py-2 pr-4 text-left font-medium text-foreground">
                        Module
                      </th>
                      {roles.map((r) => (
                        <th
                          key={r.id}
                          className="w-32 px-3 py-2 text-center font-medium text-foreground"
                        >
                          {r.name}
                          <span className="block text-xs font-normal text-muted">
                            {r.userCount}{" "}
                            {r.userCount === 1 ? "person" : "people"}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {modules.map((module) => (
                      <tr
                        key={module.key}
                        className="border-b border-border/60 last:border-0"
                      >
                        <td className="py-3 pr-4 align-top">
                          <span className="text-foreground">
                            {module.label}
                          </span>
                          <span className="mt-0.5 block max-w-md text-xs text-muted">
                            {module.description}
                          </span>
                        </td>
                        {roles.map((r) => (
                          <td key={r.id} className="px-3 py-3 align-top">
                            <div className="flex justify-center">
                              <Checkbox
                                isSelected={r.permissions.includes(module.key)}
                                isDisabled={
                                  !isSuperAdmin ||
                                  r.isSuperAdmin ||
                                  savingRoleId === r.id
                                }
                                aria-label={`${module.label} for ${r.name}`}
                                onChange={() =>
                                  handlePermissionToggle(r, module.key)
                                }
                              >
                                <Checkbox.Content>
                                  <Checkbox.Control>
                                    <Checkbox.Indicator />
                                  </Checkbox.Control>
                                </Checkbox.Content>
                              </Checkbox>
                            </div>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card.Content>
          </Card>
        </Tabs.Panel>
      </Tabs>
    </div>
  );
}
