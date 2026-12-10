# UI refactor 1 — whole-app component and style reuse audit

Date: December 10, 2026.

Status: inspection and recommendations only. No application code, styles, dependencies, data, or running processes were changed for this audit. Implementation steps below are proposed, not completed. Another thread is working in this checkout; recheck its diff before implementing anything.

## Main finding

Octode already has useful shared UI. The inconsistency comes from **partial adoption and competing CSS ownership**: some similar controls have independent markup, while shared controls also receive geometry, colors, and focus rules from several stylesheets. Fixing one component cannot reach its independent copies, and even consumers of the shared component can receive different computed styles.

Scope: **the whole app's visual building blocks**, including buttons, icon actions, typography, labels, inputs, dropdowns, tabs, navigation rows, menus, dialogs, toolbars, status messages, badges, and empty states. Inputs and focus are one example of a broader ownership problem.

Establish a shared style contract for each family, then migrate its consumers incrementally. Preserve the established appearance, behavior, and density variants. A blanket replacement of every control or a rewrite of all styles at once would make regressions harder to isolate.

This is a source audit, not a live native visual audit or proof of a specific currently visible bug. The findings identify concrete sources of drift; native verification must establish which differences are intentional and which are defects.

## Whole-app findings and reuse opportunities

### Buttons and icon actions

There is already shared button CSS, but no single visual definition reaches every action:

- `styles.css:304–331` defines primary/secondary buttons with 10px vertical padding and 11px type. `redesign.css:86–91` restyles them with token-based height, padding, typography, and disabled colors.
- `settings.css` rebuilds border, background, typography, padding, hover, and disabled states for `.settings-data-actions > button`, including its own primary variant.
- `redesign.css:534–536` repeats footer button geometry and primary/secondary colors for Git push dialogs.
- `styles.css:976` supplies `.icon-button`, while Notes/API sidebar actions, markdown toolbar buttons, terminal actions, dialog close buttons, and Stickies toolbar actions have independent geometry and state selectors.
- Disabled styling is distributed: base `button:disabled` opacity, service-specific opacity, redesign disabled colors, and local rules such as Stickies toolbar opacity. The cascade can combine opacity and color differently by location.
- Some action appearance depends on text: `redesign.css` uses button `title*='Delete'` and `title*='Duplicate'` selectors. These couple styling to wording and should eventually become explicit classes/variants without changing the action itself.

**Reuse target:** shared button styles for primary, secondary, quiet, and destructive actions; explicit compact/default/dialog sizes; a small icon-action foundation with a required accessible label when represented by a component. Keep toggle `aria-pressed`, navigation `aria-current`, menu state, and disabled semantics with the consumer. Navigation rows and draggable handles should not all become ordinary action buttons visually.

Prefer consolidation of the existing classes first. Introduce a thin `Button`/`IconButton` only when it helps enforce shared variants, label requirements, or native prop forwarding. Preserve `type`, refs, focus, mouse/pointer handlers, and submitting behavior during migration; do not change every button's default type silently.

### Typography, text colors, and labels

The token set already includes title, dialog title, section, body, control, label, code, data, and meta styles. Adoption is mixed:

| Source | Observed text definition | Finding |
| --- | --- | --- |
| `tokens.css` | UI title 20/28, dialog title 14/20, section 13/18, body 13/18, control 12/16, label 11/14 | Existing role system can be the foundation. |
| `settings.css` | Page heading 18px/600; description 12/18; sidebar text uses body token | Token and local text definitions coexist within the same screen. |
| `vault.css` | Section heading 18px/600; item labels 11px; body 13px/1.7; code values 13px/1.6 | Several roles are independently defined; user content has different reading needs from UI chrome. |
| `notes.css` | Header title input 15px/600; list title 12px; preview 11px; save state 11px; footer 10px | Shared roles are possible, but editable titles require input behavior. |
| `git-workspace.css` | Numerous dense 9–11px labels, metadata, branch actions and file rows | Dense Git typography must remain an intentional variant rather than being enlarged globally. |
| `redesign.css:445`, `:521` | Some dialog titles 16/22, Git push title uses dialog-title token (14/20) | Dialog-title usage needs an explicit decision, not a blanket `h2` reset. |
| `stickies.css` | Editor content headings, body, code and links; separate compact UI hints/actions | Rich document typography must be scoped apart from app labels. |

