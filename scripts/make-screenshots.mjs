import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { categories } from "./screenshots/scenarios.mjs";

const names = Object.keys(categories);
const slug = name => name.toLowerCase().replaceAll(" ", "-");
const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("--list")) {
  console.log("npm run makeScreenhots -- [--only <category[,category…]>]\n\nCategories:\n" + names.map(slug).join("\n"));
  process.exit(0);
}
const selected = args.length === 0 ? names : args.length === 2 && args[0] === "--only"
  ? args[1].split(",").map(value => names.find(name => slug(name) === value.trim().toLowerCase())) : [];
if (!selected.length || selected.includes(undefined)) {
  console.error("Unknown screenshot category or option. Run npm run makeScreenhots -- --list.");
  process.exit(1);
}

function supported(version) {
  const [major, minor] = version.replace(/^v/, "").split(".").map(Number);
  return major === 20 ? minor >= 19 : major === 22 ? minor >= 12 : major > 22;
}
if (!supported(process.versions.node)) {
  const versions = join(process.env.NVM_DIR || join(homedir(), ".nvm"), "versions", "node");
  const node = existsSync(versions) && readdirSync(versions).filter(supported)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .map(version => join(versions, version, "bin", "node")).find(existsSync);
  if (!node) {
    console.error("Node 20.19+ or 22.12+ is required.");
    process.exit(1);
  }
  const result = spawnSync(node, process.argv.slice(1), { stdio: "inherit" });
  if (result.error) console.error(result.error.message);
  process.exit(result.status ?? 1);
}

async function createOutput() {
  const date = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short" }).format(new Date());
  const desktop = join(homedir(), "Desktop");
  for (let run = 1; ; run++) {
    const path = join(desktop, "octode_screenshots_" + date + (run === 1 ? "" : "_" + run));
    try {
      await mkdir(path);
      return path;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
}

const { chromium } = await import("playwright");
const { createServer } = await import("vite");
const browser = await chromium.launch().catch(error => {
  if (error.message.includes("Executable doesn't exist")) {
    throw new Error("Install Chromium with npx playwright install chromium, then run the command again.");
  }
  throw error;
});
let server;
try {
  server = await createServer({
    clearScreen: false,
    server: { host: "127.0.0.1", port: 0, hmr: false },
    plugins: [{
      name: "octode-screenshot-fixtures",
      transformIndexHtml: html => html.replace("/src/main.tsx", "/scripts/screenshots/entry.js"),
    }],
  });
  await server.listen();
  const url = server.resolvedUrls.local[0];
  const output = await createOutput();
  const screenshots = [];
  const failures = [];

  for (const category of new Set(selected)) {
    const directory = join(output, (names.indexOf(category) + 1) + ". " + category);
    await mkdir(directory);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    try {
      // All app requests stay in the disposable fixture server.
      await context.route("**/*", route => route.request().url().startsWith(url) ? route.continue() : route.abort());
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", error => pageErrors.push(error.message));
      page.on("response", response => {
        if (response.status() >= 400 && response.request().resourceType() === "script") {
          pageErrors.push(response.status() + " " + new URL(response.url()).pathname);
        }
      });
      page.setDefaultTimeout(8000);
      const button = name => page.getByRole("button", { name, exact: true });
      const select = name => page.getByRole("combobox", { name, exact: true });
      let state = "Launch";
      let screenshotNumber = 0;
      try {
        await page.goto(url);
        await categories[category]({
          page, button, select,
          openProject: () => page.locator(".project-card").filter({ hasText: "Harbor" }).click(),
          empty: () => page.goto(url + "?empty"),
          fail: (command, message) => page.evaluate(failure => { window.octodeScreenshotFailure = failure; }, command ? { command, message } : null),
          shot: async (title, ready) => {
            state = title;
            await ready.waitFor({ state: "visible" });
            await page.evaluate(() => document.fonts.ready.then(() => undefined));
            const file = join(directory, (++screenshotNumber) + ". " + category + " - " + title + ".png");
            await page.screenshot({ path: file, animations: "disabled", caret: "hide" });
            screenshots.push({ category, state: title, file: relative(output, file) });
            state = "After " + title;
          },
        });
      } catch (error) {
        const message = [...error.message.split("\n").slice(0, 8), ...new Set(pageErrors)].join("\n");
        failures.push({ category, state, message });
        console.error(category + " (" + state + ") " + message);
      }
    } finally {
      await context.close();
    }
  }

  await writeFile(join(output, "manifest.json"), JSON.stringify({ mode: "Headless Chromium with simulated Tauri services", screenshots, failures }, null, 2) + "\n");
  console.log("Saved " + screenshots.length + " screenshots to " + output);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
  await server?.close();
}
