import { callTool } from "../lib/nativeCommands";
import { useRef, useState } from "react";
import type { DbResult, DbTable } from "../toolTypes";
import type { TableMetadata } from "../lib/databaseRows";
import { useLatestRequest } from "./useLatestRequest";
import { useEventCallback } from "./useEventCallback";
export interface BrowseOptions { filter: string; sort: string; descending: boolean; page: number }
export function useDatabaseBrowser() {
  const [metadata, setMetadata] = useState<TableMetadata | null>(null);
  const [browseError, setBrowseError] = useState("");
  const [metadataError, setMetadataError] = useState("");
  const [loadingRows, setLoadingRows] = useState(false);
  const metadataSource = useRef("");
  const requests = useLatestRequest();
  const invalidateBrowse = useEventCallback(() => { requests.invalidate(); setLoadingRows(false); });
  const load = useEventCallback(async (session: string, table: DbTable, request: BrowseOptions, reuseMetadata: boolean): Promise<DbResult | undefined> => {
    const isCurrent = requests.begin();
    const key = JSON.stringify([session, table.schema, table.name]);
    setBrowseError(""); setMetadataError(""); setLoadingRows(true);
    if (metadataSource.current !== key) setMetadata(null);
    // Metadata is optional for reading rows and independently revalidated for writes.
    if (!reuseMetadata || !metadata || metadataSource.current !== key) void callTool("database_metadata", {
      id: session, schema: table.schema, table: table.name,
    }).then(info => { if (isCurrent()) { metadataSource.current = key; setMetadata(info); } })
      .catch(error => { if (isCurrent()) setMetadataError(`Rows can still be browsed. Column/index metadata could not be loaded: ${String(error)}`); });
    try {
      const result = await callTool("database_browse", { id: session, request: { schema: table.schema, table: table.name, ...request } });
      return isCurrent() ? result : undefined;
    } catch (error) { if (isCurrent()) setBrowseError(`Could not load ${table.schema}.${table.name}: ${String(error)}`); }
    finally { if (isCurrent()) setLoadingRows(false); }
  });
  return { metadata, setMetadata, browseError, setBrowseError, metadataError, setMetadataError, loadingRows, setLoadingRows, invalidateBrowse, load };
}