**Reuse target:** shared CSS text roles for titles, section headings, field labels, helper text, muted metadata, values, and validation text. Use semantic HTML (`h2`, `p`, `label`, `small`) with role classes/tokens; a React `Text` component around every string would add little value. A real labeled-field component can help when label association, hint/error IDs, and spacing repeat.

Start by mapping existing text to roles without changing its rendered metrics. Record intentional variants before normalizing values. If an existing role cannot describe a repeated, legitimate style, add a narrowly justified token. Do not reduce every label/body/heading to one size or turn all metadata into monospace.

Color roles should likewise come from existing strong/body/muted/faint/disabled/error/unsaved tokens. Preserve syntax colors, HTTP method colors, user project/tag colors, and diff colors as separate meanings. UI typography rules must not change Markdown, code, terminal output, or Tiptap documents globally.

### Inputs and form presentation

Ordinary form fields are independently styled in service rules, Settings, and Vault. For example, `settings.css` defines a token-height non-checkbox/file input foundation; `vault.css` defines item inputs with 8px/10px padding, 13px type, a 5px radius, and a panel background. Service forms have a separate broad foundation and redesign overrides.

**Reuse target:** shared ordinary input/textarea styling and field label/help/error presentation, with explicit density and multiline variants. Keep inline title/rename inputs, secrets, file/color/checkbox inputs, highlighted fields, and database editors as specialized consumers. Detailed search/mirror findings follow below.

### Tabs, navigation rows, and selection

`redesign.css` already shares service/explorer tabs. `git-workspace.css` supplies independent sidebar tabs, `stickies.css` supplies colored list tabs, and terminal/file tabs have close/pin/session behavior. Settings navigation uses `aria-current`; many existing rows use `.selected`; tab groups may use `aria-selected` or `.active`.

**Reuse target:** shared visual foundations for tab strips, tab items, and navigation/list rows, with explicit selected/hover/focus/disabled states. Keep existing semantic state as the styling source instead of adding another competing state flag. Share presentation before considering a shared stateful Tabs component. Preserve roving focus, arrow navigation, IDs/panel relationships, pin ordering, unsaved indicators, close actions, and parked workspace state.

`sidebar-tree.css` is a useful existing model for sharing row presentation between Notes/API, although it still contains API-specific names and overrides. Evolve its boundary carefully; do not make every list a tree or move domain drag logic into a generic row.

### Menus, dialogs, headers, and toolbars

`CustomSelect`, `FileContextMenu`, branch menus, and database date popups share surface needs—background, border, shadow, radius, item spacing—but have different interaction semantics. `FileContextMenu.tsx` owns viewport placement, focus, dismissal, and action dispatch; CustomSelect owns selection/form behavior. Reuse menu surface/item styles without treating an action menu as a selection listbox.

`Modal.tsx` shares the overlay only. Dialog content is styled independently through `.modal`, Code/Git dialog rules, Stickies tag dialog rules, and others. Candidate shared pieces are a dialog surface, header/close action, scrollable body, and footer layout. Keep project parking, stacking/portals, dismissal, focus return, and unsaved-work handling intact. Settings is currently a workspace despite its component filename; do not convert it into a dialog during cleanup.

Notes/Vault headers both have 52px framing; service toolbars use a 44px token; Settings uses a 70px heading; Stickies has its own board header. Reuse alignment/gap/action-group patterns while keeping legitimate frame sizes explicit. A generic toolbar should arrange supplied actions, never decide when to save/run/connect.

### Feedback, badges, and empty states

