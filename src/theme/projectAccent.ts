import { ideTheme, normalizeTheme, type ThemeName } from "./ideThemes";
import { projectColor, lightProjectAccent, colorLuminance } from "../lib/projectColors";
import { colors, lightColors } from "./palette";

function mix(accent: string, background: string, weight: number) {
  const channels = [1, 3, 5].map((offset) => Math.round(
    parseInt(accent.slice(offset, offset + 2), 16) * weight +
    parseInt(background.slice(offset, offset + 2), 16) * (1 - weight),
  ).toString(16).padStart(2, "0"));
  return `#${channels.join("")}`;
}

let currentColor: string | undefined;

export function projectAccentTokens(color?: string, theme: ThemeName = "dark") {
  const palette = theme === "light" ? lightColors : ideTheme(theme)?.ui ?? colors;
  const accent = theme === "light" ? lightProjectAccent(color) : projectColor(color);
  return {
    "--oc-accent": accent,
    "--oc-accent-ink": colorLuminance(projectColor(color)) < .3 ? "#eceef2" : colors.accentInk,
    // Filled controls sit on the accent itself, so pick the ink that contrasts with it.
    "--oc-on-accent": theme === "light" ? "#ffffff" : colorLuminance(accent) < .18 ? "#eceef2" : colors.accentInk,
    "--oc-accent-tint": `${accent}1f`,
    "--oc-focus-ring": `0 0 0 3px ${accent}40`,
    "--oc-selection": mix(accent, palette.panel, theme === "light" ? 0.18 : 0.14),
    "--oc-border": palette.border,
    "--oc-border-subtle": palette.borderSubtle,
    "--oc-border-strong": palette.borderStrong,
  };
}

// Set these on the root so menus and dialogs portaled to body share the accent.
export function applyProjectAccent(color?: string) {
  currentColor = color;
  refreshProjectAccent();
}

export function refreshProjectAccent() {
  const theme = normalizeTheme(document.documentElement.dataset.theme);
  for (const [name, value] of Object.entries(projectAccentTokens(currentColor, theme))) {
    document.documentElement.style.setProperty(name, value);
  }
}
