import type { TerminalEvent } from "../types";
const text = new TextDecoder();

/** Data is a view of the raw IPC buffer, without a JSON number array or byte copy. */
export function decodeTerminalOutput(frame: ArrayBuffer): TerminalEvent | null {
  if (!frame.byteLength) return null;
  const bytes = new Uint8Array(frame);
  if (bytes[0] === 0) return { event: "data", data: bytes.subarray(1) };
  if (bytes[0] === 1) return { event: "exit", data: text.decode(bytes.subarray(1)) };
  return null;
}
