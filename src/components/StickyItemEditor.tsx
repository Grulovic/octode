import { lazy, memo, Suspense } from "react";
import type { StickyItem } from "../lib/stickies";
import type { useStickyItemActions } from "../hooks/useStickyItemActions";

const StickyRichText = lazy(() => import("./StickyRichText"));
export default memo(function StickyItemEditor({ item, noteId, change, indent, insert }: {
  item: StickyItem; noteId: string;
} & ReturnType<typeof useStickyItemActions>) {
  return <Suspense fallback={<div className="sticky-rich-editor sticky-rich-document">{item.text || "Write an item…"}</div>}>
    <StickyRichText item={item} onChange={patch => change(noteId, item.id, patch)}
      onIndent={direction => indent(noteId, item.id, direction)} onNewItem={() => insert(noteId, item.id)} />
  </Suspense>;
});
