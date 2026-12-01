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
  projectColors.find(([, value]) => value === color)?.[1] ??
  projectColors[0][1];

// Saturated light-mode accents remain readable on both white and pale surfaces.
// Saved project colors (including the solid project selector) stay unchanged.
const lightAccents: Record<string, string> = {
  "#80cbc4": "#007066", "#68caff": "#0063bd", "#bd9df2": "#803ecc",
  "#e6a1cb": "#ae267d", "#ff787d": "#b62740", "#fb9551": "#a84405",
  "#e7d175": "#805e00", "#98d792": "#227321", "#51c5c5": "#006e7c",
  "#b0bec5": "#52647a",
};
export const lightProjectAccent = (color?: string) => lightAccents[projectColor(color)];
