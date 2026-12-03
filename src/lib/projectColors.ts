export const projectColors = [
  ["Turquoise", "#80cbc4"],
  ["Blue", "#68caff"],
  ["Purple", "#bd9df2"],
  ["Pink", "#e6a1cb"],
  ["Red", "#ff787d"],
  ["Orange", "#fb9551"],
  ["Yellow", "#e7d175"],
  ["Green", "#98d792"],
  ["Teal", "#51c5c5"],
  ["Silver", "#b0bec5"],
] as const;
export const projectColor = (color?: string) =>
  color && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : projectColors[0][1];
export function colorLuminance(hex: string) {
  const channels = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
}

// Saturated light-mode accents remain readable on both white and pale surfaces.
// Saved project colors (including the solid project selector) stay unchanged.
const lightAccents: Record<string, string> = {
  "#80cbc4": "#007066", "#68caff": "#0063bd", "#bd9df2": "#803ecc",
  "#e6a1cb": "#ae267d", "#ff787d": "#b62740", "#fb9551": "#a84405",
  "#e7d175": "#805e00", "#98d792": "#227321", "#51c5c5": "#006e7c",
  "#b0bec5": "#52647a",
};
export function lightProjectAccent(color?: string) {
  const selected = projectColor(color);
  if (lightAccents[selected]) return lightAccents[selected];
  let adjusted = selected;
  while (colorLuminance(adjusted) > .12) adjusted = `#${[1,3,5].map(offset => Math.floor(parseInt(adjusted.slice(offset, offset + 2), 16) * .92).toString(16).padStart(2, "0")).join("")}`;
  return adjusted;
}
