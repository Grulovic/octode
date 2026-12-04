import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Folder } from "./DesignIcons";
import FileIcon from "./FileIcon";

interface TreeNode { name: string; path: string; index?: number; children: Map<string, TreeNode> }
export default function GitCommitFiles({ paths, selected, disabled, onSelect }: {
  paths: string[]; selected?: number; disabled: boolean; onSelect: (index: number) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const tree = useMemo(() => {
    const root: TreeNode = { name: "", path: "", children: new Map() };
    paths.forEach((path, index) => {
      let node = root;
      path.split("/").forEach((name, part, parts) => {
        const key = parts.slice(0, part + 1).join("/");
        if (!node.children.has(name)) node.children.set(name, { name, path: key, children: new Map() });
        node = node.children.get(name)!;
      });
      node.index = index;
    });
    return root;
  }, [paths]);
  const render = (parent: TreeNode, depth: number): React.ReactNode => [...parent.children.values()]
    .sort((a, b) => Number(b.children.size > 0) - Number(a.children.size > 0) || a.name.localeCompare(b.name))
    .map((node) => node.children.size ? <div key={node.path} role="treeitem" aria-expanded={!collapsed.has(node.path)}>
      <button type="button" className="git-commit-folder-row" title={node.path} style={{ paddingLeft: 4 + depth * 12 }}
        aria-expanded={!collapsed.has(node.path)}
        onClick={() => setCollapsed((previous) => { const next = new Set(previous); if (next.has(node.path)) next.delete(node.path); else next.add(node.path); return next; })}>
        {collapsed.has(node.path) ? <ChevronRight size={12} /> : <ChevronDown size={12} />}<Folder size={14} /><span>{node.name}</span>
      </button>
      {!collapsed.has(node.path) && <div role="group">{render(node, depth + 1)}</div>}
    </div> : <button key={node.path} type="button" role="treeitem" aria-selected={selected === node.index}
      title={node.path} className="git-commit-file-row" aria-pressed={selected === node.index} disabled={disabled}
      style={{ paddingLeft: 18 + depth * 12 }} onClick={() => onSelect(node.index!)}>
      <FileIcon path={node.path} size={14} /><span>{node.name}</span>
    </button>);
  return <div className="git-commit-file-tree" role="tree" aria-label="Changed files by folder" onKeyDown={(event) => {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const target = event.target as HTMLButtonElement;
    const index = buttons.indexOf(target);
    if (index < 0) return;
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
      buttons[next]?.focus();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      if (target.getAttribute("aria-expanded") === "false") target.click();
      else if (target.hasAttribute("aria-expanded")) buttons[index + 1]?.focus();
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (target.getAttribute("aria-expanded") === "true") target.click();
      else target.closest('[role="group"]')?.parentElement?.querySelector<HTMLButtonElement>(":scope > button")?.focus();
    }
  }}>{render(tree, 0)}</div>;
}
