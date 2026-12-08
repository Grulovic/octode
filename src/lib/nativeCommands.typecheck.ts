import { callTool, type NativeResult } from "./nativeCommands";
import type { DbResult } from "../toolTypes";
// Compile-only misuse checks. This module is never imported by the application.
if (false) {
  // @ts-expect-error A registered command name is required.
  void callTool("database_brwose", { id: "qa" });
  // @ts-expect-error Argument names follow the actual Rust IPC contract.
  void callTool("database_close", { sessionId: "qa" });
  // @ts-expect-error Primitive argument types are checked.
  void callTool("ssh_resize", { id: "qa", rows: "24", cols: 80 });
  // @ts-expect-error Nested request fields are checked.
  void callTool("database_query", { id: "qa", request: { query: "SELECT 1", operationId: "qa" } });
  const result: NativeResult<"database_query"> = {} as DbResult;
  void result;
  // @ts-expect-error Results cannot be asserted as an unrelated primitive at the call site.
  const wrong: Promise<string> = callTool("database_tables", { id: "qa" });
  void wrong;
}
