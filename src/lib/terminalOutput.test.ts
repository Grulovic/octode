import { expect, it } from "vitest";
import { decodeTerminalOutput } from "./terminalOutput";

it("passes terminal bytes through as a view, preserving binary and split UTF-8 sequences", () => {
  const frame = new Uint8Array([0, 0, 255, 0xe2, 0x82]).buffer;
  const decoded = decodeTerminalOutput(frame);
  expect(decoded?.event).toBe("data");
  if (decoded?.event !== "data") throw new Error("Missing terminal data");
  expect(decoded.data.buffer).toBe(frame);
  expect([...decoded.data]).toEqual([0, 255, 0xe2, 0x82]);
  expect(decodeTerminalOutput(new Uint8Array([0, 0xac]).buffer)).toEqual({ event: "data", data: new Uint8Array([0xac]) });
});

it("decodes UTF-8 exit messages on the same stream and ignores invalid frames", () => {
  const status = "Shell exited — finished";
  expect(decodeTerminalOutput(new Uint8Array([1, ...new TextEncoder().encode(status)]).buffer)).toEqual({ event: "exit", data: status });
  expect(decodeTerminalOutput(new ArrayBuffer(0))).toBeNull();
  expect(decodeTerminalOutput(new Uint8Array([42]).buffer)).toBeNull();
});
