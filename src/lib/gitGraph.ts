import type { GitCommit } from "../devTypes";

/** Draw only recorded parent relationships. Filtered lists deliberately omit edges. */
export function commitGraphRows(commits: GitCommit[], filtered = false) {
  const rows = new Map<string, { x: number; paths: string[] }>();
  let lanes: string[] = [];
  let width = 20;
  const x = (lane: number) => 10 + lane * 12;
  for (const commit of commits) {
    if (filtered || !commit.parents) { rows.set(commit.hash, { x: 10, paths: [] }); continue; }
    const existing = lanes.indexOf(commit.hash);
    if (existing < 0) lanes.push(commit.hash);
    const lane = lanes.indexOf(commit.hash);
    const before = [...lanes];
    lanes.splice(lane, 1);
    const parents = [...new Set(commit.parents)];
    let inserted = 0;
    for (const parent of parents) {
      if (!lanes.includes(parent)) lanes.splice(Math.min(lane + inserted++, lanes.length), 0, parent);
    }
    const paths: string[] = [];
    if (existing >= 0) paths.push(`M ${x(lane)} 0 L ${x(lane)} 15`);
    before.forEach((hash, index) => {
      if (hash === commit.hash) return;
      paths.push(`M ${x(index)} 0 C ${x(index)} 15 ${x(lanes.indexOf(hash))} 15 ${x(lanes.indexOf(hash))} 30`);
    });
    for (const parent of parents) paths.push(`M ${x(lane)} 15 C ${x(lane)} 23 ${x(lanes.indexOf(parent))} 23 ${x(lanes.indexOf(parent))} 30`);
    width = Math.max(width, x(Math.max(before.length, lanes.length) - 1) + 10);
    rows.set(commit.hash, { x: x(lane), paths });
  }
  return { rows, width };
}
