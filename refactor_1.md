# Refactor 1 — performance and shared workspace code

## Objective and authorization

Requested December 8, 2026: complete the four proposed stages (measurements; terminal/workspace refactoring; Stickies/startup optimization; measured list/database improvements). This file is the implementation plan and continuation checkpoint. Finish writing the plan before editing application code, then implement it without another permission round.

Do not commit, run a release build, restart the user's app, or modify real working data. Build the signed debug app once after the batch. Native QA uses only the isolated Search Check profile and disposable fixtures. The Check profile contains real data and must not be used for fixtures.

## Starting state

- Working tree clean before this file was created.
- Main running app: release bundle in this repository, PID 72203 at initial inspection. Leave it running. Other `--octode-mcp` processes are helpers, not separate UI sessions.
- Initial process snapshot (not an idle benchmark): main process RSS 124,096 KiB / CPU 4.2%; WebContent PID 72373 RSS 516,704 KiB / CPU 6.9%. Existing session had been running about eight hours. RSS excludes other processes; CPU is one sample and must not be presented as a measured regression or improvement.
- Existing strengths to preserve: lazy project tools/editors, bounded terminal output, shared file notifications, virtualized database rows/Git patches, `useToolDocument`, connection recovery, shared dropdowns and editor components.
- Largest frontend modules: CodeWorkspace ~1,800 lines; GitPanel ~1,600; App ~1,450; DatabaseWorkspace and ApiWorkspace ~1,350 each. Size identifies extraction opportunities, not proven slowness.

## Invariants

- Preserve explicit Save versus autosave boundaries, concurrent-save reconciliation, pending-save registration, failed-save buffers, recovery drafts, stale-disk checks, and quit/restart checks.
- Keep parked workspaces, PTYs/connections, retained Monaco models, undo and focused input/IME behavior intact.
- Never execute SQL/HTTP/SSH/terminal commands from navigation or settings changes.
- No autocomplete, schema designer, new visual language, dependency churn, or global state rewrite.
- Share mechanisms only where semantics match. Notes/Vault explicit saves and Stickies autosave must remain distinct.
- Database cancellation currently closes an operation-owned connection. Do not replace that with pooling unless measurements establish a benefit and cancellation/transaction behavior remains demonstrably correct.

## Stage 1 — establish repeatable measurements

- [x] Inventory existing native QA and performance entry points; inspect toolchain/test baseline.
- [x] Record available native process memory/CPU without interacting with real working contents; distinguish app, WebContent, and MCP helpers.
- [x] Use an existing signed isolated debug bundle if available for safe baseline startup/tool-switch/input observation. Record build/profile, fixture size, hardware, and limitations. Do not manufacture precise startup/input figures from tool round trips.
- [x] Add repeatable fixture benchmarks for identified hot paths (large Stickies board and large sidebar/list rendering), recording workload, timings and rendered row counts. Measurements are diagnostics, not brittle timing assertions in tests.
- [x] Compare the same fixtures after changes. Native debug measurements are development evidence, not release-performance claims.

## Stage 2 — share terminal behavior and split workspace responsibilities

- [x] Extract terminal buffer search into a shared tested utility/hook used by local and SSH terminals. Preserve bounded matches, case-insensitive search, wraparound, previous/next, reset and no-match selection behavior. Correct backward-first selection consistently.
- [x] Extract shared xterm presentation lifecycle (theme, fit/resize scheduling, renderer, links, select-all and cleanup) where safely possible. Keep local PTY/SSH transport ownership, acknowledgements, queues, close behavior, highlighting, drops and commands in their adapters.
- [x] Split focused panels/hooks out of the large workspace modules. Initial targets: Code recovery/navigation dialogs, Git history/repository presentation, API sidebar/request organization, Database table navigation. Adapt exact boundaries after reading dependencies; do not move large blocks merely to reduce line counts.
- [x] Reuse existing shared Save/reconnection/editor/dropdown infrastructure. Add behavior regression tests at extraction boundaries where state or lifecycle is affected.

## Stage 3 — Stickies and startup

- [x] Separate global Notes/Stickies models/providers from view modules so App can eagerly keep persistence/drafts available while loading views lazily. Vault already has a separate provider; lazy-load its view too.
- [x] Preserve existing imports/exports used by tests and consumers without creating import cycles or pulling views back into the startup graph.
- [x] Replace repeated whole-board Stickies serialization with cached per-object equality/revision bookkeeping that still recognizes undo back to the saved baseline, concurrent saves, failures and MCP/import reconciliation. Keep full rich-text content in equality checks.
- [x] Reduce unrelated Stickies view/card work where profiling supports it, preserving focus, editors, drag ordering and undo.
- [x] Verify loaded views remain mounted when required to preserve editor/UI state across navigation.

