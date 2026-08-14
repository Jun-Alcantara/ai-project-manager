---
name: kanban
description: Guide for using the kanban board in AI Project Manager. Use when the user asks to view, manage, or organize kanban boards, columns, or tasks.
disable-model-invocation: false
---

# Kanban Board Management

Use the `kanban_manage` MCP tool to manage kanban boards for the linked project in AI Project Manager.

## Available actions

### Boards

| Action          | Requires                 | Description                              |
| --------------- | ------------------------ | ---------------------------------------- |
| `list_boards`     | —                        | Get all boards (id, name, description)   |
| `get_board`       | `boardId`                  | Get board with all columns and tasks     |
| `create_board`    | `name`, optional `description` | Create a new board with 3 default columns |
| `update_board`    | `boardId`                  | Rename board or update description       |
| `delete_board`    | `boardId`                  | Delete board and all contents            |

### Columns

| Action          | Requires                        | Description                 |
| --------------- | ------------------------------- | --------------------------- |
| `create_column`   | `boardId`, `name`                   | Add a new column            |
| `update_column`   | `boardId`, `columnId`, `name`         | Rename a column             |
| `delete_column`   | `boardId`, `columnId`                 | Delete column and its tasks |

### Tasks

| Action        | Requires                                        | Description                         |
| ------------- | ----------------------------------------------- | ----------------------------------- |
| `create_task`   | `boardId`, `columnId`, `title`, optional `description`, `technicalNotes`, `branch`, `position`, `parentTaskId` | Create task in a column — pass `parentTaskId` to nest it as a subtask |
| `update_task`   | task identity                                     | Update task title, description, technical notes, or branch |
| `move_task`     | task identity, `columnId`, optional `position`      | Move task to different column — bottom of it if `position` is omitted |
| `delete_task`   | `boardId`, `taskId`                                 | Delete a task                     |
| `get_task`      | task identity                                     | Get task with its comments, subtasks, and the board and columns it lives on |

### Comments

| Action           | Requires                                | Description          |
| ---------------- | --------------------------------------- | -------------------- |
| `create_comment`   | task identity, `content`                  | Add comment to task  |

There is no separate action for reading or deleting comments — use `get_task`,
which returns the task with all of its comments.

### Context documents

| Action            | Requires                                              | Description                              |
| ----------------- | ----------------------------------------------------- | ---------------------------------------- |
| `attach_document` | `boardId`, `taskId`, `title`, `content`               | Write a markdown document onto a task    |
| `list_documents`  | `boardId`, `taskId`                                   | List documents without their bodies      |
| `get_document`    | `boardId`, and `documentId` or (`taskId` + `slug`)    | Read one document in full                |
| `delete_document` | `boardId`, `documentId`                               | Delete a document and its history        |

`attach_document` also takes an optional `slug` (derived from the title when
omitted), a `comment` announcing the document in the task thread, and an
`expectedVersion`.

A context document is where technical detail lives — research, paths, schema
facts, constraints — separate from a ticket body written for stakeholders. It
renders on its own web page rather than in BlockNote, so full GitHub-Flavored
Markdown survives: long content, wide tables, fenced code blocks. Documents are
read-only in the web UI; a person can open and delete one but not edit it.

Each document is filed under a `slug` unique within its task, so a later run
refreshes it instead of stacking duplicates. **Writing to an existing slug
replaces the whole document** — call `get_document` first, merge into what is
there, and send the complete merged text back with the `expectedVersion` you
read. Previous versions are kept, but recovering one is a manual step.

## Identifying a task

Where the table above says *task identity*, the task can be named either way:

| Pass                  | When                                                        |
| --------------------- | ----------------------------------------------------------- |
| `reference`           | The user quoted an id like `APRAS-001`. Resolved across every board in the project, so no `boardId` is needed. |
| `taskId` + `boardId`  | You are working from uuids returned by `get_board`.          |

Every task has a `reference`, assigned at creation from the project's initials
and a running number — "Academe Portal - RFID Attendance System" gives
`APRAS-001`, `APRAS-002`, and so on. It never changes and is never reused, so
it is safe to put in a branch name or a commit message. Show it whenever you
list tasks for a human; they cannot quote a uuid back at you.

## The branch field

`branch` holds the git branch the work for a task lives on — a plain branch
name like `feature/apras-001-rfid-tap`, not a URL and not a remote. Set it when
the branch is cut, and pass an empty string to clear it. The
`/thedevelofurr:implement` command writes it automatically.

## The two halves of a task

