// One extra reader of a clinical page in a transaction of its own (GAPS N05): when it fails the page still shows and that part says it could not be
// read. A refusal of the database and a failure both answer null; only a failure is logged, without content.
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { appPool, requestContext } from "../../../modules/org/context/store";

type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
export async function ownRead<T>(reader: string, fn: (db: Db) => Promise<T>): Promise<T | null> {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  return withTenantContext(await appPool(), rc.active.context, fn).catch((e) => {
    if (!(e instanceof CommandError)) console.error("clinical page: reader failed", { reader, error: e instanceof Error ? e.name : "unknown" });
    return null;
  });
}
