import type { IdeTheme } from "../theme/ideThemes";
import { deepOceanColors as colors, syntax, lightColors, lightSyntax } from "../theme/palette";
import type { editor } from "monaco-editor";
// Adapted from Kostya Safonov's DeepOcean.theme.json and themes/DeepOcean.xml.
// https://github.com/KostyaSafonov/DeepOceanTheme (editor scheme b1ba5a5).
export const deepOcean: editor.IStandaloneThemeData = {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "", foreground: "cdd3de" },
    { token: "comment", foreground: "4d6470" },
    { token: "keyword", foreground: "efaeef" },
    { token: "keyword.php", foreground: "dca9dc" },
    { token: "string", foreground: "98d792" },
    { token: "string.key.json", foreground: "fdbdfd" },
    { token: "string.escape", foreground: "85c3f4" },
    { token: "number", foreground: "ff9e60" },
    { token: "variable", foreground: "cdd3de" },
    { token: "variable.php", foreground: "fb9551" },
    { token: "identifier.php", foreground: "e4c16c" },
    { token: "type", foreground: "e7d175" },
    { token: "type.identifier", foreground: "e7d175" },
    { token: "function", foreground: "68caff" },
    { token: "delimiter", foreground: "3b8c8c" },
    { token: "operator", foreground: "51c5c5" },
    { token: "tag", foreground: "ff787d" },
    { token: "attribute.name", foreground: "efaeef" },
    { token: "attribute.value", foreground: "98d792" },
    { token: "regexp", foreground: "e2725a" },
    { token: "invalid", foreground: "ff5370" },
    { token: "metatag", foreground: "58abdc" },
  ],
  colors: {
    "editor.background": colors.content, "editor.foreground": colors.text,
    "editor.lineHighlightBackground": colors.surface, "editorLineNumber.foreground": colors.faint,
    "editorLineNumber.activeForeground": colors.text, "editor.selectionBackground": colors.selection,
    "editor.inactiveSelectionBackground": colors.surface, "editorCursor.foreground": colors.accent,
    "editorIndentGuide.background1": colors.border, "editorIndentGuide.activeBackground1": colors.borderStrong,
    "editorWhitespace.foreground": colors.borderStrong, "editorGutter.background": colors.content,
    "editorWidget.background": colors.raised, "editorWidget.border": colors.borderStrong,
    "editorWidget.foreground": colors.text, "widget.border": colors.borderStrong,
    "widget.shadow": "#00000055", "focusBorder": colors.accent,
    "input.background": colors.bg, "input.foreground": colors.text,
    "input.border": colors.borderStrong, "input.placeholderForeground": colors.muted,
    "inputOption.activeBackground": colors.selection, "inputOption.activeForeground": colors.accent,
    "inputOption.activeBorder": colors.accent, "inputOption.hoverBackground": colors.surface,
    "inputValidation.errorBackground": "#f0717814", "inputValidation.errorForeground": colors.errorText,
    "inputValidation.errorBorder": colors.error,
    "inputValidation.warningBackground": "#ffcb6b14", "inputValidation.warningForeground": colors.warning,
    "inputValidation.warningBorder": colors.warning,
    "inputValidation.infoBackground": colors.panel, "inputValidation.infoForeground": colors.text,
    "inputValidation.infoBorder": colors.accent,
    "icon.foreground": colors.muted, "disabledForeground": colors.disabled,
    "toolbar.hoverBackground": colors.surface, "toolbar.activeBackground": colors.selection,
    "editor.findMatchBackground": "#80cbc440", "editor.findMatchHighlightBackground": colors.selection,
    "editorLink.activeForeground": colors.accent, "editorError.foreground": colors.error,
    "diffEditor.insertedTextBackground": "#c3e88d26", "diffEditor.removedTextBackground": "#f071782e",
    "diffEditor.insertedLineBackground": "#c3e88d19", "diffEditor.removedLineBackground": "#f0717821",
    "scrollbarSlider.background": `${colors.borderStrong}99`, "scrollbarSlider.hoverBackground": `${colors.borderStrong}cc`,
    "scrollbarSlider.activeBackground": colors.borderStrong,
  },
};
export const terminalTheme = {
  background: colors.well, foreground: colors.text, cursor: colors.accent,
  selectionBackground: colors.selection, black: colors.bg, red: colors.error,
  green: syntax.string, yellow: syntax.type, blue: syntax.function, magenta: syntax.keyword,
  cyan: syntax.operator, white: colors.text, brightBlack: colors.faint,
  brightRed: colors.errorText, brightGreen: syntax.string, brightYellow: colors.warning,
  brightBlue: syntax.function, brightMagenta: syntax.keyword, brightCyan: colors.accent, brightWhite: colors.textStrong,
};

export const daylight: editor.IStandaloneThemeData = {
  base: "vs", inherit: true,
  rules: [
    { token: "", foreground: lightColors.text.slice(1) },
    ...Object.entries(lightSyntax).filter(([token]) => token !== "plain").map(([token, color]) => ({ token, foreground: color.slice(1) })),
    { token: "type.identifier", foreground: lightSyntax.type.slice(1) },
    { token: "tag", foreground: lightColors.error.slice(1) },
    { token: "attribute.name", foreground: lightSyntax.keyword.slice(1) },
    { token: "attribute.value", foreground: lightSyntax.string.slice(1) },
  ],
  // Reuse every configured widget/gutter/diff color with its light equivalent.
  colors: Object.fromEntries(Object.entries(deepOcean.colors).map(([name, value]) => {
    for (const key of Object.keys(colors) as (keyof typeof colors)[]) {
      if (value.startsWith(colors[key]) && colors[key].startsWith("#"))
        return [name, lightColors[key] + value.slice(colors[key].length)];
    }
    return [name, value];
  })),
};

export const lightTerminalTheme = {
  background: lightColors.panel, foreground: lightColors.text, cursor: lightColors.accent,
  selectionBackground: lightColors.selection, black: "#253042", red: lightColors.error,
  green: lightSyntax.string, yellow: lightSyntax.type, blue: lightSyntax.function,
  magenta: lightSyntax.keyword, cyan: lightSyntax.operator, white: "#626c7c", brightBlack: lightColors.faint,
  brightRed: lightColors.errorText, brightGreen: lightSyntax.string, brightYellow: lightColors.warning,
  brightBlue: lightSyntax.function, brightMagenta: lightSyntax.keyword, brightCyan: lightColors.accent, brightWhite: "#798495",
};

export function ideEditorTheme({ ui, syntax: highlighting }: IdeTheme): editor.IStandaloneThemeData {
  const palette = { ...colors, ...ui, selection: ui.borderStrong, accent: highlighting.function };
  return {
    base: "vs-dark",
    inherit: true,
    rules: Object.entries({
      "": ui.text, ...highlighting, variable: ui.text, delimiter: highlighting.operator,
      tag: highlighting.keyword, "attribute.name": highlighting.type, "attribute.value": highlighting.string,
    }).map(([token, value]) => ({ token, foreground: value.slice(1) })),
    colors: Object.fromEntries(Object.entries(deepOcean.colors).map(([name, value]) => {
      const key = (Object.keys(colors) as (keyof typeof colors)[]).find(key => value.startsWith(colors[key]));
      return [name, key ? palette[key] + value.slice(colors[key].length) : value];
    })),
  };
}
