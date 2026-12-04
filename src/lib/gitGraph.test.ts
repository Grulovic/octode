import { expect, it } from "vitest";
import { commitGraphRows } from "./gitGraph";
const commit = (hash: string, parents?: string[]) => ({ hash, parents, subject: hash, author: "Test", date: "2026-12-04" });

it("connects a linear history to its recorded parents, leaving paged history open", () => {
  const graph = commitGraphRows([commit("a", ["b"]), commit("b", ["c"])]);
  expect(graph.rows.get("a")?.paths).toHaveLength(1);
  expect(graph.rows.get("b")?.paths).toHaveLength(2);
  expect(graph.rows.get("a")?.x).toBe(graph.rows.get("b")?.x);
});
it("shows both sides of a merge and joins a shared ancestor", () => {
  const graph = commitGraphRows([commit("merge", ["left", "right"]), commit("left", ["base"]), commit("right", ["base"]), commit("base", [])]);
  expect(graph.rows.get("merge")?.paths).toHaveLength(2);
  expect(graph.rows.get("right")!.x).toBeGreaterThan(graph.rows.get("left")!.x);
  expect(graph.rows.get("base")?.paths).toHaveLength(1);
  expect(graph.width).toBeGreaterThan(20);
});
it("does not imply ancestry across search results or old snapshots without parent metadata", () => {
  const commits = [commit("a", ["hidden"]), commit("b", [])];
  for (const row of commitGraphRows(commits, true).rows.values()) expect(row.paths).toEqual([]);
  expect(commitGraphRows([commit("legacy")]).rows.get("legacy")?.paths).toEqual([]);
});
