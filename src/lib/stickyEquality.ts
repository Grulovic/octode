import type { StickyBoard } from "./stickies";

// Stickies updates are immutable. Cache exact JSON per note/tag, including rich text,
// rather than reserializing the entire board for every render and dirty check.
const signatures = new WeakMap<object, string>();
function signature(value: object): string {
  let result = signatures.get(value);
  if (result === undefined) {
    result = JSON.stringify(value);
    signatures.set(value, result);
  }
  return result;
}
export function stickyValuesEqual(a: object, b: object): boolean {
  return a === b || signature(a) === signature(b);
}
function listEqual(a: object[], b: object[]): boolean {
  return a === b || (a.length === b.length && a.every((value, index) => stickyValuesEqual(value, b[index])));
}
export function stickyBoardsEqual(a: StickyBoard, b: StickyBoard): boolean {
  return a === b || (listEqual(a.notes, b.notes) && listEqual(a.tags, b.tags));
}
