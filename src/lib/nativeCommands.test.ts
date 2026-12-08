// @vitest-environment jsdom
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { isNativeCommand, requireNativeCommand } from "./nativeCommands";
it("matches registered Rust signatures and rejects unregistered dynamic commands", () => {
  expect(execFileSync("python3", ["scripts/generate-native-contracts.py", "--check"], { encoding: "utf8" })).toContain("registered native command signatures");
  expect(isNativeCommand("database_browse")).toBe(true);
  expect(() => requireNativeCommand("database_brwose")).toThrow("Unknown native command");
});
