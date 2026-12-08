import { mountGitBlame } from "../editor/gitBlame";
import { markdownEdit, type MarkdownCommand } from "../lib/markdownEditing";
import { monoFont } from "../theme/palette";
import { nextTextCase, registerCaseEditor } from "../lib/textCase";
import "../editor/appearance";
import { useEffect, useRef } from "react";
import { monaco } from "../editor/runtime";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import { loadSettings } from "../lib/settings";
import { language } from "../lib/workspace";
import { retainEditorModel } from "../lib/retainedEditorModels";
import type { Document, EditorSelection } from "../types";

Object.assign(self, {
  MonacoEnvironment: {
    getWorker() {
      return new EditorWorker();
    },
  },
});


export default function EditorPane({
  document,
  onChange,
  selection,
  findToken,
  onFindHandled,
  onNavigate,
  onExecute,
  readOnly = false,
  modelPath,
  languageId,
  wordWrap,
  onReady,
  retainModel = false,
  blameProjectId,
  markdownCommand,
  onMarkdownHandled,
}: {
  blameProjectId?: string;
  markdownCommand?: MarkdownCommand | null;
  onMarkdownHandled?: () => void;
  document: Document;
  onChange: (value: string) => void;
  selection?: EditorSelection;
  findToken?: number;
  onFindHandled?: () => void;
  onNavigate?: (query: string, line?: number, column?: number) => void;
  onExecute?: (text: string) => void;
  readOnly?: boolean;
  modelPath?: string;
  languageId?: string;
  wordWrap?: "on" | "off";
  retainModel?: boolean;
  onReady?: (editor: monaco.editor.IStandaloneCodeEditor) => void | (() => void);
}) {
  const blameGutter = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const latest = useRef({
    document,
    onChange,
    onNavigate,
    onExecute,
    readOnly,
    wordWrap,
    onReady,
  });
  latest.current = { document, onChange, onNavigate, onExecute, readOnly, wordWrap, onReady };
  const syncing = useRef(false);
  const uri = modelPath ?? document.path;
  const editorLanguage = languageId ?? language(document.path);
  useEffect(() => {
    if (!host.current) return;
    const resource = monaco.Uri.parse(uri);
    const existing = monaco.editor.getModel(resource);
    const model =
      existing ??
      monaco.editor.createModel(
        latest.current.document.text,
        editorLanguage,
        resource,
      );
    const detachRetainedModel = retainModel ? retainEditorModel(uri, model) : undefined;
    // A retained model carries undo history, but disk reloads remain authoritative.
    if (model.getValue() !== latest.current.document.text)
      model.setValue(latest.current.document.text);
    const instance = monaco.editor.create(host.current, {
      model,
      theme: "octode",
      readOnly: latest.current.readOnly,
      fontFamily: monoFont,
      fontSize: loadSettings().fontSize,
      lineHeight: 21,
      minimap: { enabled: false },
      padding: { top: 22 },
      scrollBeyondLastLine: false,
      lineNumbers: "on",
      lineNumbersMinChars: 3,
      automaticLayout: true,
      tabSize: loadSettings().tabSize,
      wordWrap: latest.current.wordWrap ?? loadSettings().wordWrap,
      renderLineHighlight: "line",
      smoothScrolling: false,
      scrollbar: {
        verticalScrollbarSize: 4,
        horizontalScrollbarSize: 4,
        useShadows: false,
      },
      bracketPairColorization: { enabled: false },
      quickSuggestions: false,
      suggestOnTriggerCharacters: false,
      wordBasedSuggestions: "off",
      inlineSuggest: { enabled: false },
      parameterHints: { enabled: false },
      snippetSuggestions: "none",
      tabCompletion: "off",
      acceptSuggestionOnEnter: "off",
    });
    editor.current = instance;
    // Lazy tool switches can mount before their flex surface has its final size.
    // Re-measure after layout, including when reusing a retained Notes model.
    const initialLayout = requestAnimationFrame(() => {
      instance.layout();
      instance.render(true);
    });
    const readyCleanup = latest.current.onReady?.(instance);
    const unregisterCase = registerCaseEditor(() => {
      if (
        !host.current?.isConnected ||
        !instance.hasTextFocus() ||
        latest.current.readOnly
      )
        return false;
      const selections =
        instance.getSelections()?.filter((selection) => !selection.isEmpty()) ??
        [];
      if (!selections.length) return true;
      const edits = selections.map((range) => ({
        range,
        text: nextTextCase(model.getValueInRange(range)),
        forceMoveMarkers: true,
      }));
      if (
        !edits.some((edit) => edit.text !== model.getValueInRange(edit.range))
      )
        return true;
      instance.pushUndoStop();
      instance.executeEdits("octode.cycleCase", edits, (inverse) =>
        inverse.map(
          (edit) =>
            new monaco.Selection(
              edit.range.startLineNumber,
              edit.range.startColumn,
              edit.range.endLineNumber,
              edit.range.endColumn,
            ),
        ),
      );
      instance.pushUndoStop();
      instance.focus();
      return true;
    });
    // Keep native tooltips on Monaco's icon-only find controls.
    const labelFindControls = () =>
      host.current
        ?.querySelectorAll<HTMLElement>(".find-widget [aria-label]")
        .forEach((element) => {
          const label = element.getAttribute("aria-label");
          if (label && element.getAttribute("title") !== label)
            element.title = label;
        });
    const findObserver = new MutationObserver(labelFindControls);
    findObserver.observe(host.current, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-label"],
    });
    labelFindControls();

    const settings = () => {
      const { fontSize, tabSize, wordWrap } = loadSettings();
      instance.updateOptions({ fontSize, tabSize, wordWrap: latest.current.wordWrap ?? wordWrap });
    };
    window.addEventListener("octode-editor-settings", settings);
    const execute = onExecute
      ? instance.addAction({
          id: "octode.execute",
          label: "Run SQL selection or query",
          keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
          run: () => {
            const selection = instance.getSelection();
            const selected = selection ? model.getValueInRange(selection) : "";
            latest.current.onExecute?.(
              selected.trim() ? selected : model.getValue(),
            );
          },
        })
      : null;
    const change = instance.onDidChangeModelContent((event) => {
      if (syncing.current || event.isFlush || editor.current !== instance)
        return;
      const current = latest.current;
      const value = model.getValue();
      if (value !== current.document.text) current.onChange(value);
    });
    const navigationToken = (position: monaco.Position) => {
      const line = model.getLineContent(position.lineNumber);
      const offset = position.column - 1;
      const literal = [...line.matchAll(/["'`]([^"'`]+)["'`]/g)].find(
        (match) =>
          offset > (match.index ?? 0) &&
          offset < (match.index ?? 0) + match[0].length - 1,
      );
      if (literal)
        return {
          query: literal[1],
          range: {
            startLineNumber: position.lineNumber,
            endLineNumber: position.lineNumber,
            startColumn: (literal.index ?? 0) + 2,
            endColumn: (literal.index ?? 0) + literal[0].length,
          },
        };
      if (editorLanguage === "php") {
        const qualified = [...line.matchAll(/\\?[\p{L}_][\p{L}\p{N}_]*(?:\\[\p{L}_][\p{L}\p{N}_]*)+/gu)].find(
          (match) => offset >= match.index && offset < match.index + match[0].length,
        );
        if (qualified) return { query: qualified[0], range: {
          startLineNumber: position.lineNumber, endLineNumber: position.lineNumber,
          startColumn: qualified.index + 1, endColumn: qualified.index + qualified[0].length + 1,
        } };
      }
      const word = model.getWordAtPosition(position);
      if (!word || !/[\p{L}_$]/u.test(word.word)) return null;
      return {
        query: word.word,
        range: {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        },
      };
    };
    const links = instance.createDecorationsCollection();
    let hovered: monaco.Position | null = null;
    let modified = false;
    const updateLink = () => {
      const token =
        latest.current.onNavigate && modified && hovered
          ? navigationToken(hovered)
          : null;
      links.set(
        token
          ? [
              {
                range: token.range,
                options: { inlineClassName: "octode-navigation-link" },
              },
            ]
          : [],
      );
    };
    const move = instance.onMouseMove((event) => {
      hovered =
        event.target.type === monaco.editor.MouseTargetType.CONTENT_TEXT
          ? event.target.position
          : null;
      modified = event.event.metaKey || event.event.ctrlKey;
      updateLink();
    });
    const leave = instance.onMouseLeave(() => {
      hovered = null;
      links.clear();
    });
    const key = (event: KeyboardEvent) => {
      if (!host.current?.isConnected) return;
      modified = event.metaKey || event.ctrlKey;
      updateLink();
    };
    const blur = () => {
      hovered = null;
      modified = false;
      links.clear();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    window.addEventListener("blur", blur);
    const mouse = instance.onMouseDown((event) => {
      if (
        !latest.current.onNavigate ||
        !(event.event.metaKey || event.event.ctrlKey) ||
        event.target.type !== monaco.editor.MouseTargetType.CONTENT_TEXT ||
        !event.target.position
      )
        return;
      const token = navigationToken(event.target.position);
      if (token) {
        event.event.preventDefault();
        latest.current.onNavigate(
          token.query,
          event.target.position.lineNumber,
          token.range.startColumn,
        );
      }
    });
    const action = instance.addAction({
      id: "octode.navigate",
      label: "Find declaration or file",
      keybindings: [monaco.KeyCode.F12],
      run: () => {
        const position = instance.getPosition();
        const token = position && navigationToken(position);
        if (token && position)
          latest.current.onNavigate?.(token.query, position.lineNumber, token.range.startColumn);
      },
    });
    return () => {
      cancelAnimationFrame(initialLayout);
      window.removeEventListener("octode-editor-settings", settings);
      readyCleanup?.();
      editor.current = null;
      execute?.dispose();
      change.dispose();
      mouse.dispose();
      move.dispose();
      leave.dispose();
      links.clear();
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      window.removeEventListener("blur", blur);
      action.dispose();
      unregisterCase();
      findObserver.disconnect();
      instance.dispose();
      detachRetainedModel?.();
      if (modelPath && !retainModel) model.dispose();
    };
  }, [uri, modelPath, retainModel]);
  useEffect(() => {
    const model = editor.current?.getModel();
    if (model && model.getLanguageId() !== editorLanguage)
      monaco.editor.setModelLanguage(model, editorLanguage);
  }, [editorLanguage, uri]);
  useEffect(() => {
    editor.current?.updateOptions({ wordWrap: wordWrap ?? loadSettings().wordWrap });
  }, [wordWrap, uri]);
  useEffect(() => {
    const instance = editor.current;
    const model = instance?.getModel();
    if (!model) return;
    syncing.current = true;
    try {
      if (model.getValue() !== document.text) model.setValue(document.text);
      instance?.updateOptions({ readOnly });
    } finally {
      syncing.current = false;
    }
  }, [document.text, readOnly, uri]);
  useEffect(() => {
    if (selection?.path === document.path && editor.current) {
      editor.current.setPosition({ lineNumber: selection.line, column: 1 });
      editor.current.revealLineInCenter(selection.line);
      editor.current.focus();
    }
  }, [document.path, selection]);
  useEffect(() => {
    if (!findToken || !editor.current) return;
    editor.current.focus();
    void editor.current.getAction("actions.find")?.run();
    onFindHandled?.();
  }, [findToken, uri, onFindHandled]);
  useEffect(() => {
    if (!markdownCommand || readOnly) return;
    const instance = editor.current;
    const model = instance?.getModel();
    const selected = instance?.getSelection();
    if (!instance || !model || !selected) return;
    const edit = markdownEdit(model.getValue(), model.getOffsetAt(selected.getStartPosition()), model.getOffsetAt(selected.getEndPosition()), markdownCommand);
    const start = model.getPositionAt(edit.start), end = model.getPositionAt(edit.end);
    instance.pushUndoStop();
    instance.executeEdits("octode.markdown", [{ range: new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column), text: edit.text }]);
    const from = model.getPositionAt(edit.selectionStart), to = model.getPositionAt(edit.selectionEnd);
    instance.setSelection(new monaco.Selection(from.lineNumber, from.column, to.lineNumber, to.column));
    instance.pushUndoStop();
    instance.focus();
    instance.revealRange(instance.getSelection()!);
    onMarkdownHandled?.();
  }, [markdownCommand, onMarkdownHandled, readOnly]);
  useEffect(() => {
    if (!blameProjectId || !blameGutter.current || !editor.current) return;
    return mountGitBlame(editor.current, blameGutter.current, blameProjectId, document.path, document.text);
  }, [blameProjectId, document.path, document.text, uri]);
  return <>
    {blameProjectId && <div className="git-blame-gutter" aria-label="Git blame annotations" ref={blameGutter} />}
    <div className={`monaco-host${blameProjectId ? " with-git-blame" : ""}`} ref={host} />
  </>;
}
