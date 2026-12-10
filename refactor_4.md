# Refactor 4 — Git refresh and HTTP connection reuse

Requested December 10, 2026: implement recommendations 1 (reduce Git refresh work) and 4 (reuse the HTTP client). No frontend behavior or persistence-policy changes. Preserve unrelated work; no commits, production builds, working-app restarts or real service/data modifications.

## Implementation

- Extract Git snapshot metadata and cache it only for the native `git_snapshot` display command. Existing mutation/review validation continues to use uncached snapshots under existing repository locks.
- Cache at most 16 repositories. Exact keys include repository scope, branch/HEAD, all refs and symbolic targets, resolved Git configuration, shallow boundaries and legacy grafts. Failed history loads are not cached. File status, staged revision and stashes remain fresh on every display refresh.
- Resolve the worktree-specific Git operation directory once per display refresh and inspect merge/revert/rebase/cherry-pick markers directly. Mutation validation retains its existing Git checks. Linked worktrees are covered by regression tests.
- Reuse one lazily initialized reqwest client with a shared pool, 90-second idle timeout and four idle connections per host. Request timeouts retain the 1–300 second clamp; authentication/headers stay request-local. Redirects remain disabled. Multipart handling, response bounds and explicit Send/cancellation ownership are unchanged.

## Verification

- TypeScript passed; frontend suite: 553 tests / 99 files passed.
- Full offline Rust suite: 164 passed, one existing opt-in Keychain test ignored; binary/doc tests passed. Local server/filesystem-notification tests require execution outside the sandbox.
- New Git tests compare cached display snapshots with fresh snapshots after working-tree edits, staging, branch/tag changes, remote/upstream configuration changes, stash changes, commits, detached HEAD and branch switching. Separate fixtures cover repository isolation, unborn/shallow history and live operation markers in linked worktrees.
- Fixture subprocess count: warm display refresh **9 commands**, original uncached snapshot **15 commands**. This excludes the command wrapper's repository-root validation. One debug sample was approximately 176 ms versus 293 ms; these are individual test observations, not controlled latency percentiles or whole-app performance claims. Cold cache reads also compute the key, so their benefit is smaller.
- Native HTTP regression sends two requests through one accepted TCP connection, across different project/auth settings; verifies no credential carry-over, per-request timeout/clamping and no redirect following. Existing multipart/auth tests pass.
- `git diff --check` passed. No UI changes were made; verification exercises the native implementation with disposable repositories and a loopback HTTP server.

## Build checkpoint

Completed: one official `npm run buildDev -- --offline` build, with the persistent local signature verified. Bundle: `src-tauri/target/debug/bundle/macos/Octode.app`; log: `/tmp/octode-refactor-4-build.log`. The first sandboxed attempt stopped before compilation because it could not discover the existing signing identity; the successful build used Keychain access. The working app was not launched or restarted. No required work remains; changes are uncommitted.

Other logs: `/tmp/octode-refactor-4-native.log`, `/tmp/octode-refactor-4-frontend.log`, `/tmp/octode-refactor-4-cache-tests.log`, `/tmp/octode-refactor-4-http-tests.log`.
