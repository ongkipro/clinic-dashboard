// The PDF of a signed letter (PR-74): the letter readers of the branch, audited in the database (letter_get).
// Served as an attachment; never cached.
import { withTenantContext } from "../../../../../../db/rls/context";
import { CommandError } from "../../../../../../lib/command";
import { getLetter, letterHead, letterLines, letterPdf } from "../../../../../../modules/documents/documents";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";
import { withPhone } from "../../../../ruang/clinic-phone";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: Request, ctx: RouteContext<"/templat/surat/[id]/pdf">) {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return new Response("Tidak ditemukan", { status: 404 });
  const rc = await requestContext();
  if (rc.kind !== "ok") return new Response("Tidak ditemukan", { status: 404 });
  try {
    const pdf = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      const letter = await getLetter(db, id);
      // letter_get answers only in the letter's own branch, so the active branch is the branch of the letter
      const head = await letterHead(db, rc.active.context.activeBranchId!);
      const lines = letterLines({ clinic: rc.active.clinic.name, ...head }, letter.body);
      const headLines = [lines.clinic, lines.legal, lines.branch, withPhone(lines.address, lines.phone)].filter((x): x is string => Boolean(x));
      return letterPdf(letter, headLines);
    });
    return new Response(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="surat-${id.slice(0, 8)}.pdf"`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof CommandError) return new Response("Tidak ditemukan", { status: 404 });
    throw e;
  }
}
