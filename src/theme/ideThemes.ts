export const ideThemes = {
  "one-dark": {
    label: "One Dark",
    ui: {
      bg: "#21252b",
      panel: "#242830",
      content: "#282c34",
      well: "#23272e",
      surface: "#303540",
      raised: "#2c313a",
      border: "#3e4451",
      borderSubtle: "#363c46",
      borderStrong: "#505866",
      text: "#abb2bf",
      textStrong: "#e6e9ef",
      muted: "#9aa3b2",
      faint: "#8792a4",
    },
    syntax: {
      keyword: "#c678dd",
      type: "#e5c07b",
      function: "#61afef",
      string: "#98c379",
      number: "#d19a66",
      operator: "#56b6c2",
      comment: "#8691a3",
    },
  },
  "dracula": {
    label: "Dracula",
    ui: {
      bg: "#1e1f29",
      panel: "#21222c",
      content: "#282a36",
      well: "#242530",
      surface: "#343746",
      raised: "#303240",
      border: "#44475a",
      borderSubtle: "#383a4b",
      borderStrong: "#585b70",
      text: "#f8f8f2",
      textStrong: "#ffffff",
      muted: "#b9bbcc",
      faint: "#9ca2bc",
    },
    syntax: {
      keyword: "#ff79c6",
      type: "#8be9fd",
      function: "#bd93f9",
      string: "#f1fa8c",
      number: "#ffb86c",
      operator: "#ff79c6",
      comment: "#929ec4",
    },
  },
  "nord": {
    label: "Nord",
    ui: {
      bg: "#242933",
      panel: "#292e39",
      content: "#2e3440",
      well: "#2a303b",
      surface: "#3b4252",
      raised: "#343b49",
      border: "#434c5e",
      borderSubtle: "#394150",
      borderStrong: "#4c566a",
      text: "#d8dee9",
      textStrong: "#eceff4",
      muted: "#b3bdce",
      faint: "#9ca9be",
    },
    syntax: {
      keyword: "#81a1c1",
      type: "#8fbcbb",
      function: "#88c0d0",
      string: "#a3be8c",
      number: "#b48ead",
      operator: "#ebcb8b",
      comment: "#97a5bb",
    },
  },
} as const;

export type IdeTheme = (typeof ideThemes)[keyof typeof ideThemes];
export type ThemeName = "dark" | "light" | keyof typeof ideThemes;

export function normalizeTheme(value: unknown): ThemeName {
  if (value === "light") return value;
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(ideThemes, value)
    ? value as keyof typeof ideThemes : "dark";
}

export function ideTheme(name: ThemeName) {
  return name === "dark" || name === "light" ? undefined : ideThemes[name];
}
