import { GripVertical } from "lucide-react";
import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { usePointerDrag, type PointerDrag } from "../hooks/usePointerDrag";
import { moveTab } from "../hooks/useTabReorder";
import { filename } from "../lib/workspace";
import { Folder, X } from "./DesignIcons";

type Drop = { root: string; after: boolean };

export default function ProjectRootList({ roots, setRoots, disabled }: {
  roots: string[];
  setRoots: Dispatch<SetStateAction<string[]>>;
  disabled: boolean;
}) {
  const list = useRef<HTMLDivElement>(null);
  const drag = useRef<(PointerDrag & { root: string }) | null>(null);
  const suppressClick = useRef(false);
  const [drop, setDrop] = useState<Drop | null>(null);
  const move = (root: string, target: Drop) =>
    setRoots((previous) => moveTab(previous, root, target.root, target.after, (path) => path));
  usePointerDrag<PointerDrag & { root: string }, Drop>({
    drag,
    scroll: list,
    suppressClick,
    onTarget: setDrop,
    place: (source, target) => move(source.root, target),
    targetAt: ({ clientX, clientY }) => {
      const row = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("[data-project-root]");
      const root = row?.dataset.projectRoot;
      if (disabled || !row || !root || !list.current?.contains(row) || root === drag.current?.root) return null;
      const bounds = row.getBoundingClientRect();
      return { root, after: clientY > bounds.top + bounds.height / 2 };
    },
  });
  return (
    <div className="root-list" ref={list} onClickCapture={(event) => {
      if (suppressClick.current) { event.preventDefault(); event.stopPropagation(); }
    }}>
      {roots.map((root, index) => (
        <div key={root} data-project-root={root}
          data-drop-edge={drop?.root === root ? (drop.after ? "after" : "before") : undefined}>
          {roots.length > 1 && <button type="button" className="project-root-grip"
            aria-label={`Reorder ${root}`} title="Drag or use the up and down arrow keys to reorder"
            disabled={disabled}
            onPointerDown={(event) => {
              if (event.button !== 0 || event.isPrimary === false) return;
              drag.current = { root, x: event.clientX, y: event.clientY, moved: false };
            }}
            onKeyDown={(event) => {
              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
              event.preventDefault();
              const after = event.key === "ArrowDown";
              const target = roots[index + (after ? 1 : -1)];
              if (target) move(root, { root: target, after });
            }}>
            <GripVertical size={14} aria-hidden="true" />
          </button>}
          <Folder size={15} />
          <span><strong>{filename(root)}</strong><small>{root.replace(/^\/Users\/[^/]+(?=\/|$)/, "~")}</small></span>
          <button className="icon-button compact" type="button" disabled={disabled} aria-label={`Remove ${root}`} title={`Remove ${root}`}
            onClick={() => setRoots((previous) => previous.filter((item) => item !== root))}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
