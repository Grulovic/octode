// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MoreMenu from "./MoreMenu";
import { chooseMore, moreOptions } from "../test/moreMenu";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root")!);
});
afterEach(async () => act(async () => root.unmount()));

it("runs the chosen action every time, including the first one twice", async () => {
  const exportAll = vi.fn(), remove = vi.fn();
  await act(async () => root.render(<MoreMenu label="More" items={[{ label: "Export", onSelect: exportAll }, { label: "Delete", onSelect: remove, danger: true }]} />));
  await chooseMore("More", "Export");
  await chooseMore("More", "Export");
  expect(exportAll).toHaveBeenCalledTimes(2);
  await chooseMore("More", "Delete");
  expect(remove).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[role="listbox"]')).toBeNull();
});

it("marks destructive actions, never shows one as selected, and blocks disabled ones", async () => {
  const remove = vi.fn();
  await act(async () => root.render(<MoreMenu label="More" items={[false, { label: "Rename", onSelect: vi.fn() }, { label: "Delete", onSelect: remove, danger: true, disabled: true }]} />));
  const options = await moreOptions("More");
  expect(options.map((option) => option.textContent)).toEqual(["Rename", "Delete"]);
  expect(options.every((option) => option.getAttribute("aria-selected") === "false")).toBe(true);
  expect(options[1].querySelector(".more-menu-danger")).not.toBeNull();
  await act(async () => options[1].click());
  expect(remove).not.toHaveBeenCalled();
});

it("shows nothing when no action applies", async () => {
  await act(async () => root.render(<MoreMenu label="More" items={[false]} />));
  expect(document.querySelector('[role="combobox"]')).toBeNull();
});
