import type { SetStateAction } from "react";
import { useStoredPreference } from "./useStoredPreference";
function compatible<T>(fallback: T) {
  return (value: unknown): value is T => {
    if (value === null || value === undefined) return false;
    if (Array.isArray(fallback)) return Array.isArray(value) && (typeof fallback[0] === "undefined" || value.every(item => typeof item === typeof fallback[0]));
    if (typeof fallback === "object") return typeof value === "object" && !Array.isArray(value);
    return typeof value === typeof fallback;
  };
}
export function useToolView<T>(projectId: string, name: string, fallback: T): [T, (value: SetStateAction<T>) => void] {
  const [value, setValue] = useStoredPreference(`octode-view:${projectId}:${name}`, fallback, compatible(fallback));
  return [value, setValue];
}
