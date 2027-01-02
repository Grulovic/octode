# Visual consistency pass

Status: approved in conversation on 2027-01-02. Builds on `refactor_ui_1.md`.

## Intent

Octode's navigation and workflows stay as they are. Equivalent actions should look equivalent, so the app feels like one product.

## Approaches considered

1. **Consolidate the shared classes (chosen).** Define each button type once, move screens onto it, delete local overrides. Event handlers and behaviour stay untouched.
2. New Button/IconButton components. Stronger enforcement, but rewrites far more code for the same look.
3. Patch visible mismatches only. Fastest, but the overrides remain and drift returns.

## Rules

| Type | Look | Used for |
| --- | --- | --- |
| Main | Filled, visible hover | Send, Run SQL, Apply changes, Watch, Connect, first action in an empty state |
| Supporting | Outlined | Save as…, Export, Import, Cancel, Disconnect, Fetch/Pull/Push |
| Quiet icon | No border, hover background | Refresh, copy, close; always with a tooltip and accessible label |
| Destructive | Red outline; icons turn red on hover | Delete, Drop, Remove, Move to Trash |

- One main action per area. Save is filled only when there is something to save, and may sit alongside Send.
- Sizes: 24 px controls with 14 px icons in dense areas, 28 with 16 in toolbars, 32 in dialog footers.
- Tool headers are 44 px: title left, then status, then actions, Save last. Settings keeps its taller header.
- An orange dot means unsaved everywhere. Stickies still says Autosaved. Busy buttons name the action ("Connecting…").
- Empty states use `EmptyTool`. Database gains New connection and API gains New request, using the existing create actions.
- Disabled controls share one treatment.

## Bugs included

- `--oc-danger` is undefined; the saved-command delete button should use `--oc-error`.
- Filled buttons must use readable text on dark custom project colours.

## Constraints and non-goals

- No changes to save behaviour, shortcuts, confirmations, navigation, or what any action executes.
- Left alone: API URL bar, database grid, terminal cards, sticky cards, project colours, Monaco, xterm and Tiptap internals.
- No new dependencies, tokens-per-screen, or global input resets. No `!important` additions.

## Verification

TypeScript and the frontend tests, before/after fixture screenshots in dark and light, then one debug rebuild checked in the isolated Search Check profile. Nothing is committed unless asked.
