import CustomSelect from "./CustomSelect";
import { MoreHorizontal } from "./DesignIcons";

export interface MoreAction {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  /** Destructive actions go last and are shown in red. */
  danger?: boolean;
}

/** The "…" menu for a toolbar's occasional actions. Falsy items are left out. */
export default function MoreMenu({ label, items, compact = false, disabled = false }: {
  label: string;
  items: (MoreAction | false | null | undefined)[];
  compact?: boolean;
  disabled?: boolean;
}) {
  const actions = items.filter((item): item is MoreAction => !!item);
  if (!actions.length) return null;
  return <CustomSelect
    aria-label={label}
    title="More actions"
    className={`icon-button more-menu${compact ? " compact" : ""}`}
    value=""
    fitContent
    disabled={disabled}
    triggerContent={<MoreHorizontal size={compact ? 14 : 16} />}
    renderOptionLabel={(value, text) => actions[Number(value)]?.danger ? <span className="more-menu-danger">{text}</span> : text}
    onChange={(event) => actions[Number(event.target.value)]?.onSelect()}
  >
    {actions.map((action, index) => <option key={action.label} value={index} disabled={action.disabled}>{action.label}</option>)}
  </CustomSelect>;
}
