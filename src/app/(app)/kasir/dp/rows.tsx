// One DP that needs someone, with what this role may do about it (P07). Used on DP Perlu Diputuskan and on the visit's bill page.
import { cn } from "cn";
import Link from "next/link";
import { ItemCell } from "../../../../components/templates/person";
import { buttonVariants } from "../../../../components/ui/button";
import type { DeskDeposit } from "../../../../modules/cashier/deposits/outcomes";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { muted } from "../frame";
import { day, rp, when } from "../labels";
import { Forfeit, MoneyBack, StopVisit, ToBalance, WithdrawStop } from "./forms";
import { CAUSE, causesFor, mayDo, PAID_BY } from "./model";

const rowLink = cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline");
const LINKS_VISIT = new Set(["arrived", "stuck", "unconfirmed"]);

export function DepositRow({ d, ctx, role, branch, inVisit, tz }: { tz: string; d: DeskDeposit; ctx: RenderedContext; role: string; branch?: string; inVisit?: boolean }) {
  const who = d.patient.name ?? "pasien";
  const may = mayDo(role, d);
  const amount = rp(d.group === "asked" ? d.refund_amount : d.group === "balance" ? d.claimable : d.amount);
  const base = { ctx, deposit: d.id, who, amount };
  const facts = [
    d.service, d.starts_at && `janji ${when(d.starts_at, tz)}`, branch, d.cause && CAUSE[d.cause],
    d.group === "asked" ? (d.refund_state === "approved" ? "sudah disetujui, belum dibayar" : "menunggu persetujuan") : `dibayar ${PAID_BY[d.method] ?? d.method} ${day(d.received_at, tz)}`,
    d.group === "asked" && d.due_at && `paling lambat ${day(d.due_at, tz)}`, d.group === "stuck" && (d.care ? "pasien sudah dilayani" : "pasien belum dilayani"),
  ].filter(Boolean).join(" · ");
  return (
    <li className="grid min-w-0 gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-[1_1_20rem]"><ItemCell name={d.patient.name ?? "Pasien"} code={[d.patient.mrn, facts].filter(Boolean).join(" · ")} /></div>
        <span className="ml-auto text-sm font-medium tabular-nums">{d.amount === null ? <span className={muted}>Jumlah tampil setelah dipasangkan</span> : amount}</span>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 empty:hidden">
          {may.toBalance && <ToBalance {...base} group={d.group as "waiting" | "arrived" | "stuck" | "imported"} />}
          {may.money && <MoneyBack {...base} amount={rp(d.claimable ?? d.amount)} />}
          {may.forfeit && <Forfeit {...base} />}
          {may.stop && d.visit_id && <StopVisit ctx={ctx} visit={d.visit_id} who={who} causes={causesFor(role, d.group)} />}
          {may.withdraw && d.visit_id && <WithdrawStop ctx={ctx} visit={d.visit_id} who={who} />}
          {!inVisit && d.visit_id && LINKS_VISIT.has(d.group) && <Link href={`/kasir/kunjungan/${d.visit_id}`} className={rowLink}>Buka Kunjungan</Link>}
          {d.group === "asked" && d.refund_state === "approved" && role !== "auditor" && <Link href="/piutang?lihat=refund&status=siap" className={rowLink}>Buka Refund</Link>}
          {d.group === "asked" && d.refund_state === "requested" && (role === "owner" || role === "manager") && <Link href="/persetujuan" className={rowLink}>Buka Persetujuan</Link>}
          {d.group === "missed" && d.appointment_id && role !== "finance" && role !== "auditor" && <Link href={`/jadwal/${d.appointment_id}`} className={rowLink}>Buka Janji</Link>}
          {d.group === "imported" && ["owner", "manager", "fo_cashier"].includes(role) && <Link href={`/kasir/paket-saldo/${d.patient.id}#dp`} className={rowLink}>Pasangkan ke Janji</Link>}
        </div>
      </div>
      {may.askOther && <p className={muted}>Bila pasien minta uang, staf lain yang mengajukan, lalu Owner menyetujui.</p>}
    </li>
  );
}
