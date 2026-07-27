---
name: kanban
description: Guide for using the kanban board in AI Project Manager. Use when the user asks to view, manage, or organize kanban boards, columns, or tasks.
disable-model-invocation: false
---

# Kanban Board Management

Use the `kanban` MCP tool to manage kanban boards for the linked project in AI Project Manager.

## Available actions

| Action        | Requires     | Description                                    |
| ------------- | ------------ | ---------------------------------------------- |
| `list_boards`   | —            | Get all boards with their id, name, description   |
| `get_board`     | `boardId`      | Get a single board with all columns and tasks  |

## Workflows

### Viewing all boards

Call `kanban` with `action: "list_boards"`. Returns a JSON array of boards.

Example response:
```json
{
  "boards": [
    { "id": "uuid-1", "name": "Sprint 1", "description": "Current sprint" },
    { "id": "uuid-2", "name": "Backlog", "description": null }
  ]
}
```

### Viewing a specific board

Call `kanban` with `action: "get_board"` and the `boardId` from `list_boards`. Returns the board with all columns and tasks.

Each column contains its tasks with title, description, position, and creation date.

### Presenting kanban to the user

When showing a board to the user, format it as a structured table:

```
# Board: Sprint 1

## To Do
- [ ] Task title 1
- [ ] Task title 2

## In Progress
- [ ] Task title 3

## Done
- [x] Task title 4
```

Use task IDs when referencing specific tasks for future operations.

## Tips

- Always run `diagnostics` first if the project link might not be set up
- Board and column names are user-defined — don't assume specific naming conventions
- Task descriptions use GitHub-flavored Markdown
