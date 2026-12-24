// The file of a supplier invoice or of a written delegation as a download; anything the reader may not open is "not found".
import "server-only";
import { withTenantContext } from "../../../db/rls/context";
import { attachment } from "../../../lib/attachment";
import { CommandError } from "../../../lib/command";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { transferFile } from "../../../modules/inventory/transfers/transfers";
import { purchasingPaper } from "../../../modules/purchasing/rules/rules";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const missing = () => new Response("Tidak ditemukan", { status: 404 });

export const purchasingFile = (kind: "invoice" | "delegation", id: string) => file(id, (db) => purchasingPaper(db, kind, id));
export const stockFile = (kind: "transfer" | "release", id: string) => file(id, (db) => transferFile(db, kind, id));
async function file(id: string, read: (db: Parameters<typeof purchasingPaper>[0]) => ReturnType<typeof purchasingPaper>): Promise<Response> {
  if (!UUID.test(id)) return missing();
  const rc = await requestContext();
  if (rc.kind !== "ok") return missing();
  try {
    return attachment(await withTenantContext(await appPool(), rc.active.context, read));
  } catch (e) {
    if (e instanceof CommandError) return missing();
    throw e;
  }
}