Shared `.error-banner` rules occur in multiple sections of `styles.css` and are supplemented by workspace-specific errors. Save status is repeated across `ToolLayout`, Notes, Vault, and Stickies. Git refs, counts, HTTP status, tags, and unsaved markers use separate presentations. `EmptyTool` is already reused; Stickies also has a custom empty state.

**Reuse target:** owned alert/help/status presentation, optional badge/count styles, and existing `EmptyTool` where structure matches. Preserve `role='alert'`, `role='status'`, live-region behavior, retry actions, and actual domain wording. Explicit Save, Autosaved, dirty, saving, failed, connected, and HTTP response status are different states; sharing appearance must not merge their state machines. Stickies tags are editable controls rather than passive badges.

## Coverage across application areas

| Area | Families to review/adopt | Behavior boundary |
| --- | --- | --- |
| App shell / Projects | Buttons, project rows, headings, search, palette/dialogs, breadcrumbs | Project colors, switching/parking, global keyboard routing. |
| Code / Git | Dense actions, tabs, tree/list rows, metadata, menus, dialogs, feedback | Autosave/conflicts, pins, editor undo, repository locks/review flows. |
| Servers / logs / remote terminal | Connection fields, labels, actions, tabs, search, status | Explicit save/connect/commands, credential state, PTY lifecycle. |
| Database | Connection fields, filter/search, toolbar actions, metadata, dialogs | Local row drafts, reviewed Apply, read-only schema info, explicit query execution. |
| API | Fields, labels, buttons, rows, tabs, menus, highlighted URL, errors/status | Saved-baseline folder moves, request/environment drafts, explicit Send. |
| Notes | Search, list rows, title input, actions, labels/status, formatting toolbar | Explicit content Save, folder autosave, retained models and Undo. |
| Stickies | Board actions, list tabs, tags, title fields, dialogs, hints/status | Independent autosaves, colors/widths, rich document editing. |
| Vault | Navigation, labels, inputs, actions, headings/status, empty states | Explicit encrypted Save, secrets/revisions, preserved drafts. |
| Settings / MCP / backups | Navigation, headings, form fields, helper/errors, action groups | Preference drafts, explicit import/export and credential choices. |
| Shared local terminal | Compact fields/actions, tabs, status, menus | Focused terminal shortcuts, independent sessions and input ordering. |

These areas were inspected at source level through their workspace/shared components and styles. This is a representative inventory of repeated families, not a claim that every rendered control/state has been visually verified.

## Detailed input evidence: why fixes do not propagate

### 1. Shared search is adopted in only three places

`SearchField.tsx` is used by:

- `NotesSidebar.tsx`: Notes search.
- `DatabaseTableList.tsx`: table search, including its result count.
- `ApiWorkspace.tsx`: request search.

Other search controls still have independent markup:

| Consumer | Current structure | Reuse opportunity / constraint |
| --- | --- | --- |
| `App.tsx` | Projects search, command palette input | Projects search is a candidate; palette has separate navigation/dismissal behavior. |
| `ProjectSearch.tsx` | Icon, input, match-case/regex buttons, conditional clear | Strong candidate after preserving icon size, option buttons, autofocus, query limits, and replace workflow. |
| `GitBranchMenu.tsx` | Search label/input inside branch popup | Share field styling; preserve branch navigation and search input type behavior. |
| `LocalTerminal.tsx`, `RemoteTerminal.tsx` | Similar search fields with previous/next/status controls | Share field presentation; retain different search/selection/focus handlers. |
| `QuickOpen.tsx`, `SearchEverywhere.tsx` | Dialog header search, permanent close button | Share header/field presentation; close is not clear. Preserve result navigation and Search Everywhere ARIA state. |
| `ServerLogs.tsx` | Plain toolbar search input | Can reuse a plain input foundation. Adding search/clear icons would be a separate visual change. |

The existing `SearchField` always adds a 14px search icon and a conditional clear action, uses a `div` wrapper, and delegates focus appearance to the consumer's wrapper class. It forwards input props/ref and accepts children. These are useful foundations, but direct substitution would change some controls' geometry and actions.

