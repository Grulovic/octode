// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import SaveStatus from "./SaveStatus";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("uses one wording and marker for every save state", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const show = async (node: React.ReactNode) => {
    await act(async () => root.render(node));
    return [host.textContent, !!host.querySelector("svg"), !!host.querySelector(".tool-unsaved-dot")];
  };
  expect(await show(<SaveStatus state="saved" />)).toEqual(["Saved", true, false]);
  expect(await show(<SaveStatus state="autosaved" />)).toEqual(["Autosaved", true, false]);
  expect(await show(<SaveStatus state="saving" />)).toEqual(["Saving…", false, false]);
  expect(await show(<SaveStatus state="loading" />)).toEqual(["Loading…", false, false]);
  expect(await show(<SaveStatus state="error" />)).toEqual(["Not saved", false, true]);
  expect(await show(<SaveStatus state="unsaved" />)).toEqual(["Unsaved changes", false, true]);
  expect(await show(<SaveStatus state="unsaved" count={1} />)).toEqual(["1 unsaved change", false, true]);
  const review = vi.fn();
  expect(await show(<SaveStatus state="unsaved" count={3} onReview={review} />)).toEqual(["3 unsaved changes", false, true]);
  await act(async () => host.querySelector<HTMLButtonElement>('button[title="Review unsaved changes"]')!.click());
  expect(review).toHaveBeenCalledOnce();
  await act(async () => root.unmount());
});
