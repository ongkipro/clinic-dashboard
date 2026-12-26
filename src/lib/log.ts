// The one line a failure leaves in the server's log (OBS-1): what failed, the kind of error, the database's code, the clinic. Never a message, a
// value or a name: an error's text can hold what somebody typed. `ids` are codes and ids of our own (a reader's name, an export's id).
import { failedTenant } from "../db/rls/active";

export function logFailure(what: string, error: unknown, ids: Record<string, string | number | null | undefined> = {}): void {
  const e = error as { code?: unknown; digest?: unknown } | null | undefined;
  const word = (x: unknown) => (typeof x === "string" && /^[A-Za-z0-9_@;.-]{1,64}$/.test(x) ? x : undefined);
  const said = { ...ids, error: error instanceof Error ? error.name : "unknown", code: word(e?.code), digest: word(e?.digest), tenant: failedTenant(error) ?? ids.tenant };
  console.error(what, Object.fromEntries(Object.entries(said).filter(([, v]) => v !== undefined && v !== null)));
}