## Stage 4 — large lists and database overhead

- [x] Measure representative large lists and extract a reusable bounded rendering mechanism using the existing virtualization dependency where it provides a material reduction.
- [x] Apply it to the measured high-impact sidebar(s), preserving styling, scroll area, selected items, filter reset and keyboard/accessibility behavior. Keep normal small lists simple. Do not virtualize interactive editor cards indiscriminately.
- [x] Inspect/measure repeated database setup/metadata work. Consolidate duplicate metadata fetches or reuse a connection within one logical read operation if a concrete redundancy is found.
- [x] Record whether cross-operation connection pooling is justified. If local/remote fixtures cannot establish its benefit or cancellation safety, preserve operation-owned connections and document the evidence/remaining measurement rather than introducing speculative pooling.

## Validation and delivery

- [x] Run focused frontend tests during edits, then TypeScript and full frontend suite once changes settle.
- [x] Run native tests for any Rust behavior changes; run the full offline native suite before delivery (socket/OS access may need escalation).
- [x] Inspect the final diff for save-boundary, stale-response, cleanup, import-cycle, focus and draft-retention regressions.
- [x] Build once with `npm run buildDev -- --offline`; preserve persistent local signing and verify the completed bundle. No production build.
- [x] Verify meaningful UI behavior in a signed isolated native QA bundle/profile using disposable fixtures; never restart main Octode. Native bundle operations run sequentially. If an isolated QA build is necessary, use the existing frontend output/debug target and sign it; the normal final debug bundle must also be signed.
- [x] Update this file with exact changes, measured results, tests/builds, limitations and remaining steps. Final response distinguishes verified improvements from unmeasured expectations.

## Continuation checkpoint

**Completed December 8, 2026.** All four stages and validation are finished. Changes are uncommitted. Main release app PID 72203 was left running; use the newly built debug bundle when ready. Do not restart the working app automatically.

Implemented: shared terminal search/presentation; Notes/Stickies provider separation and lazy global views; cached Stickies equality and isolated rich-text item rendering; API sidebar derivation; Code recovery/navigation panels; Git history rows; Database table navigation with bounded rendering above 200 rows; session/table-scoped metadata reuse for paging/sorting. Explicit loads and Apply retain fresh validation. No Rust behavior change, new dependency, or connection pooling.

No required implementation work remains for this batch. Optional future profiling: precise cold-start/typing/frame timings, large Git/file-tree workloads, and real remote database connection latency. These require controlled workloads; no improvement in those timings is claimed here.

## Results and decisions

### Measurements

- Hardware: Apple M3 Pro, 18 GiB RAM; Node 20.20.2. Baseline isolated Search Check debug bundle verified signed, opened, restored a disposable project, switched to Stickies, and quit normally. Main app untouched. No precise cold-start/input p95 claim: tool round trips include automation latency; no release build or working-app restart was performed.
- Initial JS entry: cached previous `index-DNeaEoBm.js` 1,129,106 bytes / gzip 269,303 bytes; final `index-DRi22Q-c.js` 351,863 bytes / gzip 109,256 bytes. About 69% smaller entry (59% gzip). This compares the previous cached artifact with the final frontend output, not controlled end-to-end startup or total bundle size. Notes, Stickies, Vault and their view-only dependencies are now deferred.
- Repeatable command: `npm run benchmark:refactor` with Node 20.19+ (Vite module loader uses a local socket; sandbox requires escalation). Script compares original algorithms with the final implementations using generated fixtures; no user data or external services.
- Synthetic 100-note × 50-rich-item board, 2.48 MiB JSON: whole-board comparisons median 6.2–6.6 ms, p95 6.5–7.1 ms; cached comparisons median 0.003 ms for repeated last-note changes / 0.080 ms for equal copied notes. New immutable note per edit: median 0.035 ms, p95 0.045 ms. Warm comparison caches; not end-to-end typing measurements.
- Synthetic 10,000-row list SSR: full 10,000 buttons median 21.288 ms; windowed 28 buttons median 0.513 ms. SSR only; native scroll/focus verified separately below. Small lists retain ordinary DOM rendering.
- Final native QA snapshot after database browsing, terminal use and global view checks: app PID 39706 RSS 145,392 KiB / CPU 0.0%; WebContent PID 39709 RSS 406,480 KiB / CPU 0.1%. Different workload/build/session from the starting main release snapshot; **not evidence of a memory or CPU reduction**. The main release PID 72203 was still running at final inspection.
- Cross-operation DB pooling intentionally avoided: each query owns/closes its connection for cancellation safety; no remote latency fixture establishes a pooling benefit. Removed repeated full metadata fetches from page/sort navigation instead. Native metadata loads perform table validation plus column/index/relationship queries (and a MySQL engine check), so avoiding one metadata request removes multiple query/connection setups. Explicit loads, table/session changes and native row planning/Apply still fetch or validate metadata.

