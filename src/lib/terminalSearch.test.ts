import { expect, it, vi } from "vitest";
import { findTerminalMatch } from "./terminalSearch";

const buffer = (lines: string[]) => ({
  buffer: { active: { length: lines.length, getLine: (row: number) => ({ translateToString: () => lines[row] }) } },
  select: vi.fn(), clearSelection: vi.fn(), scrollToLine: vi.fn(),
}) as unknown as Parameters<typeof findTerminalMatch>[0];

it("finds forward/backward case-insensitive matches and wraps in both terminals", () => {
  const terminal = buffer(["Alpha alpha", "nothing", "ALPHA"]);
  let result = findTerminalMatch(terminal, "alpha", null, true);
  expect(result.status).toBe("3 / 3");
  expect(terminal.select).toHaveBeenLastCalledWith(0, 2, 5);
  result = findTerminalMatch(terminal, "alpha", result.match);
  expect(result.status).toBe("1 / 3");
  result = findTerminalMatch(terminal, "alpha", result.match);
  expect(result.status).toBe("2 / 3");
  result = findTerminalMatch(terminal, "alpha", result.match, true);
  expect(result.status).toBe("1 / 3");
});

it("resets selection on empty/missing queries and recovers from discarded scrollback", () => {
  const terminal = buffer(["match"]);
  expect(findTerminalMatch(terminal, "", null)).toEqual({ match: null, status: "" });
  expect(findTerminalMatch(terminal, "missing", null)).toEqual({ match: null, status: "No matches" });
  expect(terminal.clearSelection).toHaveBeenCalledTimes(2);
  expect(findTerminalMatch(terminal, "match", { query: "match", row: 99, column: 0 }, true).status).toBe("1 / 1");
});

it("bounds retained matches", () => {
  const terminal = buffer(Array.from({ length: 3000 }, () => "match"));
  expect(findTerminalMatch(terminal, "match", null, true).status).toBe("1000 / 1000+");
});
