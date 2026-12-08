# Refactor 2 — React update flow and shared frontend controls

Requested December 8, 2026, after Refactor 1. Preserve all existing uncommitted work. No commits, release build, main-app restart, real-data edits, autocomplete, or persistence-policy changes. Use React best-practices guidance already loaded in this conversation. No new state library or broad custom memo comparators.

## Plan

- [x] Split lightweight global tool visibility/status contexts from full Notes/Vault/Stickies content. Workspace shells should react to visibility, dirty transitions and save status, not every keystroke/search/edit. Cross-provider visibility coordination must not subscribe to content.
- [x] Stabilize workspace terminal context values and shell event props; introduce memo boundaries for project tool views and expensive read-only renderers where props/context can actually stay stable. Preserve parked components and models.
- [x] Audit editor-adjacent child props, especially the file tree and JSON response. Remove unrelated child work without hiding real updates or retaining stale callbacks.
- [x] Correct explicit tool-document effect scoping and derived-state work: metadata object recreation must not reload settings/discard drafts; stale async results must not enter a new scope; Save remains explicit and partial saves preserve request drafts.
- [x] Extract a shared accessible composite search field for matching existing controls. Preserve component classes, icons, focus wrapper, clear/refocus, keyboard/IME and input geometry.
- [x] Add behavior/render-count regressions for context isolation, stable callback freshness, scope changes and search field semantics. Use counters rather than brittle duration assertions.
- [x] Run focused checks then TypeScript/full frontend tests. Run native checks as appropriate; native runtime code is not an initial target.
- [x] Build the signed debug app once after this batch. Package isolated Search Check from the same frontend output, verify meaningful native interactions with disposable fixtures, and leave the working app running.
- [x] Record exact changes, evidence, limitations, build/test results and continuation state here.

## Checkpoint

**Completed December 8, 2026.** Refactor 1 and unrelated work are preserved. Changes implemented:

- Separate shell status and sibling visibility contexts. Global content edits no longer propagate through every parked workspace or unrelated tool provider.
- Memoized project tools, terminal context value, file tree, JSON response, Git history rows, Notes rows and Database table list. Stable current event props at the boundaries; no ignored callback props/custom equality comparators.
- Shared SearchField used by Notes/API/Database, keeping existing wrapper classes and focus styling.
- Notes folder options computed once, unchanged rows isolated, repeated layout scans reduced.
- `useToolDocument` scopes loads/persistence to project ID/tool, preserves drafts across metadata/fallback identity changes, memoizes dirty serialization, avoids transient clean notifications, and rejects stale scope results.
- Workspace keyboard listener uses a stable committed event handler, installed only for the active workspace rather than rebuilt on every shell-state change.

Focused checks passed 88 tests for App/Notes/search/rows, plus context/callback/document tests (search attribute assertion adjusted for jsdom's DOM support). Render-count tests prove unchanged shell/sibling contexts and Note rows stay unchanged; file-tree integration confirms further typing in an already-dirty file does not rerender it.

No required work remains for this pass. All changes are uncommitted. Both signed debug bundles are built; isolated native QA is complete and closed. Main release PID 72203 remains running. No Rust behavior changed.

## Validation and render evidence

- TypeScript passes. Full frontend run: **544 passed / 94 files**, `vitest run --maxWorkers=2`.
- Context tests: once dirty, additional Notes keystrokes/search do not rerender shell or sibling model consumers. Vault/Stickies draft updates similarly stay local; visibility transitions and mutual hiding still propagate.
- File-tree integration: no extra `useFileTreeChanges` calls while further typing in an already-dirty file; editor text still updates.
- Notes row test: editing one row renders its icon twice total while an unchanged sibling renders once; duplicate action still targets the correct note.
- Event callback test: memoized child renders once across parent prop updates; click reads the latest committed value.
- Document scope tests: recreated project metadata/fallback callbacks do not reload or lose drafts; no false clean transition between dirty edits; an old scope's pending save cannot overwrite the next scope. Existing concurrent/partial-save tests still pass.
- Shared search test: correct attributes/ref, clear/refocus, no accidental parent-form submission. Existing App tests cover API/database search and drag/drop plus shortcut/project behavior.
- `git diff --check` passes. No Rust runtime changes; native regression suite was already verified in Refactor 1 (160 passed / one opt-in Keychain test ignored).
- One final `npm run buildDev -- --offline` passed and persistent local signature verified; log `/tmp/octode-refactor-2-build.log`. Isolated Search Check packaged sequentially from the same frontend output with `scripts/build-refactor-qa.mjs`; signature verified, log `/tmp/octode-refactor-2-qa-build.log`. No release build or main-app restart.

## Native verification

Used only Search Check (`dev.octode.searchcheck`) and the disposable Refactor 1 QA fixtures from the preceding pass. No real data/services/credentials modified and no HTTP request sent.

- Notes shared search filtered to the fixture and cleared; memoized row layout remained correct. Edited only `Refactor 1 QA.md`, switched Code → Notes, confirmed draft/rail/footer unsaved state, and Cmd+Z restored its original saved text and clean state. Read-only metadata inspection confirmed original saved contents remained intact.
- API search retained its state; a disposable request URL/name survived Notes → API without saving. Clear refocused the input; Cmd+S explicitly saved the dummy request and changed header/footer to Saved. Test request `Refactor 2 request QA` uses `https://example.invalid/refactor-2` and was never sent. Two named QA folders were also saved during menu testing. Read-only metadata verification confirmed the request URL persisted.
- Database connected only to the existing read-only 1,200-table fixture. Shared search filtered to table 1199, clear restored count 1200 and refocused input, and Tab → End → Enter opened the last table. No writes.
- Stickies showed prior autosaved rich-text fixture items intact; Vault and Code shortcuts selected the correct visible section, with no vault opened or decrypted. Native editor returned normally.
- QA quit confirmed using app inventory (`isRunning: false`). Avoid reading its AX window after quit to confirm shutdown: CUA can relaunch an app when resolving its window. Main release PID 72203 was separately confirmed still running.

## Changed boundaries

- `GlobalToolStatus.tsx`: shared factory for distinct status/visibility contexts. Shells consume boolean save/dirty/visibility state; sibling providers consume only visibility; editors retain full model contexts. No global state library or persistence change.
- `useEventCallback.ts`: stable UI event callbacks that read the latest committed handler. Applied to memo boundaries and the active workspace keyboard subscription; not used to suppress reactive data-fetch dependencies.
- `NotesListRow.tsx` and `SearchField.tsx`: reusable extracted controls with existing classes/icons/accessibility. Notes folder options computed once per folder change, not once per row per keystroke. Input/IME handling stays native.
- Memo boundaries: project tools, file tree, API response, Git history rows, database table list, individual Note rows and shared searches. Terminal context and event props are stable so these boundaries can bail out. No comparators ignore callbacks or content.
- `useToolDocument`: document identity is project ID + tool. Dirty serialization depends on document/baseline, async save acknowledgements are generation-guarded, metadata/fallback callback recreation does not reload drafts, and dirty notifications no longer briefly clear between edits. Loading a genuinely different scope resets its view and cannot adopt the previous scope's late result.

## Limits and continuation

This pass proves reduced React work through deterministic render-count assertions and validates native behavior. It does not claim a measured whole-app FPS, typing-latency or memory percentage improvement. Existing native/editor virtualization, autosave, disk conflict protection, explicit service actions and parked sessions remain in place. Future profiling can use real workload timings; it is not required to finish this batch.

