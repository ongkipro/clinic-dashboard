// What the shift page shows around the count (P13): where the counted cash went, what the shift started with, and the DPs that are decided tomorrow.
import Link from "next/link";
import { FormSection } from "../../../../components/templates/form-page";
import { WorkRow } from "../../../../components/templates/rows";
import { RowList } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { ShiftCash, Undivided } from "../../../../modules/accounting/cash/cash";
import { muted } from "../frame";
import { HandOverForm } from "./cash";
import { nameParts, rp, undividedText, when } from "./labels";

const link = "font-medium text-primary underline underline-offset-2";
const Lines = ({ items }: { items: [string, string][] }) => (
  <dl className="m-0 grid min-w-0 gap-1.5 text-sm">
    {items.map(([k, v]) => (
      <div key={k} className="flex min-w-0 flex-wrap justify-between gap-x-3">
        <dt className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">{k}</dt>
        <dd className="m-0 ml-auto font-medium tabular-nums [overflow-wrap:anywhere]">{v}</dd>
      </div>
    ))}
  </dl>
);

/** "Modal awal" beside what the shift before it left: a difference is shown and decided with the count of this shift (0282), nobody is charged for it. */
export function floatText(c: ShiftCash, whose: string | null = null): string | null {
  const f = c.float;
  const filled = c.filled !== 0 ? `${c.filled > 0 ? "Ditambah" : "Dikurangi"} ${rp(Math.abs(c.filled))} ${c.filled > 0 ? "dari" : "ke"} kas kecil` : "";
  const late = c.late_after ? `${rp(c.late_float)}${c.late_from ? ` dari ${nameParts(c.late_from)[0]}` : ""}, dilanjutkan setelah shift ini dibuka` : `${rp(c.late_float)} tetap di laci dari shift sebelumnya, dibagi setelah shift ini dibuka`;
  if (!f) return [c.undivided ? `Shift ini ${undividedText(c.undivided, whose).replace(/\.$/, "")}` : "", c.late_float > 0 ? late : "", filled].filter(Boolean).join(". ") || null;
  const before = `Ditinggalkan ${rp(f.left)}${f.from_cashier ? ` oleh ${nameParts(f.from_cashier)[0]}` : ""}${f.added ? `, ditambah ${rp(f.added)} dari kas kecil` : ""}`;
  return [before, f.difference !== 0 && `Modal awal ${f.difference < 0 ? "kurang" : "lebih"} ${rp(Math.abs(f.difference))}, ikut menjadi selisih saat kasir ditutup`, filled].filter(Boolean).join(". ");
}

const DRAWER_SINCE = Date.parse("2026-12-24T00:00:00+07:00"); // ledger_rule_since('cash_drawer') of 0273: an earlier shift is never divided
export function HandOverCard({ ctx, shift, c, closedAt, tz }: { tz: string; ctx: RenderedContext; shift: string; c: ShiftCash; closedAt: string | null }) {
  const h = c.handover;
  if (h) {
    return (
      <FormSection id="pembagian" title="Pembagian uang" description={`${nameParts(h.handed_by)[0]}, ${when(h.handed_at, tz)}`} stacked>
        <Lines items={[["Untuk disetor ke bank", rp(h.to_bank)], ["Masuk kas kecil", rp(h.to_petty)], ["Tetap di laci", rp(h.float_left)], ...(h.received_by ? [["Diterima oleh", nameParts(h.received_by)[0]] as [string, string]] : [])]} />
        {h.note && <p className={muted}>{h.note}</p>}
      </FormSection>
    );
  }
  if (c.counted === null) return null;
  if (!c.can_hand_over) {
    // finance that took cash itself, or a reader: without this line nobody learns why the money is not yet "Menunggu disetor"
    return c.counted > 0 && closedAt && Date.parse(closedAt) >= DRAWER_SINCE ? (
      <FormSection id="pembagian" title="Pembagian uang" stacked>
        <p className={muted}>{`${rp(c.counted)} di laci belum dibagi. Kasir pemilik laci, manajer cabang, atau Owner membaginya di halaman ini, lalu uangnya dapat disetor ke bank.`}</p>
      </FormSection>
    ) : null;
  }
  if (c.needs_second && c.counted_by_me) {
    return (
      <FormSection id="pembagian" title="Pembagian uang" stacked>
        <p className={muted}>Selisihnya di atas batas. Minta manajer atau Owner menghitung sekali lagi dan membagi uangnya.</p>
      </FormSection>
    );
  }
  return (
    <FormSection id="pembagian" title="Bagi uang di laci" description={c.needs_second ? undefined : `Uang yang dihitung ${rp(c.counted)}.`} stacked>
      <HandOverForm ctx={ctx} shift={shift} counted={c.needs_second ? null : c.counted} second={c.needs_second} receivers={c.receivers} />
    </FormSection>
  );
}

/** Counted cash that still has to be divided: a reminder with the way to it, for who may divide it. */
export function UndividedShifts({ rows, tz: fallback = "Asia/Jakarta" }: { tz?: string; rows: (Undivided & { tz?: string })[] }) {
  if (rows.length === 0) return null;
  return (
    <FormSection id="belum-dibagi" title="Uang yang belum dibagi" description="Catat berapa yang disetor ke bank, masuk kas kecil, dan tetap di laci." stacked>
      <RowList label="Uang yang belum dibagi">
        {rows.map(({ tz = fallback, ...r }) => {
          const name = nameParts(r.cashier)[0];
          return (
            <WorkRow key={r.id} person name={name} href={`/kasir/tutup/${r.id}`} detail={`${rp(r.counted)} · ${r.branch} · Ditutup ${when(r.closed_at, tz)}`}
              next={<Link href={`/kasir/tutup/${r.id}`} aria-label={`Bagi Uang ${name}, ${rp(r.counted)}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Bagi Uang</Link>} />
          );
        })}
      </RowList>
    </FormSection>
  );
}

// A DP of a patient who did not come is decided on the next morning (rulebook 44), so it does not hold up the close.
export function DpTomorrow({ rows, tz }: { tz: string; rows: ShiftCash["dp_tomorrow"] }) {
  if (rows.length === 0) return null;
  return (
    <FormSection id="dp-besok" title="DP yang diputuskan besok" stacked>
      <p className={muted}>{`${rows.length} pasien ber-DP belum datang (${rp(rows.reduce((t, r) => t + r.amount, 0))}). Kasir boleh ditutup, keputusannya besok di `}<Link href="/kasir/dp" className={link}>DP Perlu Diputuskan</Link>.</p>
      <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0 text-sm">
        {rows.map((r, i) => <li key={i} className="flex min-w-0 flex-wrap justify-between gap-x-3 py-2"><span className="min-w-0 [overflow-wrap:anywhere]">{r.patient?.name ?? r.patient?.mrn ?? "Pasien"}, {when(r.starts_at, tz)}</span><span className="ml-auto font-medium tabular-nums">{rp(r.amount)}</span></li>)}
      </ul>
    </FormSection>
  );
}
