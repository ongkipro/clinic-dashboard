// Status Kerja on the staff detail (0278, rulebook 72): the status from a date, for the tax adviser's file of commission. Owner and Admin Pusat read it; who may
// manage this person records it. A correction is a new row; the rows before it stay.
import { withTenantContext } from "../../../db/rls/context";
import { employmentOf, type EmploymentRow } from "../../../modules/commission/employment";
import { EMPLOYMENT } from "../../../modules/commission/kinds";
import type { RenderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { day } from "../komisi/labels";
import { EmploymentForm } from "./status-kerja-form";

export async function EmploymentSection({ staffId, manage, today, ctx }: { staffId: string; manage: boolean; today: string; ctx: RenderedContext }) {
  const rc = await requestContext({ activity: false });
  if (rc.kind !== "ok" || !["owner", "admin_pusat"].includes(rc.active.context.actingRole)) return null;
  const rows = await withTenantContext(await appPool(), rc.active.context, (db) => employmentOf(db, staffId));
  return <EmploymentView rows={rows} staffId={staffId} manage={manage} today={today} ctx={ctx} />;
}
export function EmploymentView({ rows, staffId, manage, today, ctx }: { rows: EmploymentRow[]; staffId: string; manage: boolean; today: string; ctx: RenderedContext }) {
  const now = rows.find((r) => r.from <= today);
  // one row per start date: the newest record of a date is the one that counts
  const shown = rows.filter((r, i) => rows.findIndex((x) => x.from === r.from) === i);
  return (
    <div className="grid min-w-0 gap-3">
      <p className="m-0 text-sm text-muted-foreground">Dipakai penasihat pajak saat membaca berkas komisi.</p>
      {shown.length === 0 ? <p className="m-0 text-sm text-foreground">Belum dicatat.</p> : (
        <ul className="m-0 grid list-none gap-1 p-0">
          {shown.map((r) => <li key={r.id} className={`text-sm ${r === now ? "font-medium text-foreground" : "text-muted-foreground"}`}>{`${EMPLOYMENT[r.status]} sejak ${day(r.from)}`}</li>)}
        </ul>
      )}
      {manage && <EmploymentForm staffId={staffId} today={today} ctx={ctx} />}
    </div>
  );
}
