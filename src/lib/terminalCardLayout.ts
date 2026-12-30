export type Direction = "right" | "below";
export type Layout = string | Split | null;
type Split = { id: string; direction: Direction; ratio: number; first: Layout; second: Layout };
export type Rect = { left: number; top: number; width: number; height: number };
export type Divider = { split: Split; bounds: Rect; rect: Rect };

export function editLayout(tree: Layout, id: string, replace: (node: Exclude<Layout, null>) => Layout): Layout {
  if (!tree) return null;
  if ((typeof tree === "string" ? tree : tree.id) === id) return replace(tree);
  if (typeof tree === "string") return tree;
  const first = editLayout(tree.first, id, replace);
  const second = editLayout(tree.second, id, replace);
  return first && second ? { ...tree, first, second } : first ?? second;
}

export function splitLayout(tree: Layout, target: string, id: string, direction: Direction): Layout {
  const pair = (first: Layout): Split => ({ id: 'split-' + id, direction, ratio: 0.5, first, second: id });
  return tree && target ? editLayout(tree, target, pair) : tree ? pair(tree) : id;
}

export function placeCards(layout: Layout, hidden: Set<string>, width: number, height: number) {
  const cards = new Map<string, Rect>();
  const dividers: Divider[] = [];
  // Measure only visible leaves so minimized branches release their space.
  function measure(node: Layout): { width: number; height: number; place: (bounds: Rect) => void } | null {
    if (!node) return null;
    if (typeof node === "string") return hidden.has(node) ? null : {
      width: 290, height: 140, place: bounds => { cards.set(node, bounds); },
    };
    const a = measure(node.first), b = measure(node.second);
    if (!a || !b) return a ?? b;
    const across = node.direction === "right";
    return {
      width: across ? a.width + 6 + b.width : Math.max(a.width, b.width),
      height: across ? Math.max(a.height, b.height) : a.height + 6 + b.height,
      place(bounds) {
        const extent = across ? "width" : "height";
        const offset = across ? "left" : "top";
        const available = bounds[extent] - 6;
        const first = Math.max(a![extent], Math.min(available - b![extent], available * node.ratio));
        a!.place({ ...bounds, [extent]: first });
        dividers.push({ split: node, bounds, rect: { ...bounds, [offset]: bounds[offset] + first, [extent]: 6 } });
        b!.place({ ...bounds, [offset]: bounds[offset] + first + 6, [extent]: available - first });
      },
    };
  }
  const root = measure(layout);
  const bounds = { left: 0, top: 0, width: Math.max(width, root?.width ?? 0), height: Math.max(height, root?.height ?? 0) };
  root?.place(bounds);
  return { cards, dividers, bounds };
}

export type Dock = { source: string; target: string; edge: "left" | "right" | "above" | "below" };
export function dockCard(tree: Layout, { source, target, edge }: Dock, branchId: string): Layout {
  if (source === target) return tree;
  const rest = editLayout(tree, source, () => null);
  const before = edge === "left" || edge === "above";
  return editLayout(rest, target, () => ({
    id: branchId, ratio: 0.5, direction: edge === "left" || edge === "right" ? "right" : "below",
    first: before ? source : target, second: before ? target : source,
  }));
}
