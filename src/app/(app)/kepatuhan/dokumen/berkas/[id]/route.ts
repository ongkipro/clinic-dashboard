// Download of one branch paper (N07; migration 0213). Whoever may read the paper may open it; the database decides and writes the
// audit row (branch_paper_content).
import { withTenantContext } from "../../../../../../db/rls/context";
import { attachment } from "../../../../../../lib/attachment";
import { CommandError } from "../../../../../../lib/command";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";
import { paperFile } from "../../../../../../modules/compliance/papers";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const missing = () => new Response("Tidak ditemukan", { status: 404 });

export async function GET(_req: Request, ctx: RouteContext<"/kepatuhan/dokumen/berkas/[id]">) {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return missing();
  const rc = await requestContext();
  if (rc.kind !== "ok") return missing();
  try {
    return attachment(await withTenantContext(await appPool(), rc.active.context, (db) => paperFile(db, id)));
  } catch (e) {
    if (e instanceof CommandError) return missing();
    throw e;
  }
}
