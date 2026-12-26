// The note or report of a repair (GF-6) as a download; the database decides who (owner, admin pusat, auditor, facility head, the manager of the branch), anything else is "not found".
import { withTenantContext } from "../../../../../../db/rls/context";
import { attachment } from "../../../../../../lib/attachment";
import { CommandError } from "../../../../../../lib/command";
import { UUID } from "../../../../../../lib/form";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";
import { repairFile } from "../../../../../../modules/safety/device-life";

const missing = () => new Response("Tidak ditemukan", { status: 404 });
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const rc = await requestContext();
  if (!UUID.test(id) || rc.kind !== "ok") return missing();
  try {
    return attachment(await withTenantContext(await appPool(), rc.active.context, (db) => repairFile(db, id)));
  } catch (e) {
    if (e instanceof CommandError) return missing();
    throw e;
  }
}
