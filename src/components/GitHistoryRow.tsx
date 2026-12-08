import { memo } from "react";
import type { GitCommit } from "../devTypes";
import type { commitGraphRows } from "../lib/gitGraph";

export default memo(function GitHistoryRow({ item, graph, selected, disabled, onInspect }: {
  item: GitCommit;
  graph?: ReturnType<typeof commitGraphRows>;
  selected: boolean;
  disabled: boolean;
  onInspect: (hash: string, item: GitCommit) => void;
}) {
  const row = graph?.rows.get(item.hash);
  const width = graph?.width ?? 20;
  return <button className="git-history" aria-pressed={selected} disabled={disabled} onClick={() => onInspect(item.hash, item)}>
    <svg className="git-commit-graph" preserveAspectRatio="none" width={width} height="30" aria-hidden="true" viewBox={`0 0 ${width} 30`}>
      {row?.paths.map((path, index) => <path key={index} d={path} />)}
      <circle cx={row?.x ?? 10} cy="15" r="3.5" />
    </svg>
    <strong>{item.subject}{item.references && <span className="git-commit-refs">{item.references}</span>}</strong>
    <code>{item.hash.slice(0, 8)}</code>
    <small>{item.author} · {item.date.slice(0, 10)}</small>
  </button>;
});
