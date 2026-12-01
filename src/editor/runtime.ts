import { registerSelectAll } from "../lib/selectAll";
import "monaco-editor/features/codicon/register";
// Load syntax grammars and editing controls without language-service or suggestion engines.
import * as monaco from "monaco-editor/editor";
import "monaco-editor/features/find/register";
import "monaco-editor/features/folding/register";
import "monaco-editor/features/bracketMatching/register";
import "monaco-editor/features/wordHighlighter/register";
import "monaco-editor/features/contextmenu/register";
import "monaco-editor/features/lineSelection/register";
import "monaco-editor/features/clipboard/register";
import "monaco-editor/features/cursorUndo/register";
import "monaco-editor/features/links/register";
import "monaco-editor/features/comment/register";
import "monaco-editor/features/linesOperations/register";
import "monaco-editor/features/multicursor/register";
import "monaco-editor/features/indentation/register";
import "monaco-editor/features/wordOperations/register";
import {
  conf as phpConf,
  language as phpGrammar,
} from "monaco-editor/languages/definitions/php/php.js";
monaco.languages.register({
  id: "php",
  extensions: [".php", ".phtml"],
  aliases: ["PHP", "php"],
});
monaco.languages.setLanguageConfiguration("php", phpConf);
monaco.languages.setMonarchTokensProvider("php", {
  ...phpGrammar,
  tokenizer: {
    ...phpGrammar.tokenizer,
    phpRoot: [
      [
        /(class|interface|trait|enum)(\s+)([a-zA-Z_]\w*)/,
        ["keyword.php", "", "type.php"],
      ],
      [
        /([a-zA-Z_]\w*)(?=\s*\()/,
        {
          cases: { "@phpKeywords": "keyword.php", "@default": "function.php" },
        },
      ],
      ...phpGrammar.tokenizer.phpRoot,
    ],
  },
});
import "monaco-editor/languages/definitions/javascript/register";
import "monaco-editor/languages/definitions/typescript/register";
import "monaco-editor/languages/definitions/html/register";
import "monaco-editor/languages/definitions/css/register";
import "monaco-editor/languages/definitions/scss/register";
import "monaco-editor/languages/definitions/less/register";
import "monaco-editor/languages/definitions/markdown/register";
import "monaco-editor/languages/definitions/yaml/register";
import "monaco-editor/languages/definitions/sql/register";
import "monaco-editor/languages/definitions/shell/register";
import "monaco-editor/languages/definitions/rust/register";
import "monaco-editor/languages/definitions/ini/register";

monaco.languages.register({
  id: "dotenv",
  filenames: [".env"],
  extensions: [".env"],
  aliases: ["Dotenv", "dotenv"],
});
monaco.languages.setLanguageConfiguration("dotenv", {
  comments: { lineComment: "#" },
});
monaco.languages.setMonarchTokensProvider("dotenv", {
  tokenPostfix: ".dotenv",
  tokenizer: {
    root: [
      [/#.*$/, "comment"],
      [/^(\s*)(export)(\s+)/, ["", "keyword", ""]],
      [/([\w.-]+)(\s*)(=)/, ["attribute.name", "", { token: "operator", next: "@value" }]],
    ],
    value: [
      [/^/, { token: "@rematch", next: "@pop" }],
      [/#.*$/, "comment", "@pop"],
      [/"/, "string", "@doubleQuoted"],
      [/'/, "string", "@singleQuoted"],
      [/\$\{[^}\r\n]+\}|\$[a-zA-Z_]\w*/, "variable"],
      [/[^#"'$\r\n]+/, "string"],
      [/\$/, "string"],
      [/$/, "", "@pop"],
    ],
    doubleQuoted: [
      [/\\./, "string.escape"],
      [/\$\{[^}\r\n]+\}|\$[a-zA-Z_]\w*/, "variable"],
      [/"/, "string", "@pop"],
      [/[^"\\$]+/, "string"],
      [/[$\\]/, "string"],
    ],
    singleQuoted: [
      [/'/, "string", "@pop"],
      [/[^']+/, "string"],
    ],
  },
});

monaco.languages.register({
  id: "json",
  extensions: [".json", ".jsonc"],
  aliases: ["JSON", "json"],
});
monaco.languages.setMonarchTokensProvider("json", {
  defaultToken: "",
  tokenPostfix: ".json",
  tokenizer: {
    root: [
      [/"(?:[^"\\\r\n]|\\.)*"(?=\s*:)/, "string.key"],
      [/"(?:[^"\\\r\n]|\\.)*"/, "string.value"],
      [/-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/, "number"],
      [/\b(?:true|false|null)\b/, "keyword"],
      [/[{}\[\]]/, "delimiter.bracket"],
      [/[:,]/, "delimiter"],
      [/\/\/.*$/, "comment"],
      [/\/\*/, "comment", "@comment"],
    ],
    comment: [
      [/[^*/]+/, "comment"],
      [/\*\//, "comment", "@pop"],
      [/[*/]/, "comment"],
    ],
  },
});
monaco.languages.setLanguageConfiguration("json", {
  brackets: [
    ["{", "}"],
    ["[", "]"],
  ],
  comments: { lineComment: "//", blockComment: ["/*", "*/"] },
});

export { monaco };

// Covers Code, Notes, SQL, merge panes and diff editors using this runtime.
registerSelectAll(() => {
  const focused = monaco.editor.getEditors().find((editor) => editor.hasTextFocus() && editor.getDomNode()?.contains(document.activeElement));
  if (!focused) return false;
  focused.trigger("keyboard", "editor.action.selectAll", null);
  return true;
});
