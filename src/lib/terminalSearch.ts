import type { Terminal } from "@xterm/xterm";

export interface TerminalMatch { row: number; column: number; query: string }

/** Search the retained buffer only; never request output or send shell input. */
export function findTerminalMatch(
  terminal: Pick<Terminal, "buffer" | "select" | "clearSelection" | "scrollToLine">,
  query: string,
  previous: TerminalMatch | null,
  backward = false,
): { match: TerminalMatch | null; status: string } {
  const matches: TerminalMatch[] = [];
  const needle = query.toLowerCase();
  if (needle) {
    for (let row = 0; row < terminal.buffer.active.length && matches.length < 1000; row++) {
      const text = (terminal.buffer.active.getLine(row)?.translateToString(true) ?? "").toLowerCase();
      let offset = 0;
      while (matches.length < 1000) {
        const column = text.indexOf(needle, offset);
        if (column < 0) break;
        matches.push({ row, column, query });
        offset = column + needle.length;
      }
    }
  }
  if (!matches.length) {
    terminal.clearSelection();
    return { match: null, status: query ? "No matches" : "" };
  }
  const index = previous?.query === query
    ? matches.findIndex(match => match.row === previous.row && match.column === previous.column) : -1;
  const nextIndex = index < 0 ? (backward ? matches.length - 1 : 0)
    : (index + (backward ? -1 : 1) + matches.length) % matches.length;
  const match = matches[nextIndex];
  terminal.select(match.column, match.row, query.length);
  terminal.scrollToLine(Math.max(0, match.row - 2));
  return { match, status: `${nextIndex + 1} / ${matches.length}${matches.length === 1000 ? "+" : ""}` };
}
