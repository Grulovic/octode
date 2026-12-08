import "./search-field.css";
import { memo, useImperativeHandle, useRef, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { Search, X } from "./DesignIcons";

interface SearchFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "className" | "type" | "children"> {
  ref?: Ref<HTMLInputElement>;
  className: string;
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  clearLabel: string;
  clearClassName?: string;
  clearIconSize?: number;
  children?: ReactNode;
}

/** Shared geometry/accessibility; the existing wrapper class owns focus styling. */
export default memo(function SearchField({ ref, className, value, onValueChange, label, clearLabel,
  clearClassName, clearIconSize = 14, children, ...inputProps }: SearchFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current!, []);
  return <div className={`${className} composite-search`}>
    <Search size={14} aria-hidden="true" />
    <input spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off" {...inputProps}
      ref={input} aria-label={label} value={value} onChange={event => onValueChange(event.target.value)} />
    {children}
    {value && <button type="button" className={clearClassName} aria-label={clearLabel} title={clearLabel}
      disabled={inputProps.disabled || inputProps.readOnly} onClick={() => { onValueChange(""); input.current?.focus(); }}>
      <X size={clearIconSize} aria-hidden="true" />
    </button>}
  </div>;
});
