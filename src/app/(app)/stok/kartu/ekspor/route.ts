// Kartu Stok as CSV (N08): GET /stok/kartu/ekspor?item&cabang&dari&sampai. What the page shows for the same period, whole: item, batch,
// amounts, depots and staff names, never a patient. Everyone who reads the card except the auditor (reads without export). Counted by RATE-5
// and written to the audit log in the transaction of the read; more than 10.000 rows are refused, never cut silently.
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { record } from "../../../../../modules/audit/audit";
import { exportAllowance } from "../../../../../modules/export/allowance";
import { cardPeriod } from "../../../../../modules/inventory/card";
import { getItem } from "../../../../../modules/inventory/stock";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { COMMON, refuseExport } from "../../../keuangan/export-refusal";
import { csvCell } from "../../../laporan/_components/export";
import { cardDates } from "../../data";
import { MOVE_LABEL, otherSide, REASON_LABEL, ROLE_LABEL, when } from "../../labels";
import { CARD_EXPORTERS } from "../period";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX = 10_000;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const [item, branch, dari, sampai] = ["item", "cabang", "dari", "sampai"].map((k) => q.get(k) ?? "");
  const { from, to } = cardDates(dari, sampai);
  const back = { ...(UUID.test(item) && { item }), ...(UUID.test(branch) && { cabang: branch }), ...(from && { dari: from }), ...(to && { sampai: to }) };
  const refuse = (status: number, why: readonly [string, string]) => refuseExport(req, "/stok/kartu", status, why, back);
  if (!UUID.test(item) || (branch && !UUID.test(branch)) || (dari && !from) || (sampai && !to)) return refuse(400, COMMON[400]);
  const rc = await requestContext();
  if (rc.kind !== "ok") return refuse(404, COMMON[404]);
  const c = rc.active.context;
  if (!CARD_EXPORTERS.has(c.actingRole)) return refuse(403, COMMON[403]);
  try {
    const r = await withTenantContext(await appPool(), c, async (db) => {
      await exportAllowance(db); // RATE-5
      const i = await getItem(db, item, branch || null);
      const card = await cardPeriod(db, item, branch || null, from, to, MAX + 1);
      if (card.rows.length > MAX) return null;
      await record(db, { action: "export", objectKind: "report", objectId: item, reasonCode: "stock_card_exported" });
      return { i, card };
    });
    if (!r) return refuse(400, ["Lebih dari 10.000 catatan. Pilih periode yang lebih pendek.", "banyak"]);
    const n = (x: number | null) => (x === null ? "" : String(x));
    const line = (cells: (string | number | null)[]) => cells.map((x) => (typeof x === "number" ? n(x) : csvCell(x ?? ""))).join(",");
    const body = [
      line(["Kartu Stok", r.i.name]), line(["Satuan", r.i.unit]), line(["Periode", `${from ?? "awal"} s.d. ${to ?? "sekarang"}`]),
      line(["Saldo sebelum periode", r.card.opening]), line(["Saldo akhir", r.card.closing]), "",
      line(["Waktu", "Jenis", "Dari/ke", "Jumlah", "Sisa batch", "Batch", "Kedaluwarsa", "Depot", "Alasan", "Dicatat oleh", "Peran"]),
      ...r.card.rows.map((m) => line([when(m.created_at), MOVE_LABEL[m.kind] ?? "Lainnya", otherSide(m), Number(m.quantity), Number(m.balance_after), m.batch_no, m.expiry, m.depot,
        m.reason && (REASON_LABEL[m.reason] ?? m.reason), m.created_by_name ?? "Sistem", ROLE_LABEL[m.created_as] ?? ""])),
    ].join("\r\n");
    return new Response(`\uFEFF${body}\r\n`, {
      headers: {
        "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="kartu-stok${from ? `-${from}` : ""}${to ? `-${to}` : ""}.csv"`,
        "x-content-type-options": "nosniff", "cache-control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return refuse(403, COMMON[403]);
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return refuse(429, COMMON[429]);
    if (e instanceof CommandError && e.code === "ERR_INVALID_INPUT") return refuse(400, COMMON[400]);
    if (e instanceof CommandError) return refuse(404, COMMON[404]);
    throw e;
  }
}
