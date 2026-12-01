import { monoFont } from "../theme/palette";
import "../editor/appearance";
import { useEffect, useRef, type RefObject } from "react";
import { monaco } from "../editor/runtime";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
Object.assign(self, {
  MonacoEnvironment: {
    getWorker() {
      return new EditorWorker();
    },
  },
});
export default function CodeDiff({
  before,
  after,
  language = "plaintext",
  beforeStart = 1,
  afterStart = 1,
  viewState,
}: {
  before: string;
  after: string;
  language?: string;
  beforeStart?: number;
  afterStart?: number;
  viewState?: RefObject<monaco.editor.IDiffEditorViewState | null>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const models = useRef<{
    original: monaco.editor.ITextModel;
    modified: monaco.editor.ITextModel;
  } | null>(null);
  useEffect(() => {
    if (!host.current) return;
    const element = host.current;
    const original = monaco.editor.createModel(before, language);
    const modified = monaco.editor.createModel(after, language);
    models.current = { original, modified };
    const editor = monaco.editor.createDiffEditor(element, {
      readOnly: true,
      originalEditable: false,
      automaticLayout: false,
      renderSideBySide: true,
      useInlineViewWhenSpaceIsLimited: false,
      minimap: { enabled: false },
      fontSize: 13,
      fontFamily: monoFont,
      lineHeight: 21,
      scrollBeyondLastLine: false,
      theme: "octode",
    });
    editor.setModel({ original, modified });
    const editingOptions: monaco.editor.IEditorOptions & monaco.editor.IGlobalEditorOptions = {
      quickSuggestions: false, suggestOnTriggerCharacters: false, wordBasedSuggestions: "off",
      inlineSuggest: { enabled: false }, parameterHints: { enabled: false },
      snippetSuggestions: "none", tabCompletion: "off",
    };
    editor.getOriginalEditor().updateOptions({ ...editingOptions, lineNumbers: (line) => String(line + beforeStart - 1) });
    editor.getModifiedEditor().updateOptions({ ...editingOptions, lineNumbers: (line) => String(line + afterStart - 1) });
    const savedView = viewState?.current;
    const restore = editor.onDidUpdateDiff(() => { if (savedView) { editor.restoreViewState(savedView); restore.dispose(); } });
    const layout = () => {
      if (element.clientWidth && element.clientHeight)
        editor.layout({
          width: element.clientWidth,
          height: element.clientHeight,
        });
    };
    const observer = new ResizeObserver(layout);
    observer.observe(element);
    const frame = requestAnimationFrame(layout);
    layout();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      if (viewState) viewState.current = editor.saveViewState();
      restore.dispose();
      editor.dispose();
      original.dispose();
      modified.dispose();
      models.current = null;
    };
  }, [language, beforeStart, afterStart, viewState]);
  useEffect(() => {
    const current = models.current;
    if (current) {
      if (current.original.getValue() !== before)
        current.original.setValue(before);
      if (current.modified.getValue() !== after)
        current.modified.setValue(after);
    }
  }, [before, after]);
  return <div className="monaco-host" ref={host} />;
}
