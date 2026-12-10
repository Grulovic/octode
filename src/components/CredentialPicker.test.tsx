// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import CredentialPicker from "./CredentialPicker";
import * as vaults from "../lib/vaults";
import type { VaultItem } from "../lib/vaults";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT:true });
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML=""; });
it("offers Create new first, filters existing items and creates inline without persisting anything", async () => {
  const load=vi.spyOn(vaults,"projectCredentials").mockResolvedValue([
    {id:"login",kind:"login",label:"Production login",username:"deploy",value:""},
    {id:"key",kind:"privateKey",label:"Private key",username:"ssh",value:""},
  ]);
  const save=vi.spyOn(vaults,"saveVault");
  let selection:{vaultItemId?:string;credentialDraft?:VaultItem}={vaultItemId:"login"};
  function Harness(){ const [value,setValue]=useState(selection); selection=value;return <CredentialPicker projectId="project" kind="login" name="New server" value={value} onChange={setValue}/>; }
  const host=document.createElement("div");document.body.append(host);const root=createRoot(host);
  const click=async (element:HTMLElement)=>act(async()=>element.click());
  try {
    await act(async()=>root.render(<Harness/>));
    expect(load).toHaveBeenCalledWith("project");
    const select=host.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    await click(select);
    const options=[...document.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map((o)=>o.textContent)).toEqual(["Create new…","Production login · deploy"]);
    await click(options[0]);
    const dialog=host.querySelector<HTMLFormElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    const label=dialog.querySelector<HTMLInputElement>('[aria-label="Credential label"]')!;
    await act(async()=>{ Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(label,"Independent login");label.dispatchEvent(new Event("input",{bubbles:true})); });
    expect(selection.credentialDraft?.label).toBe("Independent login");
    expect(save).not.toHaveBeenCalled();
    await click([...dialog.querySelectorAll<HTMLButtonElement>('button')].find((b)=>b.textContent==="Cancel")!);
    expect(selection).toEqual({vaultItemId:"login",credentialDraft:undefined});
    await click(select);
    await click(document.querySelector<HTMLElement>('[role="option"]')!);
    await act(async()=>host.querySelector<HTMLFormElement>('[role="dialog"]')!.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true})));
    expect(selection.vaultItemId).toBe("");
    expect(selection.credentialDraft).toMatchObject({kind:"login",label:"New server"});
    expect(host.textContent).toContain("when you Save");
    expect(save).not.toHaveBeenCalled();
  } finally { await act(async()=>root.unmount()); }
});
