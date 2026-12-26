// The contexts between the app layout, a list with its open record, and the parts of a page that read them (title-tabs.tsx, list-record.tsx).
// Under `next dev` they are made once per process. A saved file evaluates its importers again, and a changed chunk every module in it: a page that
// was being sent then had its provider from the old evaluation and its reader from the new one, so the server's HTML lacked what the layout gave
// (hydration fault). A production server evaluates a module once, so there they are plain contexts.
import { type Context, createContext } from "react";

function once<T>(name: string, first: T): Context<T> {
  if (process.env.NODE_ENV !== "development") return createContext(first);
  const kept = globalThis as unknown as Record<symbol, Context<T> | undefined>;
  return (kept[Symbol.for(`clinic-dashboard.context.${name}`)] ??= createContext(first));
}

export type Place = { path: string; query: string; current?: string }; // the list's own address, and the open record's
export const Around = once<Place | null>("around", null);
/** For the record beside that list: its way back keeps the filter. */
export const ListAt = once<Place | null>("list-at", null);
export const Within = once<"list" | "record" | "choose" | null>("within", null);

export type Hold = (id: string) => () => void;
export const Bar = once<{ bar: React.ReactNode; mark?: React.ReactNode; role?: string; holder?: string; hold: Hold } | null>("bar", null);
