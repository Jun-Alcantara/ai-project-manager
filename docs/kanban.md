# Kanban Feature

Per-project kanban board feature with drag-and-drop column and task management. Built with `@hello-pangea/dnd` (React 19), HeroUI v3, and NestJS/TypeORM.

---

## Architecture overview

```
┌─────────────┐     REST/JSON      ┌──────────────┐     TypeORM      ┌──────────┐
│   Next.js    │ ◄────────────────► │   NestJS     │ ◄──────────────► │ Postgres │
│  frontend    │   JWT Bearer      │   backend    │   synchronize    │          │
│ (port 3000)  │                   │  (port 3001) │                  │          │
└──────┬───────┘                   └──────┬───────┘                  └──────────┘
       │                                  │
       │  @hello-pangea/dnd               │  fractional position
       │  optimistic updates              │  midpoint insertion
       ▼                                  ▼
  DragDropContext                     position: double
  Droppable (COLUMN type)            _r_ea_eca_ _r_eb_ecb_
  Droppable (TASK type)
```

A board belongs to one project. Each board has columns; each column holds tasks. Ordering uses **fractional `double precision` positions** — a drag move updates only the moved item (one row), no bulk reindex.

---

## Data model

### `kanban_boards`

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` PK | auto-generated |
| `projectId` | `uuid` FK → `projects.id` | cascading delete |
| `name` | `varchar` | required, max 100 chars |
| `description` | `text` | nullable |
| `createdAt` | `timestamptz` | auto |
| `updatedAt` | `timestamptz` | auto |

### `kanban_columns`

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` PK | auto-generated |
| `boardId` | `uuid` FK → `kanban_boards.id` | cascading delete |
| `name` | `varchar` | required, max 100 chars |
| `position` | `double precision` | fractional ordering |
| `createdAt` | `timestamptz` | auto |
| `updatedAt` | `timestamptz` | auto |

### `kanban_tasks`

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` PK | auto-generated |
| `boardId` | `uuid` FK → `kanban_boards.id` | cascading delete |
| `columnId` | `uuid` FK → `kanban_columns.id` | cascading delete |
| `epicId` | `uuid` FK → `kanban_epics.id` | nullable, **SET NULL** — deleting an epic ungroups its tasks, it does not delete them |
| `title` | `varchar` | required, max 200 chars |
| `description` | `text` | nullable, markdown |
| `position` | `double precision` | fractional ordering |
| `createdAt` | `timestamptz` | auto |
| `updatedAt` | `timestamptz` | auto |

> **This table lags the entity** (noted 2026-08-25). `parentTaskId`,
> `blockedByTaskId`, `assigneeUserId`, `dueDate`, `reference`, `branch`,
> `descriptionJson`, `technicalNotes` and `technicalNotesJson` all exist on
> `KanbanTask` and are missing above. `backend/src/entities/kanban-task.entity.ts`
> is the source of truth.

### `kanban_epics`

A body of work larger than one card. An epic belongs to the **project**, not a
board — one epic gathers tasks from every board — and it is not a card: it has
no column and never moves through a workflow.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` PK | auto-generated |
| `projectId` | `uuid` FK → `projects.id` | cascading delete |
| `name` | `varchar` | required, max 100 chars; unique per project, case-insensitively, enforced in the service |
| `color` | `varchar` | one of `slate`, `violet`, `blue`, `cyan`, `green`, `amber`, `orange`, `pink`; defaults to `slate` |
| `description` | `text` | nullable |
| `createdAt` | `timestamptz` | auto |
| `updatedAt` | `timestamptz` | auto |

An epic is independent of `parentTaskId`: a task can be in an epic and still
have subtasks, and a subtask can be filed into an epic directly.

### Default columns

When a board is created, three columns are seeded:

| Name | Position |
|---|---|
| To Do | 1024 |
| In Progress | 2048 |
| Done | 3072 |

The `POSITION_STEP` constant (1024) provides ample gap for midpoint insertions without ever needing a bulk rebalance. New columns/tasks appended to the end get `lastPosition + 1024`.

---

## API endpoints

All routes are under `/api/projects/:projectId/kanban` and require a valid JWT (`JwtAuthGuard`). Every service method verifies project ownership via `ProjectsService.findOne(projectId, userId)` before accessing board data.

### Boards

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/boards` | JWT | List all boards for the project |
| `POST` | `/boards` | JWT | Create board (+ seed 3 default columns) |
| `GET` | `/boards/:boardId` | JWT | Full board: nested `columns[]` with `tasks[]`, ordered by position |
| `PATCH` | `/boards/:boardId` | JWT | Update name/description |
| `DELETE` | `/boards/:boardId` | JWT | Delete board (cascades to columns + tasks) |

**POST `/boards` body:**
```json
{ "name": "Sprint 1", "description": "Optional board description" }
```

### Epics

Project-scoped, like the flat `GET /tasks` list — an epic is not board-scoped.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `GET` | `/epics` | JWT | List the project's epics, each with `taskCount` |
| `POST` | `/epics` | JWT | Create an epic |
| `PATCH` | `/epics/:epicId` | JWT | Update name, colour or description |
| `DELETE` | `/epics/:epicId` | JWT | Delete the epic — its tasks stay, with `epicId` cleared |

### Columns

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/boards/:boardId/columns` | JWT | Add a column |
| `PATCH` | `/boards/:boardId/columns/:columnId` | JWT | Rename column and/or update position |
| `DELETE` | `/boards/:boardId/columns/:columnId` | JWT | Delete column (cascades to tasks) |

