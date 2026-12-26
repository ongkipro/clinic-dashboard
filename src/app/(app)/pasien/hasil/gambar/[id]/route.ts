// One picture of Hasil Perawatan (CF-11): the database asks consent, last day, photos and role again on every load and writes it down. `?unduh=<use>`: the download that
// was just recorded for one place. Any refusal is a bare 404; nothing is cached, so a withdrawn picture does not stay behind on a shared screen.
import { withTenantContext } from "../../../../../../db/rls/context";
import { CommandError } from "../../../../../../lib/command";
import { logFailure } from "../../../../../../lib/log";
import { resultPicture } from "../../../../../../modules/clinical/results/results";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";
import { UUID } from "../../../../../../lib/form";

const bare = (status: number) => new Response(null, { status, headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  const use = new URL(req.url).searchParams.get("unduh");
  if (!UUID.test(id) || (use !== null && !UUID.test(use))) return bare(404);
  const rc = await requestContext();
  if (rc.kind !== "ok") return bare(404);
  try {
    const bytes = await withTenantContext(await appPool(), rc.active.context, (db) => resultPicture(db, id, use));
    return new Response(new Uint8Array(bytes), {
      headers: {
        "content-type": "image/jpeg", "content-length": String(bytes.length), "content-disposition": `${use ? "attachment" : "inline"}; filename="hasil-perawatan.jpg"`,
        "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof CommandError) return bare(404);
    logFailure("hasil: serve failed", e);
    return bare(500);
  }
}
