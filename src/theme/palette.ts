// Neutral app UI palette. Keep values aligned with tokens.css.
export const colors = {
  "bg": "#0d1015",
  "panel": "#11151b",
  "content": "#14181f",
  "well": "#0f1318",
  "surface": "#1a1f27",
  "raised": "#161b22",
  "selection": "#1e242d",
  "border": "#303239",
  "borderSubtle": "#27292f",
  "borderStrong": "#42454f",
  "text": "#c9cbd1",
  "textStrong": "#eceef2",
  "muted": "#9699a3",
  "faint": "#838792",
  "disabled": "#61656f",
  "accent": "#80cbc4",
  "accentInk": "#131518",
  "accentTint": "rgba(128,203,196,0.12)",
  "focusRing": "rgba(128,203,196,0.25)",
  "unsaved": "#ff9e60",
  "unsavedTint": "rgba(255,158,96,0.12)",
  "error": "#f07178",
  "errorText": "#f5a3a8",
  "errorTint": "rgba(240,113,120,0.08)",
  "errorBorder": "rgba(240,113,120,0.45)",
  "warning": "#ffcb6b",
  "diffAdd": "rgba(195,232,141,0.10)",
  "diffDel": "rgba(240,113,120,0.13)",
  "scrim": "rgba(8,9,11,0.62)"
} as const;

export const syntax = {
  "keyword": "#c792ea",
  "type": "#ffcb6b",
  "function": "#82aaff",
  "string": "#c3e88d",
  "number": "#f78c6c",
  "operator": "#89ddff",
  "comment": "#74909c",
  "plain": "#c6ccd3"
} as const;

export const monoFont = '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace';

// Share neutral surfaces with the app while retaining Deep Ocean text colors.
export const deepOceanColors = {
  ...colors,
  text: "#c6ccd3",
  textStrong: "#e3e7ea",
  muted: "#8d9aa3",
  faint: "#7d8c96",
  disabled: "#5c6b74",
} as const;

// Light surfaces and syntax retain the same neutral/teal visual language.
export const lightColors = {
  bg: "#f1f3f5", panel: "#ffffff", content: "#ffffff", well: "#ffffff", surface: "#e9edf1", raised: "#ffffff",
  selection: "#dcece9", border: "#d4d9e0", borderSubtle: "#e5e8ed", borderStrong: "#b9c1cc",
  text: "#354052", textStrong: "#172132", muted: "#5e6a7c", faint: "#697588", disabled: "#8792a2",
  accent: "#246e68", accentInk: "#131518", accentTint: "rgba(36,110,104,0.10)",
  focusRing: "rgba(36,110,104,0.25)", unsaved: "#a54c16", unsavedTint: "rgba(165,76,22,0.10)",
  error: "#bc3546", errorText: "#a62939", errorTint: "rgba(188,53,70,0.07)",
  errorBorder: "rgba(188,53,70,0.45)", warning: "#896000",
  diffAdd: "rgba(45,125,62,0.12)", diffDel: "rgba(188,53,70,0.10)", scrim: "rgba(24,33,48,0.30)",
} as const;

export const lightSyntax = {
  keyword: "#8246a6", type: "#875d08", function: "#285eb4", string: "#34713a",
  number: "#a64e25", operator: "#216f80", comment: "#697588", plain: lightColors.text,
} as const;
