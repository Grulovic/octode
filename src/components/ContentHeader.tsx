import type { ReactNode } from "react";
import "./content-header.css";

/** The one-row title bar above a tool's main area: name, status, then actions with the main one last. */
export default function ContentHeader({ title, status, connected, hidden, children }: {
  title: string;
  status?: ReactNode;
  /** Shows a connection dot before the name. */
  connected?: boolean;
  hidden?: boolean;
  children?: ReactNode;
}) {
  return <header className="content-header" hidden={hidden}>
    {connected !== undefined && <span className={`connection-dot ${connected ? "connected" : ""}`} aria-hidden="true" />}
    <h2 title={title}>{title}</h2>
    {status && <span className="content-header-status">{status}</span>}
    <div className="content-header-actions">{children}</div>
  </header>;
}
