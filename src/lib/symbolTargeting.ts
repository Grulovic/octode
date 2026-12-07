import type { SearchEntry } from "./searchEverywhere";

export interface NavigationContext {
  path: string;
  text: string;
  line?: number;
  column?: number;
}
const identifier = "[\\p{L}_$][\\p{L}\\p{N}_$]*";
const qualifiedName = `${identifier}(?:\\\\${identifier})*`;

// Preserve offsets and newlines while excluding comments (and optionally literals).
// This is targeting context, not a language service or a type inference engine.
export function navigationCode(text: string, literals = false, php = false): string {
  const pattern = php
    ? /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|#(?!\[)[^\n]*|(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)/g
    : /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)/g;
  return text.replace(pattern, (part) => {
    const comment = part.startsWith("/") || php && part.startsWith("#");
    return !literals && !comment ? part : part.replace(/[^\n\r]/g, " ");
  });
}

function normalizedPath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return "/" + parts.join("/");
}
function modulePaths(source: string, module: string): string[] {
  if (!module.startsWith(".")) return [];
  const base = normalizedPath(source.slice(0, source.lastIndexOf("/") + 1) + module);
  const stems = [base];
  if (/\.[cm]?jsx?$/.test(base)) stems.unshift(base.replace(/\.[cm]?jsx?$/, ""));
  return stems.flatMap((stem) => [stem, ...[".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", "/index.ts", "/index.tsx", "/index.js", "/index.jsx"].map((suffix) => stem + suffix)]);
}
interface Binding { name: string; qualified?: string; paths?: string[]; default?: boolean }
function contextInfo(context?: NavigationContext) {
  const imports = new Map<string, Binding>();
  if (!context) return { imports, namespace: "", owner: "" };
  const php = /\.php$/i.test(context.path);
  const text = navigationCode(context.text, false, php);
  const code = navigationCode(context.text, true, php);
  const offset = context.line ? code.split("\n").slice(0, context.line - 1).join("\n").length + (context.line > 1 ? 1 : 0) + (context.column ?? 1) - 1 : code.length;
  const before = code.slice(0, offset);
  const namespace = [...before.matchAll(new RegExp(`\\bnamespace\\s+(${qualifiedName})\\s*[;{]`, "gu"))].at(-1)?.[1] ?? "";
  const qualify = (name: string) => namespace ? `${namespace}\\${name}` : name;
  let owner = "";
  const ranges: Array<[number, number]> = [];
  for (const match of code.matchAll(new RegExp(`\\b(?:class|trait|interface|enum)\\s+(${identifier})[^;{}]*\\{`, "gu"))) {
    const start = match.index + match[0].length - 1;
    let depth = 1, end = start + 1;
    for (; end < code.length && depth; end++) {
      if (code[end] === "{") depth++;
      if (code[end] === "}") depth--;
    }
    ranges.push([start, end]);
    if (start < offset && offset < end) owner = qualify(match[1]);
  }
  if (/\.php$/i.test(context.path)) {
    for (const match of text.matchAll(/\buse\s+(?:(function|const)\s+)?([^;]+);/g)) {
      if (code.slice(match.index, match.index + 3) !== "use") continue;
      if (ranges.some(([start, end]) => start < match.index && match.index < end)) continue;
      // Only imports in the active namespace block apply.
      const activeNamespace = [...code.slice(0, match.index).matchAll(new RegExp(`\\bnamespace\\s+(${qualifiedName})\\s*[;{]`, "gu"))].at(-1)?.[1] ?? "";
      if (activeNamespace !== namespace) continue;
      const group = match[2].match(/^\s*([^{}]+)\\\{([^}]+)\}\s*$/);
      for (const part of (group?.[2] ?? match[2]).split(",")) {
        const binding = part.trim().match(new RegExp(`^(?:function\\s+|const\\s+)?(\\\\?${qualifiedName})(?:\\s+as\\s+(${identifier}))?$`, "u"));
        if (!binding) continue;
        const name = ((group ? group[1] + "\\" : "") + binding[1]).replace(/^\\/, "");
        imports.set(binding[2] ?? name.split("\\").at(-1)!, { name: name.split("\\").at(-1)!, qualified: name });
      }
    }
  } else {
    for (const match of text.matchAll(/\bimport\s+(?:type\s+)?([^;]+?)\s+from\s*["']([^"']+)["']/g)) {
      if (code.slice(match.index, match.index + 6) !== "import") continue;
      const paths = modulePaths(context.path, match[2]);
      if (!paths.length) continue;
      const clause = match[1].trim();
      const defaultName = clause.match(new RegExp(`^(${identifier})(?:\\s*,|$)`, "u"))?.[1];
      if (defaultName) imports.set(defaultName, { name: defaultName, paths, default: true });
      for (const part of clause.match(/\{([^}]+)\}/)?.[1].split(",") ?? []) {
        const binding = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/);
        if (binding[0]) imports.set(binding[1] ?? binding[0], { name: binding[0], paths });
      }
    }
  }
  return { imports, namespace, owner };
}

