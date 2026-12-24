// One more reader of Ceklis Tindakan, apart from the checklist itself: when it cannot be read the checklist still works (null).
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { appPool, requestContext } from "../../../modules/org/context/store";

type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
export async function own<T>(reader: string, fn: (db: Db) => Promise<T>): Promise<T | null> {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  return withTenantContext(await appPool(), rc.active.context, fn).catch((e) => {
    if (!(e instanceof CommandError)) console.error("ruang: reader failed", { reader, error: e instanceof Error ? e.name : "unknown" });
    return null;
  });
}
