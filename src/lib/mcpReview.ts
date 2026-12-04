import { redactMcp } from "./mcpState";

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === "string" ? value : "";
const details = (value: unknown) => {
  const raw = JSON.stringify(redactMcp(value, false), null, 2) ?? "";
  return raw.length > 6000 ? `${raw.slice(0, 6000)}\n… More details omitted.` : raw;
};

/** Describe the operation before approval; never include credential fields. */
export function mcpReviewMessage(action: string, args: Record<string, unknown>, context: string): string {
  const request = object(args.request);
  const lines = ["Codex is asking to make this change in Octode.", context];
  if (action === "git_action") {
    const operation = text(request.action);
    const descriptions: Record<string, string> = {
      stage: "Stage a file for commit", "stage-many": "Stage files for commit", unstage: "Unstage a file", "unstage-many": "Unstage files",
      commit: "Create a Git commit", push: "Push commits to the remote", fetch: "Fetch from the remote", pull: "Pull remote changes into this repository",
      switch: "Switch Git branch", "track-branch": "Check out a remote branch", "create-branch": "Create a Git branch",
      "rename-branch": "Rename a Git branch", "delete-branch": "Delete a Git branch", merge: "Merge a branch",
      revert: "Stage the inverse of a commit for review", stash: "Stash working changes", "stash-apply": "Apply a stash", "stash-pop": "Apply & Drop a stash", "stash-drop": "Delete a stash",
      rollback: "Discard working changes", "cherry-pick": "Apply a commit", "merge-upstream": "Merge upstream changes", "rebase-upstream": "Rebase onto upstream",
    };
    lines.push(`Action: ${descriptions[operation] || operation}`, `Repository: ${text(args.root)}`);
    if (request.expectedBranch) lines.push(`Current branch: ${text(request.expectedBranch)}`);
    if (request.path) lines.push(`Path / reference: ${text(request.path)}`);
    if (Array.isArray(request.paths) && request.paths.length) lines.push(`Files:\n${request.paths.map(text).join("\n")}`);
    if (request.value) lines.push(`${operation === "commit" ? "Commit message" : "Target / value"}: ${text(request.value)}`);
    if (request.remote) lines.push(`Remote: ${text(request.remote)}`);
    if (["rollback", "stash-drop", "delete-branch"].includes(operation)) lines.push("This can remove work or a saved reference.");
  } else if (action === "sftp_transfer") {
    lines.push(`Action: ${request.upload ? "Upload a local file to the server" : "Download a server file to this Mac"}`,
      `From: ${text(request.upload ? request.local : request.remote)}`,
      `To: ${text(request.upload ? request.remote : request.local)}`,
      "An existing destination file may be overwritten.");
  } else if (action === "sftp_mutate") {
    const operation = text(args.action);
    lines.push(`Action: ${{ mkdir: "Create a remote folder", rename: "Rename or move a remote file / folder", delete: "Permanently delete a remote file / folder" }[operation] || operation}`,
      `Remote path: ${text(args.path)}`);
    if (args.destination) lines.push(`Destination: ${text(args.destination)}`);
    if (operation === "delete") lines.push("The remote item is deleted directly. It does not go to the system Trash.");
  } else if (action === "database_apply_rows") {
    const changes = Array.isArray(request.changes) ? request.changes.map(object) : [];
    const count = (kind: string) => changes.filter(change => change.kind === kind).length;
    lines.push("Action: Apply database row changes", `Table: ${[text(request.schema), text(request.table)].filter(Boolean).join(".")}`,
      `Rows: ${count("insert")} inserts, ${count("update")} updates, ${count("delete")} deletes`,
      "The changes below will be submitted together in one transaction.", `Row changes (original values identify existing rows):\n${details(request.changes)}`);
  }
  lines.push("Choose Allow action to start this operation, or Cancel to leave it unchanged.");
  return lines.filter(Boolean).join("\n\n");
}