**POST `/boards/:boardId/columns` body:**
```json
{ "name": "In Review", "position": 4096 }
```

### Tasks

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/boards/:boardId/tasks` | JWT | Create a task in a column |
| `PATCH` | `/boards/:boardId/tasks/:taskId` | JWT | Update title/description |
| `PATCH` | `/boards/:boardId/tasks/:taskId/move` | JWT | Move task to a different column + position (drag-and-drop) |
| `DELETE` | `/boards/:boardId/tasks/:taskId` | JWT | Delete a task |

**POST `/boards/:boardId/tasks` body:**
```json
{ "columnId": "uuid", "title": "Add login page", "description": "## Requirements\n- Email + password\n- Social login" }
```

**PATCH `/boards/:boardId/tasks/:taskId/move` body:**
```json
{ "columnId": "new-column-uuid", "position": 1536 }
```

### Request/response formats

All POST/PATCH endpoints accept JSON and return the created/updated entity. All DELETE endpoints return `204 No Content`. Validation is handled by `class-validator` decorators in `backend/src/kanban/dto/kanban.dto.ts`.

---

## Frontend

### Directory structure

```
frontend/src/
├── app/(dashboard)/projects/[id]/kanban/
│   ├── page.tsx                   Board list page
│   └── [boardId]/page.tsx         Board detail page (DnD)
├── app/component-showcase/
│   └── kanban/page.tsx            Static showcase subpage
├── components/
│   ├── kanban/
│   │   ├── task-card.tsx          Presentational task card
│   │   └── column-shell.tsx       Presentational column wrapper
│   └── component-showcase/
│       └── kanban-section.tsx     Showcase section (static board demo)
├── components/markdown-content.tsx  Shared markdown renderer (reused)
└── lib/api.ts                     Kanban types + API methods
```

### Page: Board list (`projects/[id]/kanban/page.tsx`)

- Lists all boards for the project in a card grid
- **Create** button opens a modal (name + optional description)
- Each board card links to the board detail page
- Delete button with confirmation dialog per card
- Empty state when no boards exist

### Page: Board detail (`projects/[id]/kanban/[boardId]/page.tsx`)

`"use client"` — fully interactive drag-and-drop board.

**Drag and drop** (`@hello-pangea/dnd`):
- `DragDropContext` wraps the entire board
- Outer `Droppable` (type `COLUMN`, horizontal direction) allows column reordering
- Each column is a `Draggable` + inner `Droppable` (type `TASK`) for task moves
- `onDragEnd` handler:
  - **COLUMN type**: reorders columns in state, computes new fractional position from neighbors, calls `PATCH .../columns/:id { position }`
  - **TASK type**: removes task from source column, inserts at destination index, computes new position, calls `PATCH .../tasks/:id/move { columnId, position }`
  - Optimistic update: state changes immediately; on API error, calls `loadBoard()` to revert

**Column management:**
- **Add Column** button (top-right header) → modal with name input
- Each column header has a **pencil icon** (rename) and **trash icon** (delete with confirmation, showing task count)
- Column header serves as the drag handle (`dragHandleProps` from `hello-pangea`)

**Task management:**
- **Add task** button in each column footer → modal with title + description (`TextArea`, 6 rows, monospace font, "markdown supported" hint)
- Click a task card → detail modal:
  - **View mode**: title as heading, description rendered as markdown via `MarkdownContent` (reuses `react-markdown` + `remark-gfm` + `prism-react-renderer`)
  - **Edit mode**: inline editable title + description `TextArea` (8 rows)
  - **Delete**: two-step confirmation ("Delete" → confirm → "Delete Task")

**Navigation:**
- "All boards" breadcrumb link at the top
- Kanban page uses `max-w-7xl` layout (same as `project-context`) for horizontal scrolling

### Presentational components

**`KanbanTaskCard`** (`components/kanban/task-card.tsx`):
```tsx
<KanbanTaskCard
  title="Set up CI pipeline"
  hasDescription    // shows Bars3BottomLeftIcon indicator
  isDragging        // rotates + accent border + shadow during drag
  onClick           // opens task detail modal
/>
```

**`KanbanColumnShell`** (`components/kanban/column-shell.tsx`):
```tsx
<KanbanColumnShell
  name="To Do"
  count={3}
  isDraggingOver     // accent border + tinted background when a task hovers
  dragHandleProps    // spread onto header for column dragging
  actions={<Button />}   // rename/delete buttons
  footer={<AddTaskBtn />} // add-task button
>
  {taskCards}
