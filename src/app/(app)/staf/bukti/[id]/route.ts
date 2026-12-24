// Download of the file the only Owner added when they checked a permit themselves (N07; migration 0213). [id] is the credential. Whoever may
// read the credential may open it; the database decides and writes the audit row (credential_proof_content).
import { withTenantContext } from "../../../../../db/rls/context";
import { attachment } from "../../../../../lib/attachment";
import { CommandError } from "../../../../../lib/command";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { credentialProofFile } from "../../../../../modules/org/licences/alone";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const missing = () => new Response("Tidak ditemukan", { status: 404 });

export async function GET(_req: Request, ctx: RouteContext<"/staf/bukti/[id]">) {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return missing();
  const rc = await requestContext();
  if (rc.kind !== "ok") return missing();
  try {
    return attachment(await withTenantContext(await appPool(), rc.active.context, (db) => credentialProofFile(db, id)));
  } catch (e) {
    if (e instanceof CommandError) return missing();
    throw e;
  }
}
