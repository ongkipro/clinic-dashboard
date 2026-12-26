// Membership of a patient (MF-5): the period that runs, the one after it and what ended, as one line each. Used on Paket & Saldo, Jadi Member and the profile.
import Link from "next/link";
import { buttonVariants } from "../../../../components/ui/button";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import type { MemberPeriod, PatientMember } from "../../../../modules/promo/members";
import { day, rp } from "../labels";

const STATE: Record<MemberPeriod["state"], { tone: StatusTone; label: string }> = {
  now: { tone: "success", label: "Member" }, next: { tone: "neutral", label: "Masa berikutnya" }, over: { tone: "neutral", label: "Sudah berakhir" }, ended: { tone: "neutral", label: "Dihentikan" },
};
const WHY = { cash_out: "Saldonya dicairkan", replaced: "Pindah level" } as const;
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

export function MemberPeriods({ periods, most = 3 }: { periods: MemberPeriod[]; most?: number }) {
  // what runs or comes next stands first; the rest, newest first
  const rows = [...periods].sort((a, b) => Number(b.state === "now") - Number(a.state === "now") || Number(b.state === "next") - Number(a.state === "next")).slice(0, most);
  return (
    <ul aria-label="Masa member" className="m-0 grid min-w-0 list-none divide-y divide-border p-0 text-sm">
      {rows.map((m) => (
        <li key={m.id} className="grid min-w-0 gap-0.5 py-2.5 first:pt-0 last:pb-0">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><span className="font-medium [overflow-wrap:anywhere]">{`${m.name}, potongan ${m.percent}%`}</span><StatusBadge tone={STATE[m.state].tone}>{STATE[m.state].label}</StatusBadge></span>
          <span className={`${muted} tabular-nums`}>{`${day(m.starts_on)} sampai ${day(m.ends_on)}${m.ended_cause ? ` · ${WHY[m.ended_cause]}` : ""} · deposit ${rp(m.deposit)} di ${m.branch}`}</span>
        </li>
      ))}
    </ul>
  );
}

export function MemberLine({ d, patient, join }: { d: PatientMember; patient: string; join: boolean }) {
  const now = d.periods.some((m) => m.state === "now"), next = d.periods.some((m) => m.state === "next");
  return (
    <div className="grid min-w-0 justify-items-start gap-3">
      {d.periods.length > 0 ? <MemberPeriods periods={d.periods} /> : <p className={muted}>Bukan member. Deposit member masuk ke Saldo, dan pasien mendapat potongan selama masa membernya.</p>}
      {join && !next && d.levels.length > 0 && <Link href={`/kasir/paket-saldo/${patient}/member`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>{now ? "Perpanjang atau Ganti Level" : "Jadi Member"}</Link>}
    </div>
  );
}
