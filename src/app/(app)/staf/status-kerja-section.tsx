// Status Kerja on the staff detail (0278, rulebook 72): the status from a date, for the tax adviser's file of commission. Owner and Admin Pusat read it; who may
// manage this person records it. A correction is a new row; the rows before it stay.
import { withTenantContext } from "../../../db/rls/context";
import { type Deduction, deductionOf, employmentOf, type EmploymentRow } from "../../../modules/commission/employment";
import { EMPLOYMENT } from "../../../modules/commission/kinds";
import type { RenderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { day } from "../komisi/labels";
import { DeductionForm, EmploymentForm } from "./status-kerja-form";

export async function EmploymentSection({ staffId, manage, today, ctx }: { staffId: string; manage: boolean; today: string; ctx: RenderedContext }) {
  const rc = await requestContext({ activity: false });
  if (rc.kind !== "ok" || !["owner", "admin_pusat"].includes(rc.active.context.actingRole)) return null;
  const [rows, agreement] = await withTenantContext(await appPool(), rc.active.context, async (db) => [await employmentOf(db, staffId), await deductionOf(db, staffId)] as const);
  return <EmploymentView rows={rows} agreement={agreement} staffId={staffId} manage={manage} today={today} ctx={ctx} />;
}
export function EmploymentView({ rows, agreement = [], staffId, manage, today, ctx }: { rows: EmploymentRow[]; agreement?: Deduction[]; staffId: string; manage: boolean; today: string; ctx: RenderedContext }) {
  const now = rows.find((r) => r.from <= today);
  const agreed = agreement[0]?.state === "agreed" ? agreement[0] : null;
  // one row per start date: the newest record of a date is the one that counts
  const shown = rows.filter((r, i) => rows.findIndex((x) => x.from === r.from) === i);
  return (
    <div className="grid min-w-0 gap-3">
      <p className="m-0 text-sm text-muted-foreground">Menentukan cara pajak komisi dihitung.</p>
      {shown.length === 0 ? <p className="m-0 text-sm text-foreground">Belum dicatat.</p> : (
        <ul className="m-0 grid list-none gap-1 p-0">
          {shown.map((r) => <li key={r.id} className={`text-sm ${r === now ? "font-medium text-foreground" : "text-muted-foreground"}`}>{`${EMPLOYMENT[r.status]} sejak ${day(r.from)}`}</li>)}
        </ul>
      )}
      {manage && <EmploymentForm staffId={staffId} today={today} ctx={ctx} />}
      {(now?.status === "permanent" || now?.status === "non_permanent" || agreement.length > 0) && (
        <div className="grid min-w-0 gap-3 border-t border-border pt-3">
          <h3 className="m-0 text-sm font-semibold">Kesepakatan potongan utang</h3>
          <p className="m-0 text-sm text-muted-foreground">Memotong utang dari upah pegawai perlu kesepakatan tertulis. Simpan suratnya di klinik, catat tanggalnya di sini.</p>
          <p className="m-0 text-sm text-foreground">{agreed ? `Ada, tanggal ${day(agreed.on)}.` : agreement.length > 0 ? `Dicabut sejak ${day(agreement[0].on)}.` : "Belum dicatat."}</p>
          {manage && <DeductionForm staffId={staffId} agreed={!!agreed} today={today} ctx={ctx} />}
        </div>
      )}
    </div>
  );
}