</KanbanColumnShell>
```

### API client (`frontend/src/lib/api.ts`)

All kanban methods live inside `api.projects.*` following the same camelCase convention as the rest of the API:

```ts
api.projects.listKanbanBoards(projectId): Promise<KanbanBoard[]>
api.projects.createKanbanBoard(projectId, { name, description }): Promise<KanbanBoard>
api.projects.getKanbanBoard(projectId, boardId): Promise<KanbanBoardDetail>
api.projects.updateKanbanBoard(projectId, boardId, { name?, description? }): Promise<KanbanBoard>
api.projects.removeKanbanBoard(projectId, boardId): Promise<void>

api.projects.createKanbanColumn(projectId, boardId, { name, position? }): Promise<KanbanColumn>
api.projects.updateKanbanColumn(projectId, boardId, columnId, { name?, position? }): Promise<KanbanColumn>
api.projects.removeKanbanColumn(projectId, boardId, columnId): Promise<void>

api.projects.createKanbanTask(projectId, boardId, { columnId, title, description?, position? }): Promise<KanbanTask>
api.projects.updateKanbanTask(projectId, boardId, taskId, { title?, description? }): Promise<KanbanTask>
api.projects.moveKanbanTask(projectId, boardId, taskId, { columnId, position }): Promise<KanbanTask>
api.projects.removeKanbanTask(projectId, boardId, taskId): Promise<void>
```

Types: `KanbanBoard`, `KanbanColumn`, `KanbanTask`, `KanbanBoardDetail` (board + nested columns.tasks).

### Navigation

Added to `frontend/src/app/(dashboard)/layout.tsx`:
```tsx
{
  href: `/projects/${projectMatch[1]}/kanban`,
  label: "Kanban",
  icon: ViewColumnsIcon,
}
```

The `isActive` helper uses a prefix check (e.g., `/projects/.../kanban/boardId` matches the kanban nav item). The kanban page uses `max-w-7xl` wide layout (alongside `project-context`).

### Showcase

Registered as `kanban` section in `sections-data.ts` and `component-showcase/page.tsx`. Standalone subpage at `/component-showcase/kanban` renders static board columns and task cards in all visual states (default, dragging, dragging-over, empty).

---

## Key design decisions

1. **Fractional position ordering** — `positionBetween(before, after)` computes the midpoint. A drag move updates exactly one row. New items append at `lastPosition + 1024`. This avoids bulk reindex writes entirely. The initial gap (1024) provides ~50 midpoint splits before precision becomes a concern, and 10⁹⁰ range before floating-point underflow.

2. **Optimistic drag updates** — UI state updates immediately in `onDragEnd`. If the API call fails, the board reloads from the server to restore the correct state. This gives instant drag feedback without stale-data risk.

3. **Ownership always verified** — every service method calls `this.projectsService.findOne(projectId, userId)` first (404 if not owner). Board/column/task lookups additionally scope by `boardId`/`projectId` to prevent cross-project access.

4. **`dragHandleProps` threading** — column dragging needs the handle on the header. Since the header lives inside `KanbanColumnShell`, the shell accepts an optional `dragHandleProps` prop and spreads it on the header `div`. The showcase uses the component without drag props (static demo).

5. **Markdown reuse** — task descriptions reuse the existing `MarkdownContent` component (`react-markdown` + `remark-gfm` + `prism-react-renderer`) that's already used in chat, OpenCode, and Claude Code pages.

6. **HeroUI v3 patterns** — all modals follow the `Modal.Backdrop` → `Modal.Container` → `Modal.Dialog` → `Modal.Header/Body/Footer` compound pattern. Inputs use `TextField` + `Label` + `Input/TextArea` + `FieldError`. Buttons use `variant="primary" | "secondary" | "danger" | "danger-soft" | "ghost"`.

---

## File manifest

```
backend/src/
├── entities/
│   ├── kanban-board.entity.ts
│   ├── kanban-column.entity.ts
│   ├── kanban-task.entity.ts
│   └── index.ts                          (updated: 3 new exports)
├── kanban/
│   ├── dto/kanban.dto.ts
│   ├── kanban.controller.ts
│   ├── kanban.module.ts
│   └── kanban.service.ts
└── app.module.ts                         (updated: KanbanModule import)

frontend/src/
├── app/
│   ├── (dashboard)/
│   │   ├── layout.tsx                    (updated: Kanban nav item, isActive prefix, isWidePage)
│   │   └── projects/[id]/kanban/
│   │       ├── page.tsx                  Board list
│   │       └── [boardId]/page.tsx        Board detail (DnD)
│   └── component-showcase/
│       ├── page.tsx                      (updated: KanbanSection registration)
│       └── kanban/page.tsx              Standalone showcase subpage
├── components/
│   ├── component-showcase/
│   │   ├── sections-data.ts             (updated: kanban section entry)
│   │   └── kanban-section.tsx           Showcase static demo
│   └── kanban/
│       ├── task-card.tsx                 Presentational task card
│       └── column-shell.tsx              Presentational column wrapper
└── lib/api.ts                            (updated: types + 14 kanban methods)
```