**Recommendation:** extend it only for demonstrated needs, or extract a small shared field shell used by it. Support existing icon sizes and optional clear action if migrating those consumers. Do not add a large collection of speculative boolean props. Keep domain search logic outside the primitive.

### 2. A shared component does not yet own its complete style contract

`search-field.css` contains shared foundation rules, but also `.service-tool`, `.app-shell`, `.api-sidebar-tools`, and `.database-table-search` variants. Notes geometry and its background-only focus treatment remain in `notes.css`.

This is partial consolidation, not a missing search component. `refactor_3.md` documents the earlier SearchField consolidation; preserve that work and extend its coverage instead of creating a parallel search component.

### 3. Broad defaults require increasingly specific exceptions

Concrete source anchors:

- `src/styles.css:65`: generic button/input/select focus outline.
- `src/components/tools.css:147`: service input/select/textarea foundation; `:focus` rules follow at line 160.
- `src/theme/redesign.css:92`: `.app-shell :is(button,input,textarea,select,[tabindex]):not(.inputarea):focus-visible` adds outline and shadow.
- `src/theme/redesign.css:106`: broad form sizing/appearance rule, including almost every non-checkbox service input.
- `src/components/search-field.css:14`: inner search input focus reset; line 15 puts focus on service search wrappers.
- `src/components/terminal.css:163`: terminal field input geometry/reset; line 180 adds focused input reset.
- `src/components/code-tools.css:1250`: branch search wrapper focus, followed by input reset rules.
- `src/theme/redesign.css:509`: project search inner input reset; line 510 styles its focused wrapper.
- `src/theme/redesign.css:539`: Search Everywhere inner input focus reset.
- `src/theme/redesign.css:570`: SQL filter inner input reset; line 571 styles its focused wrapper.

The same intention—one visible focus treatment for a composite control—is expressed separately across multiple selectors. More specific rules can beat earlier component rules; equal specificity can depend on source order. `main.tsx` imports tokens, base styles, and redesign styles, while components import additional global CSS. Audit lazy-loaded CSS too before depending on loading order.

**Recommendation:** one foundation for opted-in ordinary controls; one explicit owner of focus for each composite. Move equivalent overrides into that owner, retaining tool layout variants. Remove old rules only with their replacement in place. Do not broadly suppress all input focus outlines.

### 4. Highlighted inputs are real specialized controls

`VariableInput.tsx` renders an inert `{{variable}}` mirror and a real input. Its styling is spread across `tools.css:855–926` and `redesign.css:156–165,421–440`. The latter repeats geometry, transparent text/WebKit text fill, placeholder, and focus rules.

`SqlFilterInput.tsx` uses SQL tokenization, a mirror, a real input, and scroll translation. Styling is split between `tools.css:1852–1859` and `redesign.css:570–582`.

These can share **a documented styling contract**, but merging their implementations immediately is unnecessary. They have different tokenization and scroll mechanisms.

Preserve matched font, line height, padding, letter spacing, viewport width, and horizontal scrolling between mirror and input. Retain caret, selection, placeholder, disabled state, and WebKit text fill behavior. Render user content as text. SQL submission must stay explicit and IME-aware. No completion providers or suggestion UI.

### 5. Dropdown reuse is strong; CSS ownership still needs cleanup

`CustomSelect.tsx` already appears across 18 production TSX files in this snapshot. Reuse it for ordinary dropdowns rather than replacing it or introducing another library.

Its base stylesheet defines 36px minimum trigger height and 34px option height; redesign rules override trigger height with a token and add other contextual sizing. `custom-select.css` contains `.custom-select.custom-select.custom-select` to force padding specificity. Header project/folder selectors have deliberate, more specific styling in `redesign.css`.

The popup is portaled, using `.custom-select-popup`; `.app-shell` ancestor selectors cannot be assumed to reach it. `redesign.css` also has `.custom-select-menu` rules, although the inspected component emits `.custom-select-popup`. Search all consumers before treating the former as dead code. The actual popup has a `body .custom-select-popup` rule at line 312.

