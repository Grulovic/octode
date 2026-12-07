import { navigationCode, type NavigationContext } from "./symbolTargeting";
export type LaravelLiteral = { kind: "config" | "translation" | "view"; query: string };

// Only the first, complete quoted argument of known helpers is a target.
// Dynamic expressions and interpolated PHP strings never become guessed paths.
export function laravelLiteral(query: string, context: NavigationContext): LaravelLiteral | undefined {
  if (!/\.php$/i.test(context.path) || !context.line || !context.column || query.length > 1024) return;
  const lines = context.text.split("\n");
  const offset = lines.slice(0, context.line - 1).join("\n").length + (context.line > 1 ? 1 : 0) + context.column - 1;
  const quote = context.text[offset - 1];
  if (!["'", '"'].includes(quote) || context.text.slice(offset, offset + query.length) !== query || context.text[offset + query.length] !== quote) return;
  if (quote === '"' && /(?<!\\)\$/.test(query)) return;
  if (/\\/.test(query)) return; // Escaped/dynamic names need a PHP parser to interpret safely.
  if (navigationCode(context.text, false, true)[offset - 1] !== quote) return;
  const code = navigationCode(context.text, true, true);
  // The quote belongs to code, not a comment or an outer string.
  const before = code.slice(Math.max(0, offset - 1024), offset - 1);
  const call = before.match(/(?:^|[^\p{L}\p{N}_$>:\\])(?:\\)?(config|__|trans|trans_choice|view|Config\s*::\s*get|Lang\s*::\s*(?:get|choice)|View\s*::\s*make)\s*\(\s*$/u)?.[1].replace(/\s/g, "");
  if (!call) return;
  // Reject concatenation even when the initial fragment happens to be a real key.
  if (!/^\s*[,)]/.test(context.text.slice(offset + query.length + 1))) return;
  const kind = call === "config" || call === "Config::get" ? "config"
    : call === "view" || call === "View::make" ? "view" : "translation";
  return { kind, query };
}
