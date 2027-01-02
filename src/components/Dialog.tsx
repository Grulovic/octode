import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import Modal from "./Modal";
import { X } from "./DesignIcons";
import "./dialog.css";

const focusable = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

/** The one dialog frame: title row with close, body, then a footer with Cancel before the main action. */
export default function Dialog({ title, detail, label = title, closeLabel = "Close", size = "small", flush = false, className = "", busy = false, backdropCloses = false, onClose, onEscape = onClose, onSubmit, footer, children }: {
  title: string;
  /** Muted text after the title, such as the file or folder it acts on. */
  detail?: string;
  /** Accessible name when it should differ from the title. */
  label?: string;
  closeLabel?: string;
  size?: "small" | "medium" | "large" | "drawer";
  /** Lets a diff or editor fill the body to its edges. */
  flush?: boolean;
  className?: string;
  /** Blocks every way of closing while work is running. */
  busy?: boolean;
  backdropCloses?: boolean;
  onClose: () => void;
  onEscape?: () => void;
  /** Renders the frame as a form. */
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const frame = useRef<HTMLElement | null>(null);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const lastInside = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const element = frame.current!;
    if (!element.contains(document.activeElement)) (lastInside.current ?? element).focus();
    return () => {
      const active = document.activeElement as HTMLElement | null;
      const inside = element.contains(active);
      if (inside) lastInside.current = active;
      if ((inside || active === document.body) && opener?.isConnected) opener.focus();
    };
  }, [opener]);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) onEscape();
    } else if (event.key === "Tab") {
      const items = [...frame.current!.querySelectorAll<HTMLElement>(focusable)].filter((item) => item.checkVisibility?.() ?? true);
      const active = document.activeElement;
      if (event.shiftKey ? active === items[0] || active === frame.current : active === items.at(-1)) {
        event.preventDefault();
        items.at(event.shiftKey ? -1 : 0)?.focus();
      }
    }
  };
  const props = {
    className: `dialog dialog-${size} ${className}`,
    role: "dialog",
    "aria-modal": true,
    "aria-label": label,
    "aria-busy": busy || undefined,
    tabIndex: -1,
    onKeyDown,
  };
  const content = <>
    <header className="dialog-header">
      <h2>{title}</h2>
      {detail && <span className="dialog-detail" title={detail}>{detail}</span>}
      <button type="button" className="icon-button" aria-label={closeLabel} title={closeLabel} disabled={busy} onClick={onClose}><X size={17} /></button>
    </header>
    <div className={`dialog-body ${flush ? "dialog-body-flush" : ""}`.trim()}>{children}</div>
    {footer && <footer className="dialog-footer">{footer}</footer>}
  </>;
  return <Modal className="dialog-backdrop" onMouseDown={(event) => { if (backdropCloses && !busy && event.target === event.currentTarget) onClose(); }}>
    {onSubmit
      ? <form {...props} ref={(element) => { frame.current = element; }} onSubmit={onSubmit}>{content}</form>
      : <section {...props} ref={(element) => { frame.current = element; }}>{content}</section>}
  </Modal>;
}
