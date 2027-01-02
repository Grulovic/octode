# Visual Consistency Implementation Plan

> Executed natively in one session (superpowers:executing-plans). Steps use checkboxes.

**Goal:** Equivalent actions look equivalent across Octode without changing any workflow.

**Architecture:** One new stylesheet, `src/theme/controls.css`, owns button types, sizes and states. Selectors use `:root .class` so portaled popups are covered and lazily loaded `.tool button` rules lose. Screens opt in by class name; superseded local rules are deleted.

**Tech Stack:** React, TypeScript, plain CSS, Vitest, Playwright fixtures.

**Spec:** `docs/superpowers/specs/2027-01-02-visual-consistency-design.md`

## Global Constraints

- Handlers, `disabled` conditions, shortcuts, confirmations and save behaviour do not change.
- No commits. No `!important`. No new dependencies. One debug rebuild at the end; never a release build.
- Sizes come from `--oc-control-dense` (24), `--oc-control` (28), `--oc-control-dialog` (32). Icons are 14 dense, 16 standard.
- Untouched: API URL bar, database grid cells, terminal cards, sticky cards, project colours, Monaco/xterm/Tiptap.

## Class contract

| Class | Result |
| --- | --- |
| `primary-button` | Filled, hover mixes accent toward strong text |
| `secondary-button` | Outlined, hover uses selection surface |
| `secondary-button danger-outline` | Red outline, red tint on hover |
| `icon-button` | 28 px square, 16 px icon, hover surface |
| `icon-button danger` | Same, red on hover |
| `compact` (modifier) | 24 px, 14 px icon |
| `icon-button` + `aria-pressed="true"` or `.active` | Selection surface, accent colour |

## Review Focus

- Dark custom project colour: filled button text stays readable (Task 2).
- CSS using an undefined `--oc-*` token: caught by a test (Task 2).
- Read-only/busy state: new empty-state buttons are disabled when the existing create action is (Task 3).
- Connected server: Disconnect still disconnects after losing the filled style (Task 3).
- Lazy CSS order: computed styles are checked after visiting every tool, not just the first (Task 5).

## Tasks

### Task 1: Baseline
Modify `scripts/screenshots/scenarios.mjs`.
- [x] Servers scenario opens Server Settings before expecting Host; Terminal search targets the focused session.
- [x] Capture all scenarios in dark and light to the scratch folder. Expected: zero failures.

### Task 2: Shared controls and bugs
Create `src/theme/controls.css`, `src/theme/controls.test.ts`. Modify `src/main.tsx`, `src/theme/projectAccent.ts`, `redesign.css`, `styles.css`.
- [x] Failing tests: every `var(--oc-x)` without fallback in `src/**/*.css` is defined in `tokens.css`; `projectAccentTokens("#1a237e")["--oc-on-accent"]` is `#eceef2`, default is `#131518`, light is `#ffffff`.
- [x] Implement the class contract; fix `--oc-danger`; remove duplicate definitions from `styles.css`/`redesign.css`. Tests pass.

### Task 3: Empty states, dialogs, destructive actions
Modify Notes, Vault, Stickies, Database, API, Servers, Code, Git, Terminal and dialog components.
- [x] Failing test: Database and API empty states offer New connection / New request and create a draft without saving.
- [x] First actions filled; Stickies uses `EmptyTool`; dialog footers use secondary + primary; Move to Trash and other deletes use `danger-outline`; close buttons use `icon-button`; Disconnect is secondary.

### Task 4: Headers and toolbars
- [x] Notes, Vault, Stickies headers 44 px, title → status → actions → Save. Unsaved dot in Notes and Vault.
- [x] Apply classes across SFTP, Logs, Git, Code, Database, API, Settings toolbars. Busy labels name the action.

### Task 5: Cleanup and verification
- [x] Delete superseded rules; `npx tsc -b`, `npm test`, recapture dark/light, compare computed styles.
- [x] One debug build in the isolated Search Check profile; inspect natively.
