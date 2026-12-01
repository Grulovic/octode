import { lazy, Suspense, useId } from "react";
import { desktop } from "../lib/bridge";
import type { editor } from "monaco-editor";
const EditorPane = lazy(() => desktop ? import("./EditorPane") : import("./PreviewEditor"));

function colorPatch(instance: editor.IStandaloneCodeEditor) {
  instance.updateOptions({ lineNumbers: "off", glyphMargin: false, wordWrap: "off" });
  const decorations = instance.createDecorationsCollection();
  const update = () => {
    const model = instance.getModel();
    if (!model) return;
    const values: editor.IModelDeltaDecoration[] = [];
    for (let line = 1; line <= model.getLineCount(); line++) {
      const text = model.getLineContent(line);
      const kind = text.startsWith("+") && !text.startsWith("+++") ? "added"
        : text.startsWith("-") && !text.startsWith("---") ? "removed" : "";
      if (kind) values.push({
        range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
        options: { isWholeLine: true, className: `git-raw-${kind}`, inlineClassName: `git-raw-${kind}` },
      });
    }
    decorations.set(values);
  };
  update();
  const change = instance.onDidChangeModelContent(update);
  return () => { change.dispose(); decorations.clear(); };
}

/** Monaco windows large patches and retains full-text selection, copy and find. */
export default function GitRawDiff({ source }: { source: string }) {
  const id = useId();
  const large = source.length > 100_000 || source.split("\n", 502).length > 500;
  if (large) return <div className="git-large-patch" aria-label="Git patch">
    <Suspense fallback={<div className="loading">Opening patch…</div>}>
      <EditorPane document={{ path: "git-patch.diff", name: "Git patch", text: source, saved: source }}
        modelPath={`octode-git-patch:${encodeURIComponent(id)}`} languageId="plaintext" readOnly onReady={colorPatch} onChange={() => {}} />
    </Suspense>
  </div>;
  return <pre className="git-diff">{source ? source.split("\n").map((line, index) =>
    <span key={index} className={line.startsWith("+") && !line.startsWith("+++") ? "git-raw-added"
      : line.startsWith("-") && !line.startsWith("---") ? "git-raw-removed" : undefined}>{line}{"\n"}</span>) : "No textual differences."}</pre>;
}
