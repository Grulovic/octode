import { useMemo } from "react";
import type { ApiDocument } from "../toolTypes";
import { folderAncestors } from "../lib/apiFolders";
import { changedIds } from "../lib/toolChanges";

/** Derive sidebar badges/search only when documents or the search change. */
export function useApiSidebar(doc: ApiDocument, saved: ApiDocument, search: string) {
  const dirty = useMemo(() => {
    const dirtyRequests = changedIds(doc.requests, saved.requests);
    const dirtyFolders = changedIds(doc.folders, saved.folders);
    const before = new Map(saved.requests.map(item => [item.id, item]));
    const after = new Map(doc.requests.map(item => [item.id, item]));
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      const old = before.get(id), next = after.get(id);
      if (old === next || JSON.stringify(old) === JSON.stringify(next)) continue;
      if (old?.folderId) dirtyFolders.add(old.folderId);
      if (next?.folderId) dirtyFolders.add(next.folderId);
    }
    for (const id of [...dirtyFolders]) for (const ancestor of folderAncestors(doc.folders, id)) dirtyFolders.add(ancestor);
    return { dirtyRequests, dirtyFolders };
  }, [doc, saved]);
  const requestQuery = search.trim().toLocaleLowerCase();
  const visibleRequests = useMemo(() => {
    const matchingFolders = new Set(doc.folders.filter(folder => folder.name.toLocaleLowerCase().includes(requestQuery)).map(folder => folder.id));
    const folders = new Set(doc.folders.filter(folder => matchingFolders.has(folder.id)
      || folderAncestors(doc.folders, folder.id).some(id => matchingFolders.has(id))).map(folder => folder.id));
    return doc.requests.filter(request => !requestQuery || folders.has(request.folderId)
      || `${request.name} ${request.method} ${request.url}`.toLocaleLowerCase().includes(requestQuery));
  }, [doc.requests, doc.folders, requestQuery]);
  const visibleRequestIds = useMemo(() => new Set(visibleRequests.map(request => request.id)), [visibleRequests]);
  return { ...dirty, requestQuery, visibleRequests, visibleRequestIds };
}
