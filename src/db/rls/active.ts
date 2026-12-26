// The clinic context that runs now, and the clinic an error arose in. Only context.ts writes here; src/lib/log.ts reads it without loading the
// database module.
import { AsyncLocalStorage } from "node:async_hooks";
import type { SessionBinding } from "./context";

export const active = new AsyncLocalStorage<{ session?: SessionBinding; tenantId: string }>();
export const failedIn = new WeakMap<object, string>();

/** The clinic in whose context this error arose, for the log line written after the context has ended (src/lib/log.ts). */
export const failedTenant = (error: unknown): string | undefined => (typeof error === "object" && error !== null ? failedIn.get(error) : undefined) ?? active.getStore()?.tenantId;