### Validation

- TypeScript: `npx tsc -b` passed with the supported Node toolchain.
- Full frontend: **537 passed / 90 files**, using `vitest run --maxWorkers=2`. An earlier unconstrained run timed out in Monaco setup during parallel Rust compilation; the final full run passed without changing that test's timeout.
- Full offline native: **160 passed, 1 intentionally ignored opt-in Keychain test**; binary and doc tests passed. Initial sandbox FSEvents/socket failures resolved when rerun outside the sandbox. No real credentials or remote services used.
- Added regression coverage for terminal search wrap/backward-first/reset/bounds; shared resize coalescing and cleanup; rich-text-aware equality/undo baselines; stable consecutive Stickies edits; large-list DOM bounds/keyboard last-row/filter reset; and database sorting metadata reuse versus explicit reload. Existing tests cover save failures, concurrent saves, MCP/import reconciliation, draft retention and row-edit behavior.
- `git diff --check` passed. Reviewed scope, import graph, transport ownership, scheduled cleanup, scoped metadata reuse and save boundaries.
- One final official `npm run buildDev -- --offline` completed. `Octode.app` persistent local signature verified. Isolated QA packaged sequentially from the same frontend output with `scripts/build-refactor-qa.mjs`; its debug bundle signature also verified. No release build, commit, or main-app launch/restart.

### Native QA

- Fixture seed: `python3 scripts/seed-refactor-qa.py`, **only while Search Check is stopped**. Adds a named project/connection, `/private/tmp/octode-refactor-1-fixture`, a read-only 1,200-table SQLite database with 450 rows in the first table, and one disposable Note. Existing QA data preserved. An initial placeholder project ID was rejected by the app; the fixture was corrected to a UUID before testing. No application validation was weakened.
- Verified native table list spacing, bounded visible rows, keyboard Tab → End → Enter activation of table 1199, search to one table, clear restoring the top of the list, and all three result pages (200/200/50 rows). Read-only fixture row count remained 450 afterward.
- Local terminal accepted a disposable `printf` command; backward-first search selected 4/4 retained matches and Next wrapped. Shared terminal remained available across tools.
- Notes lazy view loaded; edited only `Refactor 1 QA.md`, switched Code → Notes, confirmed draft retention, then Cmd+Z restored the original saved contents and clean status. Verified saved text afterward through read-only SQLite inspection.
- Stickies lazy view loaded existing rich-text/table fixtures. Added `Refactor 1 sticky QA`, typed a first item, used Cmd+Enter to add a second, typed its text and navigated away/back. Both items remained; Autosaved shown. Read-only metadata inspection confirmed both full rich-text JSON values were persisted.
- Vault lazy view opened normally without opening/decrypting any vault contents.
- QA app quit cleanly, closing its disposable terminal/database sessions. Main release app was left running.

### Files and boundaries

- `NotesProvider.tsx`, `StickiesProvider.tsx`: persistent global models; view modules retain compatibility exports, while runtime consumers import providers directly to keep views out of startup.
- `terminalSearch.ts`, `terminalPresentation.ts`: shared presentation/search; local/SSH adapters retain transport lifecycle, acknowledgements, input order and session ownership. Resize work is batched once per frame and canceled on disposal.
- `stickyEquality.ts`, `useStickyItemActions.ts`, `StickyItemEditor.tsx`: exact cached per-note/tag signatures (immutable objects), current stable callbacks, memoized unchanged editors. Failed/in-flight saves and undo remain covered.
- `CodeRecovery.tsx`, `CodeNavigationTargets.tsx`, `GitHistoryRow.tsx`, `useApiSidebar.ts`, `DatabaseTableList.tsx`: focused presentation/derivation extractions; parent workspaces retain operational ownership. API dirty-folder derivation now uses ID maps instead of repeated request scans and memoizes sidebar derivations.
- `WindowedList.tsx`: reusable fixed-height single-button list; keeps focused rows mounted, supports logical keyboard traversal and clears scheduled focus work on unmount. Used only for the measured database sidebar in this batch.
