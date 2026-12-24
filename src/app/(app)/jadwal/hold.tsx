// What the front office does with a booking that waits for its DP, or whose time for it has passed (P08), in the DP card of the appointment's page.
import Link from "next/link";
import type { DeskFacts } from "../../../modules/cashier/deposits/holds";
import type { RenderedContext } from "../../../modules/org/context/context";
import { PAYERS, thousands } from "../kasir/labels";
import { AgainForm, EndHoldForm, LateMoneyForm, ProofForm, WaiveForm } from "./hold-forms";
import { NEXT_STEP, noteText } from "./hold-text";
import { tint } from "./janji-view";

const LEADS = ["owner", "manager", "fo_cashier"]; // booking_hold_waive, booking_hold_late_money
export function HoldPanel({ ctx, role, a, desk, lapsed, today }: {
  ctx: RenderedContext; role: string; desk: DeskFacts; lapsed: boolean; today: string; a: { id: string; state: string; startsAt: Date; now: Date; patientName: string; branch: { timezone: string } };
}) {
  const done = (k: string) => desk.notes.some((n) => n.kind === k);
  const held = a.state === "held";
  const late = desk.notes.find((n) => n.kind === "late_money");
  const again = desk.notes.find((n) => n.kind === "rebooked")?.new_id;
  const future = a.startsAt.getTime() > a.now.getTime();
  const base = { ctx, id: a.id };
  if (!held && desk.notes.length === 0) return null;
  return (
    <>
      {desk.notes.map((n) => <p key={n.kind} className="m-0 text-sm [overflow-wrap:anywhere]">{noteText(n, a.branch.timezone)}</p>)}
      {late?.outcome && <p className="m-0 text-sm font-medium">{NEXT_STEP[late.outcome]}</p>}
      {again && <p className="m-0 text-sm"><Link href={`/jadwal/${again}`} className={tint}>Buka Janji Baru</Link></p>}
      {held && (
        <div className="flex min-w-0 flex-wrap items-start gap-2 empty:hidden">
          {!lapsed && !done("proof") && <ProofForm {...base} />}
          {!lapsed && LEADS.includes(role) && <WaiveForm {...base} />}
          {!lapsed && <EndHoldForm {...base} />}
          {lapsed && !again && future && <AgainForm {...base} who={a.patientName} />}
          {lapsed && !late && LEADS.includes(role) && <LateMoneyForm {...base} tz={a.branch.timezone} today={today} amount={desk.amount ? thousands(desk.amount) : ""} rebooked={Boolean(again)} />}
        </div>
      )}
      {held && !lapsed && !PAYERS.has(role) && <p className="m-0 text-xs text-muted-foreground">DP diterima di Kasir.</p>}
    </>
  );
}
