// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { NotesProvider, useNotes, useNotesStatus, useNotesVisibility } from "./NotesProvider";
import { VaultProvider, useVaults, useVaultStatus } from "./VaultProvider";
import { StickiesProvider, useStickies, useStickiesStatus } from "./StickiesProvider";
import { createWorkspaceRuntime } from "../lib/workspaceRegistry";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
it("isolates content edits from shell/status and sibling models, while publishing dirty/visibility transitions", async () => {
  localStorage.clear();
  let notes!: ReturnType<typeof useNotes>, vault!: ReturnType<typeof useVaults>, stickies!: ReturnType<typeof useStickies>;
  const renders = { shell: 0, visibility: 0, notes: 0, vault: 0, stickies: 0 };
  function Shell() { useNotesStatus(); useVaultStatus(); useStickiesStatus(); renders.shell++; return null; }
  function Visibility() { useNotesVisibility(); renders.visibility++; return null; }
  function Notes() { notes = useNotes(); renders.notes++; return null; }
  function Vault() { vault = useVaults(); renders.vault++; return null; }
  function Stickies() { stickies = useStickies(); renders.stickies++; return null; }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(<NotesProvider runtime={createWorkspaceRuntime()}><VaultProvider runtime={createWorkspaceRuntime()}><StickiesProvider runtime={createWorkspaceRuntime()}>
      <Shell /><Visibility /><Notes /><Vault /><Stickies />
    </StickiesProvider></VaultProvider></NotesProvider>));
    const clean = { ...renders };
    await act(async () => notes.create());
    expect(renders.shell).toBe(clean.shell + 1);
    expect(renders.visibility).toBe(clean.visibility);
    const dirty = { ...renders };
    await act(async () => notes.update({ text: "First keystroke" }));
    await act(async () => notes.update({ text: "Second keystroke" }));
    await act(async () => notes.setSearch("filter"));
    expect(renders.notes).toBeGreaterThan(dirty.notes);
    expect(renders.shell).toBe(dirty.shell);
    expect(renders.vault).toBe(dirty.vault);
    expect(renders.stickies).toBe(dirty.stickies);
    await act(async () => vault.create());
    const vaultDirty = { ...renders };
    await act(async () => vault.update({ ...vault.doc!, name: "Updated draft" }));
    expect(renders.shell).toBe(vaultDirty.shell);
    expect(renders.stickies).toBe(vaultDirty.stickies);
    await act(async () => stickies.update({ ...stickies.board, notes: [{ id: "qa", title: "First", color: "yellow", items: [] }] }));
    const stickyDirty = { ...renders };
    await act(async () => stickies.update({ ...stickies.board, notes: [{ ...stickies.board.notes[0], title: "Second" }] }));
    expect(renders.shell).toBe(stickyDirty.shell);
    expect(renders.notes).toBe(stickyDirty.notes);
    expect(renders.vault).toBe(stickyDirty.vault);
    await act(async () => notes.setVisible(true));
    expect(renders.shell).toBeGreaterThan(stickyDirty.shell);
    expect(renders.visibility).toBeGreaterThan(clean.visibility);
    await act(async () => stickies.setVisible(true));
    expect(notes.visible).toBe(false);
    expect(stickies.visible).toBe(true);
  } finally { await act(async () => root.unmount()); localStorage.clear(); }
});
