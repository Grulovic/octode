import type { ComponentProps } from "react";
import "./modal.css";

/** Shared overlay layer; dialog content keeps its own semantics and dismissal rules. */
export default function Modal({ className = "", ...props }: ComponentProps<"div">) {
  // Stay in the workspace tree so parking a project also hides its dialogs.
  return <div {...props} className={`modal-layer ${className}`} />;
}
