import SearchField from "./SearchField";
import { memo, useMemo, useRef } from "react";
import type { DbTable } from "../toolTypes";
import { Table2 } from "./DesignIcons";
import WindowedList from "./WindowedList";

const tableKey = (item: DbTable) => JSON.stringify([item.schema, item.name]);

export default memo(function DatabaseTableList({ tables, selected, busy, search, onSearch, onBrowse }: {
  tables: DbTable[]; selected: DbTable | null; busy: boolean; search: string;
  onSearch: (value: string) => void; onBrowse: (table: DbTable) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return tables.filter(item => item.name.toLocaleLowerCase().includes(query));
  }, [tables, search]);
  const clear = () => { onSearch(""); input.current?.focus(); };
  return <div className="database-table-list" aria-label="Tables">
    <SearchField ref={input} className="database-table-search" label="Search tables" placeholder="Search tables…"
      value={search} onValueChange={onSearch} clearLabel="Clear table search" clearClassName="database-search-clear">
      <span className="search-count">{filtered.length}</span>
    </SearchField>
    <WindowedList items={filtered} itemKey={tableKey} rowHeight={30}
      className="database-table-scroll" resetKey={search}>
      {item => <button key={tableKey(item)} disabled={busy}
        className={`service-list-item ${selected?.name === item.name && selected.schema === item.schema ? "selected" : ""}`}
        onClick={() => onBrowse(item)}>
        <Table2 size={13} /><span>{item.name}<small>{item.schema}</small></span>
      </button>}
    </WindowedList>
    {search.trim() && !filtered.length && <div className="database-table-search-empty">No matching tables.<button className="search-empty-clear" onClick={clear}>Clear search</button></div>}
  </div>;
});
