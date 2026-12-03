import type { JSONContent } from "@tiptap/core";
import type { StickyItem } from "./stickies";

export function stickyPlainText(node: JSONContent): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  const separator = node.type === "tableRow" ? "\t" : ["doc", "bulletList", "orderedList", "listItem", "table", "tableCell", "tableHeader", "blockquote"].includes(node.type ?? "") ? "\n" : "";
  return (node.content ?? []).map(stickyPlainText).join(separator);
}

export function stickyDocument(item: Pick<StickyItem, "text" | "content">): JSONContent {
  // Plain-text changes from older clients/MCP supersede a stale rich document.
  if (item.content && stickyPlainText(item.content) === item.text) return item.content;
  return { type: "doc", content: item.text.split("\n").map(text => ({ type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) })) };
}

export function stickyContentFits(content: JSONContent) {
  const bytes = new TextEncoder();
  return bytes.encode(stickyPlainText(content)).length <= 10000 && bytes.encode(JSON.stringify(content)).length <= 100000;
}