**Recommendation:** consolidate trigger/option foundation styles in `custom-select.css`, keep named density/context variants and the saved project colors, and style portaled popup content with explicit selectors. Preserve real form change events, disabled fieldsets, labels, keyboard navigation/typeahead, dismissal, and focus return.

## Existing pieces to keep and reuse

| Existing piece | Current value | Next step |
| --- | --- | --- |
| `theme/tokens.css`, `palette.ts`, appearance support | Shared color, typography, spacing, radius, density, focus, elevation | Use existing tokens; verify light/dark and appearance settings. Token reuse alone does not unify DOM or focus behavior. |
| `SearchField.tsx` | Shared search markup, accessible labels, ref forwarding, clear/refocus | Broaden adoption where its behavior matches; preserve consumer layout variants. |
| `CustomSelect.tsx` | Established dropdown implementation and keyboard/form handling | Consolidate styling, retain domain-specific menus such as branch actions. |
| `ToolLayout.tsx` | Service shell, save state, resize behavior, changed-field context | Keep service workflows on it. Do not force global Notes/Vault/Stickies into a project service lifecycle. |
| `Field`, `SecretField`, `ValueRows`, `EmptyTool` in `ToolLayout.tsx` | Existing labels, secret semantics, editable key/value rows, empty states | Reuse for matching cases. `Field` includes dirty-field context; `ValueRows` includes API/credential/file semantics, so neither is automatically a generic form abstraction. |
| `.primary-button`, `.secondary-button` | Existing shared visual button roles | Consolidate their style ownership first; a React Button component is optional. |
| `DesignIcons.tsx`, `FileIcon.tsx` | Established icon sources | Keep explicit dense/context icon sizes; inventory toolbar action sizes before standardizing. |
| `Modal.tsx`, `modal.css` | Shared fixed overlay and stacking | Retain it. It is an overlay, not a complete dialog/focus manager; dismissal and semantics currently belong to consumers. |
| `sidebar-tree.css`, Notes/API sidebar rows | Shared tree presentation already adopted | Reuse visuals while retaining cycle checks, drag targets, rename behavior, and saved-baseline persistence in their owners. |
| `EditorPane.tsx`, retained editor models, `MarkdownPreview.tsx` | Shared editor lifecycle and safe preview | Continue using them; input cleanup must not remount editors or touch Monaco internals. |
| `PanelResize.tsx`, `WindowedList.tsx` | Existing resize and windowing utilities | Reuse where appropriate; windowing is not a prerequisite for visual consistency. |

## Proposed ownership model

1. **Tokens:** values and deliberate density choices in the existing theme files.
2. **Primitive styles:** ordinary input, button, dropdown, and field foundations owned once by their component or shared control stylesheet. Prefer explicit classes over selectors matching every descendant input.
3. **Composite styles:** field wrapper owns visual focus; embedded input owns native editing and accessible labeling. Suppress only that embedded input's duplicate ring. Child action buttons must retain keyboard focus visibility.
4. **Workspace styles:** layout, widths, spacing, and explicit contextual variants. Avoid redefining basic input/focus behavior in each tool.
5. **Third-party editor boundaries:** Monaco, xterm, and Tiptap retain their editing internals. Theme them intentionally with scoped rules.

An ordinary `TextInput`/`TextArea` wrapper can be useful for consistent opt-in classes and ref/prop forwarding, but is not required just to share CSS. Choose the smallest abstraction that fixes repeated ownership. Keep native input types, validation, selection, and event semantics. Shared controls must not own saving, requests, SQL execution, or secret persistence.

Avoid introducing CSS layers across the entire app in the first batch: layered and unlayered rules have different cascade priority. Also avoid mass `!important` additions, universal pixel sizes, global input resets, and a new UI library. Splitting a large stylesheet into files alone will not solve competing ownership.

## Suggested implementation order

### Phase 0 — establish the whole-app baseline and coordinate

