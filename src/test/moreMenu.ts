import { act } from "react";

/** Test helpers for the shared "…" menus. */
export const moreOptions = async (menu: string) => {
  const trigger = document.querySelector<HTMLButtonElement>(`[role="combobox"][aria-label="${menu}"]`);
  if (!trigger) throw new Error(`No menu ${menu}`);
  if (trigger.getAttribute("aria-expanded") !== "true") await act(async () => trigger.click());
  return [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
};
export const moreLabels = async (menu: string) => (await moreOptions(menu)).map((option) => option.textContent);
export const chooseMore = async (menu: string, label: string) => {
  const option = (await moreOptions(menu)).find((item) => item.textContent === label);
  if (!option) throw new Error(`No ${label} in ${menu}`);
  await act(async () => option.click());
};
