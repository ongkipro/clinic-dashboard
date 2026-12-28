// The PDF of a receipt (BILL-19): the Kasir readers of its branch (receipt_get; the auditor masked). Served as an
// attachment; never cached.
import { activeZone } from "../../../../active-zone";
import { withTenantContext } from "../../../../../../db/rls/context";
import { CommandError } from "../../../../../../lib/command";
import { getReceipt } from "../../../../../../modules/cashier/kasir/kasir";
import { surveyUrl } from "../../../../../../modules/crm/surveys/surveys";
import { renderPdf } from "../../../../../../modules/clinical/records/pdf";
import { appPool, requestContext } from "../../../../../../modules/org/context/store";
import { receiptLines } from "../../body";
import { cancelLines, changeLines, correctionLines, noProof, simulatedLines } from "../../correction";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: Request, ctx: RouteContext<"/kasir/struk/[receiptId]/pdf">) {
  const { receiptId } = await ctx.params;
  if (!UUID.test(receiptId)) return new Response("Tidak ditemukan", { status: 404 });
  const rc = await requestContext();
  if (rc.kind !== "ok") return new Response("Tidak ditemukan", { status: 404 });
  try {
    const tz = await activeZone();
    const [r, survey] = await withTenantContext(await appPool(), rc.active.context, async (db) => [await getReceipt(db, receiptId), await surveyUrl(db, receiptId)] as const);
    // The same display rules as the screen (receiptLines). The page is A4 for every paper until renderPdf takes a page size (E1-11).
    const pdf = renderPdf([...cancelLines(r, tz), ...receiptLines(r.body, noProof(r)), ...simulatedLines(r), ...changeLines(r), ...correctionLines(r, tz), ...(survey ? ["", "Bagaimana kunjungan Anda? Beri nilai 1 sampai 5:", survey] : [])].map((t, i) => ({ text: t, bold: i === 0 })));
    return new Response(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="struk-${r.number}.pdf"`,
        "x-content-type-options": "nosniff",
        "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof CommandError) return new Response("Tidak ditemukan", { status: 404 });
    throw e;
  }
}
