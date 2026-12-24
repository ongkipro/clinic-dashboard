// Daftar piutang tak tertagih (question 53, PMK 207/PMK.010/2015): the debts written off in one year as CSV for the yearly tax return. Owner, finance and the
// auditor (without a patient's name and address, as on a bill). No treatment is named and no identity number is opened. Every download is in the audit log.
import { withTenantContext } from "../../../../../db/rls/context";
import { CommandError } from "../../../../../lib/command";
import { toCsv } from "../../../../../modules/accounting/subledgers/subledgers";
import { record } from "../../../../../modules/audit/audit";
import { exportAllowance } from "../../../../../modules/export/allowance";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { badDebts, missingOf } from "../../../../../modules/tax/lists";
import { COMMON, refuseExport } from "../../export-refusal";

const refuse = (req: Request, status: keyof typeof COMMON) => refuseExport(req, "/keuangan/pajak", status, COMMON[status]);
const HEAD = ["Tanggal dihapus", "Jenis", "Nama", "Alamat", "NPWP", "No. rekam medis", "Plafon piutang", "Jumlah tidak tertagih", "Piutang sejak", "Cabang", "Data yang kurang"];

export async function GET(req: Request) {
  const y = new URL(req.url).searchParams.get("tahun") ?? "";
  if (!/^20\d{2}$/.test(y)) return refuse(req, 400);
  const rc = await requestContext();
  if (rc.kind !== "ok") return refuse(req, 404);
  const { context, clinic } = rc.active;
  const masked = context.actingRole === "auditor";
  try {
    const rows = await withTenantContext(await appPool(), context, async (db) => {
      const list = await badDebts(db, Number(y)); // refuses other roles before a download is counted
      await exportAllowance(db); // RATE-5
      await record(db, { action: "export", objectKind: "tenant", objectId: clinic.tenantId, reasonCode: "bad_debt_list_exported" });
      return list;
    });
    const hidden = "Disamarkan untuk auditor";
    const lines = rows.map((r) => [r.on, r.kind === "patient" ? "Pasien" : "Pemasok", r.name ?? (masked ? hidden : ""), r.address ?? (masked && r.kind === "patient" ? hidden : ""), r.npwp ?? "", r.code ?? "",
      String(r.limit), String(r.unpaid), r.since, r.branch, missingOf(r, masked).join(", ") || "Lengkap"]);
    return new Response(`\uFEFF${toCsv([HEAD, ...lines])}`, {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="piutang-tak-tertagih-${y}.csv"`, "x-content-type-options": "nosniff", "cache-control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return refuse(req, 403);
    if (e instanceof CommandError && e.code === "ERR_RATE_LIMITED") return refuse(req, 429);
    if (e instanceof CommandError && e.code === "ERR_INVALID_INPUT") return refuse(req, 400);
    if (e instanceof CommandError) return refuse(req, 404);
    throw e;
  }
}