- Recheck working-tree changes and the other thread's scope; keep application edits separate from this audit. Never reset or commit unrelated work.
- Inventory each UI family in the coverage table: consumer, current classes, typography, density, state/focus owner, ref needs, and keyboard behavior. Include buttons and text from the start.
- Capture representative native screenshots/computed styles before changing CSS. Record app/profile/build so stale binaries cannot masquerade as regressions.
- Mark intentional differences: Notes background focus, service search wrapper ring, dialog header search, project accent, dense terminal/grid controls.

### Phase 1 — define shared contracts and pilot buttons, text, and fields

- Establish an explicit role/variant map for buttons, icon actions, text, labels, and inputs using current tokens and classes. Record current rendered values so ownership changes can be reviewed separately from intentional visual changes.
- Pilot these families together on one bounded settings/form screen and one dense toolbar. This checks that the foundations work for both normal and compact UI.
- Consolidate primary/secondary foundations, add quiet/destructive/size variants only where demonstrated, and migrate the pilot actions without moving handlers.
- Apply shared text roles to pilot headings, labels, helper text, and metadata. Preserve semantic HTML, text wrapping, truncation, and line height.
- Check hover/active/focus/disabled/busy states and keyboard/ref behavior before rolling these foundations out across the coverage table.

### Phase 2 — composite search/focus and ordinary inputs

- Start with the existing Notes/API/table SearchField consumers. Document and centralize their common inner-input reset and preserve all three appearances.
- Migrate project text search as one representative additional consumer, after accommodating its icon size and option controls. Preserve clear/focus behavior deliberately; current implementations differ.
- Keep query state, search effects, replace preview/confirmation, refs, and navigation handlers in place.
- Compare before/after and remove only the superseded CSS for those consumers. Expand to branch/terminal search only after this pattern is verified.

Ordinary form adoption in the same family:

- Pilot opted-in input/textarea styles in one connection settings form, then extend to API/settings/Vault where semantics match.
- Cover text, password, number, disabled, read-only, invalid, and multiline states; preserve widths and density.
- Do not include inline rename, database cell editors, color/file/checkbox inputs, mirrors, or editor internals in a bulk migration.
- Retire broad service form selectors incrementally after their consumers have explicit styles.

### Phase 3 — whole-app button, text, field, and dropdown adoption

- Roll out verified button, icon-action, typography, label/help/error, and ordinary form styles across **every area in the coverage table**, preserving named density/context variants.
- Replace text-dependent action selectors with explicit visual variants where equivalent. Track replaced selectors and affected consumers so obsolete overrides can be removed with confidence.
- Treat each workspace migration as a bounded review step. A shared primitive is not finished merely because one or two screens use it.

- Move API variable input styles to an owned stylesheet and SQL filter styles to their own owned stylesheet, preserving their current DOM and handlers first.
- Deduplicate mirror geometry/focus rules only after both native controls pass the selection/scroll checks below.
- Consolidate CustomSelect base styles and explicit variants; test its portaled popup independently of the trigger.

### Phase 4 — tabs, navigation, menus, dialogs, and feedback

- Consider a presentational dialog header/body/footer shell for truly repeated structures. Preserve each dialog's click-away, Escape, initial-focus, and draft rules. Changing focus trapping is a separate behavioral task.
- Consolidate repeated menu surfaces/items, tab visuals, navigation rows, toolbar/action groups, alerts/status, badges/counts, and empty-state framing where equivalent; retain pinned-tab and workspace-specific navigation behavior.
- Finish a consumer checklist for all families and all areas. Keep remaining exceptions documented with their actual behavior/layout reason.

Each phase should be separately reviewable and reversible. Batch approved implementation work and run the final debug app rebuild once after the full queued batch; do not rebuild after each individual control.

## Verification needed for implementation

Existing tests worth extending/running include `SearchField.test.tsx`, `CustomSelect.test.tsx`, `SearchEverywhere.test.tsx`, `TerminalPanel.test.tsx`, `LocalTerminal.test.tsx`, `NotesWorkspace.test.tsx`, `ValueRows.test.tsx`, `SettingsModal.test.tsx`, and affected database/API/controller suites. Confirm exact available coverage at implementation time.

