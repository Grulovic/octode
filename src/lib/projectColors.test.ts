import { expect, it } from "vitest";
import { projectAccentTokens } from "../theme/projectAccent";
import { lightProjectAccent, projectColor, projectColors } from "./projectColors";

function luminance(hex: string) {
  const values = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
}

it("keeps saved selector colors and gives every light accent readable text contrast", () => {
  for (const [, color] of projectColors) {
    expect(projectColor(color)).toBe(color);
    const accent = lightProjectAccent(color);
    expect((luminance("#ffffff") + 0.05) / (luminance(accent) + 0.05)).toBeGreaterThanOrEqual(4.5);
    expect((luminance("#f1f3f5") + 0.05) / (luminance(accent) + 0.05)).toBeGreaterThanOrEqual(4.5);
    const selection = projectAccentTokens(color, "light")["--oc-selection"];
    expect((luminance(selection) + 0.05) / (luminance(accent) + 0.05)).toBeGreaterThanOrEqual(4.5);
    const channels = [1, 3, 5].map((offset) => parseInt(accent.slice(offset, offset + 2), 16));
    if (color !== "#b0bec5") expect(Math.max(...channels) - Math.min(...channels)).toBeGreaterThan(80);
  }
});

it("preserves custom hex colors and derives a readable light accent", () => {
  expect(projectColor('#123ABC')).toBe('#123abc');
  expect(projectColor('red;bad')).toBe(projectColors[0][1]);
  for (const color of ['#ffffff', '#000000', '#123abc', '#feee22']) {
    const accent = lightProjectAccent(color);
    expect((luminance('#f1f3f5') + .05) / (luminance(accent) + .05)).toBeGreaterThanOrEqual(4.5);
  }
  expect(projectAccentTokens('#123abc')['--oc-accent-ink']).toBe('#eceef2');
});
