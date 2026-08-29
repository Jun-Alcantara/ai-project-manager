---
name: kanban
description: Guide for using the kanban board in AI Project Manager. Use when the user asks to view, manage, or organize kanban boards, columns, or tasks.
disable-model-invocation: false
---

# Kanban Board Management

Use the `kanban_manage` MCP tool to manage kanban boards for the linked project in AI Project Manager.

## Finding a task: search before you enumerate

When you need to *find* something rather than act on a task you already have,
reach for `search_tasks` first. `get_board` returns every task on a board in
full, so using it to hunt for a topic burns context on cards you will not read.

`search_tasks` matches on meaning, not keywords, and hands back the specific
passage that matched:

| Argument          | Default | Notes                                                        |
| ----------------- | ------- | ------------------------------------------------------------ |
| `query`           | —       | Required. Describe the concept in natural language.           |
| `limit`           | 8       | Max 25.                                                       |
| `boardId`         | —       | Omit to search every board in the project.                    |
| `includeComments` | true    | Set false to search only the ticket bodies.                   |
| `minScore`        | 0.3     | Raise if results are loose, lower if an expected match misses. |

Each result carries a `reference`, so the follow-up is `kanban_manage` with
`get_task` for the ones worth reading in full.

Two fields in the response change what you should say:

- **`indexedTaskCount: 0`** — the project has nothing indexed, which is *not*
  the same as "no such task". Indexing is manual: a person clicks **Embed** on
  a card in the web UI. Tell the user that rather than reporting the task
  missing.
- **`stale: true`** on a result — that ticket was edited after it was indexed,
  so the passage may be out of date. Pull the current version with `get_task`
  before relying on it.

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
| `create_task`   | `boardId`, `columnId`, `title`, optional `description`, `technicalNotes`, `branch`, `position`, `parentTaskId`, `epicName` | Create task in a column — pass `parentTaskId` to nest it as a subtask, `epicName` to file it under an epic |
| `update_task`   | task identity                                     | Update task title, description, technical notes, branch, blocker, or epic |
| `move_task`     | task identity, `columnId`, optional `position`      | Move task to different column — bottom of it if `position` is omitted |
| `delete_task`   | `boardId`, `taskId`                                 | Delete a task                     |
| `get_task`      | task identity                                     | Get task with its comments, subtasks, and the board and columns it lives on |

### Epics

| Action        | Requires                                       | Description                                     |
| ------------- | ---------------------------------------------- | ----------------------------------------------- |
| `list_epics`    | —                                              | Get the project's epics (name, colour, description, `taskCount`) |
| `create_epic`   | `name`, optional `color`, `description`            | Create an epic — returns the existing one if the name is taken |

### Comments

| Action           | Requires                                | Description          |
| ---------------- | --------------------------------------- | -------------------- |
| `create_comment`   | task identity, `content`                  | Add comment to task  |

There is no separate action for reading or deleting comments — use `get_task`,
which returns the task with all of its comments.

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

## Epics

An epic is a body of work larger than one card — "the billing rewrite",
"onboarding v2". Three things follow from what it is:

- **It belongs to the project, not a board.** One epic gathers tasks from every
  board, the way a blocker can point at a task on any board.
- **It is not a card.** It never sits in a column and never moves through a
  workflow. There is no "the epic is done" — only its tasks have a status.
- **It is independent of subtasks.** A task can be in an epic *and* have
  subtasks of its own, and a subtask can be filed into an epic directly.

File a task with `epicName` on `create_task` or `update_task`, naming the epic
as a human would — `"Billing rewrite"`, matched without regard to case. Pass an
empty string to take the task out of its epic. A name that matches nothing is
rejected, and the error lists the epics that do exist.

**Call `list_epics` before you create one.** `create_epic` is idempotent by
name, so running the same instruction twice will not leave two — but "Billing
rewrite" and "Billing overhaul" are two epics, and only a human can tell you
they were meant to be one. Only create an epic when nothing that exists fits.

The optional `color` is one of `slate`, `violet`, `blue`, `cyan`, `green`,
`amber`, `orange`, `pink`. It defaults to `slate`; there is no reason to set it
unless the user asked for a particular colour.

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
