# DESIGN.md — Component Design Workflow

## Rule: Always check the component showcase first

Before implementing any new UI, visit `/component-showcase` in the running frontend to see which HeroUI v3 components are already documented and available.

The component showcase lives at `frontend/src/app/component-showcase/` and covers these sections:

| Section ID | Label | Description |
|---|---|---|
| `buttons` | Buttons | Actions and triggers in every variant and size |
| `inputs` | Text inputs | Fields for collecting free-form text |
| `date-time` | Date & time | Date fields, pickers, time and range selection |
| `selection` | Selection | Checkboxes, radios, switches and selects |
| `data-display` | Data display | Avatars, badges and chips for compact info |
| `feedback` | Feedback | Alerts, progress and loading indicators |
| `navigation` | Navigation | Tabs and accordions for organizing content |
| `tables` | Tables | Structured data with sorting and selection |
| `kanban` | Kanban | Board columns, task cards, flow bars, stat tiles, board summary cards, filter popovers and search fields |

## Workflow

1. **Check the showcase first.** Open `/component-showcase` and verify which components are already defined and ready to use.

2. **If the component exists in the showcase:** Use it as-is. Follow the patterns shown in the showcase for variants, sizing, and composition.

3. **If the component does NOT exist in the showcase yet:**
   - Stop. Do not invent a new component on the fly.
   - Ask the user to define and design the new component first.
   - The user should specify the component's purpose, variants, props, and expected behavior.
   - After agreement, add the component to the showcase before using it in the app.

## Adding a new component to the showcase

1. Create a new section component in `frontend/src/components/component-showcase/`.
2. Add an entry to `sections` in `frontend/src/components/component-showcase/sections-data.ts`.
3. Register the section component in `frontend/src/app/component-showcase/page.tsx`.
4. Add the section to the table above — it is the index agents read before they open the showcase, and a section missing from it is a section nobody finds.
5. The component is then available for use across the app.

If the component belongs to a section that already exists, add a `<Block>` to that section instead of creating a new one.
