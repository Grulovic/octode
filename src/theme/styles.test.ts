import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const css = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((path) => path.endsWith(".css"))
  .map((path) => ({ path, text: readFileSync(join("src", path), "utf8").replace(/\/\*[\s\S]*?\*\//g, "") }));
const all = css.map((file) => file.text).join("\n");

it("keeps text on six sizes", () => {
  const scale = ["11", "12", "13", "14", "16", "20"];
  const wrong = css.flatMap(({ path, text }) =>
    [...text.matchAll(/(?<![\w-])(?:font-size|font|--oc-text-[\w-]+)\s*:\s*[^;{}]*?([\d.]+)px/g)]
      .filter((match) => !scale.includes(match[1])).map((match) => `${path}: ${match[0]}`));
  expect(wrong).toEqual([]);
});

it("keeps corners on the shared radius tokens", () => {
  const wrong = css.flatMap(({ path, text }) =>
    [...text.matchAll(/border(?:-\w+-\w+)?-radius\s*:\s*([^;{}]+)/g)]
      .filter((match) => /[1-9][\d.]*px/.test(match[1])).map((match) => `${path}: ${match[0]}`));
  expect(wrong).toEqual([]);
  expect(new Set([...all.matchAll(/--oc-radius-[\w-]+:\s*([^;]+);/g)].map((match) => match[1]))).toEqual(new Set(["4px", "6px", "10px", "999px"]));
});

it("loads Markdown preview styles with the preview itself, not with Notes", () => {
  const component = readFileSync("src/components/MarkdownPreview.tsx", "utf8");
  const styles = css.find((file) => file.path.endsWith("markdown-preview.css"));
  expect(component).toContain('import "./markdown-preview.css"');
  expect(styles?.text).toContain(".notes-markdown {");
  expect(css.find((file) => file.path.endsWith("components/notes.css"))?.text).not.toMatch(/^\.notes-markdown/m);
});

it("does not draw a second focus ring inside Quick open", () => {
  // Needs four classes to beat the app-wide :focus-visible ring.
  expect(all).toMatch(/\.app-shell \.quick-open-backdrop \.quick-open-input > input:is\(:focus, :focus-visible\)[^{]*\{[^}]*outline: none; box-shadow: none/);
});

it("does not use the unsaved colour for new terminal output", () => {
  const rule = css.find((file) => file.path.endsWith("terminal.css"))!.text.match(/\n\.terminal-output-dot \{[^}]*\}/)?.[0];
  expect(rule).toContain("var(--oc-accent)");
  expect(rule).not.toContain("unsaved");
});
