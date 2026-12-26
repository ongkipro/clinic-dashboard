// The file of a permit (0576), opened beside Verifikasi. [id] is the credential. Whoever may read the credential may open it; the database decides and writes the
// audit row (credential_file_content). The file of an Owner who checked alone is /staf/bukti.
import { withTenantContext } from "../../../../../db/rls/context";
import { attachment } from "../../../../../lib/attachment";
import { CommandError } from "../../../../../lib/command";
import { UUID } from "../../../../../lib/form";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { credentialFile } from "../../../../../modules/org/licences/files";

const missing = () => new Response("Tidak ditemukan", { status: 404 });

export async function GET(_req: Request, ctx: RouteContext<"/staf/berkas/[id]">) {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return missing();
  const rc = await requestContext();
  if (rc.kind !== "ok") return missing();
  try {
    return attachment(await withTenantContext(await appPool(), rc.active.context, (db) => credentialFile(db, id)));
  } catch (e) {
    if (e instanceof CommandError) return missing();
    throw e;
  }
}
