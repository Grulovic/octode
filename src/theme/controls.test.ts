import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { colorLuminance, projectColors } from "../lib/projectColors";
import { projectAccentTokens } from "./projectAccent";

const styles = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const path = join(directory, entry.name);
  return entry.isDirectory() ? styles(path) : path.endsWith(".css") ? [path] : [];
});

it("only uses theme tokens that exist", () => {
  const defined = new Set(readFileSync("src/theme/tokens.css", "utf8").match(/--oc-[\w-]+(?=\s*:)/g));
  const missing = styles("src").flatMap((path) =>
    [...readFileSync(path, "utf8").matchAll(/var\((--oc-[\w-]+)\s*\)/g)]
      .filter(([, token]) => !defined.has(token))
      .map(([, token]) => `${path}: ${token}`));
  expect(missing).toEqual([]);
});

it("keeps filled button text readable on every project color", () => {
  const contrast = (a: string, b: string) => {
    const [light, dark] = [colorLuminance(a), colorLuminance(b)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
  };
  expect(projectAccentTokens()["--oc-on-accent"]).toBe("#131518");
  expect(projectAccentTokens("#1a237e")["--oc-on-accent"]).toBe("#eceef2");
  expect(projectAccentTokens("#1a237e", "light")["--oc-on-accent"]).toBe("#ffffff");
  for (const color of [...projectColors.map(([, value]) => value), "#000000", "#1a237e", "#777777", "#ffffff"]) {
    for (const theme of ["dark", "light"] as const) {
      const tokens = projectAccentTokens(color, theme);
      expect(contrast(tokens["--oc-accent"], tokens["--oc-on-accent"])).toBeGreaterThan(3.9);
    }
  }
});