// Both declaration navigation and global search use this exact context scorer.
// Name/path matching is still owned by each flow; context breaks equally strong matches.
export function symbolTargeting(query: string, context?: NavigationContext, search = false) {
  return createSymbolTargeting(context, search)(query);
}
export function createSymbolTargeting(context?: NavigationContext, search = false) {
  const info = contextInfo(context);
  return (query: string) => {
    const explicit = query.match(/^(.+?)(?:::|->)([\p{L}_$][\p{L}\p{N}_$]*)$/u);
    let name = explicit?.[2] ?? query.split("\\").at(-1)!;
    let receiver = explicit?.[1];
    if (!search && !receiver && context?.line && context.column) {
      const line = navigationCode(context.text, true, /\.php$/i.test(context.path)).split("\n")[context.line - 1] ?? "";
      receiver = line.slice(0, context.column - 1).match(new RegExp(`(\\$this|self|static|\\\\?${qualifiedName})\\s*(?:::|->)\\s*$`, "u"))?.[1];
    }
    const bindingName = receiver ?? query;
    const binding = info.imports.get(bindingName) ?? (search
      ? [...info.imports].find(([alias]) => (alias.toLocaleLowerCase() === bindingName.toLocaleLowerCase() || info.imports.get(alias)?.name.toLocaleLowerCase() === bindingName.toLocaleLowerCase()))?.[1] : undefined);
    const resolveClass = (value: string): string => {
      if (value.startsWith("\\")) return value.slice(1);
      const [head, ...tail] = value.split("\\");
      const imported = info.imports.get(head)?.qualified;
      if (imported) return [imported, ...tail].join("\\");
      const sourceLine = context?.line ? context.text.split("\n")[context.line - 1] : "";
      const importing = /^\s*use\s+(?:function\s+|const\s+)?/.test(sourceLine);
      return !search && !importing && info.namespace ? `${info.namespace}\\${value}` : value;
    };
    let exact = receiver
      ? ["$this", "self", "static"].includes(receiver) ? info.owner : binding?.qualified ?? resolveClass(receiver)
      : query.includes("\\") ? resolveClass(query) : binding?.qualified;
    if (receiver && exact) exact += `::${name}`;
    if (!receiver && binding) name = binding.name;
    const namespaceTarget = !receiver && !exact && info.namespace ? `${info.namespace}\\${name}` : undefined;
    const paths = binding?.paths;
    const equal = (a: string, b: string) => search ? a.toLocaleLowerCase() === b.toLocaleLowerCase() : a === b;
    const score = (entry: SearchEntry): number => {
      if (entry.target) return 10;
      const qualified = entry.qualified ?? entry.label;
      if (search && binding?.qualified && entry.owner && equal(entry.owner, binding.qualified)) return 0;
      if (exact && (equal(qualified, exact) || (entry.kind === "file" && entry.symbols?.some((symbol) => equal(symbol, exact!))))) return 0;
      if (paths?.includes(normalizedPath(entry.path)) && (entry.kind === "file" || equal(entry.label, name) || binding?.default && entry.defaultExport)) return 0;
      if (namespaceTarget && (equal(qualified, namespaceTarget) || entry.kind === "file" && entry.symbols?.some((symbol) => equal(symbol, namespaceTarget)))) return 1;
      if (search && info.owner && entry.owner === info.owner && equal(entry.label, name)) return 2;
      if (context && entry.path === context.path && !entry.owner && !receiver && equal(entry.label, name)) return 2;
      return 10;
    };
    return { name, score, explicit: !!receiver || query.includes("\\"), paths, exact };
  };
}

export function declarationTargets(entries: SearchEntry[], query: string, context: NavigationContext): SearchEntry[] {
  const targeting = symbolTargeting(query, context);
  let matches = entries.filter((entry) => ["class", "function"].includes(entry.kind) &&
    (entry.label === targeting.name || targeting.score(entry) === 0));
  if (!matches.some((entry) => targeting.score(entry) === 0) && targeting.paths) {
    const file = entries.find((entry) => entry.kind === "file" && targeting.paths!.includes(normalizedPath(entry.path)));
    if (file) return [file];
  }
  const exact = matches.filter((entry) => targeting.score(entry) === 0);
  if (exact.length) matches = exact;
  else {
    const namespace = matches.filter((entry) => targeting.score(entry) === 1);
    if (namespace.length) matches = namespace;
    else if (!targeting.explicit) {
      const local = matches.filter((entry) => targeting.score(entry) === 2);
      if (local.length) matches = local;
    }
    // An explicit class/namespace must never silently jump to another owner.
    if (targeting.exact || targeting.paths) matches = [];
  }
  return matches.sort((a, b) => targeting.score(a) - targeting.score(b) || a.path.localeCompare(b.path) || a.line - b.line);
}

// Ask the visible workspace for a live snapshot only when search opens.
export function requestNavigationContext(projectId: string): NavigationContext | undefined {
  let context: NavigationContext | undefined;
  window.dispatchEvent(new CustomEvent("octode-navigation-context", { detail: {
    projectId, accept: (value: NavigationContext) => { context = value; },
  } }));
  return context;
}
