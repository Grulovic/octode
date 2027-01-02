import { Check } from "./DesignIcons";
import "./save-status.css";

const text = { saved: "Saved", autosaved: "Autosaved", saving: "Saving…", loading: "Loading…", error: "Not saved" };

/** The one way to show whether work is saved: a tick, or an orange dot with the same wording in every tool. */
export default function SaveStatus({ state, count, onReview }: {
  state: keyof typeof text | "unsaved";
  /** Number of changes, where the tool can count them. */
  count?: number;
  /** Turns the unsaved text into a button that lists the changes. */
  onReview?: () => void;
}) {
  const pending = state === "unsaved" || state === "error";
  const content = <>
    {(state === "saved" || state === "autosaved") && <Check size={13} />}
    {pending && <span className="tool-unsaved-dot" aria-hidden="true" />}
    {state !== "unsaved" ? text[state] : count ? `${count} unsaved change${count === 1 ? "" : "s"}` : "Unsaved changes"}
  </>;
  return pending && onReview
    ? <button type="button" className="service-state is-unsaved" title="Review unsaved changes" onClick={onReview}>{content}</button>
    : <span className={`service-state ${pending ? "is-unsaved" : ""}`.trim()} role="status">{content}</span>;
}
