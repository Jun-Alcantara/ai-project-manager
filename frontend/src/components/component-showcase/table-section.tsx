"use client";

import type { Selection, SortDescriptor } from "@heroui/react";

import { Checkbox, Chip, Input, Label, ListBox, Pagination, Select, Table, TextField } from "@heroui/react";
import { useMemo, useState } from "react";
import { Block } from "./helpers";

interface User {
  id: number;
  name: string;
  role: string;
  status: "Active" | "On Leave" | "Inactive";
  email: string;
}

const users: User[] = [
  { id: 1, name: "Kate Moore", role: "CEO", status: "Active", email: "kate@acme.com" },
  { id: 2, name: "John Smith", role: "CTO", status: "Active", email: "john@acme.com" },
  { id: 3, name: "Sara Johnson", role: "CMO", status: "On Leave", email: "sara@acme.com" },
  { id: 4, name: "Michael Brown", role: "CFO", status: "Inactive", email: "michael@acme.com" },
  { id: 5, name: "Emily Davis", role: "Product Manager", status: "Active", email: "emily@acme.com" },
  { id: 6, name: "Davis Wilson", role: "Lead Designer", status: "Active", email: "davis@acme.com" },
  { id: 7, name: "Olivia Martinez", role: "Frontend Engineer", status: "Inactive", email: "olivia@acme.com" },
  { id: 8, name: "James Taylor", role: "Backend Engineer", status: "Active", email: "james@acme.com" },
  { id: 9, name: "Sophia Anderson", role: "QA Engineer", status: "On Leave", email: "sophia@acme.com" },
  { id: 10, name: "Liam Thomas", role: "DevOps Engineer", status: "Active", email: "liam@acme.com" },
  { id: 11, name: "Lucas Martinez", role: "Product Manager", status: "Active", email: "lucas@acme.com" },
  { id: 12, name: "Emma Johnson", role: "Frontend Engineer", status: "Inactive", email: "emma@acme.com" },
];

const statusColorMap: Record<User["status"], "success" | "warning" | "danger"> = {
  Active: "success",
  "On Leave": "warning",
  Inactive: "danger",
};

