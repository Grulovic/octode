import Dialog from "./Dialog";
import { filename } from "../lib/workspace";
import type { NavigationTargets } from "../devTypes";
export default function CodeNavigationTargets({ targets, setTargets, open }: {
  targets: NavigationTargets | null; setTargets: (targets: NavigationTargets | null) => void;
  open: (path: string, line?: number) => Promise<unknown>;
}) { return <>
      {targets && (
        <Dialog size="medium" title={targets.targets.length ? "Choose a target" : "No target found"} label="Navigation targets" closeLabel="Close navigation" onClose={() => setTargets(null)}>
            <p>
              Choose the file, declaration, or translation locale to open.
            </p>
            {targets.truncated && (
              <p>Search limit reached. Narrow the project or use Search.</p>
            )}
            {targets.targets.map((item) => (
              <button
                className="navigation-result"
                key={`${item.path}:${item.line}`}
                onClick={() => {
                  void open(item.path, item.line);
                  setTargets(null);
                }}
              >
                <strong>
                  {item.label} · {filename(item.path)}:{item.line}
                </strong>
                <code>{item.preview}</code>
                <small>{item.path}</small>
              </button>
            ))}
        </Dialog>
      )}
  </>;
}
