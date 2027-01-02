import Modal from "./Modal";
import { X } from "./DesignIcons";
import { filename } from "../lib/workspace";
import type { NavigationTargets } from "../devTypes";
export default function CodeNavigationTargets({ targets, setTargets, open }: {
  targets: NavigationTargets | null; setTargets: (targets: NavigationTargets | null) => void;
  open: (path: string, line?: number) => Promise<unknown>;
}) { return <>
      {targets && (
        <Modal className="code-modal-backdrop">
          <section
            className="navigation-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation targets"
          >
            <header>
              <strong>
                {targets.targets.length
                  ? "Choose a target"
                  : "No target found"}
              </strong>
              <button className="icon-button"
                aria-label="Close navigation" title="Close navigation"
                onClick={() => setTargets(null)}
              >
                <X size={17} />
              </button>
            </header>
            <p className="git-help">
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
          </section>
        </Modal>
      )}
  </>;
}
