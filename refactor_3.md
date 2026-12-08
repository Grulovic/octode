# Refactor 3 — operations, controllers, shared interactions and contracts

Requested December 8, 2026: implement all four recommended groups, including CSS consolidation. Preserve all uncommitted Refactor 1/2 work. No commits, release builds, main-app restart, real data/service modifications, new dependencies, autocomplete, or schema designer.

## Implementation plan

- [x] Shared async lifecycle: synchronous exclusion against duplicate actions, mounted/scope guards, latest-result tokens, cleanup, explicit errors. Adopt in Servers/Database/Git task wrappers and scoped reads; retain transport-specific cancellation, Git refresh/review, and database pending-row guards.
- [x] Workspace controllers: extract API execution/response/history, database browsing/metadata lifecycle, and Git history/review logic into focused hooks. Retain existing explicit actions, stale-result checks, draft state, save boundaries and public UI behavior.
- [x] Shared pointer drag mechanics for Notes and API: movement threshold, pointer/mouse fallback, scroll edges, click suppression, cancellation and listener cleanup. Keep domain target resolution/cycle rules, native HTML drag paths and baseline-only persistence in their existing owners.
- [x] Preference persistence: one safe scoped hook for tool-view preferences and panel sizes; no storage writes inside React updater functions; validate saved values, tolerate disabled/full storage, flush pending layout writes and avoid copying one scope into another. Only UI preferences use this mechanism.
- [x] Typed native contracts: discover actual Tauri commands and argument names from Rust; add checked command/argument/result mappings and a typed call boundary; migrate service/controllers and other supported callers. Keep intentionally dynamic MCP/transfer dispatch explicitly validated. Add source-contract drift checks and compile-time misuse checks.
- [x] CSS consolidation: move shared composite search/control reset and focus rules to their shared component, remove duplicate overrides where equivalent, keep tokens and existing per-tool geometry/colors. Never target Monaco/xterm hidden inputs.
- [x] Regression tests for async overlap/staleness/unmount, controller behavior, drag/cancel/WebKit fallback, preference replay/failures/scopes, contract drift/types and existing save/draft/row behavior.
- [x] TypeScript and full frontend tests, appropriate native checks, final diff review. Rebuild official signed debug app once after the entire batch; package isolated QA sequentially from same frontend output and verify meaningful native workflows with disposable fixtures.
- [x] Update this file with exact outcomes, evidence, limitations and continuation steps.

## Checkpoint

Plan completed before application edits. Starting main release process was PID 72203 in prior pass; verify current process before native QA and leave it running. Prior debug bundles exist; use only Search Check (`dev.octode.searchcheck`) for disposable QA, never Check.

Implementation and verification are complete.

- Added `useAsyncAction` (same-tick exclusion and settlement), `useLatestRequest` (mounted/latest results), and focused API execution, Database browse/metadata and Git history controllers. Servers and Vault reads now reject obsolete results too. API project changes invalidate/cancel old operations and discard their errors.
- Added shared Notes/API pointer mechanics; domain moves, cycle checks, HTML/WebKit fallback and saved-baseline persistence remain in their owners.
- Added scoped `useStoredPreference` for tool views/panels, safe storage errors, debounced writes and flush registration with global quit/export save checks.
- Generated signatures for all 109 registered native commands directly from Rust. `callTool`/`callNative` check command names, argument names/types and results; migrated service/controllers and metadata helpers. Dynamic MCP/transfer paths validate command registration. Rust DTO leaves are mapped explicitly in TypeScript; the generator detects command signature drift, not arbitrary internal DTO field changes. Existing low-level bridge APIs remain available for callers outside this migration.
- SearchField owns shared foundation/focus CSS; removed equivalent tool/theme overrides while keeping geometry variants and Notes focus behavior.
- Initial 75 tests and TypeScript passed. New controller/preference tests (5) passed, covering same-tick send, request snapshot, departed-project errors, metadata denial, obsolete table/HEAD results, scoped debounce and global flush.

Completed all four requested groups. No outstanding implementation tasks. Preserve all uncommitted changes from passes 1–3. No commits or release builds were made.


## Native verification checkpoint

- Full frontend: 552 tests / 99 files passed. Rust: 160 passed, 1 existing ignored disposable Keychain test. TypeScript and contract drift checks passed.
- Official debug build and isolated Search Check bundle signed/verified. Main release PID 72203 remained running.
- Native Notes/API search filter and clear worked; wrapper focus styles retain the existing Notes/API variants. API request moved into a folder and back while its name draft stayed unsaved; restoring the original name returned the collection to saved state. No HTTP request sent.
- Read-only SQLite fixture connected through typed calls; 1200-table search narrowed to one; browse showed 200 rows, next page began at row 200, and read-only Columns/Indexes/Relationships loaded.
- Native Notes reorder autosaved and was restored to original order; content remained 51 characters. Sidebar changed from 340 to 350 and restored as 350 after QA quit/reopen.
- Native switching exposed a Monaco remount rendering issue (model/undo remained intact while pixels were blank). Added a cancellable first-frame layout/render after editor creation. This required a follow-up debug rebuild after the original batch, rather than leaving a known native issue. Follow-up verification passed: Notes renders after API → Notes remount; a two-character draft survived note switches and retained Undo returned it to the 51-character baseline. All 552 frontend tests passed again. TypeScript passed in the final debug build; both debug bundles signed and verified.


## Final outcome and continuation

All third-pass tasks completed. QA app was quit cleanly; `dev.octode.desktop` stayed running (original main PID 72203). Only disposable Search Check metadata/fixtures were used. No HTTP/SSH service actions or database writes were performed during native verification.

Artifacts:
- Plan/checkpoints: this file.
- Signed debug app: `src-tauri/target/debug/bundle/macos/Octode.app`.
- Isolated signed debug QA: `src-tauri/target/debug/bundle/macos/Octode Search Check.app`.
- Verification logs: `/tmp/octode-refactor-3-tests.log`, `/tmp/octode-refactor-3-native.log`, `/tmp/octode-refactor-3-build.log`, `/tmp/octode-refactor-3-qa-build.log`.
- Regenerate command signatures after Rust command changes with `python3 scripts/generate-native-contracts.py`; `npm test` checks drift. Internal DTO shape changes still need review of `src/lib/nativeCommands.ts`; deliberately dynamic JSON and remaining low-level bridge callers are not fully schema-generated.

The refactor adds no dependencies and makes no app-data schema changes. No broad claims of measured runtime speedup are made for this pass; its benefits are shared lifecycle correctness, smaller workflow owners, checked IPC call sites and fewer competing CSS rules.