The inspected SearchField test checks attribute/ref forwarding, clear/refocus, and no parent-form submit. CustomSelect tests cover portal/form behavior, keyboard navigation, disabled fieldsets, label activation, outside dismissal, and long-menu scrolling. These are behavioral evidence; jsdom does not prove rendered focus, CSS cascade, or WebKit geometry.

| Native check | Acceptance condition |
| --- | --- |
| Buttons/icon actions across shell, each workspace, and dialogs | Variant sizes/colors propagate; hover/pressed/disabled/busy/focus remain visible; labels, click targets, and actions retain behavior. |
| Headings, labels, helper text, values, metadata and validation | Shared role styling propagates; line height, truncation, wrapping, semantic tags, and label associations remain correct. |
| Tabs/navigation/menu items/toolbars | Selection and keyboard states remain correct; no changes to pin/close/drag/dismissal behavior or overflow. |
| Alerts/status/badges/empty states | Consistent presentation with original wording, live regions, retry actions, and domain state retained. |
| Click focus and Tab/Shift+Tab through composite fields/actions | One intended field treatment, visible focus for actionable children, no nested input ring. |
| All migrated fields in light/dark appearance, narrow widths | Existing density/layout, readable text/placeholders, no clipping or layout shifts. |
| SQL/API highlighted input: long text, scroll, select, copy/paste, undo, IME | Mirror alignment, caret, selection, and native editing remain correct; no duplicate text. |
| Dropdowns: header, form, dialog, disabled fieldset, near viewport edges | Correct colors, sizing, portal position, keyboard selection, dismissal, and focus return. |
| Quick Open/Search Everywhere/project search | Existing clear/close distinctions, navigation, ARIA state, options, and replace review retained. |
| Local/remote terminal search and ordinary input shortcuts | Enter/Shift+Enter/Escape semantics and focus routing retained; terminal input unaffected. |
| Monaco find/replace and Tiptap editing | App form CSS does not alter their input geometry or focus behavior. |
| Unsaved drafts, tool switches, parked projects, database queued edits | No unintended save, submit, execution, remount, or draft loss. |

Run TypeScript and relevant behavior tests, then the broader frontend suite for cross-workspace changes. Native visual QA uses disposable Search Check fixtures (`dev.octode.searchcheck`), never the real-data Check profile. Preserve signing and leave the active user app running. Do not invoke HTTP Send, SQL Run/Apply, SSH commands, or transfers just to test styling.

## Completion criteria

- Migrated buttons, text roles, fields, and other UI families share actual style/markup ownership, not just token names.
- Focus/geometry fixes reach every listed migrated consumer without new tool-specific duplicate resets.
- Intentional variants remain explicit, including Notes focus, project accents, compact actions/fields, dialog sizes, and dense metadata.
- A consumer checklist covers the whole app; unresolved exceptions have a named reason and are not silently left on independent foundations.
- Old equivalent overrides are removed with evidence; unmatched selectors are investigated before deletion.
- Native screenshots/computed styles and behavior checks cover the affected states; no claim that unit tests alone prove visual correctness.
- Draft/save/execution/editor contracts remain intact. No new dependencies or data migrations are needed for this work.

## Audit outcome

Recommended first batch: **shared button/icon-action, typography/label, and input contracts with a bounded pilot**, then adoption across every workspace. SearchField/focus cleanup is one workstream within this broader effort. Follow with shared tabs/navigation, menu/dialog framing, and feedback presentation.

The intended outcome is that a change to a shared button, text role, label, or field reaches every intended consumer. Achieve that through explicit ownership, tracked adoption, and justified variants; merely creating more components or splitting CSS files does not establish reuse.

Only this report was created. No application tests or builds were run because this pass changes documentation only. Source anchors and adoption counts describe this snapshot and should be rechecked after the concurrent refactor lands.
