import type { Terminal } from "@xterm/xterm";
import type { WebglAddon } from "@xterm/addon-webgl";

/** Load GPU rendering after open; unsupported GPUs and context loss retain xterm's default renderer. */
export function installTerminalRenderer(terminal: Terminal): () => void {
  let stopped = false;
  let addon: WebglAddon | undefined;
  let contextLoss: { dispose(): void } | undefined;
  const fallback = () => {
    contextLoss?.dispose();
    contextLoss = undefined;
    const current = addon;
    addon = undefined;
    // Activation can fail part-way through when WebGL is disabled or resources are exhausted.
    try { current?.dispose(); } catch { /* The default renderer remains available. */ }
  };
  if (typeof WebGL2RenderingContext !== "undefined") {
    void import("@xterm/addon-webgl").then(({ WebglAddon }) => {
      if (stopped) return;
      try {
        addon = new WebglAddon();
        contextLoss = addon.onContextLoss(fallback);
        terminal.loadAddon(addon);
      } catch { fallback(); }
    }).catch(() => { /* Keep the default renderer if the optional chunk cannot load. */ });
  }
  return () => { stopped = true; fallback(); };
}
