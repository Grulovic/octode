import { useEffect, useMemo, useRef, useState } from "react";
import { parseHunk } from "../lib/gitDiff";
import GitDiffHunk from "./GitDiffHunk";

/** Keep hunk controls mounted, but release offscreen syntax trees and editor models. */
export default function DeferredGitDiffHunk({ source, path }: { source: string; path: string }) {
  const viewState = useRef<import("monaco-editor").editor.IDiffEditorViewState | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === "undefined");
  const estimate = useMemo(() => {
    const rows = parseHunk(source)?.rows.length ?? source.split("\n").length;
    return rows > 300 || source.length > 100_000 ? 420 : Math.max(60, rows * 22.4 + 34);
  }, [source]);
  const height = useRef(estimate);
  useEffect(() => { height.current = estimate; viewState.current = null; }, [source, estimate]);
  useEffect(() => {
    const element = host.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      const selection = window.getSelection();
      const selected = selection && !selection.isCollapsed &&
        (element.contains(selection.anchorNode) || element.contains(selection.focusNode));
      setVisible(entry.isIntersecting || element.contains(document.activeElement) || !!selected);
    }, { root: element.closest(".git-hunk-review"), rootMargin: "500px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [source]);
  useEffect(() => {
    const element = host.current;
    if (!element || !visible || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const measured = element.getBoundingClientRect().height;
      if (measured > 0) height.current = measured;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible]);
  return <div ref={host} className="git-deferred-hunk" style={visible ? undefined : { height: height.current }}>
    {visible && <GitDiffHunk source={source} path={path} viewState={viewState} />}
  </div>;
}