A task carries two separate bodies, shown as tabs on its card:

| Field            | Written for                     | Contains                                                          |
| ---------------- | ------------------------------- | ----------------------------------------------------------------- |
| `description`    | whoever decides it gets built   | What must be true and why. No code, no class or table names, no framework vocabulary, no file paths. |
| `technicalNotes` | whoever builds it               | The files and modules involved, what already exists to reuse, constraints and gotchas. |

Every path in `technicalNotes` is **relative to the project root** —
`src/kanban/kanban.service.ts`, never `/home/someone/projects/…`. Whoever reads
the ticket has the repo checked out somewhere else, and an absolute path leaks
one machine's layout. The same goes for localhost URLs and personal directory
names.

## Writing descriptions and comments

Task bodies and comments are displayed in a **BlockNote** rich-text
editor. Send them as GitHub-Flavored Markdown — BlockNote parses that markdown
into blocks, so anything outside the supported syntax (raw HTML, footnotes,
nested tables, LaTeX) is dropped or flattened into plain text.

| Element      | Write it as                                        |
| ------------ | -------------------------------------------------- |
| Headings     | `# H1` … `###### H6` — prefer `##`/`###` in a body  |
| Emphasis     | `**bold**`, `_italic_`, `~~strike~~`, `` `code` ``  |
| Code block   | Fenced, with a language tag: ` ```typescript `      |
| Bullet list  | `- item`                                            |
| Numbered     | `1. item`                                           |
| Checklist    | `- [ ] todo` / `- [x] done`                         |
| Table        | `\| Col A \| Col B \|` with a `\|---\|---\|` separator |
| Blockquote   | `> quoted text`                                     |
| Link / image | `[label](url)` / `![alt](url)`                      |
| Divider      | `---`                                               |

Guidelines:

- Give every non-trivial task a structured description: a short overview
  paragraph, then `##` sections such as Overview, Acceptance Criteria, Notes.
- Use checklists for acceptance criteria and action items — they stay checkable
  in the editor.
- Use tables for structured data (endpoints, config values, options) and fenced
  code blocks with a language for snippets, commands, and terminal output.
- Leave a blank line between blocks; the parser needs it to close a list or
  paragraph.
- For a short or trivial task a couple of plain sentences is fine — don't
  over-format.

## Workflows

### Viewing all boards

Call `kanban_manage` with `action: "list_boards"`. Example response:
```json
{
  "boards": [
    { "id": "uuid-1", "name": "Sprint 1", "description": "Current sprint" },
    { "id": "uuid-2", "name": "Backlog", "description": null }
  ]
}
```

### Viewing a board

Call `kanban_manage` with `action: "get_board"` and the `boardId`. Returns the board with all columns and tasks.

### Creating a board

Call `kanban_manage` with `action: "create_board"`, `name`, and optional `description`. Three default columns (To Do, In Progress, Done) are created automatically.

### Creating a task

Call `kanban_manage` with `action: "create_task"`, `boardId`, `columnId`, and `title`. The `description` and `technicalNotes` are optional — see [The two halves of a task](#the-two-halves-of-a-task) for which goes where, and [Writing descriptions and comments](#writing-descriptions-and-comments) for the format. Send both in the one call rather than patching notes on afterwards.

### Moving a task

Call `kanban_manage` with `action: "move_task"`, `boardId`, `taskId`, `columnId`, and `position`. Use 0 for top position, or get the current board to find the next position.

### Presenting kanban to the user

When showing a board, format it as a structured table:

```
# Board: Sprint 1

## To Do
- [ ] APRAS-001  Task title 1
- [ ] APRAS-004  Task title 2

## In Progress
- [ ] APRAS-002  Task title 3

## Done
- [x] APRAS-003  Task title 4
```

Lead with the reference — it is the id a person can quote back at you, and the
one that ends up in branch names and commit messages.

## Tips

- Always run `diagnostics` first if the project link might not be set up
- Show the `reference` whenever you list tasks, and accept one wherever the user
  gives you one — `get_task`, `update_task`, `move_task` and `create_comment`
  all take it in place of `taskId`
- Board and column names are user-defined, don't assume naming conventions
- Task bodies and comments render in a BlockNote editor — write them as
  GitHub-Flavored Markdown, see [Writing descriptions and comments](#writing-descriptions-and-comments)
- Keep the technical detail out of `description` and in `technicalNotes`, with
  every path relative to the project root
- When creating a task at a specific position, examine the current board first to pick the right index
- Deleting a board deletes all columns and tasks — warn the user before deleting
