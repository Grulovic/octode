import type { HTMLAttributes, ReactNode } from "react";
import SearchField from "./SearchField";
import "./sidebar-header.css";

/** First row of every tool sidebar: title and count (or tabs), then its actions with + last. */
export default function SidebarHeader({ title, count, titleButton, tabs, className = "", children, ...row }:
  Omit<HTMLAttributes<HTMLElement>, "title"> & {
    title?: string;
    count?: number;
    /** Makes the title itself clickable, for lists with a selectable top level. */
    titleButton?: { title: string; pressed: boolean; onClick: () => void };
    /** Replaces the title when one sidebar holds several lists. */
    tabs?: ReactNode;
    children?: ReactNode;
  }) {
  const label = <strong>{title}{count !== undefined && <> <span>{count}</span></>}</strong>;
  return <header className={`sidebar-header ${className}`} {...row}>
    {tabs ?? (titleButton
      ? <button type="button" className="sidebar-header-title" title={titleButton.title} aria-pressed={titleButton.pressed} onClick={titleButton.onClick}>{label}</button>
      : label)}
    <div className="sidebar-header-actions">{children}</div>
  </header>;
}

/** Second row of a tool sidebar. `noun` is the plural shown in its labels, such as "connections". */
export function SidebarSearch({ noun, value, onValueChange }: { noun: string; value: string; onValueChange: (value: string) => void }) {
  return <SearchField className="sidebar-search" label={`Search ${noun}`} placeholder={`Search ${noun}…`}
    value={value} onValueChange={onValueChange} clearLabel={`Clear ${noun} search`} />;
}

export function SidebarNoMatches({ noun, onClear }: { noun: string; onClear: () => void }) {
  return <div className="sidebar-search-empty">No matching {noun}.<button type="button" className="search-empty-clear" onClick={onClear}>Clear search</button></div>;
}