function BasicTable() {
  return (
    <Table>
      <Table.ScrollContainer>
        <Table.Content aria-label="Team members" className="min-w-[600px]">
          <Table.Header>
            <Table.Column isRowHeader>Name</Table.Column>
            <Table.Column>Role</Table.Column>
            <Table.Column>Status</Table.Column>
            <Table.Column>Email</Table.Column>
          </Table.Header>
          <Table.Body>
            {users.map((user) => (
              <Table.Row key={user.id} id={user.id}>
                <Table.Cell>{user.name}</Table.Cell>
                <Table.Cell>{user.role}</Table.Cell>
                <Table.Cell>
                  <Chip color={statusColorMap[user.status]} size="sm" variant="soft">
                    {user.status}
                  </Chip>
                </Table.Cell>
                <Table.Cell>{user.email}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
    </Table>
  );
}

function SortableTable() {
  const [sortDescriptor, setSortDescriptor] = useState<SortDescriptor>({
    column: "name",
    direction: "ascending",
  });

  const sortedUsers = useMemo(() => {
    return [...users].sort((a, b) => {
      const col = sortDescriptor.column as keyof User;
      let cmp = String(a[col]).localeCompare(String(b[col]));
      if (sortDescriptor.direction === "descending") cmp *= -1;
      return cmp;
    });
  }, [sortDescriptor]);

  return (
    <Table>
      <Table.ScrollContainer>
        <Table.Content
          aria-label="Sortable team members"
          className="min-w-[600px]"
          sortDescriptor={sortDescriptor}
          onSortChange={setSortDescriptor}
        >
          <Table.Header>
            <Table.Column allowsSorting isRowHeader id="name">
              {({ sortDirection }) => (
                <Table.SortableColumnHeader sortDirection={sortDirection}>
                  Name
                </Table.SortableColumnHeader>
              )}
            </Table.Column>
            <Table.Column allowsSorting id="role">
              {({ sortDirection }) => (
                <Table.SortableColumnHeader sortDirection={sortDirection}>
                  Role
                </Table.SortableColumnHeader>
              )}
            </Table.Column>
            <Table.Column allowsSorting id="status">
              {({ sortDirection }) => (
                <Table.SortableColumnHeader sortDirection={sortDirection}>
                  Status
                </Table.SortableColumnHeader>
              )}
            </Table.Column>
            <Table.Column allowsSorting id="email">
              {({ sortDirection }) => (
                <Table.SortableColumnHeader sortDirection={sortDirection}>
                  Email
                </Table.SortableColumnHeader>
              )}
            </Table.Column>
          </Table.Header>
          <Table.Body>
            {sortedUsers.map((user) => (
              <Table.Row key={user.id} id={user.id}>
                <Table.Cell>{user.name}</Table.Cell>
                <Table.Cell>{user.role}</Table.Cell>
                <Table.Cell>{user.status}</Table.Cell>
                <Table.Cell>{user.email}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
    </Table>
  );
}

function SelectionTable() {
  const [selectedKeys, setSelectedKeys] = useState<Selection>(new Set());

  return (
    <div className="flex flex-col gap-3">
      <Table>
        <Table.ScrollContainer>
          <Table.Content
            aria-label="Selectable team members"
            className="min-w-[600px]"
            selectedKeys={selectedKeys}
            selectionMode="multiple"
            onSelectionChange={setSelectedKeys}
          >
            <Table.Header>
              <Table.Column className="pr-0">
                <Checkbox aria-label="Select all" slot="selection">
                  <Checkbox.Content>
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                  </Checkbox.Content>
                </Checkbox>
              </Table.Column>
              <Table.Column isRowHeader>Name</Table.Column>
              <Table.Column>Role</Table.Column>
              <Table.Column>Status</Table.Column>
              <Table.Column>Email</Table.Column>
            </Table.Header>
            <Table.Body>
              {users.map((user) => (
                <Table.Row key={user.id} id={user.id}>
                  <Table.Cell className="pr-0">
                    <Checkbox
                      aria-label={`Select ${user.name}`}
                      slot="selection"
                      variant="secondary"
                    >
                      <Checkbox.Content>
                        <Checkbox.Control>
                          <Checkbox.Indicator />
                        </Checkbox.Control>
                      </Checkbox.Content>
                    </Checkbox>
                  </Table.Cell>
                  <Table.Cell>{user.name}</Table.Cell>
                  <Table.Cell>{user.role}</Table.Cell>
                  <Table.Cell>{user.status}</Table.Cell>
                  <Table.Cell>{user.email}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Content>
        </Table.ScrollContainer>
      </Table>
      <p className="text-sm text-muted">
        Selected:{" "}
        <span className="font-medium">
          {selectedKeys === "all"
            ? "All"
            : selectedKeys.size > 0
              ? Array.from(selectedKeys).join(", ")
              : "None"}
        </span>
      </p>
    </div>
  );
}

function ToolbarTable() {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState<number>(5);

  const filtered = useMemo(() => {
    if (!search) return users;
    const q = search.toLowerCase();
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
    );
  }, [search]);

  const totalPages = Math.ceil(filtered.length / rowsPerPage);
  const pages = Array.from({ length: totalPages }, (_, i) => i + 1);
  const start = (page - 1) * rowsPerPage + 1;
  const end = Math.min(page * rowsPerPage, filtered.length);

  const paginated = useMemo(() => {
    const pStart = (page - 1) * rowsPerPage;
    return filtered.slice(pStart, pStart + rowsPerPage);
  }, [filtered, page, rowsPerPage]);

  const columns = [
    { id: "name", label: "Name" },
    { id: "role", label: "Role" },
    { id: "status", label: "Status" },
    { id: "email", label: "Email" },
  ];

  return (
    <Table>
      <div className="flex items-center justify-between gap-3 px-1 pt-4 pb-3">
        <div className="flex items-center gap-2">
          <Label className="text-sm text-muted whitespace-nowrap">Show</Label>
          <Select
            className="w-[80px]"
            defaultSelectedKey={5}
            onSelectionChange={(key) => {
              setRowsPerPage(Number(key));
              setPage(1);
            }}
          >
            <Select.Trigger>
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                <ListBox.Item id={5} textValue="5">5</ListBox.Item>
                <ListBox.Item id={10} textValue="10">10</ListBox.Item>
                <ListBox.Item id={15} textValue="15">15</ListBox.Item>
              </ListBox>
            </Select.Popover>
          </Select>
          <Label className="text-sm text-muted whitespace-nowrap">rows</Label>
        </div>

        <TextField name="table-search" className="w-[240px] shrink-0" value={search} onChange={(v) => { setSearch(v); setPage(1); }}>
          <Input placeholder="Search users..." className="border border-border" />
        </TextField>
      </div>

      <Table.ScrollContainer>
        <Table.Content aria-label="Users with toolbar" className="min-w-[600px]">
          <Table.Header>
            {columns.map((col) => (
              <Table.Column key={col.id} id={col.id} isRowHeader={col.id === "name"}>
                {col.label}
              </Table.Column>
            ))}
          </Table.Header>
          <Table.Body>
            {paginated.map((user) => (
              <Table.Row key={user.id} id={user.id}>
                <Table.Cell>{user.name}</Table.Cell>
                <Table.Cell>{user.role}</Table.Cell>
                <Table.Cell>
                  <Chip color={statusColorMap[user.status]} size="sm" variant="soft">
                    {user.status}
                  </Chip>
                </Table.Cell>
                <Table.Cell>{user.email}</Table.Cell>
              </Table.Row>
            ))}
            {paginated.length === 0 && (
              <Table.Row>
                <Table.Cell colSpan={4}>No results found.</Table.Cell>
              </Table.Row>
            )}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>

      {totalPages > 1 && (
        <Table.Footer>
          <Pagination size="sm">
            <Pagination.Summary>
              {start} to {end} of {filtered.length} results
            </Pagination.Summary>
            <Pagination.Content>
              <Pagination.Item>
                <Pagination.Previous isDisabled={page === 1} onPress={() => setPage((p) => Math.max(1, p - 1))}>
                  <Pagination.PreviousIcon />
                  Prev
                </Pagination.Previous>
              </Pagination.Item>
              {pages.map((p) => (
                <Pagination.Item key={p}>
                  <Pagination.Link isActive={p === page} onPress={() => setPage(p)}>
                    {p}
                  </Pagination.Link>
                </Pagination.Item>
              ))}
              <Pagination.Item>
                <Pagination.Next isDisabled={page === totalPages} onPress={() => setPage((p) => Math.min(totalPages, p + 1))}>
                  Next
                  <Pagination.NextIcon />
                </Pagination.Next>
              </Pagination.Item>
            </Pagination.Content>
          </Pagination>
        </Table.Footer>
      )}
    </Table>
  );
}

export function TablesSection() {
  return (
    <div className="flex flex-col gap-6">
      <Block title="Basic table">
        <BasicTable />
      </Block>
      <Block title="Sortable columns">
        <SortableTable />
      </Block>
      <Block title="Row selection">
        <SelectionTable />
      </Block>
      <Block title="Search, columns &amp; pagination">
        <ToolbarTable />
      </Block>
    </div>
  );
}
