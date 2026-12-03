import { expect, it } from "vitest";
import { mcpReviewMessage } from "./mcpReview";

it("explains Git operation, repository and target without dumping internal revisions", () => {
  const message = mcpReviewMessage("git_action", { root: "/work/app", request: { action: "rename-branch", path: "old", value: "new", expectedBranch: "main", expectedHead: "opaque-hash" } }, "Project: App");
  expect(message).toContain("Rename a Git branch");
  expect(message).toContain("Repository: /work/app");
  expect(message).toContain("Current branch: main");
  expect(message).toContain("old"); expect(message).toContain("new");
  expect(message).not.toContain("opaque-hash");
  expect(message).toContain("Allow action to start");
});

it("makes transfer direction and permanent remote deletion explicit", () => {
  const args = { request: { local: "/local/file", remote: "/remote/file", upload: true } };
  expect(mcpReviewMessage("sftp_transfer", args, "Server: Fixture")).toContain("From: /local/file\n\nTo: /remote/file");
  expect(mcpReviewMessage("sftp_transfer", { request: { ...args.request, upload: false } }, "Server: Fixture")).toContain("From: /remote/file\n\nTo: /local/file");
  expect(mcpReviewMessage("sftp_mutate", { action: "delete", path: "/remote/folder" }, "Server: Fixture")).toContain("Permanently delete a remote file / folder");
});

it("summarizes database changes and redacts credential columns", () => {
  const message = mcpReviewMessage("database_apply_rows", { request: { schema: "public", table: "users", changes: [
    { kind: "update", original: { id: "1", password: "private" }, values: { name: "Changed", token: "secret" } },
    { kind: "delete", original: { id: "2" } }, { kind: "insert", values: { name: "New" } },
  ] } }, "Connection: Fixture");
  expect(message).toContain("Table: public.users");
  expect(message).toContain("1 inserts, 1 updates, 1 deletes");
  expect(message).toContain("Changed"); expect(message).toContain('"id": "2"');
  expect(message).not.toContain("private"); expect(message).not.toContain('"secret"');
});
